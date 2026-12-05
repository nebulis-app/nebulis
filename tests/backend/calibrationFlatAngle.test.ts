import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

// Redirect DATA_DIR / LIBRARY_DIR to a temp dir before any server module loads (paths.ts captures them at import time).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-calibrationangle-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import { LIBRARY_DIR } from '../../server/lib/paths';
import { getArchiveDir } from '../../server/lib/library/archiveFolders';
import { listCalibrationLibrary, findCalibrationBundle, calibrationBundleName } from '../../server/lib/library/calibrationScan';

beforeEach(() => {
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  fs.rmSync(getArchiveDir(null), { recursive: true, force: true });
});

afterAll(() => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

const flatDir = () => path.join(getArchiveDir(null), 'Plan', 'Flat');
const darkDir = () => path.join(getArchiveDir(null), 'Plan', 'Dark');

/** ASIAIR's own flat name, with the rotator angle it writes. */
function writeFlat(angle: string, temp: string, seq: number, dir = flatDir()) {
  fs.mkdirSync(dir, { recursive: true });
  const name = `Flat_170.0ms_Bin1_gain100_20261202-0622${String(seq).padStart(2, '0')}_${angle}deg_${temp}C_${String(seq).padStart(4, '0')}.fit`;
  fs.writeFileSync(path.join(dir, name), 'frame-bytes');
}

const flatGroup = () => listCalibrationLibrary().find(g => g.type === 'flat')!;

describe('flats split by camera angle', () => {
  it('makes one bundle per rotation, the readings a rotator lands on counting as one', () => {
    writeFlat('356.4', '-7.9', 1);
    writeFlat('356.7', '-8.0', 2);
    writeFlat('16.0', '-7.9', 3);
    writeFlat('16.2', '-8.1', 4);
    writeFlat('15.6', '-8.0', 5);

    const sets = flatGroup().settingsGroups;
    expect(sets.map(s => [s.cameraAngleDeg, s.fileCount])).toEqual([[15.6, 3], [356.4, 2]]);
    expect(new Set(sets.map(s => s.key)).size).toBe(2);
    for (const s of sets) expect(s.key.endsWith(`|${s.cameraAngleDeg}deg`)).toBe(true);
  });

  it('keeps angles either side of 0° together', () => {
    writeFlat('359.5', '-8.0', 1);
    writeFlat('0.5', '-8.0', 2);
    const sets = flatGroup().settingsGroups;
    expect(sets).toHaveLength(1);
    expect(sets[0].fileCount).toBe(2);
  });

  it('names a bundle by its angle only when the same settings were shot at another angle too', () => {
    writeFlat('3', '-8.0', 1);
    const group = flatGroup();
    expect(calibrationBundleName(group, group.settingsGroups[0])).toBe('Flats_0.17s_Bin1_gain100_-8C');

    writeFlat('90', '-8.0', 2);
    const split = flatGroup();
    expect(split.settingsGroups.map(s => calibrationBundleName(split, s))).toEqual([
      'Flats_0.17s_Bin1_gain100_-8C_3deg',
      'Flats_0.17s_Bin1_gain100_-8C_90deg',
    ]);
  });

  it('leaves darks whole whatever angle their name carries', () => {
    fs.mkdirSync(darkDir(), { recursive: true });
    fs.writeFileSync(path.join(darkDir(), 'Dark_60.0s_Bin1_None_gain100_20261202-062201_16.0deg_-8.0C_0001.fit'), 'x');
    fs.writeFileSync(path.join(darkDir(), 'Dark_60.0s_Bin1_None_gain100_20261202-062301_356.4deg_-8.0C_0002.fit'), 'x');
    const dark = listCalibrationLibrary().find(g => g.type === 'dark')!;
    expect(dark.settingsGroups).toHaveLength(1);
    expect(dark.settingsGroups[0].cameraAngleDeg).toBeNull();
    expect(dark.settingsGroups[0].key).not.toMatch(/deg$/);
  });
});

describe('a flat attached under its key from before the split', () => {
  it('still finds its frames: one angle alone is that bundle', () => {
    writeFlat('356.4', '-8.0', 1);
    writeFlat('356.4', '-8.0', 2);
    const [set] = flatGroup().settingsGroups;
    expect(set.legacyKey).toBe('x|x|0.17|1|100|-8');
    const found = findCalibrationBundle(null, 'Plan/Flat', 'x|x|0.17|1|100|-8')!;
    expect(found.set.key).toBe(set.key);
    expect(found.set.fileCount).toBe(2);
  });

  it('puts the angles back together when the old bundle held several', () => {
    writeFlat('3', '-8.0', 1);
    writeFlat('3', '-8.0', 2);
    writeFlat('90', '-8.0', 3);
    const sets = flatGroup().settingsGroups;
    expect(sets.map(s => s.legacyKey)).toEqual(['x|x|0.17|1|100|-8', 'x|x|0.17|1|100|-8']);
    const found = findCalibrationBundle(null, 'Plan/Flat', 'x|x|0.17|1|100|-8')!;
    expect(found.set.fileCount).toBe(3);
    expect(found.set.cameraAngleDeg).toBeNull();
    expect(found.set.files.map(f => f.info?.cameraAngleDeg).sort()).toEqual([3, 3, 90]);
  });

  it('a flat with no angle keeps its key, and has no old one', () => {
    fs.mkdirSync(flatDir(), { recursive: true });
    fs.writeFileSync(path.join(flatDir(), 'Flat_170.0ms_Bin1_gain100_20261202-062201_-8.0C_0001.fit'), 'x');
    const [set] = flatGroup().settingsGroups;
    expect(set.key).toBe('x|x|0.17|1|100|-8');
    expect(set.legacyKey).toBeUndefined();
    expect(set.cameraAngleDeg).toBeNull();
  });
});
