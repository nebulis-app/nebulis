/**
 * Frees space on the Seestar by itself while the telescope is imaging, when the person turns on the Storage card's
 * `autoDeleteSubFrames` switch. It deletes only the oldest `_sub` folders whose every file already has a copy in the library,
 * and only when the storage forecast says the scope is close to the floor where it stops saving frames (1 GB).
 *
 * Fenced like the manual Free up space action, plus what running during imaging needs:
 *  - Never deletes the folder being written to (or when that folder is unknown), nor any folder changed in the last 10 minutes,
 *    nor one whose folder time the share did not report (it could not be ordered or aged, so it is left alone).
 *  - Only whole folders where `notCopied === 0`, `!hasFolders` and at least one frame. `deleteSubFolders` is given a `DeleteFence`
 *    and re-lists each folder and checks its files against the library immediately before removing anything, under the import
 *    lock, so a stale scan cannot authorise removing an uncopied frame.
 *  - Trigger: free under 2.5 GB or under 20 minutes of imaging left (and free still under 5 GB). Target: back above 5 GB. Checked at
 *    most every 5 minutes per telescope, and only while a frame is arriving (so runs started in the Seestar app count too).
 *  - Nothing is deleted unless the telescope's share is reachable and reports its folder times, and no sync is running.
 *  - A cleanup that deleted something writes a System Log entry.
 *
 * UNVERIFIED on hardware: the live scan, delete and folder removal are the same calls the manual Free up space action makes.
 */
import { randomUUID } from 'node:crypto';
import { log } from '../logger.js';
import { logEvent } from '../systemLog.js';
import { formatBytes } from '../formatBytes.js';
import { getAllProfiles, getProfileById, type TelescopeProfile } from '../telescopes.js';
import { isSeestarKind } from '../types/telescopeKind.js';
import { checkDriveMatchesProfile } from '../driveBindings.js';
import { claimImportLock, releaseImportLock } from '../library/import.js';
import { copiedSourceFileNames } from '../library/libraryFiles.js';
import { getShareReading } from './nowImaging.js';
import { getScopeLink } from './scopeLink.js';
import { getTelemetry } from './telemetry.js';
import { savingVolumeFreeMb } from './planRunPreflight.js';
import { storageForecastFor, type StorageForecast } from './storageForecast.js';
import { deleteSubFolders, scanSubFolders, shareIO, type DeleteFence, type SubFolderResult, type SubFolderScan } from './subFrameCleanup.js';
import { getScopeSyncConfig, type ScopeSyncConfig } from './scopeSyncConfig.js';

/** Start freeing space when free space falls under this, or minutes of imaging left falls under `CLEANUP_TRIGGER_MINUTES`. */
export const CLEANUP_TRIGGER_MB = 2560;
export const CLEANUP_TRIGGER_MINUTES = 20;
/** Free until at least this much is free again (the readiness gauge's warn line). */
export const CLEANUP_TARGET_MB = 5120;
/** Never touch a folder changed on the scope within this long: it may still be the one being written to. */
export const CLEANUP_RECENT_MS = 10 * 60_000;
/** At most one check per telescope in this window, whether or not it deletes anything. */
export const CLEANUP_CHECK_EVERY_MS = 5 * 60_000;
/** The tick interval, matching the auto-sync loop. */
export const CLEANUP_INTERVAL_MS = 15_000;
/** The scope reports free space in MB; one MB is 1024 * 1024 bytes here, matching NO_SPACE_MB (1024 = 1 GB). */
const BYTES_PER_MB = 1024 * 1024;

export interface CleanupCandidate {
  name: string;
  bytes: number;
  mtimeMs: number | null;
  copied: number;
  notCopied: number;
  frames: number;
  hasFolders: boolean;
}

/**
 * The forecast says the scope is close to its floor, so some space should be freed now. Never when free space is unknown, already
 * at the target, or the forecast has no minutes figure and free is above the trigger.
 */
export function wantsCleanup(forecast: Pick<StorageForecast, 'freeMb' | 'minutesLeft'>): boolean {
  if (forecast.freeMb === null || forecast.freeMb >= CLEANUP_TARGET_MB) return false;
  if (forecast.freeMb < CLEANUP_TRIGGER_MB) return true;
  return forecast.minutesLeft !== null && forecast.minutesLeft < CLEANUP_TRIGGER_MINUTES;
}

export interface PickOptions {
  freeMb: number;
  /** The `_sub` folder being written to right now. Null means unknown, and then nothing is picked. */
  activeFolder: string | null;
  now: number;
}

/**
 * The folders to delete, oldest first, until projected free space reaches `CLEANUP_TARGET_MB`. Only whole folders whose every
 * expected file is already copied, with at least one frame and a folder time older than `CLEANUP_RECENT_MS`, and never the
 * active folder. Returns none when the active folder is unknown.
 */
export function foldersToFree(folders: ReadonlyArray<CleanupCandidate>, opts: PickOptions): string[] {
  if (opts.activeFolder === null) return [];
  if (opts.freeMb >= CLEANUP_TARGET_MB) return [];
  const safe = folders.filter(f =>
    f.notCopied === 0
    && !f.hasFolders
    && f.frames > 0
    && f.mtimeMs !== null
    && f.mtimeMs > 0
    && f.name !== opts.activeFolder
    && opts.now - f.mtimeMs >= CLEANUP_RECENT_MS);
  const oldestFirst = [...safe].sort((a, b) => (a.mtimeMs ?? 0) - (b.mtimeMs ?? 0) || a.name.localeCompare(b.name));
  const picked: string[] = [];
  let freedBytes = 0;
  for (const folder of oldestFirst) {
    if (opts.freeMb + freedBytes / BYTES_PER_MB >= CLEANUP_TARGET_MB) break;
    picked.push(folder.name);
    freedBytes += folder.bytes;
  }
  return picked;
}

export interface CleanupContext {
  freeMb: number;
  activeFolder: string | null;
  now: number;
}

export interface CleanupRunDeps {
  getProfile: (id: string) => TelescopeProfile | null;
  claimLock: (runId: string) => boolean;
  releaseLock: (runId: string) => void;
  assertOwnDrive: (profile: TelescopeProfile) => Promise<void>;
  scan: (profile: TelescopeProfile) => Promise<SubFolderScan>;
  remove: (profile: TelescopeProfile, names: string[], fence: Pick<DeleteFence, 'activeFolder' | 'minAgeMs' | 'now'>) => Promise<SubFolderResult[]>;
  systemLog: (telescopeId: string, names: string[], bytesFreed: number) => void;
  now: () => number;
}

async function assertOwnDrive(profile: TelescopeProfile): Promise<void> {
  if (profile.connectionType !== 'local' || !profile.trackDeviceIdentity) return;
  const check = await checkDriveMatchesProfile(profile, profile.localPath);
  if (!check.ok) throw new Error(check.message);
}

/** The System Log line for a cleanup. Rendered again in the reader's language from `event` + `metadata`. */
function writeSystemLog(telescopeId: string, names: string[], bytesFreed: number): void {
  const name = getProfileById(telescopeId)?.name ?? telescopeId;
  logEvent({
    category: 'telescope',
    event: 'sub_frames_auto_deleted',
    level: 'info',
    message: `Freed ${formatBytes(bytesFreed)} on ${name} by deleting ${names.length} old sub-frame ${names.length === 1 ? 'folder' : 'folders'} already in the library.`,
    metadata: { telescopeId, telescopeName: name, folders: names.length, bytesFreed },
  });
}

function productionRunDeps(): CleanupRunDeps {
  return {
    getProfile: getProfileById,
    claimLock: runId => claimImportLock(runId),
    releaseLock: runId => releaseImportLock(runId),
    assertOwnDrive,
    scan: profile => scanSubFolders(shareIO(profile), copiedSourceFileNames, profile.archiveAllFiles === true),
    remove: (profile, names, fence) => deleteSubFolders(shareIO(profile), names, copiedSourceFileNames, profile.archiveAllFiles === true, {
      requireCopied: true, activeFolder: fence.activeFolder, minAgeMs: fence.minAgeMs, now: fence.now,
    }),
    systemLog: writeSystemLog,
    now: () => Date.now(),
  };
}

const defaultRunDeps = productionRunDeps();

/**
 * One cleanup pass for a telescope: claims the import lock, checks the drive, scans live, picks with `foldersToFree`, deletes with
 * the delete-time fence, logs what was freed and releases the lock. Returns the per-folder results (empty when it did nothing).
 */
export async function runCleanup(id: string, ctx: CleanupContext, deps: CleanupRunDeps = defaultRunDeps): Promise<SubFolderResult[]> {
  const profile = deps.getProfile(id);
  if (!profile) return [];
  const runId = randomUUID();
  if (!deps.claimLock(runId)) return [];
  try {
    await deps.assertOwnDrive(profile);
    const scan = await deps.scan(profile);
    const names = foldersToFree(scan.folders, { freeMb: ctx.freeMb, activeFolder: ctx.activeFolder, now: ctx.now });
    if (names.length === 0) return [];
    const results = await deps.remove(profile, names, { activeFolder: ctx.activeFolder, minAgeMs: CLEANUP_RECENT_MS, now: deps.now() });
    const freedResults = results.filter(r => r.bytesFreed > 0);
    const bytesFreed = freedResults.reduce((sum, r) => sum + r.bytesFreed, 0);
    if (bytesFreed > 0) deps.systemLog(id, freedResults.map(r => r.name), bytesFreed);
    return results;
  } finally {
    deps.releaseLock(runId);
  }
}

export interface AutoCleanupDeps {
  scopes: () => Array<{ id: string; host: string }>;
  config: (id: string) => ScopeSyncConfig;
  /** What the share says is being written, or null when it could not be read. */
  imaging: (id: string) => Promise<{ imaging: boolean; folder: string | null } | null>;
  freeMb: (id: string, host: string) => Promise<number | null>;
  forecast: (id: string, freeMb: number | null) => StorageForecast;
  clean: (id: string, ctx: CleanupContext) => Promise<SubFolderResult[]>;
  now: () => number;
}

export class ScopeAutoCleanup {
  private readonly lastCheck = new Map<string, number>();
  private ticking = false;

  constructor(private readonly deps: AutoCleanupDeps) {}

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      for (const scope of this.deps.scopes()) {
        try { await this.check(scope.id, scope.host); } catch (err) {
          log.warn({ telescopeId: scope.id, err: err instanceof Error ? err.message : err }, '[scope-auto-cleanup] check failed');
        }
      }
    } finally { this.ticking = false; }
  }

  private async check(id: string, host: string): Promise<void> {
    if (!this.deps.config(id).autoDeleteSubFrames) return;
    const now = this.deps.now();
    if (now - (this.lastCheck.get(id) ?? 0) < CLEANUP_CHECK_EVERY_MS) return;
    this.lastCheck.set(id, now);
    const reading = await this.deps.imaging(id);
    if (!reading?.imaging || !reading.folder) return;
    const freeMb = await this.deps.freeMb(id, host);
    if (!wantsCleanup(this.deps.forecast(id, freeMb))) return;
    const results = await this.deps.clean(id, { freeMb: freeMb ?? 0, activeFolder: reading.folder, now });
    const freed = results.reduce((sum, r) => sum + r.bytesFreed, 0);
    const failed = results.filter(r => r.error !== null);
    if (freed > 0) {
      log.info({ telescopeId: id, freeMb, folders: results.map(r => ({ name: r.name, bytesFreed: r.bytesFreed, uncopied: r.uncopied, error: r.error })), freed }, '[scope-auto-cleanup] freed space on the telescope');
    }
    if (failed.length > 0) {
      log.warn({ telescopeId: id, failed: failed.map(r => ({ name: r.name, error: r.error })) }, '[scope-auto-cleanup] some folders were not deleted');
    }
  }
}

function productionDeps(): AutoCleanupDeps {
  return {
    scopes: () => getAllProfiles()
      .filter(p => p.archivedAt === null && isSeestarKind(p.kind) && p.hostname.trim() !== '')
      .map(p => ({ id: p.id, host: p.hostname.trim() })),
    config: getScopeSyncConfig,
    imaging: async id => {
      const profile = getProfileById(id);
      if (!profile) return null;
      try {
        const reading = await getShareReading(profile);
        return reading ? { imaging: reading.imaging, folder: reading.folder } : { imaging: false, folder: null };
      } catch {
        return null;
      }
    },
    freeMb: async (_id, host) => {
      try { return savingVolumeFreeMb(await getTelemetry(getScopeLink(host))); } catch { return null; }
    },
    forecast: (id, freeMb) => storageForecastFor(id, freeMb, null),
    clean: (id, ctx) => runCleanup(id, ctx),
    now: () => Date.now(),
  };
}

let instance: ScopeAutoCleanup | null = null;
let timer: NodeJS.Timeout | null = null;

/** Starts the loop. Called once at boot, next to the auto-sync loop. */
export function startScopeAutoCleanup(): void {
  if (timer) return;
  instance ??= new ScopeAutoCleanup(productionDeps());
  const cleaner = instance;
  timer = setInterval(() => void cleaner.tick().catch(err => log.warn({ err }, '[scope-auto-cleanup] tick failed')), CLEANUP_INTERVAL_MS);
  timer.unref();
}

/** For tests. */
export function resetScopeAutoCleanup(): void {
  if (timer) clearInterval(timer);
  timer = null;
  instance = null;
}
