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
import { createProfile } from '../../server/lib/telescopes';
import { createGear, deleteGear } from '../../server/lib/gear';
import { addOpticalConfig, getOpticalConfigById, OpticalGearError, updateOpticalConfig } from '../../server/lib/telescopeOpticalConfigs';
import { fileCameraForSession, fitsFocalForSession } from '../../server/lib/library/sessionOptics';
import { seenGearForTelescope } from '../../server/lib/library/seenGear';
import { telescopesRouter } from '../../server/routes/telescopes';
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

  it('offers the cameras and filters the frames name', () => {
    for (const d of ['2026-09-02', '2026-09-03']) fitsFocalForSession('M27', d);
    const seen = seenGearForTelescope(rig);
    expect(seen.cameras).toEqual([
      { name: 'ZWO ASI2600MM Pro', focalMm: 609, nights: 2 },
      { name: 'ZWO ASI585MC Pro', focalMm: 250, nights: 1 },
    ]);
    expect(seen.filters[0]).toEqual({ name: 'H', frames: 3 });
    expect(seen.filters.map(f => f.name)).toContain('L-eXtreme');
  });

  it('links gear of the right kind, and forgets gear that is deleted', () => {
    const tube = createGear({ kind: 'ota', name: 'Askar 107PHQ', specs: { apertureMm: 107, focalLengthMm: 749 } });
    const camera = createGear({ kind: 'camera', name: 'ASI2600MM Pro', brand: 'ZWO' });
    const ha = createGear({ kind: 'filter', name: 'Ha 3nm', brand: 'Antlia' });
    const cfg = addOpticalConfig(rig, {
      name: 'Native', focalLengthMm: 609, sensorWidthMm: 23.5, sensorHeightMm: 15.7,
      scopeGearId: tube.id, cameraGearId: camera.id, cameraMatch: ' ZWO ASI2600MM Pro ',
      filters: [{ gearId: ha.id, match: 'Ha' }, { gearId: ha.id, match: 'ha' }],
    });
    expect(cfg.scopeGearId).toBe(tube.id);
    expect(cfg.cameraMatch).toBe('ZWO ASI2600MM Pro');
    expect(cfg.filters).toEqual([{ gearId: ha.id, match: 'Ha' }]);
    expect(tube.specs).toEqual({ apertureMm: 107, focalLengthMm: 749 });

    // A filter is not a camera.
    expect(() => updateOpticalConfig(cfg.id, { cameraGearId: ha.id })).toThrow(OpticalGearError);
    // An update that leaves the gear out keeps it.
    expect(updateOpticalConfig(cfg.id, { name: 'Native 609' })?.cameraGearId).toBe(camera.id);

    deleteGear(ha.id);
    deleteGear(camera.id);
    const after = getOpticalConfigById(cfg.id);
    expect(after?.filters).toEqual([]);
    expect(after?.cameraGearId).toBeNull();
    expect(after?.cameraMatch).toBeNull();
    expect(after?.scopeGearId).toBe(tube.id);
  });

  it('takes the gear through the routes', async () => {
    const app = routeApp(telescopesRouter);
    const reducer = createGear({ kind: 'reducer', name: '0.8x', specs: { factor: 0.8 } });
    const sii = createGear({ kind: 'filter', name: 'SII 3nm', brand: 'Antlia' });
    const add = await request(app).post(`/${rig}/optical-configs`).send({
      name: 'Reduced', focalLengthMm: 487, sensorWidthMm: 23.5, sensorHeightMm: 15.7,
      reducerGearId: reducer.id, filters: [{ gearId: sii.id, match: 'SII' }],
    });
    expect(add.status).toBe(200);
    expect(add.body.data.reducerGearId).toBe(reducer.id);
    expect(add.body.data.filters).toEqual([{ gearId: sii.id, match: 'SII' }]);

    const wrong = await request(app).put(`/${rig}/optical-configs/${add.body.data.id}`).send({ scopeGearId: sii.id });
    expect(wrong.status).toBe(422);

    const seen = await request(app).get(`/${rig}/seen-gear`);
    expect(seen.status).toBe(200);
    expect(seen.body.data.cameras.length).toBeGreaterThan(0);
    expect((await request(app).get('/nope/seen-gear')).status).toBe(404);
  });
});
