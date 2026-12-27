/**
 * The telescope routes that hand a USB drive to a telescope: creating one on a drive another telescope already owns,
 * probing a drive for its identity, and listing the host's drives.
 */
import { describe, it, expect, beforeEach, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const H = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-drive-routes-test-'));
  process.env.DATA_DIR = dir;
  return { dir };
});

vi.mock('../../server/lib/driveEnumeration', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../server/lib/driveEnumeration')>();
  return { ...real, detectDrives: vi.fn(async () => []) };
});

import fs from 'fs';
import path from 'path';
import db from '../../server/lib/db';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { telescopesRouter } from '../../server/routes/telescopes';
import { createProfile, getAllProfiles, setProfileDeviceId } from '../../server/lib/telescopes';
import { resetDriveBindingScan } from '../../server/lib/driveBindings';
import { getTransportsForProfile, addTransport, invalidateActiveTransportCache } from '../../server/lib/telescopeTransports';
import { getProfileById } from '../../server/lib/telescopes';
import { claimImportLock, runImport, getImportStatus } from '../../server/lib/library/import';

let server: http.Server;
let base = '';

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => {
    req.id = 'test';
    req.userId = 'u';
    req.userRole = req.header('x-test-role') === 'viewer' ? 'viewer' : 'admin';
    next();
  });
  app.use('/api/v1/telescopes', telescopesRouter);
  await new Promise<void>(r => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/telescopes`;
});

afterAll(async () => {
  await new Promise<void>(r => server.close(() => r()));
  fs.rmSync(H.dir, { recursive: true, force: true });
});

beforeEach(() => {
  db.prepare('DELETE FROM telescopeTransports').run();
  db.prepare('DELETE FROM telescopeProfiles').run();
  resetDriveBindingScan();
});

let n = 0;
function makeDrive(deviceId?: string): string {
  const dir = fs.mkdtempSync(path.join(H.dir, `drive-${++n}-`));
  fs.mkdirSync(path.join(dir, 'MyWorks'));
  if (deviceId) {
    fs.writeFileSync(path.join(dir, '.nebulis.dat'), JSON.stringify({ deviceId, createdAt: new Date().toISOString(), model: 'x', appVersion: '0' }));
  }
  return dir;
}

async function post(route: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${base}${route}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() as { ok: boolean; data?: Record<string, unknown>; error?: { code: string; message: string } } };
}

const usbBody = (name: string, localPath: string, extra: Record<string, unknown> = {}) => ({
  name, model: 'SeeStar S50', kind: 'seestar-s50', connectionType: 'local', localPath, ...extra,
});

function ownedDrive(ownerName: string, deviceId: string): string {
  const drive = makeDrive(deviceId);
  const owner = createProfile({ name: ownerName, kind: 'seestar-s30', hostname: '' });
  setProfileDeviceId(owner.id, deviceId);
  return drive;
}

describe('POST /telescopes on a USB drive', () => {
  it('refuses a drive another telescope owns, and creates no profile', async () => {
    const drive = ownedDrive('S30 Pro', 'id-s30');
    const before = getAllProfiles().length;

    const { status, body } = await post('', usbBody('S50 Pro', drive));

    expect(status).toBe(409);
    expect(body.error?.code).toBe('DRIVE_BELONGS_TO_OTHER');
    expect(body.error?.message).toContain('S30 Pro');
    expect(getAllProfiles()).toHaveLength(before);
  });

  it('pairs an unmarked drive with the new telescope', async () => {
    const drive = makeDrive();

    const { status, body } = await post('', usbBody('S50 Pro', drive));

    expect(status).toBe(200);
    expect(body.data?.pairing).toMatchObject({ status: 'paired', wrote: true });
    expect(fs.existsSync(path.join(drive, '.nebulis.dat'))).toBe(true);
  });

  it('does not check or mark the drive when identity tracking is off', async () => {
    const drive = ownedDrive('S30 Pro', 'id-s30');

    const { status, body } = await post('', usbBody('S50 Pro', drive, { trackDeviceIdentity: false }));

    expect(status).toBe(200);
    expect(body.data?.pairing).toMatchObject({ status: 'unmarked', reason: 'tracking-off' });
  });

  it('still creates a Wi-Fi telescope with no drive involved', async () => {
    const { status, body } = await post('', { name: 'S50 Pro', model: 'SeeStar S50', kind: 'seestar-s50', connectionType: 'smb', hostname: '192.168.1.50' });
    expect(status).toBe(200);
    expect(body.data?.pairing ?? null).toBeNull();
  });
});

describe('POST /telescopes/probe-identity', () => {
  const probe = (localPath: string, extra: Record<string, unknown> = {}) =>
    post('/probe-identity', { transport: { kind: 'local', localPath }, model: 'SeeStar S50', ...extra });

  it('only reads a USB drive, so one that is refused or never saved is left as it was', async () => {
    const drive = makeDrive();
    const { status, body } = await probe(drive);
    expect(status).toBe(200);
    expect(body.data?.wrote).toBe(false);
    expect(fs.existsSync(path.join(drive, '.nebulis.dat'))).toBe(false);
  });

  it('writes nothing when identity tracking is off', async () => {
    const drive = makeDrive();
    const { status, body } = await probe(drive, { trackDeviceIdentity: false });
    expect(status).toBe(200);
    expect(body.data?.wrote).toBe(false);
    expect(fs.existsSync(path.join(drive, '.nebulis.dat'))).toBe(false);
  });

  it('still reports the telescope that owns a marked drive when tracking is off', async () => {
    const drive = ownedDrive('S30 Pro', 'id-s30');
    const { body } = await probe(drive, { trackDeviceIdentity: false });
    expect(body.data).toMatchObject({ alreadyKnownProfileName: 'S30 Pro', wrote: false });
  });
});

describe('GET /telescopes/drives', () => {
  it('is for administrators only', async () => {
    const viewer = await fetch(`${base}/drives`, { headers: { 'x-test-role': 'viewer' } });
    expect(viewer.status).toBe(403);
    const admin = await fetch(`${base}/drives`);
    expect(admin.status).toBe(200);
  });
});

/** A telescope paired to one ID, whose USB drive carries another that nobody owns. */
function mismatched(driveId = 'id-stranger') {
  const drive = makeDrive(driveId);
  const profile = createProfile({ name: 'S50 Pro', kind: 'seestar-s50', hostname: '' });
  db.prepare('DELETE FROM telescopeTransports WHERE profileId = ?').run(profile.id);
  addTransport(profile.id, { kind: 'local', localPath: drive });
  setProfileDeviceId(profile.id, 'id-s50');
  invalidateActiveTransportCache(profile.id);
  return { drive, profile, transportId: getTransportsForProfile(profile.id)[0].id };
}

async function failImport(telescopeId: string) {
  expect(claimImportLock()).toBe(true);
  await runImport(undefined, undefined, { telescopeId, manual: true });
}

describe('POST /telescopes/:id/transports/:tid/use-drive', () => {
  it('pairs the telescope with the drive in front of it and clears the import error', async () => {
    const { profile, transportId } = mismatched();
    await failImport(profile.id);
    expect(getImportStatus().driveMismatch).toMatchObject({ profileId: profile.id, transportId });

    const { status } = await post(`/${profile.id}/transports/${transportId}/use-drive`, {});

    expect(status).toBe(200);
    expect(getProfileById(profile.id)?.deviceId).toBe('id-stranger');
    expect(getImportStatus().error).toBeNull();
    expect(getImportStatus().driveMismatch ?? null).toBeNull();
  });

  it('will not take a drive another telescope owns', async () => {
    const { profile, transportId } = mismatched('id-s30');
    const owner = createProfile({ name: 'S30 Pro', kind: 'seestar-s30', hostname: '' });
    setProfileDeviceId(owner.id, 'id-s30');

    const { status, body } = await post(`/${profile.id}/transports/${transportId}/use-drive`, {});

    expect(status).toBe(409);
    expect(body.error?.code).toBe('DRIVE_BELONGS_TO_OTHER');
    expect(getProfileById(profile.id)?.deviceId).toBe('id-s50');
  });

  it('is for administrators only', async () => {
    const { profile, transportId } = mismatched();
    const { status } = await post(`/${profile.id}/transports/${transportId}/use-drive`, {}, { 'x-test-role': 'viewer' });
    expect(status).toBe(403);
  });
});

describe('saving a telescope after a failed import', () => {
  it('clears that telescope\'s stored import error', async () => {
    const { profile } = mismatched();
    await failImport(profile.id);
    expect(getImportStatus().error).not.toBeNull();

    const res = await fetch(`${base}/${profile.id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trackDeviceIdentity: false }),
    });

    expect(res.status).toBe(200);
    expect(getImportStatus().error).toBeNull();
  });
});

// A DWARF Mini plugged in at the drive letter the S50 was saved with: the S50's scheduled import runs, then the Mini is added.
describe('adding a DWARF on a Seestar\'s old drive path', () => {
  function makeDwarfDrive(deviceId?: string): string {
    const dir = makeDrive(deviceId);
    fs.rmdirSync(path.join(dir, 'MyWorks'));
    fs.mkdirSync(path.join(dir, 'Astronomy'));
    return dir;
  }
  function s50At(localPath: string) {
    const s50 = createProfile({ name: 'S50', kind: 'seestar-s50', hostname: '', connectionType: 'local', localPath });
    setProfileDeviceId(s50.id, 'id-s50');
    invalidateActiveTransportCache(s50.id);
    return s50;
  }
  const idOn = (dir: string): string | null => {
    const file = path.join(dir, '.nebulis.dat');
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).deviceId : null;
  };
  const addMini = async (drive: string) => {
    const probe = await post('/probe-identity', { transport: { kind: 'local', localPath: drive } });
    const created = await post('', { name: 'Mini', model: 'DWARF Mini', kind: 'dwarf-mini', connectionType: 'local', localPath: drive });
    return { probe: probe.body.data, created };
  };

  it('is not marked by the Seestar\'s import, and is added as itself', async () => {
    const drive = makeDwarfDrive();
    const s50 = s50At(drive);
    expect(claimImportLock()).toBeTruthy();
    await runImport(undefined, undefined, { telescopeId: s50.id });
    expect(getImportStatus().error).toContain('looks like a DWARF drive');
    expect(idOn(drive)).toBeNull();

    const { probe, created } = await addMini(drive);
    expect(probe?.alreadyKnownProfileId).toBeNull();
    expect(created.status).toBe(200);
    expect(created.body.data?.pairing).toMatchObject({ status: 'paired' });
  });

  it('is added as itself when it was already marked with the Seestar\'s ID', async () => {
    const drive = makeDwarfDrive('id-s50');
    s50At(drive);

    const { probe, created } = await addMini(drive);

    expect(probe?.alreadyKnownProfileId).toBeNull();
    expect(created.status).toBe(200);
    expect(idOn(drive)).not.toBe('id-s50');
    expect(getAllProfiles().map(p => p.name).sort()).toEqual(['Mini', 'S50']);
  });

  it('cannot be added as a Seestar', async () => {
    const drive = makeDwarfDrive();

    const { status, body } = await post('', usbBody('S50 Pro', drive));

    expect(status).toBe(409);
    expect(body.error?.message).toContain('looks like a DWARF drive');
    expect(getAllProfiles()).toHaveLength(0);
  });
});
