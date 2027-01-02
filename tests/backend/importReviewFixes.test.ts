import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Regression tests for the 2026-11-15 import pipeline review (bugs 1 to 3).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-importreview-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

// Lets one test make the archive pass fail; every other test gets the real one.
const archiveControl = vi.hoisted(() => ({ fail: false }));
vi.mock('../../server/lib/library/archiveFolders', async importOriginal => {
  const actual = await importOriginal<typeof import('../../server/lib/library/archiveFolders')>();
  return {
    ...actual,
    copyToArchive: ((...args: Parameters<typeof actual.copyToArchive>) => {
      if (archiveControl.fail) return Promise.reject(new Error('simulated archive failure'));
      return actual.copyToArchive(...args);
    }) as typeof actual.copyToArchive,
  };
});

// Lets one test make the library lock refuse a claim, as if another run had taken it.
const lockControl = vi.hoisted(() => ({ refuseAfter: null as number | null, claims: 0 }));
vi.mock('../../server/lib/libraryBusy', async importOriginal => {
  const actual = await importOriginal<typeof import('../../server/lib/libraryBusy')>();
  return {
    ...actual,
    acquireLibraryLock: ((...args: Parameters<typeof actual.acquireLibraryLock>) => {
      lockControl.claims++;
      if (lockControl.refuseAfter !== null && lockControl.claims > lockControl.refuseAfter) return null;
      return actual.acquireLibraryLock(...args);
    }) as typeof actual.acquireLibraryLock,
  };
});

// Counts directory listings, so a test can see how often a sweep asks the device for the same folder.
const listingCalls = vi.hoisted(() => ({ paths: [] as string[] }));
vi.mock('../../server/lib/smb', async importOriginal => {
  const actual = await importOriginal<typeof import('../../server/lib/smb')>();
  return {
    ...actual,
    smbListDir: ((...args: Parameters<typeof actual.smbListDir>) => {
      listingCalls.paths.push(String(args[0]));
      return actual.smbListDir(...args);
    }) as typeof actual.smbListDir,
  };
});

// Controllable TCP probe, so SMB and FTP reachability can be tested without a network.
const probeControl = vi.hoisted(() => ({ result: null as number | null, calls: [] as Array<{ host: string; port: number }> }));
vi.mock('../../server/lib/smbReachability', async importOriginal => {
  const actual = await importOriginal<typeof import('../../server/lib/smbReachability')>();
  return {
    ...actual,
    tcpProbe: async (host: string, port?: number) => {
      probeControl.calls.push({ host, port: port ?? actual.SMB_PORT });
      return probeControl.result;
    },
  };
});

// Lets one test make a transport copy come up short; every other copy is the real one.
const copyControl = vi.hoisted(() => ({ shortBy: 0 }));
vi.mock('../../server/lib/library/importWrite', async importOriginal => {
  const actual = await importOriginal<typeof import('../../server/lib/library/importWrite')>();
  return {
    ...actual,
    copyTransportFile: (async (...args: Parameters<typeof actual.copyTransportFile>) => {
      const bytes = await actual.copyTransportFile(...args);
      // Report a short transfer, as a connection that dropped without an error would.
      return bytes - copyControl.shortBy;
    }) as typeof actual.copyTransportFile,
  };
});

import { LIBRARY_DIR } from '../../server/lib/paths';
import { log } from '../../server/lib/logger';
import db from '../../server/lib/db';
import { tick, pruneImportLog, resetImportLockWatch } from '../../server/lib/library/housekeeping';
import { isProfileOnline } from '../../server/lib/library/transportOnline';
import { releaseImportLock, forceReleaseStaleLock } from '../../server/lib/library/import';
import { setLibraryMigrating } from '../../server/lib/libraryMaintenance';
import {
  commitFolderImport,
  syncSessionSubFrames,
  syncObjectSubFrames,
  runImport,
  getImportHistory,
  runAllTelescopesImport,
  claimImportLock,
  cancelImport,
  getImportStatus,
} from '../../server/lib/library/import';
import { collectObjectSources, walkObjectFiles, scanImportFolder } from '../../server/lib/library/folderScan';
import { stmts } from '../../server/lib/library/objects';
import { getLibraryFileRow, MANIFEST_NAME } from '../../server/lib/library/libraryFiles';
import { createProfile } from '../../server/lib/telescopes';
import { downloadToArchive } from '../../server/lib/library/remoteArchive';
import { shouldSweepDevice, markDeviceSwept, DEVICE_SWEEP_INTERVAL_MS } from '../../server/lib/library/deviceSweep';
import {
  isNoSubFramesForNight,
  noSubFrameFolderError,
  noDwarfSessionFoldersError,
  noDwarfSessionFolderForDateError,
} from '../../server/lib/library/importListing';
import { stubFits } from './helpers/fitsBytes';

function tmpDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const ent of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...filesUnder(full));
    else if (!ent.name.startsWith('.')) out.push(ent.name);
  }
  return out;
}

beforeAll(() => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline in tests')));
});
afterAll(() => {
  vi.unstubAllGlobals();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});
beforeEach(() => {
  archiveControl.fail = false;
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('bug 1: a folder import saves each object with its files', () => {
  it('keeps the object when a later stage (the archive pass) fails', async () => {
    const root = tmpDir('review-bug1-');
    fs.mkdirSync(path.join(root, 'M42'));
    fs.writeFileSync(path.join(root, 'M42', 'Stacked_10_M42_30.0s_IRCUT_20240115-220000.jpg'), 'jpg');
    // Calibration folders are always archived, so this guarantees the archive pass runs.
    fs.mkdirSync(path.join(root, 'CALI_FRAME'));
    fs.writeFileSync(path.join(root, 'CALI_FRAME', 'dark_001.fits'), stubFits('fits'));
    archiveControl.fail = true;

    await commitFolderImport({
      rootPath: root,
      importFits: true,
      objects: [{
        folderName: 'M42', targetObjectId: 'M42', targetFolderName: 'M42',
        sessionMap: { '2024-01-15': '2024-01-15' },
      }],
    });

    // The run reports the failure...
    expect(getImportStatus().error).toMatch(/simulated archive failure/);
    // ...but the copied observation is not orphaned: the object and its night exist.
    const row = stmts.getObject.get('M42');
    expect(row).toBeTruthy();
    expect(stmts.getSessions.all('M42').map(s => s.date)).toContain('2024-01-15');
    expect(filesUnder(path.join(LIBRARY_DIR, 'M42'))).toHaveLength(1);
  });
});

describe('bug 2: a tombstoned night stays deleted when two folders map to one object', () => {
  it('skips the tombstoned dates from both source folders, not only the first', async () => {
    // Make the object exist first, then delete both nights the colliding tree carries.
    const seed = tmpDir('review-bug2-seed-');
    fs.writeFileSync(path.join(seed, '2026-01-01-200000-Jupiter.jpg'), 'seed');
    const seedSources = collectObjectSources(seed).sources;
    await commitFolderImport({
      rootPath: seed,
      objects: seedSources.map(s => ({
        folderName: s.folderName, targetObjectId: 'Jupiter', targetFolderName: 'Jupiter',
        sessionMap: { '2026-01-01': '2026-01-01' },
      })),
    });
    expect(stmts.getObject.get('Jupiter')).toBeTruthy();
    const now = new Date().toISOString();
    stmts.addSessionTombstone.run('Jupiter', '2026-05-25', now);
    stmts.addSessionTombstone.run('Jupiter', '2026-03-31', now);

    const root = tmpDir('review-bug2-');
    fs.mkdirSync(path.join(root, 'session1'));
    fs.writeFileSync(path.join(root, 'session1', '2026-05-25-212058-Jupiter.jpg'), 'a');
    fs.writeFileSync(path.join(root, '2026-03-31-194930-Jupiter.jpg'), 'b');
    const { sources } = collectObjectSources(root);
    expect(sources).toHaveLength(2);

    await commitFolderImport({
      rootPath: root,
      objects: sources.map(s => ({
        folderName: s.folderName, targetObjectId: 'Jupiter', targetFolderName: 'Jupiter',
        sessionMap: { '2026-05-25': '2026-05-25', '2026-03-31': '2026-03-31' },
      })),
    });

    const names = filesUnder(path.join(LIBRARY_DIR, 'Jupiter'));
    expect(names.filter(n => n.includes('2026-05-25') || n.includes('2026-03-31'))).toEqual([]);
    expect(stmts.getSessions.all('Jupiter').map(s => s.date)).not.toContain('2026-03-31');
    expect(stmts.getSessions.all('Jupiter').map(s => s.date)).not.toContain('2026-05-25');
  });
});

describe('bug 3: cancel ends a multi-telescope sweep', () => {
  it('does not start the next telescope after the first was canceled', async () => {
    const rootA = tmpDir('review-bug3-a-');
    const rootB = tmpDir('review-bug3-b-');
    fs.mkdirSync(path.join(rootA, 'M81'));
    fs.writeFileSync(path.join(rootA, 'M81', 'Stacked_10_M81_30.0s_IRCUT_20240215-220000.jpg'), 'a');
    fs.mkdirSync(path.join(rootB, 'M101'));
    fs.writeFileSync(path.join(rootB, 'M101', 'Stacked_10_M101_30.0s_IRCUT_20240216-220000.jpg'), 'b');
    createProfile({ name: 'Sweep A', kind: 'other', connectionType: 'local', localPath: rootA, autoImportEnabled: false });
    createProfile({ name: 'Sweep B', kind: 'other', connectionType: 'local', localPath: rootB, autoImportEnabled: false });

    // Hold the first telescope's first copy so the cancel lands while it is running.
    const realCopyFile = fs.promises.copyFile.bind(fs.promises);
    let reached = false;
    let release: (() => void) | null = null;
    vi.spyOn(fs.promises, 'copyFile').mockImplementation(async (...args) => {
      if (!reached) {
        reached = true;
        await new Promise<void>(resolve => { release = resolve; });
      }
      // @ts-expect-error forwarding whatever this call received
      return realCopyFile(...args);
    });

    expect(claimImportLock()).toBe(true);
    const sweep = runAllTelescopesImport();
    const deadline = Date.now() + 5000;
    while (!reached) {
      if (Date.now() > deadline) throw new Error('Timed out waiting for the first telescope to start copying');
      await new Promise(r => setTimeout(r, 5));
    }
    cancelImport(getImportStatus().runId!);
    release!();
    await sweep;

    const imported = ['M81', 'M101'].filter(id => stmts.getObject.get(id));
    // Exactly one telescope ran (the canceled one); the second never started.
    expect(imported).toHaveLength(1);
    expect(getImportStatus().running).toBe(false);
  });
});

describe('bug 6: a scheduled sync does not fail for a telescope that is switched off', () => {
  const historyRows = (): number =>
    (db.prepare('SELECT COUNT(*) AS n FROM importHistory').get() as { n: number }).n;

  beforeEach(() => {
    setLibraryMigrating(false);
    releaseImportLock();
    stmts.setImportRunning.run(0, null);
  });

  it('skips an unplugged USB drive quietly, without claiming the lock or writing history', async () => {
    const gone = path.join(os.tmpdir(), `review-bug6-missing-${Date.now()}`);
    createProfile({ name: 'Unplugged', kind: 'other', connectionType: 'local', localPath: gone, autoImportEnabled: true });
    const before = historyRows();

    await tick();

    expect(historyRows()).toBe(before);
    expect(claimImportLock()).toBe(true); // nothing is holding it
    releaseImportLock();
  });

  it('retries on the next tick once the drive appears, not a full interval later', async () => {
    const later = path.join(os.tmpdir(), `review-bug6-later-${Date.now()}`);
    createProfile({ name: 'Plugged later', kind: 'other', connectionType: 'local', localPath: later, autoImportEnabled: true });
    await tick(); // offline: skipped, and must not count as this telescope's run
    const before = historyRows();

    fs.mkdirSync(later, { recursive: true });
    await tick();
    await vi.waitFor(() => { expect(getImportStatus().running).toBe(false); }, { timeout: 10_000, interval: 20 });

    expect(historyRows()).toBeGreaterThan(before);
  }, 20_000);

  it('checks the SMB port for a network share and the FTP port for a Dwarf', async () => {
    probeControl.calls = [];
    const smb = createProfile({ name: 'Net SMB', kind: 'seestar-s50', connectionType: 'smb', hostname: 'seestar.test' });
    probeControl.result = null;
    expect(await isProfileOnline(smb)).toBe(false);
    probeControl.result = 4;
    expect(await isProfileOnline(smb)).toBe(true);
    expect(probeControl.calls.at(-1)).toEqual({ host: 'seestar.test', port: 445 });

    const ftp = createProfile({ name: 'Net FTP', kind: 'dwarf-3', connectionType: 'ftp', hostname: 'dwarf.test:2121' });
    expect(await isProfileOnline(ftp)).toBe(true);
    expect(probeControl.calls.at(-1)).toEqual({ host: 'dwarf.test', port: 2121 });
    probeControl.result = null;
  });
});

describe('bug 5: a canceled sub-frame sync still records what it downloaded', () => {
  it('gives the frames that landed a file row, a session and a history entry', async () => {
    const deviceRoot = tmpDir('review-bug5-device-');
    fs.mkdirSync(path.join(deviceRoot, 'M13_sub'));
    // More frames than the local transport's six parallel copies, so some are still queued at the cancel.
    const frames = Array.from({ length: 10 }, (_, i) => `Light_M13_10.0s_IRCUT_20260621-12${String(i).padStart(2, '0')}00.fit`);
    for (const f of frames) fs.writeFileSync(path.join(deviceRoot, 'M13_sub', f), stubFits(`bytes-${f}`));
    const profile = createProfile({ name: 'Bug5 scope', kind: 'other', connectionType: 'local', localPath: deviceRoot, autoImportEnabled: false });

    // Hold every copy until the cancel is sent, so the in-flight ones land and the queued ones do not.
    const realCopyFile = fs.promises.copyFile.bind(fs.promises);
    let reached = false;
    let release: () => void = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(fs.promises, 'copyFile').mockImplementation(async (...args) => {
      reached = true;
      await gate;
      // @ts-expect-error forwarding whatever this call received
      return realCopyFile(...args);
    });

    expect(claimImportLock()).toBe(true);
    const run = syncSessionSubFrames('M13', '2026-06-21', { telescopeId: profile.id });
    const deadline = Date.now() + 5000;
    while (!reached) {
      if (Date.now() > deadline) throw new Error('Timed out waiting for the first frame to start copying');
      await new Promise(r => setTimeout(r, 5));
    }
    cancelImport(getImportStatus().runId!);
    release();
    await run;

    expect(getImportStatus().cancelled).toBe(true);
    const onDisk = frames.filter(f => fs.existsSync(path.join(LIBRARY_DIR, 'M13', f)));
    expect(onDisk.length).toBeGreaterThan(0);
    expect(onDisk.length).toBeLessThan(frames.length); // it really was cut short
    // Every frame that landed has its row, and the night exists.
    for (const f of onDisk) expect(getLibraryFileRow(`M13/${f}`)).toBeTruthy();
    expect(stmts.getSessions.all('M13').map(r => r.date)).toContain('2026-06-21');
    // And the run shows in Sync History as canceled.
    const latest = getImportHistory(5, 0).entries.find(e => e.telescopeId === profile.id);
    expect(latest?.cancelled).toBe(true);
    expect(latest?.newFiles).toBe(onDisk.length);
  });
});

describe('bug 7: archive downloads are atomic', () => {
  function setup() {
    const deviceRoot = tmpDir('review-bug7-device-');
    fs.mkdirSync(path.join(deviceRoot, 'CALI_FRAME'));
    fs.writeFileSync(path.join(deviceRoot, 'CALI_FRAME', 'dark_001.fits'), stubFits('dark-frame-bytes'));
    const profile = createProfile({ name: 'Bug7 scope', kind: 'other', connectionType: 'local', localPath: deviceRoot, autoImportEnabled: false });
    const archiveDir = tmpDir('review-bug7-archive-');
    const candidate = { remotePath: 'CALI_FRAME/dark_001.fits', relPath: 'CALI_FRAME/dark_001.fits', size: stubFits('dark-frame-bytes').length };
    return { profile, archiveDir, candidate };
  }

  it('lands a complete file at its final name and leaves no .part behind', async () => {
    const { profile, archiveDir, candidate } = setup();
    const result = await downloadToArchive(profile, [candidate], archiveDir);
    expect(result).toMatchObject({ copied: 1, failed: 0 });
    expect(fs.readFileSync(path.join(archiveDir, 'CALI_FRAME', 'dark_001.fits'), 'utf8')).toBe(stubFits('dark-frame-bytes').toString());
    expect(filesUnder(archiveDir)).toEqual(['dark_001.fits']);
  });

  it('refuses a short transfer: nothing at the final name, nothing left over, counted as failed', async () => {
    const { profile, archiveDir, candidate } = setup();
    copyControl.shortBy = 4;
    try {
      const result = await downloadToArchive(profile, [candidate], archiveDir);
      expect(result).toMatchObject({ copied: 0, failed: 1 });
    } finally {
      copyControl.shortBy = 0;
    }
    expect(filesUnder(archiveDir)).toEqual([]);
    // So the next run starts clean instead of finding a truncated file to keep beside the good one.
    const retry = await downloadToArchive(profile, [candidate], archiveDir);
    expect(retry).toMatchObject({ copied: 1, failed: 0 });
    expect(filesUnder(archiveDir)).toEqual(['dark_001.fits']);
  });
});

describe('bug 4: one run id per operation, and a cancel is not lost', () => {
  it('honors a cancel sent after the claim but before the run starts', async () => {
    const deviceRoot = tmpDir('review-bug4-early-');
    fs.mkdirSync(path.join(deviceRoot, 'M44'));
    fs.writeFileSync(path.join(deviceRoot, 'M44', 'Stacked_10_M44_30.0s_IRCUT_20240301-220000.jpg'), 'x');
    const profile = createProfile({ name: 'Bug4 early', kind: 'other', connectionType: 'local', localPath: deviceRoot, autoImportEnabled: false });

    expect(claimImportLock()).toBe(true);
    expect(cancelImport()).toBe(true); // the run has not started yet; the flag must survive its setup
    await runImport(undefined, undefined, { telescopeId: profile.id, manual: true });

    expect(getImportStatus().cancelled).toBe(true);
    expect(stmts.getObject.get('M44')).toBeFalsy();
  });

  it('keeps the id the claim minted for the whole run', async () => {
    const deviceRoot = tmpDir('review-bug4-id-');
    fs.mkdirSync(path.join(deviceRoot, 'M45'));
    fs.writeFileSync(path.join(deviceRoot, 'M45', 'Stacked_10_M45_30.0s_IRCUT_20240302-220000.jpg'), 'x');
    const profile = createProfile({ name: 'Bug4 id', kind: 'other', connectionType: 'local', localPath: deviceRoot, autoImportEnabled: false });

    expect(claimImportLock()).toBe(true);
    const claimed = getImportStatus().runId;
    expect(claimed).toBeTruthy();
    await runImport(undefined, undefined, { telescopeId: profile.id, manual: true });
    expect(getImportStatus().runId).toBe(claimed);
  });

  it('reports whether a cancel matched a run', async () => {
    expect(cancelImport()).toBe(false); // nothing is running
    expect(claimImportLock()).toBe(true);
    const id = getImportStatus().runId!;
    expect(cancelImport('not-this-run')).toBe(false);
    expect(cancelImport(id)).toBe(true);
    releaseImportLock();
  });

  it('syncs every night under one id, and a cancel stops the nights that have not started', async () => {
    const deviceRoot = tmpDir('review-bug4-nights-');
    fs.mkdirSync(path.join(deviceRoot, 'M27_sub'));
    const night1 = 'Light_M27_10.0s_IRCUT_20260701-120000.fit';
    const night2 = 'Light_M27_10.0s_IRCUT_20260702-120000.fit';
    for (const f of [night1, night2]) fs.writeFileSync(path.join(deviceRoot, 'M27_sub', f), stubFits(`bytes-${f}`));
    const profile = createProfile({ name: 'Bug4 nights', kind: 'other', connectionType: 'local', localPath: deviceRoot, autoImportEnabled: false });
    stmts.upsertObject.run('M27', 'M27', 0, new Date().toISOString(), 0, null, null, null, null, null, null, null, null, null, null);
    stmts.addSession.run('M27', '2026-07-01');
    stmts.addSession.run('M27', '2026-07-02');

    const realCopyFile = fs.promises.copyFile.bind(fs.promises);
    const idsSeen = new Set<string | null>();
    let reached = false;
    let release: () => void = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(fs.promises, 'copyFile').mockImplementation(async (...args) => {
      idsSeen.add(getImportStatus().runId);
      reached = true;
      await gate;
      // @ts-expect-error forwarding whatever this call received
      return realCopyFile(...args);
    });

    expect(claimImportLock()).toBe(true);
    const claimedId = getImportStatus().runId;
    const run = syncObjectSubFrames('M27', { telescopeId: profile.id });
    const deadline = Date.now() + 5000;
    while (!reached) {
      if (Date.now() > deadline) throw new Error('Timed out waiting for the first night to start copying');
      await new Promise(r => setTimeout(r, 5));
    }
    expect(cancelImport(claimedId!)).toBe(true); // the id seen at the start still matches mid-run
    release();
    await run;

    expect([...idsSeen]).toEqual([claimedId]);
    expect(fs.existsSync(path.join(LIBRARY_DIR, 'M27', night1))).toBe(true);
    expect(fs.existsSync(path.join(LIBRARY_DIR, 'M27', night2))).toBe(false); // second night never started
    expect(getImportStatus().cancelled).toBe(true);
  });
});

describe('time bomb B: the stuck-lock watchdog does not need a telescope to be due', () => {
  it('frees a stuck lock even when no telescope has auto-import on', async () => {
    db.prepare('UPDATE telescopeProfiles SET autoImportEnabled = 0').run();
    setLibraryMigrating(false);
    releaseImportLock();
    stmts.setImportRunning.run(0, null);
    resetImportLockWatch();

    expect(claimImportLock()).toBe(true);
    stmts.setImportRunning.run(1, new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString());
    const errorSpy = vi.spyOn(log, 'error').mockImplementation(() => {});

    await tick(); // first sighting only starts the stall clock
    expect(getImportStatus().running).toBe(true);
    const realNow = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(realNow + 3 * 60 * 60 * 1000 + 1000);
    await tick();
    vi.spyOn(Date, 'now').mockRestore();

    expect(errorSpy.mock.calls.some(call => call.some(arg => String(arg).includes('over 6 hours')))).toBe(true);
    expect(getImportStatus().running).toBe(false);
    expect(claimImportLock()).toBe(true);
    releaseImportLock();
  });
});

describe('time bomb D: importHistory is pruned', () => {
  const insert = (finishedAt: string, o: { newFiles?: number; error?: string | null; manual?: number }) =>
    stmts.insertHistory.run(finishedAt, finishedAt, 0, 0, o.newFiles ?? 0, 0, 0, o.error ?? null, null,
      'tid', 'Prune scope', 'smb', null, o.manual ?? 0, 0, null, null, 'telescope', null);
  const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();

  it('drops old no-op ticks and rows past the window, and keeps everything visible and recent', () => {
    db.prepare('DELETE FROM importHistory').run();
    insert(daysAgo(30), {});                       // old no-op tick: goes
    insert(daysAgo(2), {});                        // recent no-op tick: stays (it is the "last sync" time)
    insert(daysAgo(30), { newFiles: 3 });          // old but visible: stays
    insert(daysAgo(30), { error: 'unreachable' }); // old but an error: stays
    insert(daysAgo(30), { manual: 1 });            // old but manual: stays
    insert(daysAgo(400), { newFiles: 3 });         // past the window: goes

    pruneImportLog();

    const left = (db.prepare('SELECT newFiles, error, manual FROM importHistory ORDER BY finishedAt').all() as Array<{ newFiles: number; error: string | null; manual: number }>);
    expect(left).toHaveLength(4);
    expect(left.some(r => r.newFiles === 0 && !r.error && !r.manual && true)).toBe(true); // the recent tick
    expect(left.filter(r => r.newFiles === 3)).toHaveLength(1);
  });
});

describe('perf: a sync that finds nothing new does no writes for that object', () => {
  it('skips an up-to-date object, and still takes the full path for anything new or unrecorded', async () => {
    const deviceRoot = tmpDir('review-perf-');
    fs.mkdirSync(path.join(deviceRoot, 'M16'));
    const name1 = 'Stacked_10_M16_30.0s_IRCUT_20240501-220000.jpg';
    const name2 = 'Stacked_11_M16_30.0s_IRCUT_20240501-221000.jpg';
    fs.writeFileSync(path.join(deviceRoot, 'M16', name1), stubFits('one'));
    fs.writeFileSync(path.join(deviceRoot, 'M16', name2), 'two!');
    const profile = createProfile({ name: 'Perf scope', kind: 'other', connectionType: 'local', localPath: deviceRoot, autoImportEnabled: false });
    const sync = async () => {
      expect(claimImportLock()).toBe(true);
      await runImport(undefined, undefined, { telescopeId: profile.id, manual: true });
    };
    const lastImport = () => stmts.getObject.get('M16')!.lastImport;
    const manifestMtime = () => fs.statSync(path.join(LIBRARY_DIR, 'M16', MANIFEST_NAME)).mtimeMs;
    const pause = () => new Promise(r => setTimeout(r, 25));

    await sync();
    expect(getImportStatus().error).toBeNull();
    const t1 = lastImport();
    const m1 = manifestMtime();
    await pause();

    // Nothing changed: the object is not touched at all, yet the run still reports its files.
    await sync();
    expect(lastImport()).toBe(t1);
    expect(manifestMtime()).toBe(m1);
    expect(getImportStatus()).toMatchObject({ filesTotal: 2, filesDone: 2, skippedFiles: 2, objectsDone: 1 });
    await pause();

    // A new frame on the telescope: the full path runs and imports it.
    const name3 = 'Stacked_12_M16_30.0s_IRCUT_20240501-222000.jpg';
    fs.writeFileSync(path.join(deviceRoot, 'M16', name3), 'three');
    await sync();
    expect(lastImport()).not.toBe(t1);
    expect(filesUnder(path.join(LIBRARY_DIR, 'M16'))).toContain(name3);
    const t3 = lastImport();
    await pause();

    // A file with no row is not "already recorded": the full path runs and gives it one.
    const rel = `M16/${filesUnderRel(path.join(LIBRARY_DIR, 'M16'), name1)}`;
    db.prepare('DELETE FROM libraryFiles WHERE relPath = ?').run(rel);
    expect(getLibraryFileRow(rel)).toBeFalsy();
    await sync();
    expect(getLibraryFileRow(rel)).toBeTruthy();
    expect(lastImport()).not.toBe(t3);
  });
});

/** Path of the first file called `name` under `dir`, relative to it (the object may be nested). */
function filesUnderRel(dir: string, name: string): string {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isFile() && ent.name === name) return name;
    if (ent.isDirectory() && !ent.name.startsWith('.')) {
      const inner = filesUnderRel(path.join(dir, ent.name), name);
      if (inner) return `${ent.name}/${inner}`;
    }
  }
  return '';
}

describe('time bomb A: a run is isolated from the run that replaces it', () => {
  it('a run the watchdog gave up on cannot write into its successor', async () => {
    const deviceRoot = tmpDir('review-isolation-');
    fs.mkdirSync(path.join(deviceRoot, 'M57'));
    for (const t of ['220000', '221000']) fs.writeFileSync(path.join(deviceRoot, 'M57', `Stacked_10_M57_30.0s_IRCUT_20240601-${t}.jpg`), `bytes-${t}`);
    const profile = createProfile({ name: 'Isolation scope', kind: 'other', connectionType: 'local', localPath: deviceRoot, autoImportEnabled: false });

    // Hold the first run mid-copy, the way a hung transfer would.
    const realCopyFile = fs.promises.copyFile.bind(fs.promises);
    let reached = false;
    let release: () => void = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(fs.promises, 'copyFile').mockImplementation(async (...args) => {
      reached = true;
      await gate;
      // @ts-expect-error forwarding whatever this call received
      return realCopyFile(...args);
    });

    expect(claimImportLock()).toBe(true);
    const stuck = runImport(undefined, undefined, { telescopeId: profile.id, manual: true });
    const deadline = Date.now() + 5000;
    while (!reached) {
      if (Date.now() > deadline) throw new Error('Timed out waiting for the stuck run to start copying');
      await new Promise(r => setTimeout(r, 5));
    }

    // The watchdog frees the lock and a new run takes it.
    forceReleaseStaleLock('simulated watchdog release');
    expect(claimImportLock()).toBe(true);
    const successorId = getImportStatus().runId;
    const before = getImportStatus();

    // The stuck run wakes up and finishes: copies, counts, history, its own release.
    release();
    await stuck;

    // None of it reached the successor: same id, nothing counted, no error, lock still its own.
    const after = getImportStatus();
    expect(after.runId).toBe(successorId);
    expect(after).toMatchObject({ running: true, filesDone: 0, filesTotal: 0, objectsDone: 0, error: before.error, currentObject: null });
    expect(claimImportLock()).toBe(false);
    releaseImportLock();
  });
});

describe('bug 5 (last branch): sync-all records its nights when another run takes the lock', () => {
  afterEach(() => { lockControl.refuseAfter = null; });

  it('writes the history row and keeps the synced night when the re-claim between nights is refused', async () => {
    const deviceRoot = tmpDir('review-lostlock-');
    fs.mkdirSync(path.join(deviceRoot, 'M3_sub'));
    const n1 = 'Light_M3_10.0s_IRCUT_20260801-120000.fit';
    const n2 = 'Light_M3_10.0s_IRCUT_20260802-120000.fit';
    for (const f of [n1, n2]) fs.writeFileSync(path.join(deviceRoot, 'M3_sub', f), stubFits(`bytes-${f}`));
    const profile = createProfile({ name: 'Lost lock scope', kind: 'other', connectionType: 'local', localPath: deviceRoot, autoImportEnabled: false });
    stmts.upsertObject.run('M3', 'M3', 0, new Date().toISOString(), 0, null, null, null, null, null, null, null, null, null, null);
    stmts.addSession.run('M3', '2026-08-01');
    stmts.addSession.run('M3', '2026-08-02');

    lockControl.claims = 0;
    lockControl.refuseAfter = 1; // the test's own claim passes; the re-claim for night two is refused
    expect(claimImportLock()).toBe(true);
    await syncObjectSubFrames('M3', { telescopeId: profile.id });

    expect(fs.existsSync(path.join(LIBRARY_DIR, 'M3', n1))).toBe(true);
    expect(fs.existsSync(path.join(LIBRARY_DIR, 'M3', n2))).toBe(false);
    const entry = getImportHistory(10, 0).entries.find(e => e.telescopeId === profile.id || e.files?.some(f => f.includes('M3/')));
    expect(entry).toBeTruthy();
    expect(entry!.newFiles).toBe(1);
    expect(entry!.error).toMatch(/another import claimed the lock/);
    expect(getLibraryFileRow(`M3/${n1}`)).toBeTruthy();
    // Nothing is left holding the lock on the sweep's behalf.
    lockControl.refuseAfter = null;
    expect(claimImportLock()).toBe(true);
    releaseImportLock();
  });
});

describe('perf: "sync all sub-frames" lists the device once, not once per night', () => {
  it('reads the _sub folder a single time for a three-night object, and still syncs every night', async () => {
    const deviceRoot = tmpDir('review-listing-');
    fs.mkdirSync(path.join(deviceRoot, 'M71_sub'));
    const nights = ['20260901', '20260902', '20260903'];
    const frames = nights.map(n => `Light_M71_10.0s_IRCUT_${n}-120000.fit`);
    for (const f of frames) fs.writeFileSync(path.join(deviceRoot, 'M71_sub', f), stubFits(`bytes-${f}`));
    const profile = createProfile({ name: 'Listing scope', kind: 'other', connectionType: 'local', localPath: deviceRoot, autoImportEnabled: false });
    stmts.upsertObject.run('M71', 'M71', 0, new Date().toISOString(), 0, null, null, null, null, null, null, null, null, null, null);
    for (const n of nights) stmts.addSession.run('M71', `${n.slice(0, 4)}-${n.slice(4, 6)}-${n.slice(6)}`);

    listingCalls.paths = [];
    expect(claimImportLock()).toBe(true);
    await syncObjectSubFrames('M71', { telescopeId: profile.id });

    expect(getImportStatus().error).toBeNull();
    for (const f of frames) expect(fs.existsSync(path.join(LIBRARY_DIR, 'M71', f))).toBe(true);
    expect(listingCalls.paths.filter(p => p.endsWith('M71_sub'))).toHaveLength(1);
  });
});

describe('"no sub-frames that night" wording and the check that reads it agree', () => {
  it('treats the three nothing-to-sync answers as skips, and a real failure as an error', () => {
    expect(isNoSubFramesForNight(noSubFrameFolderError('Seestar', 'M42'))).toBe(true);
    expect(isNoSubFramesForNight(noDwarfSessionFoldersError('Dwarf', 'M42'))).toBe(true);
    expect(isNoSubFramesForNight(noDwarfSessionFolderForDateError('Dwarf', 'M42', '2026-05-01'))).toBe(true);
    expect(isNoSubFramesForNight('3 of 10 sub-frame downloads failed.')).toBe(false);
    expect(isNoSubFramesForNight('Seestar is not reachable on the network.')).toBe(false);
  });
});

describe('time bomb C: scanning a big folder leaves the server free to answer', () => {
  it('gives the event loop turns while it walks, and still finds every file', async () => {
    const root = tmpDir('review-bigscan-');
    fs.mkdirSync(path.join(root, 'M33'));
    const total = 1200;
    for (let i = 0; i < total; i++) {
      const t = `${String(20 + Math.floor(i / 3600)).padStart(2, '0')}${String(Math.floor(i / 60) % 60).padStart(2, '0')}${String(i % 60).padStart(2, '0')}`;
      fs.writeFileSync(path.join(root, 'M33', `Stacked_${i}_M33_10.0s_IRCUT_20240701-${t}.jpg`), 'x');
    }
    const { sources } = collectObjectSources(root);
    expect(sources).toHaveLength(1);

    // Count how often something else gets to run before the walk finishes: the same thing a request
    // for /health or the Control page's poll would need.
    let turns = 0;
    let walking = true;
    const probe = (async () => { while (walking) { await new Promise<void>(r => setImmediate(r)); turns++; } })();
    const walked = await walkObjectFiles(sources[0], { importJpg: true }, 'UTC');
    walking = false;
    await probe;

    expect(walked.files).toHaveLength(total);
    expect(turns).toBeGreaterThan(5);

    // The wizard's scan is the same walk, so it answers asynchronously too.
    const scan = await scanImportFolder(root, { importJpg: true }, undefined, 'UTC');
    expect(scan.totals.files).toBe(total);
  });
});

describe('perf: scheduled runs do not walk the device\'s side folders every tick', () => {
  it('decides when a scheduled run walks them', () => {
    const profileId = 'sweep-rule';
    const t0 = 1_000_000;
    expect(shouldSweepDevice({ profileId, manual: false, foundNewFiles: false, now: t0 })).toBe(true); // never walked
    markDeviceSwept(profileId, t0);
    expect(shouldSweepDevice({ profileId, manual: false, foundNewFiles: false, now: t0 + 60_000 })).toBe(false);
    expect(shouldSweepDevice({ profileId, manual: false, foundNewFiles: true, now: t0 + 60_000 })).toBe(true); // copied something
    expect(shouldSweepDevice({ profileId, manual: true, foundNewFiles: false, now: t0 + 60_000 })).toBe(true); // asked for
    expect(shouldSweepDevice({ profileId, manual: false, foundNewFiles: false, now: t0 + DEVICE_SWEEP_INTERVAL_MS })).toBe(true); // long ago
  });

  it('lists CALI_FRAME on the first scheduled run, skips it on the next, and walks it again on a manual sync', async () => {
    const deviceRoot = tmpDir('review-sweep-');
    fs.mkdirSync(path.join(deviceRoot, 'Astronomy', 'CALI_FRAME'), { recursive: true });
    fs.writeFileSync(path.join(deviceRoot, 'Astronomy', 'CALI_FRAME', 'dark_001.fits'), 'dark');
    const profile = createProfile({ name: 'Sweep dwarf', kind: 'dwarf-3', connectionType: 'local', localPath: deviceRoot, autoImportEnabled: false });
    const sync = async (manual: boolean) => {
      listingCalls.paths = [];
      expect(claimImportLock()).toBe(true);
      await runImport(undefined, undefined, { telescopeId: profile.id, manual });
      return listingCalls.paths.filter(p => p.includes('CALI_FRAME')).length;
    };

    expect(await sync(false)).toBeGreaterThan(0);  // first walk
    expect(await sync(false)).toBe(0);              // nothing new, walked recently
    expect(await sync(true)).toBeGreaterThan(0);   // a manual sync always walks
  });
});

describe('C2 (full code review 2026-11-22): the stored folder name is the directory the files went to', () => {
  it('stores the sanitised name for a device folder with characters a path cannot hold', async () => {
    const deviceRoot = tmpDir('review-c2-');
    const rawFolder = 'Target: East';
    fs.mkdirSync(path.join(deviceRoot, rawFolder));
    const name = 'Stacked_10_Target_30.0s_IRCUT_20240601-220000.jpg';
    fs.writeFileSync(path.join(deviceRoot, rawFolder, name), 'frame');
    const profile = createProfile({ name: 'C2 scope', kind: 'other', connectionType: 'local', localPath: deviceRoot, autoImportEnabled: false });

    expect(claimImportLock()).toBe(true);
    await runImport(undefined, undefined, { telescopeId: profile.id, manual: true });
    expect(getImportStatus().error).toBeNull();

    const rows = db.prepare('SELECT objectId, folderName FROM libraryObjects').all() as Array<{ objectId: string; folderName: string }>;
    const row = rows.find(r => r.objectId.includes('Target'));
    expect(row).toBeTruthy();
    // The directory that exists on disk is the one the row points at.
    expect(fs.existsSync(path.join(LIBRARY_DIR, row!.folderName))).toBe(true);
    expect(row!.folderName).not.toMatch(/[:?*<>"|]/);
    const fileRow = db.prepare('SELECT relPath FROM libraryFiles WHERE objectId = ?').get(row!.objectId) as { relPath: string };
    expect(fileRow.relPath.startsWith(`${row!.folderName}/`)).toBe(true);
  });
});

/** The smallest JPEG that carries an EXIF DateTimeOriginal (little-endian TIFF, one Exif IFD entry). */
function jpegWithExifDate(dateTimeOriginal: string): Buffer {
  const tiff = Buffer.alloc(56);
  let o = 0;
  tiff.write('II', o, 'ascii'); o += 2;
  tiff.writeUInt16LE(0x002A, o); o += 2;
  tiff.writeUInt32LE(8, o); o += 4;
  tiff.writeUInt16LE(1, o); o += 2;
  tiff.writeUInt16LE(0x8769, o); o += 2;
  tiff.writeUInt16LE(4, o); o += 2;
  tiff.writeUInt32LE(1, o); o += 4;
  tiff.writeUInt32LE(22, o); o += 4;
  tiff.writeUInt16LE(1, o); o += 2;
  tiff.writeUInt16LE(0x9003, o); o += 2;
  tiff.writeUInt16LE(2, o); o += 2;
  tiff.writeUInt32LE(20, o); o += 4;
  tiff.writeUInt32LE(36, o); o += 4;
  Buffer.from(dateTimeOriginal.slice(0, 19), 'ascii').copy(tiff, 36);
  const exifHeader = Buffer.from([0x45, 0x78, 0x69, 0x66, 0x00, 0x00]);
  const segLen = 2 + exifHeader.length + tiff.length;
  const app1 = Buffer.alloc(2 + segLen);
  app1[0] = 0xFF; app1[1] = 0xE1;
  app1.writeUInt16BE(segLen, 2);
  exifHeader.copy(app1, 4);
  tiff.copy(app1, 10);
  return Buffer.concat([Buffer.from([0xFF, 0xD8]), app1, Buffer.from([0xFF, 0xD9])]);
}

describe('H2 (full code review 2026-11-22): an undated JPEG row carries the night its session shows', () => {
  it('pins the EXIF date on the file row, not only on the session list', async () => {
    const deviceRoot = tmpDir('review-h2-');
    fs.mkdirSync(path.join(deviceRoot, 'M27'));
    fs.writeFileSync(path.join(deviceRoot, 'M27', 'DSC_0042.jpg'), jpegWithExifDate('2024:08:03 22:15:00'));
    const profile = createProfile({ name: 'H2 scope', kind: 'other', connectionType: 'local', localPath: deviceRoot, autoImportEnabled: false });

    expect(claimImportLock()).toBe(true);
    await runImport(undefined, undefined, { telescopeId: profile.id, manual: true });
    expect(getImportStatus().error).toBeNull();

    const row = db.prepare("SELECT relPath, sessionDateOverride FROM libraryFiles WHERE relPath LIKE '%DSC_0042.jpg'").get() as
      { relPath: string; sessionDateOverride: string | null } | undefined;
    expect(row).toBeTruthy();
    expect(row!.sessionDateOverride).toBe('2024-08-03');
  });
});
