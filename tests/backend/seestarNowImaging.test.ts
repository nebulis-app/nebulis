import { beforeEach, describe, expect, it, vi } from 'vitest';

const smbListDir = vi.hoisted(() => vi.fn());
vi.mock('../../server/lib/smb.js', () => ({ smbListDir }));

import { getNowImaging, nearestObject, offsetFromObject } from '../../server/lib/seestar/nowImaging';
import type { TelescopeProfile } from '../../server/lib/telescopes';

let n = 0;
const profileOf = (kind = 'seestar-s50-pro') => ({ id: `scope-${++n}`, kind, hostname: 'seestar.local' }) as unknown as TelescopeProfile;

const NOW = Date.parse('2026-10-29T01:40:00Z');
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();

const frame = (target: string, stamp: string, mtime: string, exposure = '30.0s', filter = 'IRCUT') => ({
  name: `Light_${target}_${exposure}_${filter}_${stamp}.fit`, type: 'file' as const, size: 16_594_560, mtime,
});

/** A share with the given folders (name to mtime) and, for each, its files. */
function share(folders: Record<string, { mtime: string; files?: ReturnType<typeof frame>[] }>) {
  smbListDir.mockImplementation(async (path: string) => {
    if (path === 'MyWorks') return Object.entries(folders).map(([name, f]) => ({ name, type: 'dir', mtime: f.mtime }));
    const folder = path.replace('MyWorks/', '');
    return folders[folder]?.files ?? [];
  });
}

beforeEach(() => { smbListDir.mockReset(); });

describe('what the telescope is imaging, from its share', () => {
  it('names the newest folder, counts tonight\'s frames and says it is imaging', async () => {
    share({
      'M 31_sub': { mtime: '2026-10-25T08:00:00Z', files: [frame('M 31', '20261025-030000', '2026-10-25T08:00:00Z')] },
      'NGC 925_sub': {
        mtime: ago(20),
        files: [
          frame('NGC 925', '20261028-195301', ago(2400)),
          frame('NGC 925', '20261028-195325', ago(2370)),
          frame('NGC 925', '20261028-202128', ago(20)),
        ],
      },
    });
    const got = await getNowImaging({ profile: profileOf(), position: null, now: NOW });
    expect(got.shareState).toBe('ok');
    expect(got).toMatchObject({ imaging: true, source: 'share', objectId: 'NGC925', targetName: 'NGC 925' });
    expect(got.session).toMatchObject({ frames: 3, integrationS: 90, exposureS: 30, filter: 'IRCUT', secondsSinceLastFrame: 20 });
  });

  it('names the target, not the file, when the newest frame is one the telescope rejected', async () => {
    share({ 'M106_sub': { mtime: ago(20), files: [frame('M106', '20261028-195301', ago(60), '10.0s'), frame('M106', '20261028-195325', ago(20), '10.0s', 'IRCUT_failed')] } });
    const got = await getNowImaging({ profile: profileOf(), position: null, now: NOW });
    expect(got).toMatchObject({ objectId: 'M106', targetName: 'M106' });
    expect(got.session).toMatchObject({ exposureS: 10, filter: 'IRCUT', frames: 2 });
  });

  it('reads a millisecond exposure as thousandths of a second', async () => {
    share({ 'Moon_sub': { mtime: ago(20), files: [frame('Moon', '20261028-200000', ago(20), '5ms')] } });
    const got = await getNowImaging({ profile: profileOf(), position: null, now: NOW });
    expect(got.session).toMatchObject({ exposureS: 0.005, integrationS: 0.005 });
  });

  it('identifies the object from the mount when the telescope only calls it Target', async () => {
    share({ 'Target_sub': { mtime: ago(20), files: [frame('Target', '20261029-013900', ago(20))] } });
    // M31 is at 00h42m +41°16′; the scope is writing a folder called Target.
    const got = await getNowImaging({ profile: profileOf(), position: { raDeg: 10.68, decDeg: 41.27 }, now: NOW });
    expect(got).toMatchObject({ imaging: true, source: 'share', objectId: 'M31' });
    expect(got.targetName).not.toBe('Target');
  });

  it('counts a night across midnight as one, and leaves out the night before', async () => {
    share({
      'M 42_sub': {
        mtime: ago(10),
        files: [
          frame('M 42', '20261027-231000', ago(90_000)),   // the night before
          frame('M 42', '20261028-220000', ago(9_000)),    // this night, evening
          frame('M 42', '20261029-003000', ago(3_000)),    // this night, after midnight
          frame('M 42', '20261029-013900', ago(10)),
        ],
      },
    });
    const got = await getNowImaging({ profile: profileOf(), position: null, now: NOW });
    expect(got.session?.frames).toBe(3);
    expect(got.session?.integrationS).toBe(90);
  });

  it('is not imaging when the last frame is old, but still names the folder\'s object by position', async () => {
    share({ 'M 45_sub': { mtime: ago(600), files: [frame('M 45', '20261028-200000', ago(600))] } });
    // The mount is pointed at M45 (56.87 deg, +24.1 deg), so the position names it even though nothing is being written.
    const got = await getNowImaging({ profile: profileOf(), position: { raDeg: 56.87, decDeg: 24.105 }, now: NOW });
    expect(got.imaging).toBe(false);
    expect(got.source).toBe('position');
    expect(got.objectId).toBe('M45');
    expect(got.session).toBeNull();
  });

  it('does not list the files of a folder nothing has been written to for a long time', async () => {
    share({ 'M 31_sub': { mtime: ago(3 * 3600), files: [frame('M 31', '20261028-200000', ago(3 * 3600))] } });
    const got = await getNowImaging({ profile: profileOf(), position: null, now: NOW });
    expect(got).toMatchObject({ imaging: false, source: null, objectId: null });
    expect(smbListDir).toHaveBeenCalledTimes(1);
  });

  it('reads a mosaic or a space in the name as the base object', async () => {
    share({ 'M 31_mosaic_sub': { mtime: ago(5), files: [frame('M 31_mosaic', '20261029-013900', ago(5))] } });
    const got = await getNowImaging({ profile: profileOf(), position: null, now: NOW });
    expect(got.objectId).toBe('M31');
    expect(got.targetName).toBe('M 31_mosaic');
  });

  it('reports no offset for a mosaic: the mount is meant to move from panel to panel', async () => {
    share({ 'M 31_mosaic_sub': { mtime: ago(5), files: [frame('M 31_mosaic', '20261029-013900', ago(5))] } });
    // 0.2 degrees east of M31 (J2000 10.6847 deg, +41.2691 deg), which would read as about 12 arcminutes otherwise.
    const got = await getNowImaging({ profile: profileOf(), position: { raDeg: 10.6847 + 0.2 / Math.cos((41.2691 * Math.PI) / 180), decDeg: 41.2691 }, now: NOW });
    expect(got.imaging).toBe(true);
    expect(got.offsetArcmin).toBeNull();
  });

  it('allows for a long exposure: three exposures, not 150 seconds, is how long it stays "imaging"', async () => {
    share({ 'NGC 925_sub': { mtime: ago(200), files: [frame('NGC 925', '20261029-013640', ago(200), '120.0s')] } });
    const got = await getNowImaging({ profile: profileOf(), position: null, now: NOW });
    expect(got.imaging).toBe(true);
    expect(got.session?.exposureS).toBe(120);
  });

  it('falls back to the position when the share cannot be read, or reports no folder times', async () => {
    smbListDir.mockRejectedValue(new Error('SMB connection failed'));
    const unreadable = await getNowImaging({ profile: profileOf(), position: { raDeg: 56.87, decDeg: 24.105 }, now: NOW });
    expect(unreadable.shareState).toBe('unavailable');
    expect(unreadable).toMatchObject({ imaging: false, source: 'position', objectId: 'M45' });

    smbListDir.mockReset();
    smbListDir.mockImplementation(async () => [{ name: 'M 45_sub', type: 'dir' }]);
    const noTimes = await getNowImaging({ profile: profileOf(), position: { raDeg: 56.87, decDeg: 24.105 }, now: NOW });
    expect(noTimes).toMatchObject({ imaging: false, source: 'position', objectId: 'M45' });
  });

  it('reports how far the mount is from the object\'s catalog position', async () => {
    share({ 'NGC 925_sub': { mtime: ago(10), files: [frame('NGC 925', '20261029-013900', ago(10))] } });
    // 0.2 degrees east of NGC 925 (J2000 36.8204 deg, +33.5792 deg).
    const got = await getNowImaging({ profile: profileOf(), position: { raDeg: 36.8204 + 0.2 / Math.cos((33.5792 * Math.PI) / 180), decDeg: 33.5792 }, now: NOW });
    expect(got.offsetArcmin).toBeGreaterThan(11.5);
    expect(got.offsetArcmin).toBeLessThan(12.5);
  });
});

describe('a capture that stopped', () => {
  it('is reported as stalled once it has been quiet for several exposures', async () => {
    share({ 'NGC 925_sub': { mtime: ago(420), files: [frame('NGC 925', '20261029-013000', ago(420))] } });
    const got = await getNowImaging({ profile: profileOf(), position: null, now: NOW });
    expect(got.imaging).toBe(false);
    expect(got.stalled).toEqual({ sinceS: 420 });
  });

  it('is not stalled while frames arrive, while it is between frames, or when the mount was parked', async () => {
    share({ 'NGC 925_sub': { mtime: ago(20), files: [frame('NGC 925', '20261029-013900', ago(20))] } });
    expect((await getNowImaging({ profile: profileOf(), position: null, now: NOW })).stalled).toBeNull();

    share({ 'NGC 925_sub': { mtime: ago(200), files: [frame('NGC 925', '20261029-013600', ago(200))] } });
    expect((await getNowImaging({ profile: profileOf(), position: null, now: NOW })).stalled).toBeNull();

    share({ 'NGC 925_sub': { mtime: ago(900), files: [frame('NGC 925', '20261029-012500', ago(900))] } });
    expect((await getNowImaging({ profile: profileOf(), position: null, parked: true, now: NOW })).stalled).toBeNull();
  });

  it('counts from the start of the run going now, not from the last frame of the run before', async () => {
    share({ 'NGC 925_sub': { mtime: ago(720), files: [frame('NGC 925', '20261029-012800', ago(720))] } });
    const justStarted = await getNowImaging({ profile: profileOf(), position: null, runStartedAtMs: NOW - 75_000, now: NOW });
    expect(justStarted.stalled).toBeNull();
    // Still no frame well into the new run: that is a stall, as long as this run has waited.
    const long = await getNowImaging({ profile: profileOf(), position: null, runStartedAtMs: NOW - 400_000, now: NOW });
    expect(long.stalled).toEqual({ sinceS: 400 });
  });

  it('is over, not stalled, after most of an hour', async () => {
    share({ 'NGC 925_sub': { mtime: ago(3000), files: [frame('NGC 925', '20261029-005000', ago(3000))] } });
    expect((await getNowImaging({ profile: profileOf(), position: null, now: NOW })).stalled).toBeNull();
  });

  it('is not a stall while the telescope is only previewing, since a preview writes no frames', async () => {
    share({ 'NGC 925_sub': { mtime: ago(1740), files: [frame('NGC 925', '20261029-011000', ago(1740))] } });
    const preview = await getNowImaging({ profile: profileOf(), position: null, stacking: false, now: NOW });
    expect(preview.stalled).toBeNull();
    // The telescope could not be asked, so the quiet share is still worth reporting.
    const unknown = await getNowImaging({ profile: profileOf(), position: null, now: NOW });
    expect(unknown.stalled).toEqual({ sinceS: 1740 });
  });
});

describe('a run a person stopped', () => {
  it('is not imaging when the stop came after the newest frame, even though that frame is under 150 seconds old', async () => {
    share({ 'NGC 925_sub': { mtime: ago(100), files: [frame('NGC 925', '20261029-013820', ago(100))] } });
    const got = await getNowImaging({ profile: profileOf(), position: null, stoppedAtMs: NOW - 60_000, now: NOW });
    expect(got.imaging).toBe(false);
    expect(got.stalled).toBeNull();
  });

  it('says nothing about a stall once the quiet stretch is long enough to count as one', async () => {
    share({ 'NGC 925_sub': { mtime: ago(420), files: [frame('NGC 925', '20261029-013300', ago(420))] } });
    const got = await getNowImaging({ profile: profileOf(), position: null, stoppedAtMs: NOW - 400_000, now: NOW });
    expect(got.imaging).toBe(false);
    expect(got.stalled).toBeNull();
  });

  it('is imaging again when a frame is newer than the stop', async () => {
    share({ 'NGC 925_sub': { mtime: ago(20), files: [frame('NGC 925', '20261029-013900', ago(20))] } });
    const got = await getNowImaging({ profile: profileOf(), position: null, stoppedAtMs: NOW - 60_000, now: NOW });
    expect(got.imaging).toBe(true);
  });
});

describe('a telescope that says nothing is running', () => {
  it('is not imaging, even with a frame under 150 seconds old (a plan that just ended)', async () => {
    share({ 'NGC 925_sub': { mtime: ago(40), files: [frame('NGC 925', '20261028-202100', ago(40))] } });
    const got = await getNowImaging({ profile: profileOf(), position: null, idle: true, now: NOW });
    expect(got.imaging).toBe(false);
    expect(got.stalled).toBeNull();
  });
});

describe('the object nearest where the mount points', () => {
  it('finds M45 when the mount points at the Pleiades', () => {
    expect(nearestObject({ raDeg: 56.87, decDeg: 24.105 }, 2.45)?.id).toBe('M45');
  });

  it('measures arcminutes from a catalog object, and says nothing for one the catalog lacks', () => {
    expect(offsetFromObject({ raDeg: 56.87, decDeg: 24.105 }, 'M45')).toBeLessThan(2);
    expect(offsetFromObject({ raDeg: 1, decDeg: 1 }, 'NotAnObject99')).toBeNull();
  });
});
