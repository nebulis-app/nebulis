import { describe, expect, it } from 'vitest';
import {
  CLEANUP_CHECK_EVERY_MS, CLEANUP_RECENT_MS, CLEANUP_TARGET_MB, CLEANUP_TRIGGER_MB, CLEANUP_TRIGGER_MINUTES,
  ScopeAutoCleanup, foldersToFree, runCleanup, wantsCleanup,
  type AutoCleanupDeps, type CleanupCandidate, type CleanupContext, type CleanupRunDeps,
} from '../../server/lib/seestar/scopeAutoCleanup';
import { SCOPE_SYNC_DEFAULTS, type ScopeSyncConfig } from '../../server/lib/seestar/scopeSyncConfig';
import type { TelescopeProfile } from '../../server/lib/telescopes';
import type { SubFolderResult, SubFolderScan } from '../../server/lib/seestar/subFrameCleanup';

const NOW = Date.parse('2026-12-31T02:00:00.000Z');
const DAY = 24 * 3600_000;
const MB = 1024 * 1024;
const GB = 1024 * MB;

const folder = (name: string, overrides: Partial<CleanupCandidate> = {}): CleanupCandidate => ({
  name,
  bytes: 1_000_000_000,
  mtimeMs: NOW - DAY,
  copied: 10,
  notCopied: 0,
  frames: 10,
  hasFolders: false,
  ...overrides,
});

describe('wantsCleanup', () => {
  it('does nothing when free space is unknown', () => {
    expect(wantsCleanup({ freeMb: null, minutesLeft: null })).toBe(false);
    expect(wantsCleanup({ freeMb: null, minutesLeft: 1 })).toBe(false);
  });

  it('waits until free space is under the trigger or the imaging left is under the minutes line', () => {
    expect(wantsCleanup({ freeMb: 3000, minutesLeft: 25 })).toBe(false);
    expect(wantsCleanup({ freeMb: CLEANUP_TRIGGER_MB, minutesLeft: CLEANUP_TRIGGER_MINUTES })).toBe(false);
    expect(wantsCleanup({ freeMb: CLEANUP_TRIGGER_MB - 1, minutesLeft: 40 })).toBe(true);
    expect(wantsCleanup({ freeMb: 3000, minutesLeft: CLEANUP_TRIGGER_MINUTES - 1 })).toBe(true);
    expect(wantsCleanup({ freeMb: 3000, minutesLeft: null })).toBe(false);
  });

  it('never triggers once free space is already at the target, even if the forecast says few minutes remain', () => {
    expect(wantsCleanup({ freeMb: CLEANUP_TARGET_MB, minutesLeft: 1 })).toBe(false);
    expect(wantsCleanup({ freeMb: 6000, minutesLeft: 2 })).toBe(false);
  });
});

describe('foldersToFree', () => {
  const opts = (freeMb: number, activeFolder: string | null = 'M31_sub') => ({ freeMb, activeFolder, now: NOW });

  it('does nothing when there is already enough free space', () => {
    expect(foldersToFree([folder('M42_sub')], opts(CLEANUP_TARGET_MB))).toEqual([]);
  });

  it('never picks a folder that is not fully copied, holds folders, has no frames, or has no folder time', () => {
    const folders = [
      folder('uncopied_sub', { notCopied: 1 }),
      folder('nested_sub', { hasFolders: true }),
      folder('preview_sub', { frames: 0 }),
      folder('notime_sub', { mtimeMs: null }),
      folder('zero_sub', { mtimeMs: 0 }),
    ];
    expect(foldersToFree(folders, opts(1000))).toEqual([]);
  });

  it('never picks the folder being captured, nor one changed too recently', () => {
    const folders = [
      folder('M31_sub', { mtimeMs: NOW - 2 * DAY }),
      folder('recent_sub', { mtimeMs: NOW - CLEANUP_RECENT_MS + 1 }),
      folder('edge_sub', { mtimeMs: NOW - CLEANUP_RECENT_MS }),
    ];
    expect(foldersToFree(folders, opts(1000))).toEqual(['edge_sub']);
  });

  it('picks whole folders oldest first and stops once the target is reached', () => {
    const folders = [
      folder('newer_sub', { bytes: 3000 * MB, mtimeMs: NOW - DAY }),
      folder('oldest_sub', { bytes: 1500 * MB, mtimeMs: NOW - 3 * DAY }),
      folder('middle_sub', { bytes: 2000 * MB, mtimeMs: NOW - 2 * DAY }),
    ];
    // Free 2000 MB needs 3120 MB more: 1500 + 2000 = 3500 MB reaches it, so the newest folder is left alone.
    expect(foldersToFree(folders, opts(2000))).toEqual(['oldest_sub', 'middle_sub']);
  });

  it('does nothing when the active folder is unknown', () => {
    expect(foldersToFree([folder('M42_sub')], opts(1000, null))).toEqual([]);
  });

  it('converts folder bytes to megabytes when comparing with the free space', () => {
    // A tiny 3.2 MB folder must not count as 3.2 million MB: from 2000 MB free it cannot reach the target, so the next folder is
    // picked too. Reading bytes as megabytes would stop after the tiny folder.
    const folders = [
      folder('tiny_sub', { bytes: Math.round(3.2 * MB), mtimeMs: NOW - 2 * DAY }),
      folder('big_sub', { bytes: 4 * GB, mtimeMs: NOW - DAY }),
    ];
    expect(foldersToFree(folders, opts(2000))).toEqual(['tiny_sub', 'big_sub']);
  });

  it('picks all safe folders when they cannot reach the target', () => {
    const folders = [folder('a_sub', { bytes: 1000 * MB }), folder('b_sub', { bytes: 1000 * MB })];
    expect(foldersToFree(folders, opts(1000))).toEqual(['a_sub', 'b_sub']);
  });
});

function harness(overrides: Partial<AutoCleanupDeps> = {}, config: Partial<ScopeSyncConfig> = {}) {
  const calls: Array<{ id: string; ctx: CleanupContext }> = [];
  let now = NOW;
  const deps: AutoCleanupDeps = {
    scopes: () => [{ id: 't1', host: '10.0.0.5' }],
    config: () => ({ ...SCOPE_SYNC_DEFAULTS, autoDeleteSubFrames: true, ...config }),
    imaging: async () => ({ imaging: true, folder: 'M31_sub' }),
    freeMb: async () => 2000,
    forecast: () => ({ freeMb: 2000, mbPerMinute: 100, minutesLeft: 9, basis: 'estimate', sessions: 0 }),
    clean: async (id, ctx) => {
      calls.push({ id, ctx });
      return [{ name: 'M42_sub', files: 10, bytesFreed: 2_000_000_000, uncopied: 0, error: null }];
    },
    now: () => now,
    ...overrides,
  };
  return { cleaner: new ScopeAutoCleanup(deps), calls, advance: (ms: number) => { now += ms; } };
}

describe('ScopeAutoCleanup tick', () => {
  it('deletes nothing while the switch is off, even when imaging and low on space', async () => {
    const { cleaner, calls } = harness({}, { autoDeleteSubFrames: false });
    await cleaner.tick();
    expect(calls).toEqual([]);
  });

  it('deletes nothing when the scope is not actively imaging, or its share could not be read', async () => {
    const idle = harness({ imaging: async () => ({ imaging: false, folder: 'M42_sub' }) });
    await idle.cleaner.tick();
    expect(idle.calls).toEqual([]);
    const unknown = harness({ imaging: async () => null });
    await unknown.cleaner.tick();
    expect(unknown.calls).toEqual([]);
  });

  it('deletes nothing when space is not low yet', async () => {
    const { cleaner, calls } = harness({
      freeMb: async () => 4000,
      forecast: () => ({ freeMb: 4000, mbPerMinute: 100, minutesLeft: 30, basis: 'estimate', sessions: 0 }),
    });
    await cleaner.tick();
    expect(calls).toEqual([]);
  });

  it('deletes nothing when free space is unknown', async () => {
    const { cleaner, calls } = harness({
      freeMb: async () => null,
      forecast: () => ({ freeMb: null, mbPerMinute: null, minutesLeft: null, basis: 'estimate', sessions: 0 }),
    });
    await cleaner.tick();
    expect(calls).toEqual([]);
  });

  it('runs the cleanup while imaging and low, passing the free space, active folder and time', async () => {
    const { cleaner, calls } = harness();
    await cleaner.tick();
    expect(calls).toEqual([{ id: 't1', ctx: { freeMb: 2000, activeFolder: 'M31_sub', now: NOW } }]);
  });

  it('polls the share at most once per cooldown, even while idle or high on space', async () => {
    let imagingCalls = 0;
    const { cleaner, advance } = harness({
      imaging: async () => { imagingCalls++; return { imaging: false, folder: null }; },
    });
    await cleaner.tick();
    await cleaner.tick();
    expect(imagingCalls).toBe(1);
    advance(CLEANUP_CHECK_EVERY_MS);
    await cleaner.tick();
    expect(imagingCalls).toBe(2);
  });

  it('deletes nothing when the active folder is not known', async () => {
    const { cleaner, calls } = harness({ imaging: async () => ({ imaging: true, folder: null }) });
    await cleaner.tick();
    expect(calls).toEqual([]);
  });

  it('waits its cooldown before checking the same telescope again', async () => {
    const { cleaner, calls, advance } = harness();
    await cleaner.tick();
    await cleaner.tick();
    expect(calls).toHaveLength(1);
    advance(CLEANUP_CHECK_EVERY_MS);
    await cleaner.tick();
    expect(calls).toHaveLength(2);
  });

  it('does not throw when the share or the delete fails, and waits the cooldown before trying again', async () => {
    let failImaging = true;
    let failClean = false;
    const { cleaner, calls, advance } = harness({
      imaging: async () => { if (failImaging) throw new Error('share unreachable'); return { imaging: true, folder: 'M31_sub' }; },
      clean: async (id, ctx) => {
        calls.push({ id, ctx });
        if (failClean) throw new Error('share went away');
        return [];
      },
    });
    await expect(cleaner.tick()).resolves.toBeUndefined();
    expect(calls).toEqual([]);
    await cleaner.tick(); // still cooling down after the failure
    expect(calls).toEqual([]);
    advance(CLEANUP_CHECK_EVERY_MS);
    failImaging = false;
    failClean = true;
    await expect(cleaner.tick()).resolves.toBeUndefined();
    expect(calls).toHaveLength(1);
    await cleaner.tick(); // a failed delete also waits the cooldown
    expect(calls).toHaveLength(1);
    advance(CLEANUP_CHECK_EVERY_MS);
    failClean = false;
    await cleaner.tick();
    expect(calls).toHaveLength(2);
  });
});

const scanFolder = (name: string, overrides: Partial<CleanupCandidate> = {}) => ({
  name, files: 10, frames: 10, bytes: 1 * GB, hasFolders: false, mtimeMs: NOW - 2 * DAY,
  copied: 10, notCopied: 0, framesNotCopied: 0, notCopiedBytes: 0,
  ...overrides,
});
const profile = { id: 't1', name: 'S50', archivedAt: null } as unknown as TelescopeProfile;

function runHarness(overrides: Partial<CleanupRunDeps> = {}) {
  const events: string[] = [];
  const lockIds: string[] = [];
  const removed: Array<{ names: string[]; fence: { activeFolder: string | null; minAgeMs: number; now: number } }> = [];
  const logged: Array<{ id: string; names: string[]; bytes: number }> = [];
  const scan: SubFolderScan = {
    folders: [
      scanFolder('old_sub', { bytes: 4 * GB }),
      scanFolder('uncopied_sub', { notCopied: 1 }),
    ],
    totalBytes: 5 * GB,
  };
  const deps: CleanupRunDeps = {
    getProfile: () => profile,
    claimLock: (runId: string) => { events.push('claim'); lockIds.push(runId); return true; },
    releaseLock: (runId: string) => { events.push('release'); lockIds.push(runId); },
    assertOwnDrive: async () => { events.push('drive'); },
    scan: async () => { events.push('scan'); return scan; },
    remove: async (_profile, names, fence) => {
      events.push('remove');
      removed.push({ names, fence });
      return names.map((name): SubFolderResult => ({ name, files: 10, bytesFreed: 4 * GB, uncopied: 0, error: null }));
    },
    systemLog: (id, names, bytes) => { logged.push({ id, names, bytes }); },
    now: () => NOW,
    ...overrides,
  };
  return { deps, events, lockIds, removed, logged };
}

const ctx = (overrides: Partial<CleanupContext> = {}): CleanupContext => ({ freeMb: 2000, activeFolder: 'M31_sub', now: NOW, ...overrides });

describe('runCleanup (the guarded delete path)', () => {
  it('refuses with no profile, or when the import lock is busy: nothing scanned or deleted, lock not released', async () => {
    const missing = runHarness({ getProfile: () => null });
    expect(await runCleanup('t1', ctx(), missing.deps)).toEqual([]);
    expect(missing.events).toEqual([]);

    const busy = runHarness({ claimLock: (runId: string) => { busy.events.push('claim'); busy.lockIds.push(runId); return false; } });
    expect(await runCleanup('t1', ctx(), busy.deps)).toEqual([]);
    expect(busy.events).toEqual(['claim']);
    expect(busy.removed).toEqual([]);
    expect(busy.logged).toEqual([]);
  });

  it('refuses and releases the lock when the drive check fails: nothing scanned or deleted', async () => {
    const h = runHarness({ assertOwnDrive: async () => { h.events.push('drive'); throw new Error('wrong drive'); } });
    await expect(runCleanup('t1', ctx(), h.deps)).rejects.toThrow('wrong drive');
    expect(h.events).toEqual(['claim', 'drive', 'release']);
    expect(h.removed).toEqual([]);
  });

  it('scans, deletes only the safe folders with a delete-time fence, logs what was freed and releases the lock', async () => {
    const h = runHarness();
    const results = await runCleanup('t1', ctx(), h.deps);
    expect(h.events).toEqual(['claim', 'drive', 'scan', 'remove', 'release']);
    expect(h.removed).toEqual([{ names: ['old_sub'], fence: { activeFolder: 'M31_sub', minAgeMs: CLEANUP_RECENT_MS, now: NOW } }]);
    expect(h.logged).toEqual([{ id: 't1', names: ['old_sub'], bytes: 4 * GB }]);
    expect(results).toEqual([{ name: 'old_sub', files: 10, bytesFreed: 4 * GB, uncopied: 0, error: null }]);
    // The lock is claimed and released under the same run id, so a stale-lock timeout cannot make this release another import's lock.
    expect(h.lockIds).toHaveLength(2);
    expect(h.lockIds[0]).toBeTruthy();
    expect(h.lockIds[0]).toBe(h.lockIds[1]);
  });

  it('calls no delete when every folder is unsafe, or when the active folder is unknown, and still releases the lock', async () => {
    const unsafe = runHarness({
      scan: async () => ({ folders: [scanFolder('uncopied_sub', { notCopied: 1 })], totalBytes: GB }),
    });
    expect(await runCleanup('t1', ctx(), unsafe.deps)).toEqual([]);
    expect(unsafe.removed).toEqual([]);
    expect(unsafe.logged).toEqual([]);
    expect(unsafe.events.at(-1)).toBe('release');

    const unknown = runHarness();
    expect(await runCleanup('t1', ctx({ activeFolder: null }), unknown.deps)).toEqual([]);
    expect(unknown.removed).toEqual([]);
    expect(unknown.events).toEqual(['claim', 'drive', 'scan', 'release']);
  });

  it('logs the folders that freed bytes even when another folder failed, and logs nothing when nothing was freed', async () => {
    const partial = runHarness({
      remove: async () => [
        { name: 'a_sub', files: 1, bytesFreed: 1 * GB, uncopied: 0, error: null },
        { name: 'b_sub', files: 1, bytesFreed: 2 * GB, uncopied: 0, error: 'permission denied' },
        { name: 'c_sub', files: 0, bytesFreed: 0, uncopied: 0, error: 'not-copied' },
      ],
    });
    await runCleanup('t1', ctx(), partial.deps);
    expect(partial.logged).toEqual([{ id: 't1', names: ['a_sub', 'b_sub'], bytes: 3 * GB }]);

    const nothing = runHarness({
      remove: async () => [{ name: 'c_sub', files: 0, bytesFreed: 0, uncopied: 0, error: 'not-copied' }],
    });
    await runCleanup('t1', ctx(), nothing.deps);
    expect(nothing.logged).toEqual([]);
  });
});
