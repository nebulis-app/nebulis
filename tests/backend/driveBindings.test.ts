/**
 * Two telescopes of one model, both plugged in over USB. The OS mounts them wherever it likes, so a USB path saved as a
 * plain folder is not an identity. These cover telling the drives apart by the ID written on each one: following a
 * drive that moved, refusing one that belongs to a different telescope, and pairing a drive when it is picked.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';

// Own DATA_DIR: the modules prepare statements against the database at load.
const H = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-bindings-test-'));
  process.env.DATA_DIR = dir;
  return { dir };
});

// Which drives are "mounted" is the one thing the tests decide; reading the ID off each drive stays real.
vi.mock('../../server/lib/driveEnumeration', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../server/lib/driveEnumeration')>();
  return { ...real, detectDrives: vi.fn(async () => []) };
});

import fs from 'fs';
import path from 'path';
import db from '../../server/lib/db';
import { detectDrives, type DetectedDrive } from '../../server/lib/driveEnumeration';
import { createProfile, getProfileById, setProfileDeviceId, type TelescopeProfile } from '../../server/lib/telescopes';
import { isProfileOnline } from '../../server/lib/library/transportOnline';
import { claimImportLock, getImportStatus, runImport } from '../../server/lib/library/import';
import { addTransport, selectActiveTransport, invalidateActiveTransportCache } from '../../server/lib/telescopeTransports';
import {
  refreshDriveBindings, prepareActiveTransport, bindProfileToDrive, checkDriveMatchesProfile, checkDriveForNewProfile,
  judgeStorageIdentity, resetDriveBindingScan,
} from '../../server/lib/driveBindings';

afterAll(() => fs.rmSync(H.dir, { recursive: true, force: true }));

let n = 0;
/** A folder that looks like a Seestar's storage, optionally already marked with a device ID. */
function makeDrive(deviceId?: string): string {
  const dir = fs.mkdtempSync(path.join(H.dir, `drive-${++n}-`));
  fs.mkdirSync(path.join(dir, 'MyWorks'));
  if (deviceId) {
    fs.writeFileSync(path.join(dir, '.nebulis.dat'), JSON.stringify({ deviceId, createdAt: new Date().toISOString(), model: 'x', appVersion: '0' }));
  }
  return dir;
}

function detected(mountPath: string, deviceId: string | null): DetectedDrive {
  return {
    mountPath, volumeName: path.basename(mountPath), looksLikeSeestar: true, looksLikeDwarf: false, looksLikeAsiair: false,
    alreadyKnownDeviceId: deviceId, alreadyKnownProfileId: null, alreadyKnownProfileName: null,
    totalBytes: 0, freeBytes: 0, writable: true,
  };
}

function mount(...drives: DetectedDrive[]) {
  vi.mocked(detectDrives).mockResolvedValue(drives);
}

/** A telescope with one USB connection and, optionally, an ID already paired to it. */
function telescope(name: string, usbPath: string, deviceId?: string, kind: TelescopeProfile['kind'] = 'seestar-s50'): TelescopeProfile {
  const profile = createProfile({ name, kind, hostname: '' });
  db.prepare('DELETE FROM telescopeTransports WHERE profileId = ?').run(profile.id);
  addTransport(profile.id, { kind: 'local', localPath: usbPath });
  if (deviceId) setProfileDeviceId(profile.id, deviceId);
  invalidateActiveTransportCache(profile.id);
  return getProfileById(profile.id)!;
}

beforeEach(() => {
  db.prepare('DELETE FROM telescopeTransports').run();
  db.prepare('DELETE FROM telescopeProfiles').run();
  invalidateActiveTransportCache();
  resetDriveBindingScan();
  mount();
});

describe('following a drive that moved', () => {
  it('sends each telescope to its own drive when the OS swapped where they mounted', async () => {
    const s50Drive = makeDrive('id-s50');
    const s30Drive = makeDrive('id-s30');
    // Each telescope's saved path now holds the other one's drive.
    const s50 = telescope('S50 Pro', s30Drive, 'id-s50');
    const s30 = telescope('S30 Pro', s50Drive, 'id-s30', 'seestar-s30');
    mount(detected(s50Drive, 'id-s50'), detected(s30Drive, 'id-s30'));

    await refreshDriveBindings({ force: true });

    expect(selectActiveTransport(s50.id)?.localPath).toBe(s50Drive);
    expect(selectActiveTransport(s30.id)?.localPath).toBe(s30Drive);
  });

  it('leaves a telescope alone when its drive is already at the saved path', async () => {
    const drive = makeDrive('id-a');
    const a = telescope('A', drive, 'id-a');
    mount(detected(drive, 'id-a'));
    await refreshDriveBindings({ force: true });
    expect(selectActiveTransport(a.id)?.localPath).toBe(drive);
  });
});

describe('refusing another telescope\'s drive', () => {
  it('stops an import when the saved path holds a drive that belongs to a different telescope', async () => {
    const s30Drive = makeDrive('id-s30');
    telescope('S30 Pro', s30Drive, 'id-s30', 'seestar-s30');
    // The S50's own drive is not plugged in; the S30's is sitting at the S50's saved path.
    const s50 = telescope('S50 Pro', s30Drive, 'id-s50');
    mount(detected(s30Drive, 'id-s30'));

    const prepared = await prepareActiveTransport(s50);

    expect(prepared.transport).toBeNull();
    expect(prepared.error).toContain('belongs to S30 Pro');
    expect(prepared.error).toContain('S50 Pro');
  });

  it('refuses a telescope that is not paired yet when the drive is already paired to another', async () => {
    const s30Drive = makeDrive('id-s30');
    telescope('S30 Pro', s30Drive, 'id-s30', 'seestar-s30');
    const fresh = telescope('Second Seestar', s30Drive);
    mount(detected(s30Drive, 'id-s30'));

    const prepared = await prepareActiveTransport(fresh);
    expect(prepared.error).toContain('belongs to S30 Pro');
  });

  it('uses the Wi-Fi connection instead when the USB drive is the wrong one', async () => {
    const s30Drive = makeDrive('id-s30');
    telescope('S30 Pro', s30Drive, 'id-s30', 'seestar-s30');
    const s50 = telescope('S50 Pro', s30Drive, 'id-s50');
    addTransport(s50.id, { kind: 'smb', hostname: '192.168.1.50' });
    invalidateActiveTransportCache(s50.id);
    mount(detected(s30Drive, 'id-s30'));

    const prepared = await prepareActiveTransport(s50);

    expect(prepared.error).toBeNull();
    expect(prepared.transport?.kind).toBe('smb');
  });

  it('checks the drive in front of it even when the scan is stale', async () => {
    const s30Drive = makeDrive('id-s30');
    telescope('S30 Pro', s30Drive, 'id-s30', 'seestar-s30');
    const s50 = telescope('S50 Pro', s30Drive, 'id-s50');
    const check = await checkDriveMatchesProfile(s50, s30Drive);
    expect(check.ok).toBe(false);
  });
});

describe('drives that cannot be told apart', () => {
  it('trusts a drive with no ID at its saved path, as before', async () => {
    const unmarked = makeDrive();
    const a = telescope('A', unmarked, 'id-a');
    mount(detected(unmarked, null));
    const prepared = await prepareActiveTransport(a);
    expect(prepared.error).toBeNull();
    expect(prepared.transport?.localPath).toBe(unmarked);
  });

  it('does nothing for a telescope that opted out of device identity', async () => {
    const s30Drive = makeDrive('id-s30');
    telescope('S30 Pro', s30Drive, 'id-s30', 'seestar-s30');
    const s50 = telescope('S50 Pro', s30Drive, 'id-s50');
    db.prepare('UPDATE telescopeProfiles SET trackDeviceIdentity = 0 WHERE id = ?').run(s50.id);
    mount(detected(s30Drive, 'id-s30'));
    const prepared = await prepareActiveTransport(getProfileById(s50.id)!);
    expect(prepared.error).toBeNull();
    expect(prepared.transport?.localPath).toBe(s30Drive);
  });
});

describe('what the ID on network storage says about the telescope', () => {
  const noId = () => createProfile({ name: 'S50', kind: 'seestar-s50', hostname: '192.168.1.5' });
  const withId = (name: string, id: string) => {
    const p = createProfile({ name, kind: 'seestar-s50', hostname: '192.168.1.6' });
    setProfileDeviceId(p.id, id);
    return getProfileById(p.id)!;
  };

  it('keeps going when the storage has no ID or this telescope\'s own', () => {
    const p = withId('S50', 'mine');
    expect(judgeStorageIdentity(p, null)).toEqual({ action: 'keep' });
    expect(judgeStorageIdentity(p, 'mine')).toEqual({ action: 'keep' });
  });

  it('lets a telescope with no ID take the one on storage nobody else owns', () => {
    expect(judgeStorageIdentity(noId(), 'fresh')).toEqual({ action: 'adopt', deviceId: 'fresh' });
  });

  it('does not let a telescope take an ID another telescope owns', () => {
    withId('S30', 'id-s30');
    expect(judgeStorageIdentity(noId(), 'id-s30')).toMatchObject({ action: 'warn', reason: 'other-telescope', ownerName: 'S30' });
  });

  it('warns, without refusing, when a paired telescope\'s storage carries another telescope\'s ID', () => {
    withId('S30', 'id-s30');
    expect(judgeStorageIdentity(withId('S50', 'mine'), 'id-s30')).toMatchObject({ action: 'warn', reason: 'other-telescope', ownerName: 'S30' });
  });

  it('warns about an ID nobody owns that differs from the telescope\'s, as a telescope first paired over USB can have', () => {
    expect(judgeStorageIdentity(withId('S50', 'mine'), 'left-by-old-import')).toMatchObject({ action: 'warn', reason: 'different-id', ownerName: null });
  });
});

describe('the transport an import would use, as drives come and go', () => {
  /** A telescope reachable over Wi-Fi and by USB at `usbPath`, which may not exist yet. */
  function dual(usbPath: string): TelescopeProfile {
    const profile = createProfile({ name: 'S50', kind: 'seestar-s50', hostname: '192.168.1.5' });
    addTransport(profile.id, { kind: 'local', localPath: usbPath, priority: 50 });
    invalidateActiveTransportCache(profile.id);
    return getProfileById(profile.id)!;
  }

  it('stops choosing a USB drive once it has been unplugged, without waiting out the cache', () => {
    const drive = makeDrive();
    const p = dual(drive);
    expect(selectActiveTransport(p.id)?.kind).toBe('local');
    fs.rmSync(drive, { recursive: true });
    expect(selectActiveTransport(p.id)?.kind).toBe('smb');
  });

  it('starts choosing a USB drive once the scan sees it plugged in', async () => {
    const drive = path.join(H.dir, `later-${++n}`);
    const p = dual(drive);
    expect(selectActiveTransport(p.id)?.kind).toBe('smb');

    fs.mkdirSync(path.join(drive, 'MyWorks'), { recursive: true });
    await refreshDriveBindings({ force: true });

    expect(selectActiveTransport(p.id)?.kind).toBe('local');
  });
});

describe('an ASIAIR stick, however the telescope points at it', () => {
  /** A volume root with the device's `ASIAir/` folder inside, optionally marked at the root the way the Mac marks it. */
  function stick(rootId?: string) {
    const root = fs.mkdtempSync(path.join(H.dir, `stick-${++n}-`));
    fs.mkdirSync(path.join(root, 'ASIAir', 'Autorun'), { recursive: true });
    if (rootId) fs.writeFileSync(path.join(root, '.nebulis.dat'), JSON.stringify({ deviceId: rootId, createdAt: new Date().toISOString(), model: 'asiair', appVersion: '0' }));
    return { root, sub: path.join(root, 'ASIAir') };
  }

  it('pairs a path inside ASIAir with the ID the Mac wrote at the root, without writing a second one', async () => {
    const { root, sub } = stick('mac-id');
    const asiair = telescope('ASIAIR', sub, undefined, 'asiair');
    const result = await bindProfileToDrive(asiair, sub);
    expect(result).toMatchObject({ status: 'paired', deviceId: 'mac-id', wrote: false });
    expect(getProfileById(asiair.id)?.deviceId).toBe('mac-id');
    expect(fs.existsSync(path.join(sub, '.nebulis.dat'))).toBe(false);
    expect(fs.readFileSync(path.join(root, '.nebulis.dat'), 'utf8')).toContain('mac-id');
  });

  it('marks an unmarked stick at the root, from either path', async () => {
    const { root, sub } = stick();
    const asiair = telescope('ASIAIR', sub, undefined, 'asiair');
    await bindProfileToDrive(asiair, sub);
    expect(fs.existsSync(path.join(root, '.nebulis.dat'))).toBe(true);
    expect(fs.existsSync(path.join(sub, '.nebulis.dat'))).toBe(false);
  });

  it('does not call the same stick a second drive when the telescope points at the volume and detection reports the folder', async () => {
    const { root, sub } = stick();
    const asiair = telescope('ASIAIR', root, 'id-asiair', 'asiair');
    mount({ ...detected(root, 'id-asiair'), asiairSubPath: 'ASIAir' });
    expect(sub.startsWith(root)).toBe(true);
    const result = await bindProfileToDrive(asiair, root);
    expect(result).toMatchObject({ status: 'paired', deviceId: 'id-asiair' });
  });

  it('recognizes the stick as the telescope\'s own whichever way its path was saved', async () => {
    const { root, sub } = stick('asiair-id');
    const asiair = telescope('ASIAIR', sub, 'asiair-id', 'asiair');
    expect(await checkDriveMatchesProfile(asiair, sub)).toEqual({ ok: true });
    expect(await checkDriveMatchesProfile(asiair, root)).toEqual({ ok: true });
    const other = telescope('Other', makeDrive(), 'other-id', 'seestar-s30');
    expect(await checkDriveMatchesProfile(other, sub)).toMatchObject({ ok: false });
  });
});

describe('a drive offered to a telescope that does not exist yet', () => {
  it('is refused when it already belongs to another telescope', async () => {
    const drive = makeDrive('id-s30');
    telescope('S30 Pro', drive, 'id-s30', 'seestar-s30');

    expect(await checkDriveForNewProfile(drive)).toMatchObject({ status: 'conflict', reason: 'other-telescope', ownerName: 'S30 Pro' });
    expect(fs.readFileSync(path.join(drive, '.nebulis.dat'), 'utf8')).toContain('id-s30');
  });

  it('passes an unmarked drive and writes nothing to it', async () => {
    const drive = makeDrive();
    expect(await checkDriveForNewProfile(drive)).toBeNull();
    expect(fs.existsSync(path.join(drive, '.nebulis.dat'))).toBe(false);
  });

  it('passes a drive whose ID no telescope owns, and a path that is not there', async () => {
    expect(await checkDriveForNewProfile(makeDrive('id-nobody'))).toBeNull();
    expect(await checkDriveForNewProfile(path.join(H.dir, 'not-mounted'))).toBeNull();
    expect(await checkDriveForNewProfile('')).toBeNull();
  });
});

describe('pairing a drive with a telescope', () => {
  it('marks an unmarked drive with the telescope\'s ID, so every later plug-in is recognized', async () => {
    const drive = makeDrive();
    const s50 = telescope('S50 Pro', drive);

    const result = await bindProfileToDrive(s50, drive);

    expect(result.status).toBe('paired');
    const onDrive = JSON.parse(fs.readFileSync(path.join(drive, '.nebulis.dat'), 'utf8')) as { deviceId: string };
    expect(getProfileById(s50.id)?.deviceId).toBe(onDrive.deviceId);
  });

  it('puts the telescope\'s existing ID on a new drive instead of inventing a second one', async () => {
    const drive = makeDrive();
    const s50 = telescope('S50 Pro', drive, 'id-from-wifi');
    await bindProfileToDrive(s50, drive);
    const onDrive = JSON.parse(fs.readFileSync(path.join(drive, '.nebulis.dat'), 'utf8')) as { deviceId: string };
    expect(onDrive.deviceId).toBe('id-from-wifi');
  });

  it('keeps two telescopes apart when both are paired one after the other', async () => {
    const driveA = makeDrive();
    const driveB = makeDrive();
    const a = telescope('S50 Pro', driveA);
    const b = telescope('S30 Pro', driveB, undefined, 'seestar-s30');
    await bindProfileToDrive(a, driveA);
    await bindProfileToDrive(b, driveB);
    expect(getProfileById(a.id)?.deviceId).not.toBe(getProfileById(b.id)?.deviceId);
  });

  it('refuses a drive that already belongs to another telescope, and changes nothing', async () => {
    const drive = makeDrive('id-s30');
    telescope('S30 Pro', drive, 'id-s30', 'seestar-s30');
    const s50 = telescope('S50 Pro', drive);

    const result = await bindProfileToDrive(s50, drive);

    expect(result).toMatchObject({ status: 'conflict', reason: 'other-telescope', ownerName: 'S30 Pro' });
    expect(getProfileById(s50.id)?.deviceId).toBeNull();
  });

  it('will not put one telescope\'s ID on a second drive while the first is still plugged in', async () => {
    const first = makeDrive('id-s50');
    const second = makeDrive();
    const s50 = telescope('S50 Pro', second, 'id-s50');
    mount(detected(first, 'id-s50'), detected(second, null));

    const result = await bindProfileToDrive(s50, second);

    expect(result).toMatchObject({ status: 'conflict', reason: 'telescope-paired-elsewhere', otherPath: first });
    expect(fs.existsSync(path.join(second, '.nebulis.dat'))).toBe(false);
  });

  it('pairs the new drive with a fresh ID when the person confirms they swapped it', async () => {
    const first = makeDrive('id-s50');
    const second = makeDrive();
    const s50 = telescope('S50 Pro', second, 'id-s50');
    mount(detected(first, 'id-s50'), detected(second, null));

    const result = await bindProfileToDrive(s50, second, { replace: true });

    expect(result.status).toBe('paired');
    const onDrive = JSON.parse(fs.readFileSync(path.join(second, '.nebulis.dat'), 'utf8')) as { deviceId: string };
    expect(onDrive.deviceId).not.toBe('id-s50');
    expect(getProfileById(s50.id)?.deviceId).toBe(onDrive.deviceId);
  });

  it('says so when the drive cannot be written to, and keeps the saved path as the identity', async () => {
    const drive = makeDrive();
    // A directory where the file would go makes the write fail whatever the user running the tests may do.
    fs.mkdirSync(path.join(drive, '.nebulis.dat'));
    const s50 = telescope('S50 Pro', drive);

    const result = await bindProfileToDrive(s50, drive);

    expect(result).toEqual({ status: 'unmarked', reason: 'read-only' });
    expect(getProfileById(s50.id)?.deviceId).toBeNull();
  });

  it('does not pair a telescope that opted out of device identity', async () => {
    const drive = makeDrive();
    const s50 = telescope('S50 Pro', drive);
    db.prepare('UPDATE telescopeProfiles SET trackDeviceIdentity = 0 WHERE id = ?').run(s50.id);
    const result = await bindProfileToDrive(getProfileById(s50.id)!, drive);
    expect(result).toEqual({ status: 'unmarked', reason: 'tracking-off' });
    expect(fs.existsSync(path.join(drive, '.nebulis.dat'))).toBe(false);
  });
});

describe('getting out of a refused drive', () => {
  it('stops refusing as soon as identity tracking is turned off', async () => {
    const s50 = telescope('S50 Pro', makeDrive('id-stranger'), 'id-s50');
    expect((await prepareActiveTransport(s50)).error).not.toBeNull();

    db.prepare('UPDATE telescopeProfiles SET trackDeviceIdentity = 0 WHERE id = ?').run(s50.id);
    const after = await prepareActiveTransport(getProfileById(s50.id)!);

    expect(after.error).toBeNull();
    expect(after.transport?.kind).toBe('local');
  });

  it('says which connection can be re-paired when no telescope owns the drive', async () => {
    const drive = makeDrive('id-stranger');
    const s50 = telescope('S50 Pro', drive, 'id-s50');

    const result = await prepareActiveTransport(s50);

    expect(result.mismatch).toMatchObject({ profileId: s50.id, path: drive });
    expect(result.mismatch?.transportId).toBeTruthy();
  });

  it('offers no re-pair for a drive another telescope owns', async () => {
    const s30Drive = makeDrive('id-s30');
    const s50 = telescope('S50 Pro', s30Drive, 'id-s50');
    telescope('S30 Pro', makeDrive(), 'id-s30', 'seestar-s30');

    const result = await prepareActiveTransport(s50);

    expect(result.error).toContain('S30 Pro');
    expect(result.mismatch ?? null).toBeNull();
  });
});

// A Dwarf plugged in at the drive letter a Seestar was saved with. The Seestar must not treat it as its own, and a mark
// it left there before this was checked must not stop the Dwarf being added.
describe('a drive of another kind of telescope', () => {
  function makeDwarfDrive(deviceId?: string): string {
    const dir = makeDrive(deviceId);
    fs.rmdirSync(path.join(dir, 'MyWorks'));
    fs.mkdirSync(path.join(dir, 'Astronomy'));
    fs.mkdirSync(path.join(dir, 'CALI_FRAME'));
    return dir;
  }
  const idOn = (dir: string): string | null => {
    const file = path.join(dir, '.nebulis.dat');
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).deviceId : null;
  };

  it('refuses to import from it, leaves it unmarked and offers no "use this drive"', async () => {
    const dwarf = makeDwarfDrive();
    const s50 = telescope('S50', dwarf, 'id-s50');

    const result = await prepareActiveTransport(s50);

    expect(result.transport).toBeNull();
    expect(result.error).toContain('looks like a DWARF drive');
    expect(result.mismatch).toBeUndefined();
    expect(idOn(dwarf)).toBeNull();
    expect(selectActiveTransport(s50.id)).toBeNull();
  });

  it('refuses it even when it already carries this telescope\'s ID, and does not follow that ID there', async () => {
    const dwarf = makeDwarfDrive('id-s50');
    const s50 = telescope('S50', path.join(H.dir, 'unplugged'), 'id-s50');
    mount(detected(dwarf, 'id-s50'));

    await refreshDriveBindings({ force: true });

    expect(selectActiveTransport(s50.id)).toBeNull();
    expect(await checkDriveMatchesProfile(s50, dwarf)).toMatchObject({ ok: false });
  });

  it('lets the Dwarf be added despite a mistaken mark, and gives the drive its own ID', async () => {
    const dwarf = makeDwarfDrive('id-s50');
    telescope('S50', dwarf, 'id-s50');

    expect(await checkDriveForNewProfile(dwarf)).toBeNull();
    const mini = createProfile({ name: 'Mini', kind: 'dwarf-mini', hostname: '' });
    const bound = await bindProfileToDrive(mini, dwarf);

    expect(bound).toMatchObject({ status: 'paired', wrote: true });
    expect(idOn(dwarf)).not.toBe('id-s50');
    expect(getProfileById(mini.id)!.deviceId).toBe(idOn(dwarf));
  });

  it('will not pair a Seestar with it', async () => {
    const dwarf = makeDwarfDrive();
    const s50 = telescope('S50', path.join(H.dir, 'unplugged'));

    expect(await bindProfileToDrive(s50, dwarf, { replace: true })).toMatchObject({ status: 'conflict', reason: 'wrong-kind' });
    expect(idOn(dwarf)).toBeNull();
  });

  it('still refuses a mistaken mark when the new telescope is the wrong kind too', async () => {
    const dwarf = makeDwarfDrive('id-s50');
    telescope('S50', dwarf, 'id-s50');
    const s30 = createProfile({ name: 'S30', kind: 'seestar-s30', hostname: '' });

    expect(await bindProfileToDrive(s30, dwarf)).toMatchObject({ status: 'conflict' });
    expect(idOn(dwarf)).toBe('id-s50');
  });

  it('says nothing about a telescope of no fixed layout', async () => {
    const custom = createProfile({ name: 'Rig', kind: 'other', hostname: '' });
    expect(await checkDriveMatchesProfile(custom, makeDwarfDrive())).toEqual({ ok: true });
  });
});

// A formatted SD card given the drive letter a telescope was saved with, or the empty folder an unmounted drive leaves on Linux.
describe('a drive with no telescope folders at the saved path', () => {
  const folder = (...dirs: string[]): string => {
    const dir = fs.mkdtempSync(path.join(H.dir, `card-${++n}-`));
    for (const d of dirs) fs.mkdirSync(path.join(dir, d));
    return dir;
  };
  const markFile = (dir: string) => path.join(dir, '.nebulis.dat');
  const marked = (dir: string) => fs.existsSync(markFile(dir));
  const importNow = async (p: TelescopeProfile) => {
    expect(claimImportLock()).toBe(true);
    await runImport(undefined, undefined, { telescopeId: p.id, manual: true });
    return getImportStatus();
  };

  it.each([
    ['a blank card, Seestar', 'seestar-s50', []],
    ['a camera card, Seestar', 'seestar-s50', ['DCIM']],
    ['a camera card, DWARF', 'dwarf-3', ['DCIM']],
    ['a blank card, ASIAIR', 'asiair', []],
  ] as const)('is not marked or imported from: %s', async (_label, kind, dirs) => {
    const card = folder(...dirs);
    const scope = telescope('Scope', card, undefined, kind);

    expect(await isProfileOnline(scope)).toBe(false);
    const status = await importNow(scope);

    expect(status.error).toContain('no telescope folders');
    expect(status.driveMismatch ?? null).toBeNull();
    expect(marked(card)).toBe(false);
    expect(getProfileById(scope.id)?.deviceId).toBeNull();
  });

  it('is left alone even when an earlier version put this telescope\'s ID on it', async () => {
    const card = folder();
    fs.writeFileSync(markFile(card), JSON.stringify({ deviceId: 'id-s50' }));
    const s50 = telescope('S50', card, 'id-s50');
    expect((await prepareActiveTransport(s50)).transport).toBeNull();
    expect(await isProfileOnline(s50)).toBe(false);
  });

  it('does not get in the way of Wi-Fi', async () => {
    const s50 = telescope('S50', folder(), 'id-s50');
    addTransport(s50.id, { kind: 'smb', hostname: '192.168.1.50' });
    expect(await prepareActiveTransport(s50)).toMatchObject({ error: null, transport: { kind: 'smb' } });
  });

  it('is refused when the USB connection is pinned', async () => {
    const card = folder();
    const s50 = telescope('S50', card, 'id-s50');
    db.prepare('UPDATE telescopeProfiles SET pinnedTransportId = (SELECT id FROM telescopeTransports WHERE profileId = ?) WHERE id = ?').run(s50.id, s50.id);
    invalidateActiveTransportCache();
    const result = await prepareActiveTransport(getProfileById(s50.id)!);
    expect(result.transport).toBeNull();
    expect(result.error).toContain('no telescope folders');
  });

  it('is not marked when picked, and is marked by the first import once the telescope has written its folders', async () => {
    const card = folder();
    const s50 = telescope('S50', card);
    expect(await bindProfileToDrive(s50, card, { replace: true })).toEqual({ status: 'unmarked', reason: 'no-telescope-folders' });
    expect(marked(card)).toBe(false);

    fs.mkdirSync(path.join(card, 'MyWorks'));
    expect((await importNow(s50)).error).toBeNull();
    expect(marked(card)).toBe(true);
  });

  it('keeps a telescope of no fixed layout importing, but marks its drive only when it is picked', async () => {
    const drive = folder();
    const rig = telescope('Rig', drive, undefined, 'other');
    expect(await isProfileOnline(rig)).toBe(true);
    expect((await importNow(rig)).error).toBeNull();
    expect(marked(drive)).toBe(false);
    expect(await bindProfileToDrive(rig, drive)).toMatchObject({ status: 'paired', wrote: true });
  });

  it.skipIf(process.getuid?.() === 0 || process.platform === 'win32')('is not what a drive that cannot be read is taken for', async () => {
    const locked = makeDrive();
    const s50 = telescope('S50', locked, 'id-s50');
    fs.chmodSync(locked, 0o000);
    const check = await checkDriveMatchesProfile(s50, locked);
    fs.chmodSync(locked, 0o700);
    expect(check).toEqual({ ok: true });
  });
});

describe('what auto-import takes for a plugged-in telescope', () => {
  it('follows the drive to where it is mounted now', async () => {
    const drive = makeDrive('id-s50');
    const s50 = telescope('S50', path.join(H.dir, 'old-letter'), 'id-s50');
    expect(await isProfileOnline(s50)).toBe(false);
    resetDriveBindingScan();
    mount(detected(drive, 'id-s50'));
    expect(await isProfileOnline(s50)).toBe(true);
  });

  it('skips another telescope\'s drive, but runs for one only a person can settle', async () => {
    const s30Drive = makeDrive('id-s30');
    telescope('S30', s30Drive, 'id-s30', 'seestar-s30');
    expect(await isProfileOnline(telescope('S50', s30Drive, 'id-s50'))).toBe(false);
    resetDriveBindingScan();
    expect(await isProfileOnline(telescope('S50 b', makeDrive('id-nobody'), 'id-s50b'))).toBe(true);
  });

  it('does not list every volume while the drive is where it was saved', async () => {
    const s50 = telescope('S50', makeDrive('id-s50'), 'id-s50');
    vi.mocked(detectDrives).mockClear();
    expect((await prepareActiveTransport(s50)).error).toBeNull();
    expect(detectDrives).not.toHaveBeenCalled();
  });
});

describe('a USB telescope whose drive is not plugged in', () => {
  const syncNow = async (p: TelescopeProfile) => {
    expect(claimImportLock()).toBe(true);
    await runImport(undefined, undefined, { telescopeId: p.id, manual: true });
    return getImportStatus();
  };
  const unplugged = () => path.join(H.dir, `unplugged-${++n}`);

  it('fails the sync and names the path, instead of finishing with no files', async () => {
    const at = unplugged();
    const status = await syncNow(telescope('Porch', at));
    expect(status.running).toBe(false);
    expect(status.error).toContain('Porch');
    expect(status.error).toContain(at);
  });

  it('says the same when that USB connection is pinned', async () => {
    const at = unplugged();
    const p = telescope('Porch', at);
    const [usb] = db.prepare<[string], { id: string }>('SELECT id FROM telescopeTransports WHERE profileId = ?').all(p.id);
    db.prepare('UPDATE telescopeProfiles SET pinnedTransportId = ? WHERE id = ?').run(usb.id, p.id);
    invalidateActiveTransportCache(p.id);
    expect((await syncNow(getProfileById(p.id)!)).error).toContain(at);
  });

  it('says the same for a telescope saved before connections had their own rows', async () => {
    const at = unplugged();
    const p = telescope('Porch', at);
    db.prepare('DELETE FROM telescopeTransports WHERE profileId = ?').run(p.id);
    db.prepare("UPDATE telescopeProfiles SET connectionType = 'local', localPath = ? WHERE id = ?").run(at, p.id);
    invalidateActiveTransportCache(p.id);
    expect((await syncNow(getProfileById(p.id)!)).error).toContain(at);
  });

  it('fails when the saved path is inside the telescope\'s folder rather than above it', async () => {
    const p = telescope('Porch', path.join(makeDrive(), 'MyWorks'));
    db.prepare('UPDATE telescopeProfiles SET trackDeviceIdentity = 0 WHERE id = ?').run(p.id);
    expect((await syncNow(getProfileById(p.id)!)).error).toContain('MyWorks');
  });

  it('still uses Wi-Fi when there is one', async () => {
    const p = telescope('Porch', unplugged());
    addTransport(p.id, { kind: 'smb', hostname: '192.0.2.10' });
    expect(await prepareActiveTransport(p)).toMatchObject({ error: null, transport: { kind: 'smb' } });
  });
});
