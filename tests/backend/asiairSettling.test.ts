import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const listing = vi.hoisted(() => ({ entries: [] as { name: string; type: 'file' | 'dir'; size?: number; mtime?: string }[] }));
vi.mock('../../server/lib/smb.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../../server/lib/smb')>()),
  smbListDir: vi.fn(async () => listing.entries),
}));

import { ASIAIR_SETTLE_MS, asiairFileIsSettling, listAsiairObjectFiles, type AsiairDiscoveredObject } from '../../server/lib/walkers/asiairWalker';
import type { TelescopeProfile } from '../../server/lib/telescopes';

/** Frames as an ASIAIR lists them during a night: it rewrites each one 10 to 15 s after the exposure, with its plate solution. */
const NOW = Date.parse('2026-11-30T18:13:47Z');
const at = (secondsAgo: number) => new Date(NOW - secondsAgo * 1000).toISOString();
const frame = (n: number, mtime?: string) => ({
  name: `Light_NGC 869_60.0s_Bin1_None_gain100_20261130-1913${n}_15.6deg_-8.0C_00${n}.fit`, type: 'file' as const, size: 16594560, mtime,
});

const object = { folderName: 'NGC 869', _asiairSources: [{ dir: 'Plan/Light/NGC 869', isLive: false }] } as unknown as AsiairDiscoveredObject;
const profile = (connectionType: 'smb' | 'local') => ({ id: `settling-${connectionType}`, kind: 'asiair', connectionType }) as TelescopeProfile;
const listed = async (connectionType: 'smb' | 'local') =>
  (await listAsiairObjectFiles(profile(connectionType), object)).subFiles.map(f => f.name.slice(-6, -4));

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }); });
afterEach(() => { vi.useRealTimers(); });

describe('asiairFileIsSettling', () => {
  it('holds back a file written within the last minute', () => {
    expect(asiairFileIsSettling(at(5), NOW)).toBe(true);
    expect(asiairFileIsSettling(at(ASIAIR_SETTLE_MS / 1000 - 1), NOW)).toBe(true);
    expect(asiairFileIsSettling(at(ASIAIR_SETTLE_MS / 1000), NOW)).toBe(false);
  });

  it('never holds back a file with no date, or from a device whose clock is far ahead', () => {
    expect(asiairFileIsSettling(undefined, NOW)).toBe(false);
    expect(asiairFileIsSettling('not a date', NOW)).toBe(false);
    expect(asiairFileIsSettling(at(-5), NOW)).toBe(true);
    expect(asiairFileIsSettling(at(-600), NOW)).toBe(false);
  });
});

describe('listing an ASIAIR that is imaging', () => {
  it('leaves the frame it may still be writing to the next import', async () => {
    listing.entries = [frame(31, at(130)), frame(32, at(68)), frame(33, at(6)), frame(34)];
    expect(await listed('smb')).toEqual(['31', '32', '34']);
    vi.setSystemTime(NOW + 60_000);
    expect(await listed('smb')).toEqual(['31', '32', '33', '34']);
  });

  it('takes everything from a folder on this computer', async () => {
    listing.entries = [frame(32, at(68)), frame(33, at(6))];
    expect(await listed('local')).toEqual(['32', '33']);
  });
});
