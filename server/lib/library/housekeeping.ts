/**
 * Library — housekeeping domain.
 *
 * Background jobs that keep the library tidy: junk-file purge and the
 * auto-import scheduler that fires runImport() per telescope on its own
 * interval.
 */
import fs from 'fs';
import path from 'path';
import db from '../db.js';
import { getLibraryDir, isLibraryAvailable, withTimeout, LIBRARY_IO_TIMEOUT_MS } from '../libraryPath.js';
import { isLibraryMigrating } from '../libraryMaintenance.js';
import { purgeImportTmp, type PurgeResult } from './importStaging.js';
import { isRealFile, isSidecarFile } from '../telescopeFiles.js';
import { MANIFEST_NAME } from './libraryFiles.js';
import { isReservedLibraryDir } from './archiveFolders.js';
import {
  getAutoImportProfiles,
  type TelescopeProfile,
} from '../telescopes.js';
import { log } from '../logger.js';
import { isProfileOnline } from './transportOnline.js';
import { runImport, claimImportLock, getImportStatus, forceReleaseStaleLock, appendImportStatusError, getImportLockStartedAt, wasCancelRequested, importCanceledAt } from './import.js';

// Any real import (even a slow SMB pull of a large library) finishes well
// inside this window. If the lock is still held past it, something crashed
// or hung without releasing — force-release rather than 409ing every import
// forever.
const STALE_LOCK_MS = 6 * 60 * 60 * 1000;
// A first import of a huge library can run longer than STALE_LOCK_MS and still be copying. So age alone is not enough: the watchdog
// also has to have watched the run's progress counters stand still this long. Longer than the slowest single file smbclient is
// allowed to pull (see smbGetTimeoutMs), because a streamed file moves no counter until it lands.
const STALL_MS = 3 * 60 * 60 * 1000;

let lockWatch: { startedAt: string; mark: string; changedAt: number } | null = null;

/** Forgets what the watchdog saw. For tests. */
export function resetImportLockWatch(): void {
  lockWatch = null;
}

/**
 * True when the import lock has been held past STALE_LOCK_MS and the run's progress has not moved for STALL_MS, as seen by this
 * watchdog's own ticks. `mark` is a snapshot of the run's counters; any change counts as progress. The first sighting of a lock
 * starts the stall clock, so a server that has only just looked can never call a busy run stuck.
 */
export function importLockLooksStuck(startedAt: string, mark: string, nowMs: number): boolean {
  const startedMs = Date.parse(startedAt);
  if (Number.isNaN(startedMs)) {
    lockWatch = null;
    return false;
  }
  if (!lockWatch || lockWatch.startedAt !== startedAt || lockWatch.mark !== mark) {
    lockWatch = { startedAt, mark, changedAt: nowMs };
  }
  return nowMs - startedMs >= STALE_LOCK_MS && nowMs - lockWatch.changedAt >= STALL_MS;
}

// ─── Junk-file purge ────────────────────────────────────────────────────────

/**
 * Scan the library and delete any files that are not real image/data files
 * (e.g. macOS ._* resource forks, .DS_Store, etc.).
 *
 * Async and timeout-bounded (fs.promises + withTimeout, same as
 * isLibraryAvailable()'s network check) rather than the old fs.*Sync walk:
 * this runs unconditionally at server boot and once nightly with no user
 * waiting on it, so a stale network-mounted library previously froze the
 * entire event loop for as long as the OS's SMB client took to give up. Gated
 * on isLibraryAvailable() up front so a disconnected/migrating library skips
 * the scan entirely instead of attempting it.
 *
 * Also skipped entirely while an import is running, same reasoning as
 * purgeStaleImportTmp() below: an import writes `<dest>.tmp` files before
 * renaming them into place, and this purge would otherwise delete an
 * in-flight staging file out from under a running import.
 */
export async function purgeJunkFiles(): Promise<{ deleted: number; errors: number }> {
  let deleted = 0;
  let errors = 0;
  if (getImportStatus().running) return { deleted, errors };
  if (isLibraryMigrating() || !(await isLibraryAvailable())) return { deleted, errors };

  const LIBRARY_DIR = getLibraryDir();
  let objectDirs: string[];
  try {
    objectDirs = await withTimeout(fs.promises.readdir(LIBRARY_DIR), LIBRARY_IO_TIMEOUT_MS);
  } catch {
    return { deleted, errors };
  }

  for (const objectDir of objectDirs) {
    // An import can claim the lock after the running-check at the top of this
    // function (e.g. boot-time purge racing the first auto-import tick).
    // Re-check per object dir so a purge already in progress doesn't delete
    // an in-flight `<dest>.tmp` staging file out from under a just-started
    // import — REAL_EXTENSIONS has no `.tmp` entry, so isRealFile would flag
    // it as junk.
    if (getImportStatus().running) break;
    // The archive holds whatever the device wrote, including file types
    // isRealFile has no rule for. That is what archive mode promised to keep,
    // so this purge must never reach into it.
    if (isReservedLibraryDir(objectDir)) continue;
    const objPath = path.join(LIBRARY_DIR, objectDir);
    try {
      const stat = await withTimeout(fs.promises.stat(objPath), LIBRARY_IO_TIMEOUT_MS);
      if (!stat.isDirectory()) continue;
      const entries = await withTimeout(
        fs.promises.readdir(objPath, { withFileTypes: true }), LIBRARY_IO_TIMEOUT_MS,
      );
      for (const ent of entries) {
        // Directories are never junk. A nested object's session folders (and
        // `processed/`, `.thumbs/`) have no file extension, so isRealFile says
        // false for them and this loop would try to unlink a directory on every
        // scheduled run — failing every time and inflating the error count.
        if (!ent.isFile()) continue;
        // The per-file manifest is dot-prefixed, which means isRealFile rejects
        // it exactly like a .DS_Store. Deleting it would silently destroy the
        // rebuild-from-disk guarantee (see libraryFiles.ts) on every pass, so it
        // is excluded by name rather than by the dot rule — real junk like
        // `._foo` and `.DS_Store` must still be purged.
        if (ent.name === MANIFEST_NAME) continue;
        // Sidecars (shotsInfo.json and friends) are imported on purpose but are
        // deliberately outside isRealFile's image-only allowlist, so this purge
        // would delete every one of them on the next scheduled pass.
        if (isSidecarFile(ent.name)) continue;
        if (!isRealFile(ent.name)) {
          try {
            await withTimeout(fs.promises.unlink(path.join(objPath, ent.name)), LIBRARY_IO_TIMEOUT_MS);
            deleted++;
          } catch {
            errors++;
          }
        }
      }
    } catch { /* skip unreadable/unresponsive dirs */ }
  }
  if (deleted > 0) {
    console.log(`[library] Purged ${deleted} junk file(s) from library${errors > 0 ? ` (${errors} errors)` : ''}`);
  }
  return { deleted, errors };
}

// ─── Import-tmp cleanup ──────────────────────────────────────────────────────

/**
 * How long an abandoned upload session is kept before the unattended sweep
 * reclaims it. This was 24 hours, which is far too generous for something that
 * holds a full second copy of the user's import: a 125 GB upload that failed
 * or was abandoned sat on the system drive for a day and filled it. Six hours
 * is still well past any legitimate "I'll finish the wizard in a minute" gap,
 * and the manual cleanup button covers anyone who wants the space back now.
 */
const IMPORT_TMP_MAX_AGE_MS = 6 * 60 * 60 * 1000;

/**
 * Delete UUID subdirectories under DATA_DIR/import-tmp older than the cutoff.
 * These are created by the folder-import wizard upload step and cleaned up
 * automatically when the commit phase completes. If the user abandons the
 * wizard before committing, the dirs accumulate without this sweep.
 *
 * Skipped entirely while an import is running: a commit reading from a staged
 * dir refreshes its mtime as it deletes files, so it would not normally look
 * stale, but a long stall on one huge file could age it past the cutoff and
 * this would delete the very files the running import is about to copy.
 */
export function purgeStaleImportTmp(): PurgeResult {
  if (getImportStatus().running) {
    return { deleted: 0, errors: 0, bytes: 0, skippedActive: 0 };
  }
  const result = purgeImportTmp(IMPORT_TMP_MAX_AGE_MS, () => getImportStatus().running);
  if (result.deleted > 0) {
    console.log(
      `[library] Purged ${result.deleted} stale import-tmp dir(s)` +
      `${result.errors > 0 ? ` (${result.errors} errors)` : ''}`,
    );
  }
  return result;
}

export function scheduleImportTmpCleanup(): void {
  setInterval(() => { purgeStaleImportTmp(); }, 60 * 60 * 1000);
}

// ─── sessionImportLog retention ─────────────────────────────────────────────

/** Days of import-history rows to keep. `sessionImportLog` gets one row per session of an object that
 *  received a file, and one per file for a folder import, so a year is tens of thousands of rows for a
 *  busy library. The window exists so it can never run away, not to be aggressive. */
const IMPORT_LOG_RETENTION_DAYS = 365;

/** A scheduled run that found nothing is written to `importHistory` on every tick but never shown
 *  (the Sync History list hides it). Only its newest row matters, for the "last sync" time, so older
 *  ones go after this many days. */
const NOOP_HISTORY_RETENTION_DAYS = 7;

/**
 * Nightly sessionImportLog trim (runs alongside pruneSystemLog). Removes:
 *   - rows past the retention window, and
 *   - any `skipped` (no-op-scan) row — a belt to the import.ts suspenders, so
 *     the table can't bloat again even if a future change starts writing them.
 *
 * The one-time db.ts migration does the initial bulk clear + a VACUUM; this
 * never VACUUMs (too heavy to run every night — the space is reused in place).
 */
export function pruneImportLog(retentionDays = IMPORT_LOG_RETENTION_DAYS): number {
  const cutoffIso = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  const removed = db
    .prepare(`DELETE FROM sessionImportLog WHERE outcome = 'skipped' OR importedAt < ?`)
    .run(cutoffIso).changes;
  if (removed > 0) {
    console.log(`[library] Pruned ${removed} sessionImportLog row(s) (older than ${retentionDays}d or no-op scans)`);
  }
  // importHistory had no pruning at all. The visible rows (new files, an error, a manual run) follow
  // the same window; the hidden no-op ticks go after a week.
  const noopCutoffIso = new Date(Date.now() - NOOP_HISTORY_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const history = db
    .prepare(`DELETE FROM importHistory
              WHERE finishedAt < ?
                 OR (newFiles = 0 AND error IS NULL AND manual = 0 AND finishedAt < ?)`)
    .run(cutoffIso, noopCutoffIso).changes;
  if (history > 0) {
    console.log(`[library] Pruned ${history} importHistory row(s) (older than ${retentionDays}d, or scheduled runs that found nothing and are over ${NOOP_HISTORY_RETENTION_DAYS}d old)`);
  }
  return removed + history;
}

// ─── Auto-import scheduler ──────────────────────────────────────────────────

// Per-telescope last-run timestamps (in-memory; reset on server restart, which
// is fine — a missed import on startup is harmless and avoids storing mutable
// state in SQLite for something this ephemeral).
const telescopeLastRun = new Map<string, number>();

/**
 * Polls every minute. For each auto-import-enabled telescope, triggers an
 * import when that telescope's own interval has elapsed since its last run.
 */
export function scheduleAutoImport(): void {
  setInterval(() => { void guardedTick(); }, 60 * 1000);
}

let autoImportTickRunning = false;

/** One tick at a time, and a rejection is logged instead of escaping as an unhandled rejection. */
async function guardedTick(): Promise<void> {
  if (autoImportTickRunning) return;
  autoImportTickRunning = true;
  try {
    await tick();
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[auto-import] tick failed');
  } finally {
    autoImportTickRunning = false;
  }
}

/**
 * Free the import lock when its run has been stuck for hours. Runs first on every tick, whether or
 * not any telescope is due: with auto-import off (or every scope switched off) a stuck lock used to
 * stay for good, and it also blocks archive, repair, rescan and linked-folder refresh.
 */
function releaseStuckImportLock(): void {
  const status = getImportStatus();
  if (!status.running) return;
  const staleSince = getImportLockStartedAt();
  const progressMark = `${status.runId}|${status.filesDone}|${status.bytesDone}|${status.currentObject}|${status.currentObjectFilesDone}`;
  if (staleSince && importLockLooksStuck(staleSince, progressMark, Date.now())) {
    forceReleaseStaleLock(
      `Auto-import found the import lock held since ${staleSince} (over 6 hours) with its progress ` +
      `unchanged for over 3 hours. Force-released it so scheduled imports can resume; the stuck run ` +
      `may have left partial data.`,
    );
    resetImportLockWatch();
  }
}

/** Exported for tests (the auto-import watchdog logic lives here); production
 *  code only reaches it via the interval in scheduleAutoImport(). */
export async function tick(): Promise<void> {
  releaseStuckImportLock();
  // Don't import while the library is being moved, or when its drive/network
  // share is not reachable: a write would either fight the migration or
  // recreate the path on the wrong volume. For a network library, this call
  // also opportunistically retries the connection, so a share that comes
  // back online is picked up within about a minute with no user action.
  if (isLibraryMigrating()) {
    log.debug('[auto-import] tick skipped: library is migrating');
    return;
  }
  if (!(await isLibraryAvailable())) {
    log.debug('[auto-import] tick skipped: library unavailable (drive/share not reachable)');
    return;
  }

  const profiles = getAutoImportProfiles();
  if (profiles.length === 0) {
    log.debug('[auto-import] tick skipped: no auto-import-enabled telescopes');
    return;
  }

  const now = Date.now();
  const dueByTime = profiles.filter(p => {
    const intervalMs = Math.max(5, p.autoImportInterval ?? 60) * 60 * 1000;
    // A sync the user canceled counts as a run, or the next tick would start it again.
    return now - Math.max(telescopeLastRun.get(p.id) ?? 0, importCanceledAt(p.id)) >= intervalMs;
  });

  if (dueByTime.length === 0) {
    log.debug(
      { telescopes: profiles.map(p => ({ id: p.id, name: p.name, intervalMin: p.autoImportInterval })) },
      '[auto-import] tick skipped: no telescope due yet',
    );
    return;
  }

  // A telescope that is switched off is not a failed import: a failed run writes a history row, a
  // system-log error and a push alert, and scopes are off most of the day. Skip it quietly, and do
  // not mark it as run, so the next tick (a minute later) looks again and it syncs soon after it
  // powers on instead of a full interval later. Done before the lock is claimed so an offline scope
  // never holds it. Manual syncs are unaffected and still report the real error.
  const online = await Promise.all(dueByTime.map(p => isProfileOnline(p)));
  const due = dueByTime.filter((_, i) => online[i]);
  if (due.length === 0) {
    log.debug(
      { telescopes: dueByTime.map(p => ({ id: p.id, name: p.name })) },
      '[auto-import] tick skipped: due telescope(s) not reachable right now',
    );
    return;
  }
  if (!claimImportLock()) {
    log.debug('[auto-import] tick skipped: import lock already held');
    return;
  }

  const runStart = now;
  // Mark these telescopes' last-run BEFORE awaiting so a transient failure
  // doesn't cause the same scopes to be re-fired every 60 seconds forever.
  // The next scheduled tick is gated by their normal interval.
  for (const p of due) telescopeLastRun.set(p.id, runStart);
  log.info(
    { telescopes: due.map(p => ({ id: p.id, name: p.name, kind: p.kind })) },
    '[auto-import] Scheduled import triggered for %d telescope(s)',
    due.length,
  );
  runDueTelescopesImport(due)
    .catch(err => { console.error('[auto-import] failed:', err instanceof Error ? err.message : err); });
}

async function runDueTelescopesImport(profiles: TelescopeProfile[]): Promise<void> {
  // One id for the whole sweep, so a cancel aimed at it still lands after the first telescope.
  const sweepRunId = getImportStatus().runId ?? undefined;
  for (let i = 0; i < profiles.length; i++) {
    const profile = profiles[i];
    if (i > 0 && !claimImportLock(sweepRunId)) {
      const skipped = profiles.slice(i).map(p => p.name).join(', ');
      appendImportStatusError(
        `Import lock was claimed by another run before ${skipped} could be synced. They'll be picked up on the next scheduled or manual import.`,
      );
      return;
    }
    try {
      await runImport(undefined, undefined, { telescopeId: profile.id });
      const status = getImportStatus();
      log.info(
        { telescope: profile.name, filesDone: status.filesDone, skipped: status.skippedFiles, objects: status.objectsDone, error: status.error ?? null },
        '[auto-import] completed',
      );
    } catch (err) {
      console.error(`[import] runImport failed for ${profile.name}:`, err instanceof Error ? err.message : err);
    }
    // A cancel ends the whole sweep, not just the telescope that was running.
    if (wasCancelRequested()) return;
  }
}
