import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const dir = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-reassign-all-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import request from 'supertest';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { stmts } from '../../server/lib/library/objects';
import { recordLibraryFile, getLibraryFilesForObject } from '../../server/lib/library/libraryFiles';
import { getLocalSessions, getLocalObservationDetail } from '../../server/lib/library/observations';
import { createProfile } from '../../server/lib/telescopes';
import { addOpticalConfig } from '../../server/lib/telescopeOpticalConfigs';
import { setSessionOpticalConfig } from '../../server/lib/library/sessionOptics';
import { telescopesRouter } from '../../server/routes/telescopes';
import { routeApp } from './helpers/routeApp';

// C-1 from the 2026-11-28 architecture crusade: "Reassign all" moved only the session and
// object rows, while every read prefers the per-file telescope ids, so the nights kept the
// old telescope and kept an optical configuration that belongs to it.

const app = routeApp(telescopesRouter);
let oldScope: string;
let newScope: string;
let other: string;

function night(objectId: string, date: string, telescopeId: string) {
  stmts.addSessionStamped.run(objectId, date, telescopeId);
  const fileName = `Light_${objectId}_10.0s_IRCUT_${date.replace(/-/g, '')}-230000.fit`;
  fs.writeFileSync(path.join(LIBRARY_DIR, objectId, fileName), Buffer.alloc(0));
  recordLibraryFile({ objectId, folderName: objectId, fileName, role: 'sub', captureDate: date, captureTime: '230000', telescopeId });
}

beforeAll(() => {
  for (const id of ['M27', 'M31']) {
    fs.mkdirSync(path.join(LIBRARY_DIR, id), { recursive: true });
    stmts.upsertObject.run(id, id, 0, new Date().toISOString(), 0, null, id, id, null, null, null, null, null, null, null);
  }
  oldScope = createProfile({ name: 'Old Seestar', kind: 'seestar-s50' } as never).id;
  newScope = createProfile({ name: 'New Seestar', kind: 'seestar-s50' } as never).id;
  other = createProfile({ name: 'Dwarf', kind: 'dwarf-3' } as never).id;
  const cfg = addOpticalConfig(oldScope, { name: 'Native', focalLengthMm: 250, sensorWidthMm: 5.6, sensorHeightMm: 3.2 });

  night('M27', '2026-09-01', oldScope);
  night('M27', '2026-09-02', oldScope);
  night('M27', '2026-09-03', other);
  night('M31', '2026-09-01', oldScope);
  stmts.setObjectPrimaryTelescope.run(oldScope, 'M27');
  stmts.setObjectPrimaryTelescope.run(oldScope, 'M31');
  expect(setSessionOpticalConfig('M27', '2026-09-01', cfg.id)).toBe(true);

  // Prime the per-object caches, the way an open page would before the reassignment.
  getLocalSessions('M27');
  getLocalSessions('M31');
});

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

describe('POST /telescopes/:id/reassign-all', () => {
  it('moves every night of the old telescope, as the library reads it, and leaves other telescopes alone', async () => {
    const res = await request(app).post(`/${oldScope}/reassign-all`).send({ toTelescopeId: newScope });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toEqual({ sessionsUpdated: 3, objectsUpdated: 2 });

    const name = (objectId: string, date: string) => getLocalSessions(objectId).find(s => s.date === date)?.telescopeName;
    expect(name('M27', '2026-09-01')).toBe('New Seestar');
    expect(name('M27', '2026-09-02')).toBe('New Seestar');
    expect(name('M31', '2026-09-01')).toBe('New Seestar');
    expect(name('M27', '2026-09-03')).toBe('Dwarf');

    expect(getLibraryFilesForObject('M27').filter(f => f.telescopeId === oldScope)).toHaveLength(0);
    expect(getLibraryFilesForObject('M31').every(f => f.telescopeId === newScope)).toBe(true);
    expect((await getLocalObservationDetail('M27', '2026-09-01'))?.telescopeId).toBe(newScope);
  });

  it('drops an optical configuration chosen for the old telescope', () => {
    expect(stmts.getSession.get('M27', '2026-09-01')?.opticalConfigId ?? null).toBeNull();
  });
});
