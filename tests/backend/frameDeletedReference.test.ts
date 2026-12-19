import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import fs from 'fs';
import path from 'path';
import type { AddressInfo } from 'net';
import express from 'express';

/**
 * Deleting the flagged frames of a night must not flag new ones (nebulis-app/nebulis#186).
 *
 * Grades are worked out on every read against the frames the night has. Deleting the cloudy frames raised the
 * night's yardstick (the 90th percentile of the star signal), so a frame just above the clouds line dropped under it
 * and the queue the user had just emptied came back with one more. A deleted frame's measurement is now kept and
 * still counts in its night, without a verdict of its own.
 */

const TEST_DIRS = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const root = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-frame-deleted-'));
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
import { FRAME_METRICS_VERSION } from '../../server/lib/frameAnalysis/measure';
import { bumpFrameAnalysisCache, buildSessionReport } from '../../server/lib/frameAnalysis/service';
import { deleteLibraryFileRowsForObject, deleteLibraryFileRowsForSession } from '../../server/lib/library/libraryFiles';

let server: http.Server;
let baseUrl: string;

const NIGHT = '2026-11-20';
// Ten good frames, one just above the clouds line (65 % of the better frames' signal), four under clouds.
const SIGNALS = [4600, 4700, 4800, 4900, 5000, 5100, 5200, 5300, 5400, 5500, 3500, 1500, 1500, 1500, 1500];
// SeeStar keeps sub-frames flat in the object folder; the night comes from the stamp in the name.
const FRAMES = SIGNALS.map((_, i) => `M42/Light_M 42_10.0s_IRCUT_20261120-21${String(i).padStart(2, '0')}00.fit`);
const ON_THE_LINE = FRAMES[10];
const CLOUDY = FRAMES.slice(11);

function metrics(signal: number) {
  return {
    width: 960, height: 540, starCount: 100, fwhm: 3, elongation: 1.1, orientation: null, background: 1000, noise: 10,
    gradient: 0.02, peakSNR: 40, signal, streak: null, saturatedFraction: 0, target: null, spots: [],
    rig: { camera: null, focal: null, scale: null }, ra: null, dec: null,
  };
}

const abs = (rel: string) => path.join(TEST_DIRS.library, rel);

/** Writes the frame, indexes it for the night and stores its measurement against the file as it is on disk. */
function addFrame(rel: string, signal: number): void {
  fs.mkdirSync(path.dirname(abs(rel)), { recursive: true });
  fs.writeFileSync(abs(rel), 'fits-bytes');
  const st = fs.statSync(abs(rel));
  db.prepare(`
    INSERT OR REPLACE INTO libraryFiles (objectId, relPath, fileName, originalName, role, captureDate, bytes, importedAt, mtimeMs)
    VALUES ('M42', ?, ?, ?, 'sub', ?, ?, ?, ?)
  `).run(rel, path.basename(rel), path.basename(rel), NIGHT, st.size, new Date().toISOString(), Math.round(st.mtimeMs));
  db.prepare('INSERT OR REPLACE INTO frameMetrics (relPath, size, mtimeMs, version, metricsJson, measuredAt) VALUES (?, ?, ?, ?, ?, ?)')
    .run(rel, st.size, Math.round(st.mtimeMs), FRAME_METRICS_VERSION, JSON.stringify(metrics(signal)), new Date().toISOString());
}

function report() {
  bumpFrameAnalysisCache();
  return buildSessionReport(['M42'], NIGHT);
}

const flagsOf = (rel: string) => report().frames.find(f => f.path === rel)?.verdict?.flags ?? null;
const keptRows = () => (db.prepare('SELECT relPath FROM frameMetricsDeleted ORDER BY relPath').all() as Array<{ relPath: string }>).map(r => r.relPath);
const del = (rel: string) => fetch(`${baseUrl}/file?path=${encodeURIComponent(rel)}`, { method: 'DELETE' });

beforeAll(async () => {
  db.prepare('INSERT OR IGNORE INTO libraryObjects (objectId, folderName, fileCount, lastImport) VALUES (?, ?, 0, ?)')
    .run('M42', 'M42', new Date().toISOString());
  FRAMES.forEach((rel, i) => addFrame(rel, SIGNALS[i]));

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

describe('deleting the flagged frames of a night', () => {
  it('flags only the cloudy frames at first', () => {
    expect(flagsOf(ON_THE_LINE)).not.toContain('clouds');
    for (const rel of CLOUDY) expect(flagsOf(rel)).toContain('clouds');
  });

  it('leaves the other frames with the grades they were reviewed with', async () => {
    const before = report().frames.slice(0, 11).map(f => f.verdict);
    for (const rel of CLOUDY) expect((await del(rel)).status).toBe(200);
    const after = report();
    expect(after.total).toBe(11);
    expect(after.frames.map(f => f.path)).toEqual(FRAMES.slice(0, 11));
    expect(after.frames.map(f => f.verdict)).toEqual(before);
    expect(flagsOf(ON_THE_LINE)).not.toContain('clouds');
    expect(keptRows()).toEqual([...CLOUDY].sort());
  });

  it('grades a file back at a deleted path as a live frame, not twice', () => {
    addFrame(CLOUDY[0], 1500);
    const r = report();
    expect(r.total).toBe(12);
    expect(r.frames.filter(f => f.path === CLOUDY[0])).toHaveLength(1);
    expect(flagsOf(CLOUDY[0])).toContain('clouds');
    expect(flagsOf(ON_THE_LINE)).not.toContain('clouds');
  });

  it('drops the kept measurements with their night, and with their object', async () => {
    expect((await del(CLOUDY[0])).status).toBe(200);
    expect(keptRows()).toEqual([...CLOUDY].sort());
    deleteLibraryFileRowsForSession('M42', '2026-11-19');
    expect(keptRows()).toHaveLength(4);
    deleteLibraryFileRowsForSession('M42', NIGHT);
    expect(keptRows()).toEqual([]);

    addFrame(FRAMES[0], SIGNALS[0]);
    db.prepare('INSERT INTO frameMetricsDeleted (relPath, objectId, night, telescopeId, version, metricsJson, deletedAt) VALUES (?, ?, ?, NULL, ?, ?, ?)')
      .run(CLOUDY[1], 'M42', NIGHT, FRAME_METRICS_VERSION, JSON.stringify(metrics(1500)), new Date().toISOString());
    deleteLibraryFileRowsForObject('M42');
    expect(keptRows()).toEqual([]);
  });
});

describe('deleting a whole night through the routes', () => {
  const keepOne = async (rel: string) => {
    addFrame(rel, 1500);
    expect((await del(rel)).status).toBe(200);
    expect(keptRows()).toContain(rel);
  };

  it('drops the night\'s kept measurements with the night', async () => {
    addFrame(FRAMES[0], SIGNALS[0]);
    await keepOne(CLOUDY[0]);
    const res = await fetch(`${baseUrl}/objects/M42/sessions/${NIGHT}`, { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(keptRows()).toEqual([]);
  });

  it('drops them when the night\'s sub-frames are deleted', async () => {
    addFrame(FRAMES[0], SIGNALS[0]);
    await keepOne(CLOUDY[1]);
    const res = await fetch(`${baseUrl}/objects/M42/sessions/${NIGHT}/subframes`, { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(keptRows()).toEqual([]);
  });

  it('counts the deleted frames of every requested object, not only of the ones with frames left', () => {
    // No kept frames of its own, so the frame at 3700 clears the line on this night's frames alone.
    FRAMES.slice(0, 11).forEach((rel, k) => addFrame(rel, k === 10 ? 3700 : SIGNALS[k]));
    const brighter = FRAMES.slice(0, 6).map((rel, k) => rel.replace('M42/', 'M42b/').replace('IRCUT', 'IRCUT').replace(/-21\d\d00/, `-22${String(k).padStart(2, '0')}00`));
    const keep = db.prepare('INSERT OR REPLACE INTO frameMetricsDeleted (relPath, objectId, night, telescopeId, version, metricsJson, deletedAt) VALUES (?, ?, ?, NULL, ?, ?, ?)');
    for (const rel of brighter) keep.run(rel, 'M42b', NIGHT, FRAME_METRICS_VERSION, JSON.stringify(metrics(30000)), new Date().toISOString());
    bumpFrameAnalysisCache();
    const alone = buildSessionReport(['M42'], NIGHT).frames.find(f => f.path === ON_THE_LINE)?.verdict?.flags ?? [];
    const both = buildSessionReport(['M42', 'M42b'], NIGHT).frames.find(f => f.path === ON_THE_LINE)?.verdict?.flags ?? [];
    expect(alone).not.toContain('clouds');
    expect(both).toContain('clouds');
    db.prepare('DELETE FROM frameMetricsDeleted').run();
  });
});
