import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

/**
 * Two rigs on one object on one night. The night's optical train belongs to the telescope that shot most of it; the
 * other telescope's frames must not take it over, or two rigs with the same filter, exposure and frame size are judged
 * together and the one that brings in less light reads as clouded.
 */
const TEST_DIRS = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const root = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-two-rigs-'));
  const data = _path.join(root, 'data');
  const library = _path.join(root, 'library');
  _fs.mkdirSync(data, { recursive: true });
  _fs.mkdirSync(_path.join(library, 'M42'), { recursive: true });
  process.env.DATA_DIR = data;
  process.env.LIBRARY_DIR = library;
  return { root, library };
});

import db from '../../server/lib/db';
import { createProfile } from '../../server/lib/telescopes';
import { addOpticalConfig } from '../../server/lib/telescopeOpticalConfigs';
import { FRAME_METRICS_VERSION } from '../../server/lib/frameAnalysis/measure';
import { bumpFrameAnalysisCache, buildSessionReport } from '../../server/lib/frameAnalysis/service';
import { watchFrame } from '../../server/lib/alerts/nightWatchdog';

const NIGHT = '2026-11-20';

function metrics(camera: string, focal: number, signal: number) {
  return {
    width: 1920, height: 1080, starCount: 300, fwhm: 3, elongation: 1.1, orientation: null, background: 1000, noise: 10,
    gradient: 0.02, peakSNR: 40, signal, streak: null, saturatedFraction: 0, target: null, spots: [],
    rig: { camera, focal, scale: 1.2 }, ra: null, dec: null,
  };
}

let n = 0;
function addFrames(count: number, telescopeId: string, camera: string, focal: number, signal: number): string[] {
  return Array.from({ length: count }, () => {
    const name = `Light_M 42_10.0s_IRCUT_20261120-21${String(n++).padStart(4, '0')}.fit`;
    const rel = `M42/${name}`;
    fs.writeFileSync(path.join(TEST_DIRS.library, rel), 'fits-bytes');
    const st = fs.statSync(path.join(TEST_DIRS.library, rel));
    db.prepare(`INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, captureDate, bytes, importedAt, mtimeMs, telescopeId)
      VALUES ('M42', ?, ?, ?, 'sub', ?, ?, ?, ?, ?)`).run(rel, name, name, NIGHT, st.size, new Date().toISOString(), Math.round(st.mtimeMs), telescopeId);
    db.prepare('INSERT INTO frameMetrics (relPath, size, mtimeMs, version, metricsJson, measuredAt) VALUES (?, ?, ?, ?, ?, ?)')
      .run(rel, st.size, Math.round(st.mtimeMs), FRAME_METRICS_VERSION, JSON.stringify(metrics(camera, focal, signal)), new Date().toISOString());
    return rel;
  });
}

let second: string[] = [];

beforeAll(() => {
  db.prepare("INSERT OR IGNORE INTO libraryObjects (objectId, folderName, fileCount, lastImport) VALUES ('M42', 'M42', 0, ?)").run(new Date().toISOString());
  const main = createProfile({ name: 'Main rig', kind: 'asiair', model: 'ASIAIR' }).id;
  addOpticalConfig(main, { name: 'Native', focalLengthMm: 600, sensorWidthMm: 11.2, sensorHeightMm: 6.3, pixelSizeUm: 2.9 });
  const other = createProfile({ name: 'Second rig', kind: 'other', model: 'Other' }).id;
  db.prepare('INSERT INTO librarySessions (objectId, date, telescopeId, fileFocalMm, focalResolved) VALUES (?, ?, ?, 600, 1)').run('M42', NIGHT, main);
  addFrames(10, main, 'ZWO ASI585MC', 600, 9000);
  // The same camera model on a smaller telescope: a third of the light per star.
  second = addFrames(6, other, 'ZWO ASI585MC', 250, 3000);
});

afterAll(() => fs.rmSync(TEST_DIRS.root, { recursive: true, force: true }));

describe('two rigs on one object on one night', () => {
  it("judges the second rig's frames against each other, not against the main rig's", () => {
    bumpFrameAnalysisCache();
    const report = buildSessionReport(['M42'], NIGHT);
    expect(report.measured).toBe(16);
    const verdicts = report.frames.filter(f => second.includes(f.path)).map(f => f.verdict!);
    expect(verdicts.map(v => v.grade)).toEqual(Array(6).fill('good'));
    expect(verdicts.flatMap(v => v.flags)).toEqual([]);
  });

  it('gives the night watchdog the same two sets, so each rig has its own window of latest frames', () => {
    bumpFrameAnalysisCache();
    const rows = buildSessionReport(['M42'], NIGHT).frames;
    const setsOf = (mine: boolean) => new Set(rows.filter(f => second.includes(f.path) === mine).map(f => watchFrame(f)!.set));
    expect(setsOf(true).size).toBe(1);
    expect(setsOf(false).size).toBe(1);
    expect([...setsOf(true)][0]).not.toBe([...setsOf(false)][0]);
  });
});
