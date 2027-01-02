/**
 * A goal is the depth wanted for the picture, and every panel of a mosaic needs it. So a mosaic counts what each panel
 * has, while its integration stays all the time shot (goalTime.ts, and `panels` on the night record).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  _process.env.DATA_DIR = _fs.mkdtempSync(_path.join(_root, 'nebulis-mosaic-goal-test-'));
});

import fs from 'fs';
import path from 'path';
import db from '../../server/lib/db';
import { goalsWithinReach } from '../../server/lib/alerts/goalAlerts';
import { saveCaptureInfo } from '../../server/lib/library/captureInfo';
import { goalTime } from '../../server/lib/library/goalTime';
import { getIntegrationBreakdownAsync, getIntegrationProgressForGoalObjects, setIntegrationGoals } from '../../server/lib/library/integration';
import { recordLibraryFile } from '../../server/lib/library/libraryFiles';
import { layoutsOf, panelKeysOf } from '../../server/lib/library/mosaicLayout';
import { objectNights } from '../../server/lib/library/nightRecord';
import { stmts } from '../../server/lib/library/objects';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { listLooseObjects } from '../../server/lib/projects';

const H = 3600;
const NIGHT = '2026-12-25';
const MOSAIC = 'IC434_mosaic';

function addObject(id: string): void {
  stmts.upsertObject.run(id, id, 0, new Date().toISOString(), 0, null, id, null, null, null, null, null, null, null, null);
  stmts.addSession.run(id, NIGHT);
}

const card = (key: string, value: string | number) =>
  `${key.padEnd(8)}= ${typeof value === 'number' ? String(value).padStart(20) : `'${value}'`}`.padEnd(80);

function addFile(objectId: string, fileName: string, role: 'sub' | 'stacked', header: [string, string | number][] = []): void {
  const dir = path.join(LIBRARY_DIR, objectId);
  fs.mkdirSync(dir, { recursive: true });
  const cards = [`SIMPLE  = ${'T'.padStart(20)}`.padEnd(80), card('BITPIX', 16), card('NAXIS', 0), ...header.map(([k, v]) => card(k, v)), 'END'.padEnd(80)];
  fs.writeFileSync(path.join(dir, fileName), cards.join('').padEnd(2880));
  recordLibraryFile({ objectId, folderName: objectId, fileName, role, captureDate: NIGHT, captureTime: '230000', sessionDateOverride: NIGHT });
}

let shot = 0;
const stamp = () => `20261225-${String(200000 + shot++).padStart(6, '0')}`;
/** Sub-frames of one panel, named as an ASIAIR mosaic plan does. */
function asiair(objectId: string, panel: string, count: number, filter = 'H'): void {
  for (let i = 0; i < count; i++) {
    addFile(objectId, `Light_IC434_${panel}_300.0s_Bin1_${filter}_gain20_${stamp()}_0001.fit`, 'sub', [['FILTER', filter], ['EXPTIME', 300]]);
  }
}
/** A panel of a mosaic sent from Nebulis: its stack, and the sub-frames that were copied. */
function nebulis(objectId: string, panel: string, stacked: number, subs: number): void {
  if (stacked > 0) addFile(objectId, `Stacked_${stacked}_M42 ${panel}_30.0s_IRCUT_${stamp()}.jpg`, 'stacked');
  for (let i = 0; i < subs; i++) addFile(objectId, `Light_M42 ${panel}_30.0s_IRCUT_${stamp()}.fit`, 'sub', [['FILTER', 'IRCUT'], ['EXPTIME', 30]]);
}
/** A picture of the night, so it counts; it says nothing about time. */
const picture = (objectId: string) => addFile(objectId, `IC434_${NIGHT}.jpg`, 'stacked');

const filterOf = async (objectId: string, filter: string, ids?: string[]) =>
  (await getIntegrationBreakdownAsync(objectId, ids)).filters.find(f => f.filter === filter)!;

beforeEach(() => {
  for (const t of ['libraryFiles', 'librarySessions', 'libraryObjects', 'captureInfo', 'objectIntegrationGoals', 'objectIntegrationTotals', 'subFrameHeaderCache']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  shot = 0;
});

describe('goalTime', () => {
  const part = (shotSec: number, panels?: Record<string, number>) => ({ shotSec, ...(panels ? { panels } : {}) });

  it('is all the time when nothing names two panels', () => {
    expect(goalTime([part(20 * H)], 16 * H)).toEqual({ sec: 20 * H, panels: null });
    expect(goalTime([part(H, { '1-1': H })], 16 * H)).toEqual({ sec: H, panels: null });
  });

  it('does not let a deep panel make up for a short one', () => {
    const uneven = part(64 * H, { '1-1': 20 * H, '1-2': 20 * H, '2-1': 20 * H, '2-2': 4 * H });
    expect(goalTime([uneven], 16 * H)).toEqual({ sec: 13 * H, panels: 4 });
    expect(goalTime([uneven], null)).toEqual({ sec: 16 * H, panels: 4 });
  });

  it('is the goal exactly once every panel has it', () => {
    expect(goalTime([part(12 * H, { '1-1': 7 * H, '1-2': 5 * H })], 5 * H).sec).toBe(5 * H);
  });

  it('adds a panel up over nights, and counts time with no panel for all of them', () => {
    expect(goalTime([part(2 * H, { '1-1': 2 * H }), part(4 * H, { '1-1': H, '1-2': 3 * H }), part(H)], null)).toEqual({ sec: 4 * H, panels: 2 });
  });
});

describe('two layouts of panels', () => {
  const part = (panels: Record<string, number>, plain = 0) => ({ shotSec: Object.values(panels).reduce((s, x) => s + x, plain), panels });

  it('are added up, not averaged as one mosaic of four panels', () => {
    const both = [part({ 'S50|1-1': 2 * H, 'S50|1-2': 2 * H }), part({ 'DWARF|1': H, 'DWARF|2': H })];
    expect(goalTime(both, null)).toEqual({ sec: 3 * H, panels: 2 });
    expect(goalTime(both, 3 * H).sec).toBe(3 * H);
  });

  it('do not hide a panel that is short: the layout furthest behind decides', () => {
    const uneven = [part({ 'S50|1-1': 20 * H, 'S50|1-2': 0 }), part({ 'DWARF|1': 10 * H, 'DWARF|2': 10 * H })];
    expect(goalTime(uneven, 16 * H).sec).toBe(13 * H);
  });

  it('count a layout with a single panel, and time of no panel, for all', () => {
    expect(goalTime([part({ 'S50|1-1': 2 * H, 'S50|1-2': 2 * H }), part({ 'DWARF|1': H }, H)], null)).toEqual({ sec: 4 * H, panels: 2 });
  });
});

describe('the layouts of a DWARF', () => {
  const session = (name: string, ...places: [number, number, number][]) => ({ session: name, panels: places.map(([number, ra, dec]) => ({ number, ra, dec })) });
  const first = session('a', [1, 38.187, 61.752], [2, 38.188, 61.152]);

  it('matches panels by where they point, whatever their numbers are', () => {
    const l = layoutsOf([first, session('b', [1, 38.19, 61.15], [2, 38.19, 61.755])]);
    expect(l.get('b')).toEqual({ layout: 'a', numbers: new Map([[1, 2], [2, 1]]) });
  });

  it('finds the whole mosaic for a session that was cut short, also an earlier one', () => {
    expect(layoutsOf([session('0', [1, 38.188, 61.75]), first]).get('0')).toEqual({ layout: 'a', numbers: new Map([[1, 1]]) });
  });

  it('keeps a mosaic with another center or size apart', () => {
    const moved = session('b', [1, 38.187, 62.05], [2, 38.188, 61.45]);
    const tighter = session('c', [1, 38.187, 61.6], [2, 38.188, 61.3]);
    expect([...layoutsOf([first, moved, tighter]).values()].map(v => v.layout)).toEqual(['a', 'b', 'c']);
  });

  it('is not thrown by right ascension passing zero', () => {
    expect(layoutsOf([session('a', [1, 359.999, 10], [2, 0.8, 10]), session('b', [1, 0.001, 10], [2, 0.8, 10])]).get('b')!.layout).toBe('a');
  });
});

describe('a mosaic in the library', () => {
  it('counts each panel\'s time toward the goal and keeps the integration whole', async () => {
    addObject(MOSAIC);
    picture(MOSAIC);
    for (const [panel, n] of [['1-1', 14], ['1-2', 14], ['2-1', 14], ['2-2', 12]] as const) asiair(MOSAIC, panel, n);
    setIntegrationGoals(MOSAIC, [{ filter: 'H', goalSec: 16 * H }]);

    expect(await filterOf(MOSAIC, 'H')).toMatchObject({ frames: 54, exposureSec: 16_200, panels: 4, goalExposureSec: 4050 });
    expect((await getIntegrationBreakdownAsync(MOSAIC)).totalExposureSec).toBe(16_200);
    const [progress] = await getIntegrationProgressForGoalObjects();
    expect(progress!.filters).toEqual([{ filter: 'H', goalSec: 57_600, exposureSec: 4050, remainingSec: 53_550, panels: 4 }]);
    const { objects } = await listLooseObjects(10) as unknown as { objects: { goals: unknown[] }[] };
    expect(objects[0]!.goals).toEqual([{ filter: 'H', goalSec: 57_600, doneSec: 4050 }]);
  });

  it('counts the panels of each filter on its own', async () => {
    addObject(MOSAIC);
    picture(MOSAIC);
    asiair(MOSAIC, '1-1', 4);
    asiair(MOSAIC, '1-2', 4);
    asiair(MOSAIC, '1-1', 6, 'OIII');
    expect(await filterOf(MOSAIC, 'H')).toMatchObject({ panels: 2, goalExposureSec: 1200 });
    const oiii = await filterOf(MOSAIC, 'OIII');
    expect(oiii).not.toHaveProperty('panels');
    expect(oiii).not.toHaveProperty('goalExposureSec');
  });

  it('leaves a field that is not a mosaic alone, whatever its file names look like', async () => {
    addObject('IC434');
    picture('IC434');
    asiair('IC434', '1-1', 1);
    asiair('IC434', '1-2', 1);
    const f = await filterOf('IC434', 'H');
    expect(f.exposureSec).toBe(600);
    expect(f).not.toHaveProperty('panels');
  });

  it('reads the panels from the stacks when no sub-frame was copied, or only some', async () => {
    for (const [id, subs] of [['M42_mosaic', 0], ['M43_mosaic', 10]] as const) {
      addObject(id);
      for (const panel of ['r1c1', 'r1c2', 'r2c1', 'r2c2']) nebulis(id, panel, 60, subs);
      // 60 frames of 30 s for each panel, however many are here.
      expect(await filterOf(id, 'IRCUT'), id).toMatchObject({ frames: 240, exposureSec: 2 * H, panels: 4, goalExposureSec: H / 2 });
    }
  });

  /** One DWARF mosaic session of two panels, as its folders, sidecars and file names are (IC 1805, 2026-11-05). */
  function dwarf(objectId: string, night: string, stacked: [number, number], subs: [number, number], decs: [number, number] = [61.752, 61.152]): void {
    const parent = `DWARF_RAW_TELE_MOSAIC_IC 1805_EXP_10_GAIN_200_${night}-20-40-32-316`;
    const save = (sessionFolder: string, frames: number, decDeg: number) => saveCaptureInfo({
      objectId, sessionFolder, sessionDate: night, exposureSec: 10, gain: 200, filter: 'HO', binning: null, framesStacked: frames, framesTaken: frames,
      framesPlanned: null, minTempC: null, maxTempC: null, raHours: 2.5458, decDeg, target: null, sourceRelPath: null,
    });
    save(parent, stacked[0] + stacked[1], 61.452);
    for (const n of [1, 2] as const) {
      const folder = `${parent}/DWARF_RAW_TELE_IC 1805(${n})_EXP_10_GAIN_200_${night}-20-40-32-3${n}7`;
      save(folder, stacked[n - 1], decs[n - 1]);
      for (let i = 0; i < subs[n - 1]; i++) {
        const fileName = `IC 1805(${n})_10s200_Duo-Band_${night.replaceAll('-', '')}-${200000000 + shot++}_19C.fits`;
        const relPath = `${objectId}/${folder}/${fileName}`;
        fs.mkdirSync(path.join(LIBRARY_DIR, objectId, folder), { recursive: true });
        fs.writeFileSync(path.join(LIBRARY_DIR, relPath), [`SIMPLE  = ${'T'.padStart(20)}`.padEnd(80), card('BITPIX', 16), card('NAXIS', 0), card('FILTER', 'HO'), card('EXPTIME', 10), 'END'.padEnd(80)].join('').padEnd(2880));
        recordLibraryFile({ objectId, folderName: objectId, sessionFolder: folder, fileName, role: 'sub', captureDate: night, captureTime: '230000', sessionDateOverride: night });
      }
    }
  }

  it('divides a DWARF mosaic by its panels, from the records alone or with sub-frames here, and counts it once', async () => {
    for (const [id, subs] of [['IC1805_mosaic', [0, 0]], ['IC1806_mosaic', [3, 1]], ['IC1807_mosaic', [30, 20]]] as const) {
      addObject(id);
      picture(id);
      dwarf(id, NIGHT, [30, 20], [...subs]);
      expect(await filterOf(id, 'HO'), id).toMatchObject({ frames: 50, exposureSec: 500, panels: 2, goalExposureSec: 250 });
    }
  });

  it('adds a DWARF\'s nights up where they point at the same places, and keeps another framing apart', async () => {
    const id = 'IC1805_mosaic';
    addObject(id);
    for (const night of ['2026-12-26', '2026-12-27']) stmts.addSession.run(id, night);
    picture(id);
    dwarf(id, NIGHT, [30, 10], [0, 0]);
    // The same two places, numbered the other way around.
    dwarf(id, '2026-12-26', [10, 30], [0, 0], [61.152, 61.752]);
    const panels = (await objectNights(id)).flatMap(n => n.parts.map(p => p.panels!));
    expect(Object.keys(panels[0]!)).toEqual(Object.keys(panels[1]!));
    expect(goalTime((await objectNights(id)).flatMap(n => n.parts), null)).toEqual({ sec: 400, panels: 2 });
    expect(goalTime((await objectNights(id)).flatMap(n => n.parts), 200).sec).toBe((200 + 200) / 2);
    dwarf(id, '2026-12-27', [30, 30], [0, 0], [62.05, 61.45]);
    expect(goalTime((await objectNights(id)).flatMap(n => n.parts), null)).toEqual({ sec: 700, panels: 2 });
  });

  it('names a DWARF panel only for files of a mosaic', () => {
    const name = 'IC 1805(1)_10s200_Duo-Band_20261105-204157231_19C.fits';
    expect(panelKeysOf('IC1805')(`IC1805/${name}`, name)).toBeNull();
    expect(panelKeysOf('IC1805_mosaic')(`IC1805_mosaic/${name}`, name)).toBe(' numbered|1');
    expect(panelKeysOf('IC1805_mosaic')('IC1805_mosaic/a.fits', 'IC 1805_10s200_Duo-Band_20261105-204157231_19C.fits')).toBeNull();
  });

  it('spreads time the telescope recorded without a panel the way its sub-frames are', async () => {
    addObject(MOSAIC);
    picture(MOSAIC);
    asiair(MOSAIC, '1-1', 3);
    asiair(MOSAIC, '1-2', 1);
    saveCaptureInfo({
      objectId: MOSAIC, sessionFolder: 'run1', sessionDate: NIGHT, exposureSec: 300, gain: null, filter: 'H', binning: null,
      framesStacked: 40, framesTaken: 40, framesPlanned: null, minTempC: null, maxTempC: null, raHours: null, decDeg: null, target: null,
      sourceRelPath: null,
    });
    // 12,000 s in all: 9,000 on one panel and 3,000 on the other.
    setIntegrationGoals(MOSAIC, [{ filter: 'H', goalSec: 5000 }]);
    expect(await filterOf(MOSAIC, 'H')).toMatchObject({ exposureSec: 12_000, panels: 2, goalExposureSec: 4000 });
  });

  it('counts the plain field for every panel when the object page adds the two', async () => {
    for (const id of ['IC434', MOSAIC]) { addObject(id); picture(id); }
    for (let i = 0; i < 2; i++) addFile('IC434', `Light_IC434_300.0s_Bin1_H_gain20_${stamp()}_0001.fit`, 'sub', [['FILTER', 'H'], ['EXPTIME', 300]]);
    asiair(MOSAIC, '1-1', 2);
    asiair(MOSAIC, '1-2', 4);
    expect(await filterOf('IC434', 'H', ['IC434', MOSAIC])).toMatchObject({ exposureSec: 2400, panels: 2, goalExposureSec: 600 + 900 });
  });
});

it('a goal is within reach tonight only when the night holds the time of every panel', () => {
  const progress = [{ objectId: MOSAIC, complete: false, filters: [{ filter: 'H', goalSec: 4 * H, exposureSec: 2 * H, remainingSec: 2 * H, panels: 4 }] }];
  const reach = (hours: number) => goalsWithinReach(progress, () => hours, new Set(), id => id);
  expect(reach(6)).toEqual([]);
  expect(reach(8)).toMatchObject([{ leftSec: 8 * H }]);
});
