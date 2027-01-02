import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

/**
 * Star Trails, Milky Way and Meteors are wide landscape captures. Graded like deep sky frames they all read Bad or
 * "Blocked view", so they are not graded, as the Sun, Moon and planets are not (`discTargets.test.ts`).
 */
const TEST_DIRS = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const root = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-wide-field-'));
  const data = _path.join(root, 'data');
  const library = _path.join(root, 'library');
  _fs.mkdirSync(data, { recursive: true });
  _fs.mkdirSync(library, { recursive: true });
  process.env.DATA_DIR = data;
  process.env.LIBRARY_DIR = library;
  return { root, library };
});

/** Matching calibration reads real FITS headers; this only needs to know which objects are asked about. */
const planned = vi.hoisted(() => [] as string[]);
vi.mock('../../server/lib/library/stackingExport', () => ({
  buildStackingPlan: async (objectId: string) => { planned.push(objectId); return { plan: { groups: [] } }; },
  listCalibrationCandidates: async () => [],
}));

import db from '../../server/lib/db';
import { FRAME_METRICS_VERSION, measureSyntheticGrid } from '../../server/lib/frameAnalysis/measure';
import { bumpFrameAnalysisCache, buildSessionReport, buildNightQueues } from '../../server/lib/frameAnalysis/service';
import { frameAnalysisStatus, pendingFrames } from '../../server/lib/frameAnalysis/autoMeasure';
import { _resetCalibrationNeedsForTests, calibrationNeeds } from '../../server/lib/library/calibrationNeeds';
import { measureMissing } from '../../server/lib/alerts/nightWatchdog';

const NIGHT = '2026-11-20';
const WIDE = [
  ['Trails', 'Star Trails'],
  ['Milky', 'Milky Way'],
  ['Rocks', 'Meteors'],
] as const;
const frame = (object: string, second: string) => `${object}/Light_${object}_10.0s_IRCUT_20261120-2100${second}.fit`;

function addObject(object: string, type: string): void {
  db.prepare('INSERT INTO libraryObjects (objectId, folderName, objectType, fileCount, lastImport) VALUES (?, ?, ?, 0, ?)')
    .run(object, object, type, new Date().toISOString());
  for (const second of ['00', '10']) {
    const rel = frame(object, second);
    fs.mkdirSync(path.dirname(path.join(TEST_DIRS.library, rel)), { recursive: true });
    fs.writeFileSync(path.join(TEST_DIRS.library, rel), 'fits-bytes');
    const st = fs.statSync(path.join(TEST_DIRS.library, rel));
    db.prepare(`INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, captureDate, bytes, importedAt, mtimeMs)
      VALUES (?, ?, ?, ?, 'sub', ?, ?, ?, ?)`)
      .run(object, rel, path.basename(rel), path.basename(rel), NIGHT, st.size, new Date().toISOString(), st.mtimeMs);
  }
}

/** A grade saved before these objects were left out. */
function storeMeasured(rel: string): void {
  const data = new Float32Array(160 * 120).fill(1000);
  const st = fs.statSync(path.join(TEST_DIRS.library, rel));
  db.prepare('INSERT OR REPLACE INTO frameMetrics (relPath, size, mtimeMs, version, metricsJson, measuredAt) VALUES (?, ?, ?, ?, ?, ?)')
    .run(rel, st.size, Math.round(st.mtimeMs), FRAME_METRICS_VERSION, JSON.stringify(measureSyntheticGrid(data, 160, 120)), new Date().toISOString());
}

beforeAll(() => {
  for (const [object, type] of WIDE) addObject(object, type);
  addObject('M42', 'Nebula');
});

afterAll(() => { fs.rmSync(TEST_DIRS.root, { recursive: true, force: true }); });

describe('a night of a wide capture', () => {
  it.each(WIDE)('%s (%s): a saved grade no longer shows or rejects anything, and the person\'s choice stands', object => {
    storeMeasured(frame(object, '00'));
    storeMeasured(frame(object, '10'));
    db.prepare('INSERT INTO frameReview (relPath, keep, decidedAt) VALUES (?, 0, ?)').run(frame(object, '10'), new Date().toISOString());
    bumpFrameAnalysisCache();
    const report = buildSessionReport([object], NIGHT);
    expect(report).toMatchObject({ graded: false, total: 2, measured: 0, reference: null, sky: null });
    expect(report.frames.map(f => [f.metrics, f.verdict, f.review, f.kept])).toEqual([[null, null, null, true], [null, null, 'reject', false]]);
    expect(buildNightQueues([object], [NIGHT])[0]).toMatchObject({ graded: false, measured: 0 });
    // Nothing the person decided, or the store held, was deleted.
    expect(db.prepare('SELECT COUNT(*) AS n FROM frameReview WHERE relPath = ?').get(frame(object, '10'))).toEqual({ n: 1 });
  });
});

describe('measuring', () => {
  it('leaves them out of the background queue and the library count', async () => {
    db.prepare('DELETE FROM frameMetrics').run();
    bumpFrameAnalysisCache();
    expect((await pendingFrames(20)).sort()).toEqual([frame('M42', '00'), frame('M42', '10')]);
    expect(await frameAnalysisStatus()).toMatchObject({ total: 2, remaining: 2 });
  });

  it('the night watchdog does not open their files', async () => {
    await measureMissing(WIDE.map(([object]) => object), NIGHT);
    expect(db.prepare('SELECT COUNT(*) AS n FROM frameMeasureFailures').get()).toEqual({ n: 0 });
  });
});

describe('calibration needs', () => {
  it('asks for no darks or flats for star trails, which are never stacked', async () => {
    _resetCalibrationNeedsForTests();
    for (const object of ['M42', 'Trails', 'Milky', 'Rocks']) {
      db.prepare('INSERT OR IGNORE INTO librarySessions (objectId, date) VALUES (?, ?)').run(object, NIGHT);
    }
    await calibrationNeeds(3650, new Date('2026-11-25T12:00:00Z'));
    expect(planned.sort()).toEqual(['M42', 'Milky', 'Rocks']);
  });
});
