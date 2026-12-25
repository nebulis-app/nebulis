import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import fs from 'fs';
import path from 'path';
import type { AddressInfo } from 'net';
import express from 'express';

/**
 * Reading a night's measurements without touching its files, and the object page's one call for all its nights.
 *
 * On a network library the night report used to stat every frame to check its stored measurement still fit the
 * file: about 1.6 s for a 343-frame night, every night, on every visit. The check now reads the library index, which
 * already holds each file's size and time, and stats only what the index does not know.
 */

const TEST_DIRS = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const root = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-frame-nights-'));
  const data = _path.join(root, 'data');
  const library = _path.join(root, 'library');
  _fs.mkdirSync(data, { recursive: true });
  _fs.mkdirSync(library, { recursive: true });
  process.env.DATA_DIR = data;
  process.env.LIBRARY_DIR = library;
  return { data, library };
});

import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { libraryRouter } from '../../server/routes/library';
import db from '../../server/lib/db';
import { FRAME_METRICS_VERSION, measureSyntheticGrid } from '../../server/lib/frameAnalysis/measure';
import { bumpFrameAnalysisCache, buildSessionReport } from '../../server/lib/frameAnalysis/service';

let server: http.Server;
let baseUrl: string;

const NIGHT = '2026-11-20';
// SeeStar keeps sub-frames flat in the object folder; the night comes from the stamp in the name.
const SESSION = 'M42';
const FRAMES = [
  `${SESSION}/Light_M 42_10.0s_IRCUT_20261120-210000.fit`,
  `${SESSION}/Light_M 42_10.0s_IRCUT_20261120-210010.fit`,
];

/** A measurement the store accepts, from a small synthetic star field. */
function someMetrics() {
  const w = 160, h = 120;
  const data = new Float32Array(w * h).fill(1000);
  for (let k = 0; k < 30; k++) {
    const cx = 10 + (k * 37) % (w - 20), cy = 10 + (k * 53) % (h - 20);
    for (let y = cy - 4; y <= cy + 4; y++) for (let x = cx - 4; x <= cx + 4; x++) {
      data[y * w + x] += 2000 * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / 4);
    }
  }
  return measureSyntheticGrid(data, w, h);
}

function abs(rel: string): string {
  return path.join(TEST_DIRS.library, rel);
}

/** Stores a measurement against the file as it is on disk now, as measuring does. */
function storeMeasured(rel: string): void {
  const st = fs.statSync(abs(rel));
  db.prepare(`INSERT OR REPLACE INTO frameMetrics (relPath, size, mtimeMs, version, metricsJson, measuredAt) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(rel, st.size, Math.round(st.mtimeMs), FRAME_METRICS_VERSION, JSON.stringify(someMetrics()), new Date().toISOString());
}

/** Records the file in the library index with the given size and time. */
function indexAs(rel: string, bytes: number, mtimeMs: number): void {
  db.prepare(`
    INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, captureDate, bytes, importedAt, mtimeMs)
    VALUES ('M42', ?, ?, ?, 'sub', ?, ?, ?, ?)
    ON CONFLICT(relPath) DO UPDATE SET bytes = excluded.bytes, mtimeMs = excluded.mtimeMs, missingSince = NULL
  `).run(rel, path.basename(rel), path.basename(rel), NIGHT, bytes, new Date().toISOString(), mtimeMs);
}

const measuredOf = () => { bumpFrameAnalysisCache(); return buildSessionReport(['M42'], NIGHT).measured; };

beforeAll(async () => {
  for (const rel of FRAMES) {
    fs.mkdirSync(path.dirname(abs(rel)), { recursive: true });
    fs.writeFileSync(abs(rel), 'fits-bytes');
  }
  db.prepare('INSERT OR IGNORE INTO libraryObjects (objectId, folderName, fileCount, lastImport) VALUES (?, ?, 0, ?)')
    .run('M42', 'M42', new Date().toISOString());

  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => { req.id = 't'; req.userRole = 'admin'; next(); });
  app.use('/', libraryRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(path.dirname(TEST_DIRS.data), { recursive: true, force: true });
});

describe('a night report checks stored measurements against the library index', () => {
  it('reads a stored measurement from the file on disk when the index does not know the file', () => {
    storeMeasured(FRAMES[0]);
    expect(measuredOf()).toBe(1);
  });

  it('takes size and time from the index instead of the file, so the night needs no stat', () => {
    const st = fs.statSync(abs(FRAMES[0]));
    // The index holds the time unrounded, as stat gave it.
    indexAs(FRAMES[0], st.size, st.mtimeMs);
    // The file changes on disk behind the index's back: the report still trusts the index, which proves it never
    // looked at the file. (The reconciler is what brings the index back in line with the disk.)
    fs.writeFileSync(abs(FRAMES[0]), 'a longer file than before');
    expect(measuredOf()).toBe(1);
  });

  it('drops the measurement once the index says the file changed', () => {
    const st = fs.statSync(abs(FRAMES[0]));
    indexAs(FRAMES[0], st.size, st.mtimeMs);
    expect(measuredOf()).toBe(0);
  });

  it('ignores an index row for a file the index has seen go missing', () => {
    storeMeasured(FRAMES[0]);
    db.prepare("UPDATE libraryFiles SET bytes = 1, missingSince = ? WHERE relPath = ?").run(new Date().toISOString(), FRAMES[0]);
    // Falls back to the disk, where the measurement fits.
    expect(measuredOf()).toBe(1);
  });
});

describe('GET /objects/:objectId/frame-analysis/nights', () => {
  const get = (query: string) => fetch(`${baseUrl}/objects/M42/frame-analysis/nights${query}`);

  it('returns each asked night with its counts and slim frames', async () => {
    db.prepare('INSERT OR REPLACE INTO frameReview (relPath, keep, decidedAt) VALUES (?, 0, ?)').run(FRAMES[1], new Date().toISOString());
    bumpFrameAnalysisCache();
    const res = await get(`?dates=${NIGHT},2026-11-19&includeVariants=1`);
    expect(res.status).toBe(200);
    const body = await res.json() as { data: { nights: Array<Record<string, unknown> & { frames: Array<Record<string, unknown>> }> } };
    const [night, empty] = body.data.nights;
    expect(night).toMatchObject({ date: NIGHT, total: 2, measured: 1, pending: 0, failures: {} });
    expect(night.frames.map(f => f.path)).toEqual(FRAMES);
    // Only what the queue needs: no metrics, no file record.
    expect(Object.keys(night.frames[0]).sort()).toEqual(['path', 'review', 'telescopeRejected', 'verdict']);
    expect(night.frames[1]).toMatchObject({ review: 'reject' });
    expect(empty).toMatchObject({ date: '2026-11-19', total: 0, frames: [] });
  });

  it('refuses a missing or malformed date list', async () => {
    expect((await get('')).status).toBe(400);
    expect((await get('?dates=yesterday')).status).toBe(400);
    expect((await get(`?dates=${NIGHT},../etc`)).status).toBe(400);
  });
});
