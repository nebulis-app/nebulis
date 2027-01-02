import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-stacking-rigs-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { stmts } from '../../server/lib/library/objects';
import { recordLibraryFile } from '../../server/lib/library/libraryFiles';
import { createProfile, updateSettingsData } from '../../server/lib/telescopes';
import { addOpticalConfig } from '../../server/lib/telescopeOpticalConfigs';
import { assignRigSets, buildExportEntries, buildStackingPlan, rigFolderByPath, rigFolderByPathWithVariants, type LightTrain, type StackingPlan } from '../../server/lib/library/stackingExport';
import { ASIAIR_FRAMES, writeAsiairFits } from './helpers/asiairFixtures';

/**
 * One stacking export set per rig or optical train (#27).
 *
 * NGC6888 is shot on an ASIAIR through one telescope, natively one night and
 * through a reducer another: the object page tells the nights apart by the
 * telescope's optical configurations, and so does the export. M31 is shot the
 * same night by two telescopes side by side with no telescope recorded in
 * Nebulis, so only their TELESCOP headers tell them apart. NGC891 has a single
 * rig and must export exactly as before.
 */

const NATIVE_NIGHT = '2026-09-12';
const REDUCER_NIGHT = '2026-09-14';
const M31_NIGHT = '2026-10-02';
const SINGLE_NIGHT = '2026-09-24';
const M16_NIGHT = '2026-10-03';
const CAL = () => path.join(LIBRARY_DIR, '_archive', '_unscoped');

let elendil: string;

/** An NGC6888 ASIAIR light of `night` with the given FOCALLEN, imported for Elendil. */
function addNgc6888Light(night: string, seq: number, focal: number) {
  const name = `Light_NGC 6888_180.0s_Bin1_H_gain200_${night.replaceAll('-', '')}-22${seq}000_3deg_-8.0C_000${seq}`;
  writeAsiairFits(path.join(LIBRARY_DIR, 'NGC6888'), 'lightH', { name, set: { FOCALLEN: String(focal) } });
  recordLibraryFile({
    objectId: 'NGC6888', folderName: 'NGC6888', fileName: `${name}.fit`, role: 'sub',
    captureDate: night, captureTime: `22${seq}000`, telescopeId: elendil,
  });
}

/** ASIAIR H flats at `exposure` (one bundle each), shot through `focal`. */
function addFlats(exposure: string, date: string, focal: number) {
  for (const seq of [1, 2]) {
    const name = `Flat_${exposure}_Bin1_H_gain100_${date}-060${seq}00_3deg_-8.0C_000${seq}`;
    writeAsiairFits(path.join(CAL(), 'Flats'), 'flat', { name, set: { FILTER: "'H'", FOCALLEN: String(focal), ROTATOR: '3' } });
  }
}

const card = (k: string, v: string) => `${k.padEnd(8)}= ${v.padStart(20)}`.padEnd(80);
const str = (k: string, v: string) => `${k.padEnd(8)}= '${v}'`.padEnd(80);

/** A header-only FITS frame from a capture app that writes the telescope in TELESCOP (not an ASIAIR). */
function fitsFile(cards: string[], camera = 'ZWO ASI585MC'): Buffer {
  let header = [card('SIMPLE', 'T'), card('BITPIX', '16'), card('NAXIS', '2'), card('NAXIS1', '3840'), card('NAXIS2', '2160'),
    card('XPIXSZ', '2.9'), str('INSTRUME', camera), ...cards, 'END'.padEnd(80)].join('');
  header = header.padEnd(Math.ceil(header.length / 2880) * 2880);
  return Buffer.concat([Buffer.from(header, 'ascii'), Buffer.alloc(2880)]);
}

function addM31Light(telescope: string, seq: number, objectId = 'M31') {
  const name = `Light_M31_300.0s_Bin1_L_gain100_20261002-22${seq}000_-10.0C_000${seq}.fit`;
  fs.mkdirSync(path.join(LIBRARY_DIR, objectId), { recursive: true });
  fs.writeFileSync(path.join(LIBRARY_DIR, objectId, name), fitsFile([
    str('TELESCOP', telescope), card('EXPTIME', '300'), card('GAIN', '100'), card('XBINNING', '1'), card('CCD-TEMP', '-10'),
    str('FILTER', 'L'), str('IMAGETYP', 'Light'),
  ]));
  recordLibraryFile({ objectId, folderName: objectId, fileName: name, role: 'sub', captureDate: M31_NIGHT, captureTime: `22${seq}000` });
}

/** An M16 light whose capture software wrote the camera as `camera`. */
function addM16Light(camera: string, seq: number) {
  const name = `Light_M16_300.0s_Bin1_L_gain100_20261003-22${seq}000_-10.0C_000${seq}.fit`;
  fs.mkdirSync(path.join(LIBRARY_DIR, 'M16'), { recursive: true });
  fs.writeFileSync(path.join(LIBRARY_DIR, 'M16', name), fitsFile([
    str('TELESCOP', 'SPA-2'), card('EXPTIME', '300'), card('GAIN', '100'), card('XBINNING', '1'), card('CCD-TEMP', '-10'),
    str('FILTER', 'L'), str('IMAGETYP', 'Light'),
  ], camera));
  recordLibraryFile({ objectId: 'M16', folderName: 'M16', fileName: name, role: 'sub', captureDate: M16_NIGHT, captureTime: `22${seq}000` });
}

beforeAll(() => {
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  updateSettingsData({ groupObservingNights: true });
  const object = (id: string) => stmts.upsertObject.run(id, id, 0, new Date().toISOString(), 0, null, id, id, null, null, null, null, null, null, null);

  elendil = createProfile({ name: 'Elendil', kind: 'asiair' } as never).id;
  addOpticalConfig(elendil, { name: 'Native', focalLengthMm: 609, sensorWidthMm: 11.1, sensorHeightMm: 6.3, pixelSizeUm: 2.9 });
  addOpticalConfig(elendil, { name: 'Reducer 0.75x', focalLengthMm: 456, sensorWidthMm: 11.1, sensorHeightMm: 6.3, pixelSizeUm: 2.9 });

  object('NGC6888');
  stmts.addSessionStamped.run('NGC6888', NATIVE_NIGHT, elendil);
  stmts.addSessionStamped.run('NGC6888', REDUCER_NIGHT, elendil);
  // An ASIAIR writes 610 or 611 mm for the 609 mm native train: still Native.
  addNgc6888Light(NATIVE_NIGHT, 1, 610);
  addNgc6888Light(NATIVE_NIGHT, 2, 611);
  addNgc6888Light(REDUCER_NIGHT, 1, 457);
  addNgc6888Light(REDUCER_NIGHT, 2, 457);

  // Flats for each train; the darks and bias come from the camera alone, so both trains use them.
  addFlats('80.0ms', '20260913', 609);
  addFlats('50.0ms', '20260915', 456);
  writeAsiairFits(path.join(CAL(), 'Darks'), 'dark', {
    name: ASIAIR_FRAMES.dark.replace('120.0s', '180.0s').replace('gain100', 'gain200'),
    set: { EXPTIME: '180.', GAIN: '200' },
  });
  writeAsiairFits(path.join(CAL(), 'Bias'), 'bias', { name: ASIAIR_FRAMES.bias.replace('gain100', 'gain200'), set: { GAIN: '200' } });

  object('M31');
  addM31Light('Askar 91F', 1);
  addM31Light('Askar 91F', 2);
  addM31Light('RedCat 51', 3);
  // A mosaic variant of M31: one panel through a rig the base object has, one through a rig only the mosaic used.
  object('M31_mosaic');
  addM31Light('Askar 91F', 4, 'M31_mosaic');
  addM31Light('Esprit 100', 5, 'M31_mosaic');
  fs.mkdirSync(path.join(CAL(), 'Flats'), { recursive: true });
  fs.writeFileSync(path.join(CAL(), 'Flats', 'Flat_1.0s_Bin1_L_gain100_20261003-060000_-10.0C_0001.fit'), fitsFile([
    str('TELESCOP', 'Askar 91F'), card('EXPTIME', '1'), card('GAIN', '100'), card('XBINNING', '1'), str('FILTER', 'L'), str('IMAGETYP', 'Flat'),
  ]));

  object('M16');
  addM16Light('FLI', 1);
  addM16Light('FLI PL16803', 2);
  writeAsiairFits(path.join(CAL(), 'Bias'), 'bias', {
    name: ASIAIR_FRAMES.bias, set: { INSTRUME: "'FLI PL16803'", NAXIS1: '3840', NAXIS2: '2160', XPIXSZ: '2.9', XBINNING: '1' },
  });

  object('NGC891');
  for (const seq of [1, 2]) {
    const name = `Light_NGC 891_150.0s_Bin1_None_gain100_20260924-22${seq}000_6deg_-8.0C_000${seq}`;
    writeAsiairFits(path.join(LIBRARY_DIR, 'NGC891'), 'lightNone', { name });
    recordLibraryFile({ objectId: 'NGC891', folderName: 'NGC891', fileName: `${name}.fit`, role: 'sub', captureDate: SINGLE_NIGHT, captureTime: `22${seq}000` });
  }
});

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

describe('an object shot through two optical trains of one telescope', () => {
  it('plans one set per train, from the nights\' optical configurations', async () => {
    const { plan } = await buildStackingPlan('NGC6888', [NATIVE_NIGHT, REDUCER_NIGHT]);
    expect(plan.rigs?.map(r => [r.label, r.folder, r.source, r.opticalConfig, r.nights])).toEqual([
      ['Elendil (Native)', 'RIG_Elendil-Native', 'session', 'Native', [NATIVE_NIGHT]],
      ['Elendil (Reducer 0.75x)', 'RIG_Elendil-Reducer-0-75x', 'session', 'Reducer 0.75x', [REDUCER_NIGHT]],
    ]);
    const [native, reducer] = plan.rigs!;
    expect(native.totals).toMatchObject({ lights: 2, errors: 0 });
    expect(reducer.totals).toMatchObject({ lights: 2, errors: 0 });

    // Each set's lights get the flats of their own train, and the camera's darks and bias.
    const groupOf = (rig: string) => plan.groups.filter(g => g.rig === rig);
    expect(groupOf(native.id)).toHaveLength(1);
    expect(groupOf(reducer.id)).toHaveLength(1);
    const [n] = groupOf(native.id);
    const [r] = groupOf(reducer.id);
    expect(n.flat?.exposureSec).toBeCloseTo(0.08);
    expect(r.flat?.exposureSec).toBeCloseTo(0.05);
    expect(n.dark?.name).toBe(r.dark?.name);
    expect(n.bias?.name).toBe(r.bias?.name);
    // The ZIP carries the shared dark and bias once per set.
    expect(plan.totals.calibrationFrames).toBe(native.totals.calibrationFrames + reducer.totals.calibrationFrames);
  });

  it('names the lights from the template in the copies, and leaves calibration names alone', async () => {
    const data = await buildStackingPlan('NGC6888', [NATIVE_NIGHT]);
    const names = buildExportEntries(data, 'wbpp', 'out', { nameTemplate: '{object}_{night}_{filter}_{exposure}_{gain}_{n}' }).map(e => e.name);
    expect(names.filter(n => n.includes('/Lights/')).map(n => n.split('/').pop())).toEqual([
      `NGC6888_${NATIVE_NIGHT}_H_180s_gain200_0001.fit`,
      `NGC6888_${NATIVE_NIGHT}_H_180s_gain200_0002.fit`,
    ]);
    expect(names.filter(n => n.includes('/Flats/')).every(n => n.includes('_80.0ms_'))).toBe(true);
    // No template: the files keep their own names.
    const plain = buildExportEntries(data, 'siril', 'out', { nameTemplate: null }).map(e => e.name).filter(n => n.includes('/lights/'));
    expect(plain.every(n => n.split('/').pop()!.startsWith('Light_NGC 6888_'))).toBe(true);
  });

  it('exports each set in its own folder, with its own calibration, manifest and README', async () => {
    const data = await buildStackingPlan('NGC6888', [NATIVE_NIGHT, REDUCER_NIGHT]);
    const entries = buildExportEntries(data, 'wbpp', 'out');
    const names = entries.map(e => e.name);
    const inSet = (folder: string) => names.filter(n => n.startsWith(`out/${folder}/`)).map(n => n.slice(`out/${folder}/`.length)).sort();

    const native = inSet('RIG_Elendil-Native');
    expect(native.filter(n => n.startsWith('Lights/'))).toEqual([
      `Lights/NIGHT_${NATIVE_NIGHT}/FILTER_H/Light_NGC 6888_180.0s_Bin1_H_gain200_20260912-221000_3deg_-8.0C_0001.fit`,
      `Lights/NIGHT_${NATIVE_NIGHT}/FILTER_H/Light_NGC 6888_180.0s_Bin1_H_gain200_20260912-222000_3deg_-8.0C_0002.fit`,
    ]);
    expect(native.filter(n => n.startsWith('Flats/')).every(n => n.includes('_80.0ms_'))).toBe(true);
    expect(native.filter(n => n.startsWith('Flats/'))).toHaveLength(2);

    const reducer = inSet('RIG_Elendil-Reducer-0-75x');
    expect(reducer.filter(n => n.startsWith('Lights/'))).toHaveLength(2);
    expect(reducer.filter(n => n.startsWith('Lights/')).every(n => n.includes(`NIGHT_${REDUCER_NIGHT}/`))).toBe(true);
    expect(reducer.filter(n => n.startsWith('Flats/')).every(n => n.includes('_50.0ms_'))).toBe(true);
    expect(reducer.filter(n => n.startsWith('Flats/'))).toHaveLength(2);

    for (const set of [native, reducer]) {
      expect(set.filter(n => n.startsWith('Darks/'))).toHaveLength(1);
      expect(set.filter(n => n.startsWith('Bias/'))).toHaveLength(1);
      expect(set).toContain('manifest.json');
      expect(set).toContain('README.txt');
    }
    // Nothing else at the root than the sets, the whole plan and a README saying which is which.
    expect(names.filter(n => !/^out\/RIG_/.test(n)).sort()).toEqual(['out/README.txt', 'out/manifest.json']);

    const content = (name: string) => entries.find(e => e.name === name)?.content ?? '';
    const setPlan = JSON.parse(content('out/RIG_Elendil-Native/manifest.json')) as StackingPlan;
    expect(setPlan.nights).toEqual([NATIVE_NIGHT]);
    expect(setPlan.rig?.label).toBe('Elendil (Native)');
    expect(setPlan.rigs).toBeUndefined();
    expect(setPlan.groups.map(g => g.night)).toEqual([NATIVE_NIGHT]);
    expect(setPlan.totals.lights).toBe(2);
    expect(content('out/RIG_Elendil-Native/README.txt')).toContain('Rig: Elendil (Native)');
    // One night per set here: no NIGHT grouping keyword to add.
    expect(content('out/RIG_Elendil-Native/README.txt')).not.toContain('Add NIGHT');

    const rootReadme = content('out/README.txt');
    expect(rootReadme).toContain('RIG_Elendil-Native/  Elendil (Native)');
    expect(rootReadme).toContain('RIG_Elendil-Reducer-0-75x/  Elendil (Reducer 0.75x)');
    expect((JSON.parse(content('out/manifest.json')) as StackingPlan).rigs).toHaveLength(2);
  });

  it('tells the file-by-file download (PixInsight) which set folder each light goes to', async () => {
    const byPath = rigFolderByPath(await buildStackingPlan('NGC6888', [NATIVE_NIGHT, REDUCER_NIGHT]));
    const folders = [...byPath!.entries()].map(([p, folder]) => [p.includes(NATIVE_NIGHT.replaceAll('-', '')) ? 'native' : 'reducer', folder]);
    expect(folders.sort()).toEqual([
      ['native', 'RIG_Elendil-Native'], ['native', 'RIG_Elendil-Native'],
      ['reducer', 'RIG_Elendil-Reducer-0-75x'], ['reducer', 'RIG_Elendil-Reducer-0-75x'],
    ]);
    expect([...byPath!.keys()].every(p => p.startsWith('NGC6888/'))).toBe(true);
  });

  it('gives Siril one folder per night and filter inside each set', async () => {
    const data = await buildStackingPlan('NGC6888', [NATIVE_NIGHT, REDUCER_NIGHT]);
    const folders = [...new Set(buildExportEntries(data, 'siril', 'out').map(e => e.name.split('/'))
      .filter(p => p.length === 5).map(p => p.slice(1, 4).join('/')))].sort();
    expect(folders).toEqual([
      `RIG_Elendil-Native/${NATIVE_NIGHT}_H/biases`, `RIG_Elendil-Native/${NATIVE_NIGHT}_H/darks`,
      `RIG_Elendil-Native/${NATIVE_NIGHT}_H/flats`, `RIG_Elendil-Native/${NATIVE_NIGHT}_H/lights`,
      `RIG_Elendil-Reducer-0-75x/${REDUCER_NIGHT}_H/biases`, `RIG_Elendil-Reducer-0-75x/${REDUCER_NIGHT}_H/darks`,
      `RIG_Elendil-Reducer-0-75x/${REDUCER_NIGHT}_H/flats`, `RIG_Elendil-Reducer-0-75x/${REDUCER_NIGHT}_H/lights`,
    ]);
  });
});

describe('two telescopes on one night, known only from the headers', () => {
  it('splits the night into one set per telescope, each matched on its own', async () => {
    const data = await buildStackingPlan('M31', [M31_NIGHT]);
    const { plan } = data;
    expect(plan.rigs?.map(r => [r.label, r.folder, r.source])).toEqual([
      ['Askar 91F', 'RIG_Askar-91F', 'header'],
      ['RedCat 51', 'RIG_RedCat-51', 'header'],
    ]);
    // Same camera, filter, exposure and night: without the rig they would be one group.
    expect(plan.groups.map(g => [plan.rigs!.find(r => r.id === g.rig)?.label, g.frames, g.telescope])).toEqual([
      ['Askar 91F', 2, 'Askar 91F'],
      ['RedCat 51', 1, 'RedCat 51'],
    ]);
    const [askar, redcat] = plan.groups;
    expect(askar.flat?.filter).toBe('L');
    expect(redcat.flat).toBeNull();
    expect(redcat.issues).toContainEqual({
      code: 'no_flat', severity: 'error', params: { filter: 'L' },
      nearest: { bundle: 'Flats_1s_Bin1_gain100_-10C', differs: [{ field: 'telescope', light: 'RedCat 51', set: 'Askar 91F' }] },
    });

    const names = buildExportEntries(data, 'wbpp', 'out').map(e => e.name);
    expect(names.filter(n => n.includes('/Lights/')).sort()).toEqual([
      `out/RIG_Askar-91F/Lights/NIGHT_${M31_NIGHT}/FILTER_L/Light_M31_300.0s_Bin1_L_gain100_20261002-221000_-10.0C_0001.fit`,
      `out/RIG_Askar-91F/Lights/NIGHT_${M31_NIGHT}/FILTER_L/Light_M31_300.0s_Bin1_L_gain100_20261002-222000_-10.0C_0002.fit`,
      `out/RIG_RedCat-51/Lights/NIGHT_${M31_NIGHT}/FILTER_L/Light_M31_300.0s_Bin1_L_gain100_20261002-223000_-10.0C_0003.fit`,
    ]);
    expect(names.filter(n => n.includes('/Flats/')).every(n => n.startsWith('out/RIG_Askar-91F/'))).toBe(true);
  });
});

describe('a pick with the object\'s variants (the PixInsight connector)', () => {
  it('puts a variant\'s lights in the base plan\'s rig folder, and a rig only the variant used in its own', async () => {
    const base = await buildStackingPlan('M31', [M31_NIGHT]);
    const byPath = await rigFolderByPathWithVariants(base, 'M31', ['M31', 'M31_mosaic'], [M31_NIGHT]);
    const rows = [...byPath!.entries()].map(([p, folder]) => [p.split('/')[0], p.match(/_(000\d)\.fit$/)![1], folder]).sort();
    expect(rows).toEqual([
      ['M31', '0001', 'RIG_Askar-91F'], ['M31', '0002', 'RIG_Askar-91F'], ['M31', '0003', 'RIG_RedCat-51'],
      ['M31_mosaic', '0004', 'RIG_Askar-91F'], ['M31_mosaic', '0005', 'RIG_Esprit-100'],
    ]);
    // The base plan's folders, where its calibrations go, are unchanged.
    expect(base.plan.rigs?.map(r => r.folder)).toEqual(['RIG_Askar-91F', 'RIG_RedCat-51']);
  });

  it('answers as before with no variant in the pick', async () => {
    const base = await buildStackingPlan('M31', [M31_NIGHT]);
    expect(await rigFolderByPathWithVariants(base, 'M31', ['M31'], [M31_NIGHT])).toEqual(rigFolderByPath(base));
  });
});

describe('a single rig', () => {
  it('gives the file-by-file download no set folder', async () => {
    expect(rigFolderByPath(await buildStackingPlan('NGC891', [SINGLE_NIGHT]))).toBeNull();
  });

  it('exports exactly as before: no set, no RIG_ folder, the same manifest and README', async () => {
    // One night of NGC6888: one train only, so the export is the one Nebulis made before sets existed.
    const data = await buildStackingPlan('NGC6888', [NATIVE_NIGHT]);
    expect(data.plan.rigs).toBeUndefined();
    expect(data.plan.groups.every(g => g.rig === undefined)).toBe(true);
    expect(Object.keys(data.plan)).toEqual(['objectId', 'nights', 'includeNotKept', 'precalibrated', 'groups', 'unmeasuredByNight', 'totals']);

    const entries = buildExportEntries(data, 'wbpp', 'out');
    expect(entries.map(e => [e.name, e.abs ? path.relative(LIBRARY_DIR, e.abs) : null])).toEqual([
      [`out/Lights/NIGHT_${NATIVE_NIGHT}/FILTER_H/Light_NGC 6888_180.0s_Bin1_H_gain200_20260912-221000_3deg_-8.0C_0001.fit`,
        'NGC6888/Light_NGC 6888_180.0s_Bin1_H_gain200_20260912-221000_3deg_-8.0C_0001.fit'],
      [`out/Lights/NIGHT_${NATIVE_NIGHT}/FILTER_H/Light_NGC 6888_180.0s_Bin1_H_gain200_20260912-222000_3deg_-8.0C_0002.fit`,
        'NGC6888/Light_NGC 6888_180.0s_Bin1_H_gain200_20260912-222000_3deg_-8.0C_0002.fit'],
      ['out/Darks/Darks_180s_Bin1_gain200_-8C/Dark_180.0s_Bin1_Dark_gain200_20260814-213622_2deg_-8.0C_0009.fit',
        '_archive/_unscoped/Darks/Dark_180.0s_Bin1_Dark_gain200_20260814-213622_2deg_-8.0C_0009.fit'],
      ['out/Bias/Bias_5s_Bin1_gain200_-8C/Bias_5.0s_Bin1_Dark_gain200_20260815-193320_2deg_-8.0C_0010.fit',
        '_archive/_unscoped/Bias/Bias_5.0s_Bin1_Dark_gain200_20260815-193320_2deg_-8.0C_0010.fit'],
      [`out/Flats/NIGHT_${NATIVE_NIGHT}/FILTER_H/Flat_80.0ms_Bin1_H_gain100_20260913-060100_3deg_-8.0C_0001.fit`,
        '_archive/_unscoped/Flats/Flat_80.0ms_Bin1_H_gain100_20260913-060100_3deg_-8.0C_0001.fit'],
      [`out/Flats/NIGHT_${NATIVE_NIGHT}/FILTER_H/Flat_80.0ms_Bin1_H_gain100_20260913-060200_3deg_-8.0C_0002.fit`,
        '_archive/_unscoped/Flats/Flat_80.0ms_Bin1_H_gain100_20260913-060200_3deg_-8.0C_0002.fit'],
      ['out/manifest.json', null],
      ['out/README.txt', null],
    ]);
    expect(entries.find(e => e.name === 'out/manifest.json')?.content).toBe(`${JSON.stringify(data.plan, null, 2)}\n`);
    expect(data.plan.groups.map(g => g.id)).toEqual([`${NATIVE_NIGHT}|H|180|200|1|ZWO ASI585MC Air|o15|3deg`]);
    expect(entries.find(e => e.name === 'out/README.txt')?.content).toBe([
      'NGC6888 — stacking export (PixInsight WBPP)',
      `Nights: ${NATIVE_NIGHT}`,
      'Lights: 2',
      '',
      `${NATIVE_NIGHT} · H · 180s · gain 200 · bin 1 · -8°C · 3° · ZWO ASI585MC Air — 2 lights`,
      '  dark      Darks_180s_Bin1_gain200_-8C (1)',
      '  flat      Flats_0.08s_Bin1_gain100_-8C (2)',
      '  flat dark —',
      '  bias      Bias_5s_Bin1_gain200_-8C (1)',
      '',
      'PixInsight: open WeightedBatchPreprocessing, "+ Directory" on this folder.',
      'WBPP sorts frames by IMAGETYP, FILTER and EXPTIME from the headers.',
      '',
    ].join('\n'));
  });
});

describe('one camera written under two names on one night', () => {
  it('is one group under the full name, so Siril gets each calibration frame once', async () => {
    const data = await buildStackingPlan('M16', [M16_NIGHT]);
    expect(data.plan.rigs).toBeUndefined();
    expect(data.plan.groups.map(g => [g.camera, g.frames])).toEqual([['FLI PL16803', 2]]);
    const biases = buildExportEntries(data, 'siril', 'out').map(e => e.name).filter(n => n.includes('/biases/'));
    expect(biases).toHaveLength(1);
  });

  it("asks for each copy's FILTER and IMAGETYP as the plan names them (nebulis-app/nebulis#153)", async () => {
    const data = await buildStackingPlan('M16', [M16_NIGHT]);
    for (const layout of ['siril', 'wbpp'] as const) {
      const entries = buildExportEntries(data, layout, 'out').filter(e => e.abs);
      const lights = entries.filter(e => /\/(lights|Lights)\//.test(e.name));
      expect(lights.length).toBeGreaterThan(0);
      for (const e of lights) expect(e.fits).toEqual({ frameType: 'light', filter: data.plan.groups[0].filter });
      for (const e of entries.filter(x => /\/(biases|Bias)\//.test(x.name))) expect(e.fits?.frameType).toMatch(/^(bias|flatDark)$/);
    }
  });
});

describe('assignRigSets', () => {
  const train = (over: Partial<LightTrain>): LightTrain => ({
    source: 'session', telescopeId: 't1', name: 'Elendil', configId: null, configName: null, focalLengthMm: 609, camera: 'ZWO ASI585MC', ...over,
  });

  it('keeps one set for one train, whatever the ASIAIR writes for its focal length', () => {
    const { ids, sets } = assignRigSets([train({ focalLengthMm: 609 }), train({ focalLengthMm: 611 }), train({ focalLengthMm: 610 })]);
    expect(sets.size).toBe(1);
    expect(new Set(ids).size).toBe(1);
  });

  it('tells a reducer apart without a configuration, by its focal length', () => {
    expect(assignRigSets([train({ focalLengthMm: 609 }), train({ focalLengthMm: 457 })]).sets.size).toBe(2);
  });

  it('puts a light missing a detail with the only set it can belong to', () => {
    const { sets } = assignRigSets([train({}), train({ camera: null }), train({ focalLengthMm: null })]);
    expect(sets.size).toBe(1);
    // A light nothing is known about joins the only set there is.
    const unknown = train({ source: 'header', telescopeId: null, name: null, focalLengthMm: null, camera: null });
    expect(assignRigSets([train({}), unknown]).sets.size).toBe(1);
  });

  describe('lights with no telescope recorded', () => {
    const header = (over: Partial<LightTrain> = {}): LightTrain =>
      train({ source: 'header', telescopeId: null, name: 'ZWO AM3N', focalLengthMm: 610, ...over });

    it('join the one recorded set with their camera and focal length, so one telescope stays one set', () => {
      for (const lights of [[train({}), header()], [header({ name: null }), train({})]]) {
        const { ids, sets } = assignRigSets(lights);
        expect(sets.size).toBe(1);
        expect(new Set(ids).size).toBe(1);
        // The set keeps the recorded telescope's name, not the mount an ASIAIR writes in TELESCOP.
        expect([...sets.values()][0].train).toMatchObject({ source: 'session', name: 'Elendil' });
      }
    });

    it('stay apart at another focal length or with another camera', () => {
      expect(assignRigSets([train({}), header({ focalLengthMm: 360 })]).sets.size).toBe(2);
      expect(assignRigSets([train({}), header({ camera: 'ZWO ASI2600MM Pro' })]).sets.size).toBe(2);
    });

    it('stay apart when the header does not say both camera and focal length', () => {
      expect(assignRigSets([train({}), header({ camera: null })]).sets.size).toBe(2);
      expect(assignRigSets([train({}), header({ focalLengthMm: null })]).sets.size).toBe(2);
    });

    it('stay apart when two recorded sets fit them equally', () => {
      const twin = train({ telescopeId: 't2', name: 'Narya' });
      expect(assignRigSets([train({}), twin, header()]).sets.size).toBe(3);
    });
  });

  it('keeps two cameras on one telescope apart', () => {
    expect(assignRigSets([train({}), train({ camera: 'ZWO ASI2600MM Pro' })]).sets.size).toBe(2);
  });

  // Telescope.live's capture software wrote INSTRUME = 'FLI' for a while, then the full model, for one camera.
  const PL16803 = { px: [4096, 4096] as [number, number], pixelUm: 9 };
  const PL9000 = { px: [3056, 3056] as [number, number], pixelUm: 12 };
  const spa2 = (over: Partial<LightTrain>) => train({ telescopeId: 'spa2', name: 'SPA-2', focalLengthMm: 5600, ...over });

  it('folds a shortened camera name into the full one when the sensor is the same', () => {
    const { ids, sets } = assignRigSets([
      spa2({ camera: 'FLI PL16803', sensor: PL16803 }),
      spa2({ camera: 'FLI', sensor: PL16803 }),
      spa2({ camera: 'FLI', sensor: { px: [4096, 4096], pixelUm: null } }),
    ]);
    expect(sets.size).toBe(1);
    expect(new Set(ids).size).toBe(1);
    // The set is named after the full name, whichever light came first.
    const first = assignRigSets([spa2({ camera: 'FLI', sensor: PL16803 }), spa2({ camera: 'FLI PL16803', sensor: PL16803 })]);
    expect([...first.sets.values()][0].train.camera).toBe('FLI PL16803');
  });

  it('allows the sensor size the calibration matcher allows, so binning that rounds does not split a camera', () => {
    const full = spa2({ camera: 'FLI PL16803', sensor: PL16803 });
    expect(assignRigSets([full, spa2({ camera: 'FLI', sensor: { px: [4094, 4096], pixelUm: 9 } })]).sets.size).toBe(1);
    expect(assignRigSets([full, spa2({ camera: 'FLI', sensor: { px: [4093, 4096], pixelUm: 9 } })]).sets.size).toBe(2);
  });

  it('keeps a shortened name apart when its sensor differs, is unknown, or fits two cameras', () => {
    // Another sensor: another camera of the same brand.
    expect(assignRigSets([spa2({ camera: 'FLI PL16803', sensor: PL16803 }), spa2({ camera: 'FLI', sensor: PL9000 })]).sets.size).toBe(2);
    // No sensor in the header: nothing says it is the same camera.
    expect(assignRigSets([spa2({ camera: 'FLI PL16803', sensor: PL16803 }), spa2({ camera: 'FLI', sensor: null })]).sets.size).toBe(2);
    // Not a word-for-word start ("FL" is not "FLI").
    expect(assignRigSets([spa2({ camera: 'FLI PL16803', sensor: PL16803 }), spa2({ camera: 'FL', sensor: PL16803 })]).sets.size).toBe(2);
    // Two full names with that sensor: which one is unknown.
    expect(assignRigSets([
      spa2({ camera: 'FLI PL16803', sensor: PL16803 }),
      spa2({ camera: 'FLI ProLine PL16803', sensor: PL16803 }),
      spa2({ camera: 'FLI', sensor: PL16803 }),
    ]).sets.size).toBe(3);
  });

  it('does not fold names across telescopes or configurations', () => {
    expect(assignRigSets([
      spa2({ camera: 'FLI PL16803', sensor: PL16803 }),
      spa2({ telescopeId: 'chi1', name: 'CHI-1', camera: 'FLI', sensor: PL16803 }),
    ]).sets.size).toBe(2);
  });

  it('keeps two configurations apart even at the same focal length', () => {
    expect(assignRigSets([train({ configId: 'a', configName: 'A' }), train({ configId: 'b', configName: 'B' })]).sets.size).toBe(2);
  });
});
