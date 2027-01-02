import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-opticalgear-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import request from 'supertest';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { stmts } from '../../server/lib/library/objects';
import { recordLibraryFile } from '../../server/lib/library/libraryFiles';
import db from '../../server/lib/db';
import { createProfile, deleteProfile } from '../../server/lib/telescopes';
import { createGear, deleteGear, listGear } from '../../server/lib/gear';
import { addOpticalConfig, getOpticalConfigById, OpticalGearError, updateOpticalConfig } from '../../server/lib/telescopeOpticalConfigs';
import { fileCameraForSession, fitsFocalForSession } from '../../server/lib/library/sessionOptics';
import { SEEN_FILTERS_SQL, seenGearForTelescope } from '../../server/lib/library/seenGear';
import { telescopesRouter } from '../../server/routes/telescopes';
import { getRig, sensorTypeOfCamera, setRig } from '../../server/lib/telescopeRig';
import { cameraSensorType } from '../../src/lib/opticalGear';
import { routeApp } from './helpers/routeApp';

/** A minimal FITS header (no data) with FOCALLEN and INSTRUME. */
function fits(focal: number, camera: string): Buffer {
  const card = (k: string, v: string) => `${k.padEnd(8)}= ${v.padStart(20)}`.padEnd(80);
  const header = [card('SIMPLE', 'T'), card('BITPIX', '16'), card('NAXIS', '0'), card('FOCALLEN', String(focal)),
    card('INSTRUME', `'${camera}'`), 'END'.padEnd(80)].join('');
  return Buffer.from(header.padEnd(Math.ceil(header.length / 2880) * 2880), 'ascii');
}

let rig: string;

/** One night of M27 by the rig, `count` subs through `filter`, each sub's filter already in the header cache. */
function night(date: string, focal: number, camera: string, filter: string, count = 1) {
  stmts.addSessionStamped.run('M27', date, rig);
  for (let i = 0; i < count; i++) {
    const fileName = `Light_M27_300.0s_Bin1_${filter}_${date.replace(/-/g, '')}-230000_000${i}.fit`;
    fs.writeFileSync(path.join(LIBRARY_DIR, 'M27', fileName), fits(focal, camera));
    recordLibraryFile({ objectId: 'M27', folderName: 'M27', fileName, role: 'sub', captureDate: date, captureTime: '230000', telescopeId: rig });
    db.prepare('INSERT OR REPLACE INTO subFrameHeaderCache (relPath, bytes, mtimeMs, rawFilter, exposureSec, cachedAt) VALUES (?, 0, 0, ?, 300, ?)')
      .run(`M27/${fileName}`, filter, new Date().toISOString());
  }
}

beforeAll(() => {
  fs.mkdirSync(path.join(LIBRARY_DIR, 'M27'), { recursive: true });
  stmts.upsertObject.run('M27', 'M27', 0, new Date().toISOString(), 0, null, 'M27', 'Dumbbell', null, null, null, null, null, null, null);
  rig = createProfile({ name: 'Elendil', kind: 'asiair' } as never).id;
  night('2026-09-01', 609, 'ZWO ASI2600MM Pro', 'H', 3);
  night('2026-09-02', 609, 'ZWO ASI2600MM Pro', 'OIII', 2);
  night('2026-09-03', 250, 'ZWO ASI585MC Pro', 'L-eXtreme', 1);
});

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

describe('optical configuration gear', () => {
  it('reads the night camera with its focal length, from the same header', () => {
    expect(fitsFocalForSession('M27', '2026-09-01')).toBe(609);
    expect(fileCameraForSession('M27', '2026-09-01')).toBe('ZWO ASI2600MM Pro');
  });

  it('offers the cameras and filters the frames name', async () => {
    for (const d of ['2026-09-02', '2026-09-03']) fitsFocalForSession('M27', d);
    const seen = await seenGearForTelescope(rig);
    expect(seen.cameras).toEqual([
      { name: 'ZWO ASI2600MM Pro', focalMm: 609, nights: 2 },
      { name: 'ZWO ASI585MC Pro', focalMm: 250, nights: 1 },
    ]);
    expect(seen.filters[0]).toEqual({ name: 'H', frames: 3 });
    expect(seen.filters.map(f => f.name)).toContain('L-eXtreme');
  });

  it('reads the filters from the two indexes alone, never a row per file', () => {
    const plan = db.prepare<unknown[], { detail: string }>(`EXPLAIN QUERY PLAN ${SEEN_FILTERS_SQL}`).all(rig, '', 10).map(r => r.detail);
    expect(plan).toHaveLength(2);
    for (const step of plan) expect(step).toMatch(/^SEARCH .*USING COVERING INDEX/);
  });

  it('counts every frame of a large telescope once, and lets other requests in between', async () => {
    const big = createProfile({ name: 'Big', kind: 'asiair' } as never).id;
    const file = db.prepare(`INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, telescopeId, importedAt)
      VALUES ('M27', ?, 'x.fit', 'x.fit', 'sub', ?, '2026-09-01T00:00:00Z')`);
    const header = db.prepare(`INSERT INTO subFrameHeaderCache (relPath, bytes, mtimeMs, rawFilter, exposureSec, cachedAt)
      VALUES (?, 0, 0, ?, 300, '2026-09-01T00:00:00Z')`);
    db.transaction(() => {
      for (let i = 0; i < 4500; i++) {
        const relPath = `big/${i}.fit`;
        file.run(relPath, big);
        // Every ninth header is not cached yet.
        if (i % 9 !== 0) header.run(relPath, i % 2 === 0 ? 'H' : 'OIII');
      }
    })();
    let turns = 0;
    let done = false;
    const count = (): void => { if (!done) { turns++; setImmediate(count); } };
    setImmediate(count);
    const seen = await seenGearForTelescope(big);
    done = true;
    expect(turns).toBeGreaterThanOrEqual(2);
    expect(seen.filters.reduce((sum, f) => sum + f.frames, 0)).toBe(4000);
    expect(seen.filters).toHaveLength(2);
  });

  it('keeps a camera and a filter frame name with the gear, and new rig kinds', () => {
    const camera = createGear({ kind: 'camera', name: 'ASI585MC Air Duo', brand: 'ZWO', telescopeId: rig, specs: { frameName: 'ZWO ASI585MC Air' } });
    const d1 = createGear({ kind: 'filter', name: 'D1', brand: 'Askar', telescopeId: rig, specs: { frameName: 'H', bandsNm: 'Ha/OIII' } });
    expect(camera.specs).toEqual({ frameName: 'ZWO ASI585MC Air' });
    expect(d1.specs).toEqual({ frameName: 'H', bandsNm: 'Ha/OIII' });
    for (const kind of ['ota', 'filterWheel', 'focuser', 'rotator'] as const) {
      expect(createGear({ kind, name: kind, telescopeId: rig }).telescopeId).toBe(rig);
    }
  });

  it('gives a configuration its reducer only, and forgets a deleted one', () => {
    const reducer = createGear({ kind: 'reducer', name: '0.8x', brand: 'Askar', specs: { factor: 0.8 } });
    const filter = createGear({ kind: 'filter', name: 'D2', brand: 'Askar' });
    const native = addOpticalConfig(rig, { name: 'Native', focalLengthMm: 609, sensorWidthMm: 11.2, sensorHeightMm: 6.3 });
    expect(native.reducerGearId).toBeNull();
    const reduced = addOpticalConfig(rig, { name: 'Reduced', focalLengthMm: 487, sensorWidthMm: 11.2, sensorHeightMm: 6.3, reducerGearId: reducer.id });
    expect(reduced.reducerGearId).toBe(reducer.id);
    // A filter is not a reducer.
    expect(() => updateOpticalConfig(reduced.id, { reducerGearId: filter.id })).toThrow(OpticalGearError);
    // An update that leaves the reducer out keeps it; null takes it out.
    expect(updateOpticalConfig(reduced.id, { name: 'Reduced 0.8x' })?.reducerGearId).toBe(reducer.id);
    expect(updateOpticalConfig(native.id, { reducerGearId: null })?.reducerGearId).toBeNull();
    deleteGear(reducer.id);
    expect(getOpticalConfigById(reduced.id)?.reducerGearId).toBeNull();
  });

  it('takes the reducer through the routes', async () => {
    const app = routeApp(telescopesRouter);
    const reducer = createGear({ kind: 'reducer', name: '0.75x', specs: { factor: 0.75 } });
    const sii = createGear({ kind: 'filter', name: 'SII 3nm', brand: 'Antlia' });
    const add = await request(app).post(`/${rig}/optical-configs`).send({
      name: 'Reduced', focalLengthMm: 456, sensorWidthMm: 11.2, sensorHeightMm: 6.3, reducerGearId: reducer.id,
    });
    expect(add.status).toBe(200);
    expect(add.body.data.reducerGearId).toBe(reducer.id);

    const wrong = await request(app).put(`/${rig}/optical-configs/${add.body.data.id}`).send({ reducerGearId: sii.id });
    expect(wrong.status).toBe(422);

    const seen = await request(app).get(`/${rig}/seen-gear`);
    expect(seen.status).toBe(200);
    expect(seen.body.data.cameras.length).toBeGreaterThan(0);
    expect((await request(app).get('/nope/seen-gear')).status).toBe(404);
  });
  it('reads the rig for the planner from the telescope hardware, and what was saved for the rest', () => {
    const other = createProfile({ name: 'Other rig', kind: 'asiair' } as never).id;
    setRig(other, { sensorType: 'mono', filters: ['L', 'R'], mount: 'equatorial', flipPauseMinutes: 7 });
    expect(getRig(other)).toEqual({ sensorType: 'mono', filters: ['L', 'R'], mount: 'equatorial', flipPauseMinutes: 7 });

    createGear({ kind: 'camera', name: 'ASI585MC Air Duo', brand: 'ZWO', telescopeId: other });
    createGear({ kind: 'filter', name: 'D1', brand: 'Askar', telescopeId: other, specs: { frameName: 'H' } });
    createGear({ kind: 'filter', name: 'D2', brand: 'Askar', telescopeId: other, specs: { frameName: 'SII' } });
    expect(getRig(other)).toEqual({ sensorType: 'color', filters: ['H', 'SII'], mount: 'equatorial', flipPauseMinutes: 7 });

    // The Setup tab saves the mount alone and keeps the rest.
    expect(setRig(other, { mount: 'altaz' })).toMatchObject({ sensorType: 'color', filters: ['H', 'SII'], mount: 'altaz', flipPauseMinutes: 7 });
  });

  it('tells colour from mono by what the owner said, else by the model', () => {
    const cam = (name: string, specs: Record<string, string> = {}) => ({ name, model: '', specs });
    expect(sensorTypeOfCamera(cam('ASI2600MM Pro'))).toBe('mono');
    expect(sensorTypeOfCamera(cam('Camera', { frameName: 'ZWO ASI585MC Air' }))).toBe('color');
    expect(sensorTypeOfCamera(cam('ASI2600MM Pro', { sensorType: 'color' }))).toBe('color');
    expect(sensorTypeOfCamera(cam('QHY 268'))).toBeNull();
  });

  it('keeps a deleted telescope\'s gear in the list, unattached', () => {
    const gone = createProfile({ name: 'Gone rig', kind: 'asiair' } as never).id;
    const item = createGear({ kind: 'camera', name: 'Camera on the gone rig', telescopeId: gone });
    expect(deleteProfile(gone)).toBe(true);
    expect(listGear().find(g => g.id === item.id)?.telescopeId).toBeNull();
  });

  // The rule is written twice because the client needs it synchronously (src/lib/opticalGear.ts mirrors this file).
  // This is the guard: a change to one copy that the other does not follow fails here.
  it('reads a camera the same way as the client copy does', () => {
    const cam = (name: string, specs: Record<string, string> = {}) => ({ name, model: '', specs });
    const cases = [
      cam('ASI2600MM Pro'), cam('ASI2600MC Pro'), cam('Camera', { frameName: 'ZWO ASI585MC Air' }),
      cam('ASI2600MM Pro', { sensorType: 'color' }), cam('QHY 268'), cam('Player One Poseidon-M'),
      cam('RisingCam 571C'), cam('071 Color'),
    ];
    for (const c of cases) expect(cameraSensorType(c), c.name).toBe(sensorTypeOfCamera(c));
  });
});
