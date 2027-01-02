import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import fs from 'fs';
import path from 'path';
import type { AddressInfo } from 'net';
import express from 'express';

/**
 * The batch review route and the delete cascade, over real HTTP against a throwaway library.
 *
 * Both exist for the same reason: marking a selection used to be one request per frame, and deleting
 * a frame used to leave its measurement and its decision behind, keyed by a path that no longer named
 * anything.
 */

const TEST_DIRS = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const root = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-batch-review-'));
  const data = _path.join(root, 'data');
  const library = _path.join(root, 'library');
  _fs.mkdirSync(data, { recursive: true });
  _fs.mkdirSync(_path.join(library, 'M42', '2026-11-20'), { recursive: true });
  process.env.DATA_DIR = data;
  process.env.LIBRARY_DIR = library;
  return { data, library };
});

import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { libraryRouter } from '../../server/routes/library';
import db from '../../server/lib/db';
import { deleteLibraryFileRowsForObject, deleteLibraryFileRowsForSession } from '../../server/lib/library/libraryFiles';
import {
  MAX_FRAME_MEASURE_ATTEMPTS, blockedFramePaths, clearFrameFailure, frameMeasureFailureSummary,
  failureFor, recordFrameFailure,
} from '../../server/lib/frameAnalysis/failures';
import { frameAnalysisStatus, pendingFrames } from '../../server/lib/frameAnalysis/autoMeasure';
import { FRAME_METRICS_VERSION } from '../../server/lib/frameAnalysis/measure';
import { acquireLibraryLock } from '../../server/lib/libraryBusy';
import { queueStateFor } from '../../server/lib/frameAnalysis/queue';

void TEST_DIRS;

let server: http.Server;
let baseUrl: string;

const FRAME = 'M42/2026-11-20/sub_001.fit';
const OTHER = 'M42/2026-11-20/sub_002.fit';

function framePath(relPath: string): string {
  return path.join(TEST_DIRS.library, relPath);
}

beforeAll(async () => {
  for (const rel of [FRAME, OTHER]) {
    fs.mkdirSync(path.dirname(framePath(rel)), { recursive: true });
    fs.writeFileSync(framePath(rel), 'fits');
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

const post2 = (route: string, body: unknown) => fetch(`${baseUrl}${route}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const post = (body: unknown) => fetch(`${baseUrl}/frame-analysis/review`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const reviewRow = (relPath: string) => db.prepare('SELECT keep FROM frameReview WHERE relPath = ?').get(relPath);
const metricRow = (relPath: string) => db.prepare('SELECT relPath FROM frameMetrics WHERE relPath = ?').get(relPath);

describe('POST /frame-analysis/review', () => {
  it('saves a whole selection in one call', async () => {
    const res = await post({ decisions: [{ path: FRAME, keep: true }, { path: OTHER, keep: false }] });
    expect(res.status).toBe(200);
    const body = await res.json() as { data: { updated: string[]; failures: unknown[]; count: number } };
    expect(body.data.count).toBe(2);
    expect(body.data.updated).toEqual([FRAME, OTHER]);
    expect(body.data.failures).toEqual([]);
    expect(reviewRow(FRAME)).toMatchObject({ keep: 1 });
    expect(reviewRow(OTHER)).toMatchObject({ keep: 0 });
  });

  it('takes a frame back to following its grade', async () => {
    const res = await post({ decisions: [{ path: FRAME, keep: null }] });
    expect(res.status).toBe(200);
    expect(reviewRow(FRAME)).toBeUndefined();
  });

  it('saves what it can and names the path it could not', async () => {
    const res = await post({ decisions: [{ path: 'M42/2026-11-20/missing.fit', keep: true }, { path: OTHER, keep: true }] });
    expect(res.status).toBe(200);
    const body = await res.json() as { data: { updated: string[]; failures: Array<{ path: string; message: string }> } };
    expect(body.data.updated).toEqual([OTHER]);
    expect(body.data.failures).toHaveLength(1);
    expect(body.data.failures[0]!.path).toBe('M42/2026-11-20/missing.fit');
    expect(body.data.failures[0]!.message).toBeTruthy();
    expect(reviewRow(OTHER)).toMatchObject({ keep: 1 });
  });

  it('refuses a retry for a path that is not in the library', async () => {
    const res = await post2('/frame-analysis/retry', { path: '../../etc/passwd' });
    expect(res.status).toBe(404);
    expect(failureFor('../../etc/passwd')).toBeNull();
  });

  it('refuses a path outside the library without writing anything', async () => {
    const res = await post({ decisions: [{ path: '../../etc/passwd', keep: true }] });
    expect(res.status).toBe(200);
    const body = await res.json() as { data: { updated: string[]; failures: unknown[] } };
    expect(body.data.updated).toEqual([]);
    expect(body.data.failures).toHaveLength(1);
  });

  it('accepts exactly the cap and refuses one more', async () => {
    const atCap = Array.from({ length: 500 }, (_, i) => ({ path: `M42/2026-11-20/f${i}.fit`, keep: true }));
    const res = await post({ decisions: atCap });
    expect(res.status).toBe(200);
    const body = await res.json() as { data: { failures: unknown[] } };
    // Every path is refused for not existing, but the request itself is in range.
    expect(body.data.failures).toHaveLength(500);
  });

  it('reports a repeated path once, and the last decision wins', async () => {
    const res = await post({ decisions: [{ path: OTHER, keep: true }, { path: OTHER, keep: null }] });
    expect(res.status).toBe(200);
    const body = await res.json() as { data: { updated: string[]; count: number } };
    expect(body.data.updated).toEqual([OTHER]);
    expect(body.data.count).toBe(1);
    // The later entry was "follow the grade", so no row is left.
    expect(reviewRow(OTHER)).toBeUndefined();
  });

  it('rejects an empty selection, an oversized one, and a bad body', async () => {
    expect((await post({ decisions: [] })).status).toBe(422);
    expect((await post({ decisions: 'nope' })).status).toBe(422);
    const tooMany = Array.from({ length: 501 }, () => ({ path: FRAME, keep: true }));
    expect((await post({ decisions: tooMany })).status).toBe(422);
  });
});

describe('deleting through the library row', () => {
  const seedRow = (relPath: string) => {
    db.prepare(`INSERT OR REPLACE INTO libraryFiles
      (objectId, relPath, fileName, originalName, role, captureDate, captureTime, bytes, importedAt)
      VALUES ('M42', ?, ?, ?, 'sub', '2026-11-20', '21:05:30', 1, ?)`)
      .run(relPath, path.basename(relPath), path.basename(relPath), new Date().toISOString());
  };
  const seedAnalysis = (relPath: string) => {
    db.prepare('INSERT OR REPLACE INTO frameMetrics (relPath, size, mtimeMs, version, metricsJson, measuredAt) VALUES (?, 4, 1, 1, ?, ?)')
      .run(relPath, '{}', new Date().toISOString());
    db.prepare('INSERT OR REPLACE INTO frameReview (relPath, keep, decidedAt) VALUES (?, 1, ?)')
      .run(relPath, new Date().toISOString());
  };

  it('drops the analysis when an object\'s rows go', async () => {
    seedRow(FRAME);
    seedAnalysis(FRAME);
    deleteLibraryFileRowsForObject('M42');
    expect(metricRow(FRAME)).toBeUndefined();
    expect(reviewRow(FRAME)).toBeUndefined();
  });

  it('drops the analysis when a night\'s rows go', async () => {
    seedRow(FRAME);
    seedAnalysis(FRAME);
    deleteLibraryFileRowsForSession('M42', '2026-11-20');
    expect(metricRow(FRAME)).toBeUndefined();
    expect(reviewRow(FRAME)).toBeUndefined();
  });
});

describe('deleting a frame', () => {
  it('takes its measurement and its decision with it', async () => {
    db.prepare('INSERT OR REPLACE INTO frameMetrics (relPath, size, mtimeMs, version, metricsJson, measuredAt) VALUES (?, 4, 1, 1, ?, ?)')
      .run(FRAME, '{}', new Date().toISOString());
    await post({ decisions: [{ path: FRAME, keep: true }] });
    expect(metricRow(FRAME)).toBeTruthy();
    expect(reviewRow(FRAME)).toBeTruthy();

    recordFrameFailure(FRAME, 'not a FITS file');
    const res = await fetch(`${baseUrl}/file?path=${encodeURIComponent(FRAME)}`, { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(fs.existsSync(framePath(FRAME))).toBe(false);
    expect(metricRow(FRAME)).toBeUndefined();
    expect(reviewRow(FRAME)).toBeUndefined();
    // Including the failure row: a re-import of the same name used to inherit "given up" forever.
    expect(failureFor(FRAME)).toBeNull();
  });
});

describe('a frame that could not be read', () => {
  const BROKEN = 'M42/2026-11-20/sub_broken.fit';

  it('counts its attempts across processes, because they are stored', () => {
    recordFrameFailure(BROKEN, 'not a FITS file');
    recordFrameFailure(BROKEN, 'not a FITS file');
    const failure = failureFor(BROKEN);
    expect(failure?.attempts).toBe(2);
    // A restart reads the same row, which is the point: it used to start again from zero.
    const row = db.prepare('SELECT attempts FROM frameMeasureFailures WHERE relPath = ?').get(BROKEN) as { attempts: number };
    expect(row.attempts).toBe(2);
  });

  it('is skipped by the background pass while it is still backing off', async () => {
    expect(blockedFramePaths()).toContain(BROKEN);
    expect(await pendingFrames(50)).not.toContain(BROKEN);
  });

  it('is given up on after the last attempt, and reported as such', () => {
    for (let i = 0; i < MAX_FRAME_MEASURE_ATTEMPTS; i++) recordFrameFailure(BROKEN, 'not a FITS file');
    expect(failureFor(BROKEN)?.attempts).toBe(MAX_FRAME_MEASURE_ATTEMPTS + 2);
    expect(frameMeasureFailureSummary().givenUp).toBeGreaterThanOrEqual(1);
    expect(blockedFramePaths()).toContain(BROKEN);
  });

  it('becomes eligible again once the wait has passed', () => {
    clearFrameFailure(BROKEN);
    recordFrameFailure(BROKEN, 'not a FITS file');
    expect(blockedFramePaths()).toContain(BROKEN);
    // One attempt backs off for a minute; the predicate takes the clock, so no waiting is needed.
    expect(blockedFramePaths(Date.now() + 61_000)).not.toContain(BROKEN);
    clearFrameFailure(BROKEN);
  });

  it('is offered again once its failure is cleared', () => {
    clearFrameFailure(BROKEN);
    expect(failureFor(BROKEN)).toBeNull();
    expect(blockedFramePaths()).not.toContain(BROKEN);
  });

  it('reports its reason with the night report, and its count with the status', () => {
    recordFrameFailure(BROKEN, 'not a FITS file');
    const state = queueStateFor([BROKEN]);
    expect(state.failures[BROKEN]).toBe('not a FITS file');
    expect(failureFor(BROKEN)?.attempts).toBe(1);
    clearFrameFailure(BROKEN);
  });

  it('clears the count and queues it when the list asks again', async () => {
    for (let i = 0; i < 3; i++) recordFrameFailure(FRAME, 'not a FITS file');
    expect(failureFor(FRAME)?.attempts).toBe(3);
    const res = await post2('/frame-analysis/retry', { path: FRAME });
    expect(res.status).toBe(200);
    const body = await res.json() as { data: { path: string; queued: boolean } };
    expect(body.data).toMatchObject({ path: FRAME, queued: true });
    // The count was cleared: whatever the queue does next, it is not the fourth attempt any more. The
    // worker records its own result asynchronously, so this accepts either "not attempted yet" (no row)
    // or "attempted once", and would fail on 3.
    await vi.waitFor(() => expect(failureFor(FRAME)?.attempts ?? 1).toBe(1), { timeout: 5000 });
  });
});

describe('the library status', () => {
  it('counts what is measured, what is left, and what gave up', async () => {
    // The cascade tests above delete their rows, so this needs its own.
    db.prepare(`INSERT OR REPLACE INTO libraryFiles
      (objectId, relPath, fileName, originalName, role, captureDate, captureTime, bytes, importedAt)
      VALUES ('M42', ?, 'sub_001.fit', 'sub_001.fit', 'sub', '2026-11-20', '21:05:30', 1, ?)`)
      .run(FRAME, new Date().toISOString());
    // One measurable frame with a measurement, and one without: the counts are checked against what
    // this fixture put in the database, not against each other.
    db.prepare('INSERT OR REPLACE INTO frameMetrics (relPath, size, mtimeMs, version, metricsJson, measuredAt) VALUES (?, 4, 1, ?, ?, ?)')
      .run(FRAME, FRAME_METRICS_VERSION, '{}', new Date().toISOString());
    const res = await fetch(`${baseUrl}/frame-analysis/status`);
    expect(res.status).toBe(200);
    const body = await res.json() as { data: { total: number; measured: number; remaining: number; givenUp: number; enabled: boolean } };
    expect(body.data.measured).toBe(1);
    expect(body.data.remaining).toBe(body.data.total - 1);
    expect(body.data.enabled).toBe(false);
    expect(body.data.givenUp).toBe(0);
  });
});

describe('analyze the backlog', () => {
  it('refuses while the library is busy', async () => {
    const release = acquireLibraryLock('import');
    expect(release).not.toBeNull();
    try {
      const res = await post2('/frame-analysis/measure-all', {});
      expect(res.status).toBe(409);
      const body = await res.json() as { error?: { code: string } };
      expect(body.error?.code).toBe('IMPORT_RUNNING');
    } finally {
      release!();
    }
  });

  it('queues what is left when the library is free', async () => {
    const res = await post2('/frame-analysis/measure-all', {});
    expect(res.status).toBe(200);
    const body = await res.json() as { data: { queued: number; pending: number } };
    expect(body.data.queued).toBeGreaterThanOrEqual(0);
    expect(body.data.pending).toBe(body.data.queued);
  });

  it('reports the same counts the status line does', async () => {
    const status = await frameAnalysisStatus();
    expect(status.total).toBeGreaterThanOrEqual(status.measured);
    expect(status.remaining).toBe(Math.max(0, status.total - status.measured));
  });
});
