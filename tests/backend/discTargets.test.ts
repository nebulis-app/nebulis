import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

/**
 * The Sun, Moon and planets are not graded. The analyzer reads a night by its stars, and these frames have none:
 * on the Moon it counted surface detail as stars, flagged "clouds" and "stretched stars", and the stacking export
 * then left the "bad" frames out.
 */
const TEST_DIRS = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const root = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-disc-targets-'));
  const data = _path.join(root, 'data');
  const library = _path.join(root, 'library');
  _fs.mkdirSync(data, { recursive: true });
  _fs.mkdirSync(library, { recursive: true });
  process.env.DATA_DIR = data;
  process.env.LIBRARY_DIR = library;
  return { data, library };
});

import db from '../../server/lib/db';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { libraryRouter } from '../../server/routes/library';
import { isDiscTarget } from '../../server/lib/discTargets';
import { isDiscTarget as isDiscTargetOnClient } from '../../src/lib/solarObject';
import { FRAME_METRICS_VERSION, measureSyntheticGrid } from '../../server/lib/frameAnalysis/measure';
import { bumpFrameAnalysisCache, buildSessionReport, buildNightQueues } from '../../server/lib/frameAnalysis/service';
import { pendingFrames, pendingLinkedFrames } from '../../server/lib/frameAnalysis/autoMeasure';

const DISC = ['Sun', 'Moon', 'MOON', 'lunar', 'Solar', 'luna', 'Jupiter', 'saturn', 'Venus', 'Mars', 'Mercury', 'Uranus', 'Neptune',
  'lunar_video', 'solar_photo', 'planetary_video', 'Planetary'];
// Shot against star fields, where star measurements still mean something.
const STARRY = ['M42', 'NGC 7000', 'Pluto', 'Ceres', 'C2023 A3', 'scenery_video', 'M97', 'Moon Nebula'];

const NIGHT = '2026-11-20';
const frame = (object: string, second: string) => `${object}/Light_${object}_10.0s_IRCUT_20261120-2100${second}.fit`;

function storeMeasured(rel: string): void {
  const w = 160, h = 120;
  const data = new Float32Array(w * h).fill(1000);
  const st = fs.statSync(path.join(TEST_DIRS.library, rel));
  db.prepare('INSERT OR REPLACE INTO frameMetrics (relPath, size, mtimeMs, version, metricsJson, measuredAt) VALUES (?, ?, ?, ?, ?, ?)')
    .run(rel, st.size, Math.round(st.mtimeMs), FRAME_METRICS_VERSION, JSON.stringify(measureSyntheticGrid(data, w, h)), new Date().toISOString());
}

function addObject(object: string): void {
  db.prepare('INSERT OR IGNORE INTO libraryObjects (objectId, folderName, fileCount, lastImport) VALUES (?, ?, 0, ?)')
    .run(object, object, new Date().toISOString());
  for (const second of ['00', '10']) {
    const rel = frame(object, second);
    fs.mkdirSync(path.dirname(path.join(TEST_DIRS.library, rel)), { recursive: true });
    fs.writeFileSync(path.join(TEST_DIRS.library, rel), 'fits-bytes');
  }
}

function indexSubs(object: string, sourceId: string | null = null): void {
  for (const second of ['00', '10']) {
    const rel = frame(object, second);
    const st = fs.statSync(path.join(TEST_DIRS.library, rel));
    db.prepare(`INSERT OR REPLACE INTO libraryFiles (objectId, relPath, fileName, originalName, role, captureDate, bytes, importedAt, mtimeMs, sourceId)
      VALUES (?, ?, ?, ?, 'sub', ?, ?, ?, ?, ?)`)
      .run(object, rel, path.basename(rel), path.basename(rel), NIGHT, st.size, new Date().toISOString(), st.mtimeMs, sourceId);
  }
}

beforeAll(() => {
  addObject('Moon');
  addObject('M42');
});

afterAll(() => { fs.rmSync(path.dirname(TEST_DIRS.data), { recursive: true, force: true }); });

describe('isDiscTarget', () => {
  it.each(DISC)('%s is not graded, on the server and in the browser', id => {
    expect(isDiscTarget(id)).toBe(true);
    expect(isDiscTargetOnClient(id)).toBe(true);
  });

  it.each(STARRY)('%s is graded', id => {
    expect(isDiscTarget(id)).toBe(false);
    expect(isDiscTargetOnClient(id)).toBe(false);
  });
});

describe('a night of the Moon', () => {
  it('shows no measurement or verdict, even one saved earlier, and keeps every frame', () => {
    storeMeasured(frame('Moon', '00'));
    storeMeasured(frame('Moon', '10'));
    bumpFrameAnalysisCache();
    const report = buildSessionReport(['Moon'], NIGHT);
    expect(report).toMatchObject({ graded: false, total: 2, measured: 0, reference: null });
    expect(report.frames.map(f => [f.metrics, f.verdict, f.kept])).toEqual([[null, null, true], [null, null, true]]);
    expect(buildNightQueues(['Moon'], [NIGHT])[0]).toMatchObject({ graded: false, measured: 0 });
  });

  it('still honors a frame the person rejected', () => {
    db.prepare('INSERT OR REPLACE INTO frameReview (relPath, keep, decidedAt) VALUES (?, 0, ?)').run(frame('Moon', '10'), new Date().toISOString());
    expect(buildSessionReport(['Moon'], NIGHT).frames.map(f => f.kept)).toEqual([true, false]);
  });

  it('leaves a deep sky night graded', () => {
    storeMeasured(frame('M42', '00'));
    bumpFrameAnalysisCache();
    const report = buildSessionReport(['M42'], NIGHT);
    expect(report).toMatchObject({ graded: true, measured: 1 });
    expect(report.frames[0].verdict).not.toBeNull();
  });
});

describe('background measuring', () => {
  it('skips these targets before the batch limit, so they cannot fill every batch', async () => {
    db.prepare('DELETE FROM frameMetrics').run();
    indexSubs('M42');
    indexSubs('Moon'); // newer, so first in line if it were not left out
    expect((await pendingFrames(2)).sort()).toEqual([frame('M42', '00'), frame('M42', '10')]);
  });

  it('skips them in a linked folder switched to analyze at night too', async () => {
    const columns = db.prepare('PRAGMA table_info(librarySources)').all() as Array<{ name: string; notnull: number; dflt_value: unknown; type: string; pk: number }>;
    const required = columns.filter(c => (c.notnull && c.dflt_value === null) || c.pk);
    const names = [...new Set([...required.map(c => c.name), 'id', 'enabled', 'importOptions'])];
    const value = (name: string) => name === 'id' ? 'src1' : name === 'enabled' ? 1 : name === 'importOptions' ? '{"analyzeFrames":true}'
      : /INT/i.test(columns.find(c => c.name === name)!.type) ? 0 : 'x';
    db.prepare(`INSERT INTO librarySources (${names.join(',')}) VALUES (${names.map(() => '?').join(',')})`).run(...names.map(value));
    indexSubs('M42', 'src1');
    indexSubs('Moon', 'src1');
    expect((await pendingLinkedFrames(10)).sort()).toEqual([frame('M42', '00'), frame('M42', '10')]);
  });
});

describe('asking to measure a night of the Moon', () => {
  it('queues nothing, so a client that does not know the rule cannot start it', async () => {
    db.prepare('DELETE FROM frameMetrics').run();
    // Drop the linked-folder rows the tests above added: this night is the two files in the object's folder.
    db.prepare('DELETE FROM libraryFiles').run();
    db.prepare('DELETE FROM librarySources').run();
    bumpFrameAnalysisCache();
    const app = express();
    app.use(express.json());
    app.use(apiEnvelope);
    app.use((req, _res, next) => { req.id = 't'; req.userRole = 'admin'; next(); });
    app.use('/', libraryRouter);
    const server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/objects/Moon/sessions/${NIGHT}/frame-analysis/measure`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ force: true }) });
      expect((await res.json() as { data: unknown }).data).toMatchObject({ queued: 0, pending: 0, total: 2 });
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});
