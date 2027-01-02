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
import { saveCaptureInfo } from '../../../server/lib/library/captureInfo';
import { recordLibraryFile } from '../../../server/lib/library/libraryFiles';
import { setObjectLayout } from '../../../server/lib/library/libraryLayout';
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
  for (const id of ['NGC1', 'NGC2', 'NGC3', 'NGC4', 'NGC5', 'NGC6', 'NGC7', 'Moon']) object(id);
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

  it('combines gains into one stack when asked', async () => {
    times(3, () => addLight('NGC7', A, { gain: 100 }));
    times(3, () => addLight('NGC7', B, { gain: 200 }));
    const apart = (await planStacks('NGC7', [A, B])).stacks;
    expect(apart.map(s => s.gains).sort()).toEqual([[100], [200]]);
    expect(apart.every(s => !s.combineGains)).toBe(true);

    const { stacks } = await planStacks('NGC7', [A, B], { combineGains: true });
    expect(stacks).toHaveLength(1);
    expect(stacks[0]).toMatchObject({ gain: null, gains: [100, 200], combineGains: true, totalFrames: 6, nights: [A, B] });
    expect(stacks[0].id).not.toBe(apart[0].id);
    expect(stacks[0].id).not.toBe(apart[1].id);
    expect(stacks[0].frames.map(f => f.gain)).toEqual([100, 100, 100, 200, 200, 200]);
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

  it('makes one stack per panel of a DWARF mosaic, joining nights by where the panels point', async () => {
    const id = 'IC1805_mosaic';
    object(id);
    let shot = 0;
    const session = (night: string, decs: [number, number], frames: [number, number]): void => {
      const parent = `DWARF_RAW_TELE_MOSAIC_IC 1805_EXP_10_GAIN_200_${night}-20-40-32-316`;
      for (const n of [1, 2]) {
        const folder = `${parent}/DWARF_RAW_TELE_IC 1805(${n})_EXP_10_GAIN_200_${night}-20-40-32-3${n}7`;
        saveCaptureInfo({
          objectId: id, sessionFolder: folder, sessionDate: night, exposureSec: 10, gain: 200, filter: 'HO', binning: null, framesStacked: frames[n - 1], framesTaken: frames[n - 1],
          framesPlanned: null, minTempC: null, maxTempC: null, raHours: 2.5458, decDeg: decs[n - 1], target: null, sourceRelPath: null,
        });
        fs.mkdirSync(path.join(LIBRARY_DIR, id, folder), { recursive: true });
        for (let i = 0; i < frames[n - 1]; i++) {
          const name = `IC 1805(${n})_10s200_HO_${night.replaceAll('-', '')}-${200000000 + shot++}_19C.fits`;
          // Every panel's header gives the center of the whole mosaic.
          writeFits16(path.join(LIBRARY_DIR, id, folder, name), 8, 8, new Uint16Array(64), { EXPTIME: 10, GAIN: 200, FILTER: 'HO', RA: 38.18642, DEC: 61.45142, INSTRUME: 'DWARF 3' });
          recordLibraryFile({ objectId: id, folderName: id, sessionFolder: folder, fileName: name, role: 'sub', captureDate: night, captureTime: '230000', sessionDateOverride: night });
        }
      }
    };
    setObjectLayout(id, 'nested');
    session(A, [61.752, 61.152], [3, 2]);
    // Two nights later the telescope numbered the same two places the other way around.
    session(B, [61.152, 61.752], [1, 4]);
    expect((await planStacks(id, [A])).stacks.map(s => [s.panel, s.totalFrames])).toEqual([['1', 3], ['2', 2]]);
    const { stacks } = await planStacks(id, [A, B]);
    expect(stacks.map(s => [s.panel, s.totalFrames, s.nights])).toEqual([['1', 7, [A, B]], ['2', 3, [A, B]]]);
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
