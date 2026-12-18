import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(root, { recursive: true });
  process.env.DATA_DIR = _fs.mkdtempSync(_path.join(root, 'nebulis-stack-plan-'));
});

import fs from 'fs';
import path from 'path';
import { setFrameReview } from '../../../server/lib/frameAnalysis/service';
import { recordLibraryFile } from '../../../server/lib/library/libraryFiles';
import { stmts } from '../../../server/lib/library/objects';
import { buildStackingPlan } from '../../../server/lib/library/stackingExport';
import { LIBRARY_DIR } from '../../../server/lib/paths';
import { planStacks } from '../../../server/lib/stacking/stackPlan';
import { updateSettingsData } from '../../../server/lib/telescopes';
import { writeFits16 } from './syntheticSky';

interface Light { filter?: string; exposure?: number; gain?: number; bin?: number; camera?: string; size?: [number, number]; extra?: Record<string, string | number>; name?: string }

let serial = 0;
function addLight(objectId: string, night: string, l: Light = {}): string {
  const { filter = 'H', exposure = 10, gain = 200, bin = 1, camera = 'ZWO ASI585MC', size = [8, 8], extra = {} } = l;
  const name = l.name ?? `Light_${objectId}_${exposure}.0s_Bin${bin}_${filter}_gain${gain}_${night.replaceAll('-', '')}-22${String(serial % 60).padStart(2, '0')}00_-10.0C_${String(++serial).padStart(4, '0')}.fit`;
  const dir = path.join(LIBRARY_DIR, objectId);
  fs.mkdirSync(dir, { recursive: true });
  writeFits16(path.join(dir, name), size[0], size[1], new Uint16Array(size[0] * size[1]), {
    EXPTIME: exposure, GAIN: gain, XBINNING: bin, 'CCD-TEMP': -10, FILTER: filter, IMAGETYP: 'Light', INSTRUME: camera, TELESCOP: 'Askar', FOCALLEN: 600, ...extra,
  });
  recordLibraryFile({ objectId, folderName: objectId, fileName: name, role: 'sub', captureDate: night, captureTime: '223000' });
  return `${objectId}/${name}`;
}

function addCal(folder: string, name: string): string {
  const dir = path.join(LIBRARY_DIR, '_archive', '_unscoped', folder);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  writeFits16(file, 8, 8, new Uint16Array(64), { INSTRUME: 'ZWO ASI585MC' });
  return file;
}

const object = (id: string): void => {
  stmts.upsertObject.run(id, id, 0, new Date().toISOString(), 0, null, id, id, null, null, null, null, null, null, null);
};
const A = '2026-09-05', B = '2026-09-07';
const times = (n: number, add: () => string): string[] => Array.from({ length: n }, add);

beforeAll(() => {
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  updateSettingsData({ groupObservingNights: true });
  for (const id of ['NGC1', 'NGC2', 'NGC3', 'NGC4', 'NGC5', 'NGC6', 'Moon']) object(id);
});

describe('planStacks', () => {
  it('puts two nights of one filter in one stack, each with its own darks', async () => {
    const first = times(3, () => addLight('NGC1', A, { gain: 100 })), second = times(2, () => addLight('NGC1', B, { gain: 100, extra: { 'CCD-TEMP': 10 } }));
    const cold = addCal('Darks', 'Dark_10.0s_Bin1_gain100_20260801-100001_-10.0C_0001.fit');
    const warm = addCal('Darks', 'Dark_10.0s_Bin1_gain100_20260801-110001_10.0C_0001.fit');
    const { stacks } = await planStacks('NGC1', [B, A]);
    expect(stacks).toHaveLength(1);
    const [s] = stacks;
    expect(s).toMatchObject({ filter: 'H', gain: 100, binning: 1, panel: null, nights: [A, B], totalFrames: 5, exposureSec: 50, exposures: [{ seconds: 10, frames: 5 }] });
    const darksOf = (rel: string): string[] => s.calibrations[s.frames.find(f => f.relPath === rel)!.calibration].darks;
    for (const rel of first) expect(darksOf(rel)).toEqual([cold]);
    for (const rel of second) expect(darksOf(rel)).toEqual([warm]);
    expect(s.calibration).toEqual({ dark: 'matched', flat: 'missing', bias: 'notNeeded' });
  });

  it('keeps filters, gains, binnings and telescopes apart', async () => {
    const base = addLight('NGC2', A);
    const apart = [addLight('NGC2', A, { filter: 'O' }), addLight('NGC2', A, { gain: 0 }), addLight('NGC2', A, { bin: 2 }), addLight('NGC2', A, { camera: 'ZWO ASI2600MM', size: [16, 8] })];
    const { stacks } = await planStacks('NGC2', [A]);
    expect(stacks.map(s => s.frames.map(f => f.relPath)).sort()).toEqual([base, ...apart].map(f => [f]).sort());
    expect(new Set(stacks.map(s => s.id)).size).toBe(5);
    expect(new Set(stacks.map(s => s.rigLabel)).size).toBe(2);
  });

  it('puts 10 s and 30 s frames of one filter together', async () => {
    times(3, () => addLight('NGC3', A));
    times(2, () => addLight('NGC3', A, { exposure: 30 }));
    const { stacks } = await planStacks('NGC3', [A]);
    expect(stacks).toHaveLength(1);
    expect(stacks[0]).toMatchObject({ totalFrames: 5, exposureSec: 90, exposures: [{ seconds: 10, frames: 3 }, { seconds: 30, frames: 2 }] });
    // Darks of 10 s, gain 200 do not exist, and neither do those of 30 s.
    expect(stacks[0].calibration.dark).toBe('missing');
    expect(stacks[0].frames.every(f => f.calibration === -1)).toBe(true);
  });

  it('says partial when only some of the frames have a match', async () => {
    addLight('NGC4', A, { gain: 100 });
    addLight('NGC4', A, { gain: 100, exposure: 60 });
    const { stacks } = await planStacks('NGC4', [A]);
    expect(stacks[0].calibration.dark).toBe('partial');
  });

  it('makes one stack per mosaic panel', async () => {
    const name = (panel: string, n: number): string => `Light_NGC5 ${panel}_30.0s_LP_20260905-22000${n}.fit`;
    for (const [i, p] of ['r1c2', 'r1c1', 'r1c1'].entries()) addLight('NGC5', A, { name: name(p, i) });
    const { stacks } = await planStacks('NGC5', [A]);
    expect(stacks.map(s => [s.panel, s.totalFrames])).toEqual([['1-1', 2], ['1-2', 1]]);
  });

  it('leaves rejected frames out and keeps unmeasured ones, the way the export does', async () => {
    const files = times(4, () => addLight('NGC6', A));
    setFrameReview(files[1], 'reject');
    const { stacks, unmeasured } = await planStacks('NGC6', [A]);
    const planned = stacks.flatMap(s => s.frames);
    expect(planned.map(f => f.relPath).sort()).toEqual(files.filter((_, i) => i !== 1).sort());
    expect(unmeasured).toBe(4);
    expect(stacks[0]).toMatchObject({ totalFrames: 3, shotFrames: 4 });
    const { lights } = await buildStackingPlan('NGC6', [A]);
    expect(planned.map(f => f.path).sort()).toEqual(lights.filter(l => l.kept).map(l => l.abs).sort());
  });

  it('asks for no calibration for lights already calibrated', async () => {
    addLight('NGC6', B, { gain: 100, extra: { CALSTAT: 'BDF' } });
    const { stacks } = await planStacks('NGC6', [B]);
    expect(stacks[0].calibration).toEqual({ dark: 'notNeeded', flat: 'notNeeded', bias: 'notNeeded' });
    expect(stacks[0].frames[0].calibration).toBe(-1);
  });

  it('has no stacks for the Moon', async () => {
    addLight('Moon', A);
    expect((await planStacks('Moon', [A])).stacks).toEqual([]);
  });
});
