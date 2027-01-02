/**
 * Library — import domain.
 *
 * Owns import state (running/cancel/progress) and every code path that pulls
 * files into the library: SMB fetch, local-folder copy, file-upload distribute,
 * and manual observation creation. Persists progress + history to SQLite via
 * the shared `stmts` from `./objects`.
 */
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { getLibraryDir } from '../libraryPath.js';
import { generateFitsThumbnail } from '../fitsThumbnail.js';
import db from '../db.js';
import { writeImportHistory } from './importHistory.js';
import { runPostImport, waitUpTo } from './postImport.js';

// Re-exported for the tests that pin its behavior.
export { waitUpTo };
import {
  getProfileById,
  getManualImportProfiles,
  setProfileDeviceId,
  type TelescopeProfile,
} from '../telescopes.js';
import { getOpticalConfigsForProfile } from '../telescopeOpticalConfigs.js';
import { setSessionOpticalConfig } from './sessionOptics.js';
import { smbListDir, smbGetFile } from '../smb.js';
import { markTransportSeen } from '../telescopeTransports.js';
import { prepareActiveTransport, judgeStorageIdentity } from '../driveBindings.js';
import { readIdentity, writeIdentityIfMissing } from '../deviceIdentity.js';
import { inspectDriveFor } from '../driveEnumeration.js';
import {
  getWalkerConfig,
  isDwarfKind,
  discoverDwarfObjects,
  VIDEOS_FOLDER,
  extractDateFromSessionFolder,
  isDwarfSessionFolder,
  isDwarfMosaicFolder,
  isDwarfMosaicPanelFolder,
  discoverGenericObjects,
  discoverAsiairObjects,
  resolveAsiairRoot,
  ASIAIR_CALIBRATION_PATHS,
  ASIAIR_CALIBRATION_WALK,
  type WalkerConfig,
  type GenericDiscoveredObject,
} from '../walkers/index.js';
import { isAsiairKind, isSeestarKind } from '../types/telescopeKind.js';
import {
  parseFilename,
  isObjectFolder,
  isSubFolder,
  getObjectFromSubFolder,
  normalizeObjectId,
  observingNightDate,
} from '../telescopeFiles.js';
import { resolveCanonicalId, applyCatalogPreference } from '../catalogAliases.js';
import { getDesignationRedirect } from './designationRedirects.js';
import { resolveImportObjectId, createImportObjectIdResolver, existingSpelling } from './importObjectId.js';
import { getByName as getCatalogEntryByName } from '../dsoCatalog.js';
import { findCatalogEntryByExactName } from '../../data/catalog.js';
import { exifDateTimeFromFile } from '../exifDate.js';
import {
  stmts,
  ensureLibraryDir,
  getFolderName,
  loadIndex,
  loadSettings,
  resolveCatalogMeta,
  type LibraryIndex,
} from './objects.js';
import { invalidateAllImagesCache } from './gallery.js';
import { writeFileIntoLibrary, copyTransportFile } from './importWrite.js';
import { damageReason } from '../imageIntegrity.js';
import { recordLibraryFiles, roleForFile, resolverFor, writeObjectManifest, getLibraryFileRow, getLibraryFilesForObject, type RecordFileInput, type LibraryFileRow } from './libraryFiles.js';
import { classifyExistingCopy } from './existingCopy.js';
import { isCaptureInfoSidecar, ingestCaptureInfoFile } from './captureInfo.js';
import { getStartrailsObjectId, patchStartrailsObjectMeta } from './dwarfStartrails.js';
import { wideCaptureForFolder, wideCaptureForObjectId, patchWideCaptureObjectMeta } from './seestarWideCapture.js';
import { getVideosObjectId, patchVideosObjectMeta } from './dwarfVideos.js';
import { collectRemoteArchiveCandidates, downloadToArchive } from './remoteArchive.js';
import { RESTACKED_FOLDER, isRestackedFolder, resolveRestackTargetId, mimeTypeForExtension, SHOTS_INFO_FILENAME, targetFromShotsInfo, isDwarfThumbnailPreviewName } from './dwarfRestack.js';
import { addProcessedImage, hasRestackedImage, isRenderableProcessedName, isStoredOnlyProcessedName } from './processed.js';
import {
  sessionFolderFor,
  layoutForImport,
  layoutForNewObject,
  getObjectLayout,
  setObjectLayout,
  listObjectFiles,
  sanitizeSessionFolder,
  type LibraryLayout,
} from './libraryLayout.js';
import { getSessionTelescopeId, deletedFileKeys } from './observations.js';
import { adoptAsiairMosaicPanels, asiairPanelsOf } from './asiairMosaicAdopt.js';
import { adoptNebulisMosaicPanels } from './nebulisMosaicAdopt.js';
import {
  countSkip,
  summarizeSkips,
  type SkipTally,
} from './importFilter.js';
import { isContainerFolder, groupByTarget, stripCaptureModeSuffix } from './objectDiscovery.js';
import { isCalibrationFolderName, SEESTAR_DARK_LIBRARY_FOLDER } from './calibrationFolders.js';
import { activeSiteTimeZone } from '../siteTimeZone.js';
import {
  collectObjectSources,
  walkObjectFiles,
  UNSORTED_KEY,
  type CommitPlan,
  type CommitObjectPlan,
  type ObjectSource,
  type WalkedFile,
} from './folderScan.js';
import {
  IMPORT_TMP_BASE,
  removeStagedUpload,
  isStagedPath,
  isImportStagingBase,
  checkFreeSpace,
  onSameVolume,
} from './importStaging.js';
import {
  getArchiveDir,
  getRestackArchiveDir,
  migrateRestackedToSharedRootOnce,
  RESTACKED_ROOT_DIR_NAME,
  collectArchiveCandidates,
  copyToArchive,
  type ArchiveCandidate,
} from './archiveFolders.js';
import { canonicalImportName } from './importNaming.js';
import {
  listObjectImportFiles,
  listSubFrameCandidates,
  isNoSubFramesForNight,
  type ImportFile,
  type ObjectToImport,
  type SubFrameCandidate,
} from './importListing.js';
import { planObjectImport, deletedFileKey, type RecordedFile } from './importPlan.js';
import { shouldSweepDevice, markDeviceSwept } from './deviceSweep.js';
import { syncAsiairLogs } from '../asiair/captureLog.js';
import { debugLog } from '../debugLogger.js';
import { log } from '../logger.js';
import { acquireLibraryLock } from '../libraryBusy.js';

// Moved out of this file; re-exported so every existing importer keeps working.
export { friendlyImportError } from './importErrors.js';
export { dwarfLocalName, type DwarfNameResult } from './dwarfNaming.js';
export { createManualObservation, ObjectDeletedError } from './manualObservation.js';
export { getImportHistory, type ImportHistoryEntry } from './importHistoryRead.js';
import { friendlyImportError } from './importErrors.js';
import { safeObjectDir } from './importPaths.js';

// ─── Types ──────────────────────────────────────────────────────────────────

// ImportStatus/TouchedObject/TouchedSession live in importTypes.ts (see that
// file's header for why) and are re-exported here so every existing importer
// of them from './import.js' (including the library/index.ts barrel) keeps
// working unchanged.
export type { ImportStatus, TouchedObject, TouchedSession } from './importTypes.js';
import type { ImportStatus, TouchedObject, TouchedSession } from './importTypes.js';
import { recordFailedFile, type FailedFile } from './importTypes.js';

/** Options accepted by runImport. */
export interface RunImportOptions {
  /** Target a specific telescope. Defaults to the active profile. Every
   *  session imported during this call is stamped with this telescope's id. */
  telescopeId?: string;
  /** True when the user explicitly asked for this run (Sync Now, a
   *  per-object/session sync). Defaults false, matching the scheduled
   *  auto-import tick, which must never opt itself into being surfaced as if
   *  the user had asked for it. */
  manual?: boolean;
  /** Sub-frame sync only: when `syncObjectSubFrames` drives one night at a
   *  time, each `syncSessionSubFrames` call runs with `rollup` set so it adds to
   *  the caller's accumulators and does not write its own Sync
   *  History row — the whole-object caller owns both, and "sync all
   *  sub-frames" lands as a single history entry. */
  rollup?: RollupAccumulators;
  /** Sub-frame sync only: re-fetch every candidate even when the destination already holds a
   *  complete-looking file. A frame whose bytes are wrong (a copy the telescope returned from the
   *  wrong session, a file replaced by hand) has the right name and the right size, so nothing that
   *  compares the two can spot it. Only the user can say "download these again". */
  forceRedownload?: boolean;
}

// ─── State ──────────────────────────────────────────────────────────────────

/**
 * Everything one run knows. A new one is created by every claim of the import lock and each run
 * function keeps its own (`const run = current`), so a run the watchdog gave up on keeps writing into
 * its own object and can no longer touch the status, counters or file list of the run that replaced it.
 * Module-level state used to be shared by every run, which made that unsafe.
 */
interface ImportRun {
  status: ImportStatus;
  cancelRequested: boolean;
  /** Skip tally for the run. `status.skipped` is the summarized view, refreshed once per object so the
   *  polling UI stays current without re-sorting on every file. */
  skips: SkipTally;
  walker: WalkerConfig;
  /** New files downloaded in this run. */
  newFiles: Array<{ name: string; size: number }>;
  bytesNew: number;
  /** Deduped per-run summaries, keyed by objectId / `${objectId}|${date}`, so the Sync History detail
   *  view can show what changed (objects created vs. added to, nights created vs. added to) without
   *  re-deriving it from the flat file list. */
  objectsTouched: Map<string, TouchedObject>;
  sessionsTouched: Map<string, TouchedSession>;
}

/** What "sync all sub-frames" carries across its nights. Each night is its own run (its own claim of
 *  the lock), so the whole-object caller owns the totals and the single Sync History row. */
export interface RollupAccumulators {
  newFiles: Array<{ name: string; size: number }>;
  bytesNew: number;
  objectsTouched: Map<string, TouchedObject>;
  sessionsTouched: Map<string, TouchedSession>;
  skips: SkipTally;
  /** The status the last night finished with, copied when it ended. */
  lastStatus: ImportStatus | null;
  /** Device listings shared by the nights of one sweep (see cachedListing). */
  listings: Map<string, Promise<unknown>>;
}

/**
 * Load a device listing once per "sync all sub-frames" sweep. Every night used to discover the whole
 * device and list the same `_sub` folder again (thousands of entries over SMB or FTP), 25 times for a
 * 25-night object. A failure is not kept, so the next night tries again. Without a sweep (a single
 * night) it just loads.
 */
function cachedListing<T>(rollup: RollupAccumulators | undefined, key: string, load: () => Promise<T>): Promise<T> {
  if (!rollup) return load();
  const hit = rollup.listings.get(key) as Promise<T> | undefined;
  if (hit) return hit;
  const pending = load();
  rollup.listings.set(key, pending);
  pending.catch(() => { rollup.listings.delete(key); });
  return pending;
}

function lastNightStatus(acc: RollupAccumulators): ImportStatus | null {
  return acc.lastStatus;
}

export function newRollupAccumulators(): RollupAccumulators {
  return { newFiles: [], bytesNew: 0, objectsTouched: new Map(), sessionsTouched: new Map(), skips: new Map(), lastStatus: null, listings: new Map() };
}

function newRun(runId: string | null, lastRun: string | null): ImportRun {
  return {
    status: {
      running: false,
      runId,
      currentObject: null,
      telescopeId: null,
      telescopeName: null,
      transportKind: null,
      objectsTotal: 0,
      objectsDone: 0,
      filesTotal: 0,
      filesDone: 0,
      currentObjectFilesTotal: 0,
      currentObjectFilesDone: 0,
      bytesTotal: 0,
      bytesDone: 0,
      skippedFiles: 0,
      skipped: [],
      lastRun,
      error: null,
      cancelled: false,
      startedAt: null,
      warmingThumbnails: null,
      manual: false,
    },
    cancelRequested: false,
    skips: new Map(),
    walker: { basePath: 'MyWorks' },
    newFiles: [],
    bytesNew: 0,
    objectsTouched: new Map(),
    sessionsTouched: new Map(),
  };
}

/** The status of a run that has just started: every counter at zero, `fields` on top. */
function startedStatus(run: ImportRun, fields: Partial<ImportStatus> & Pick<ImportStatus, 'runId' | 'manual'>): ImportStatus {
  return { ...newRun(null, null).status, ...fields, running: true, lastRun: run.status.lastRun, startedAt: new Date().toISOString() };
}

/** Clear the database's "an import is running" flag, which is what a restart reads to report an interrupted run. */
function clearRunningFlag(): void {
  try { stmts.setImportRunning.run(0, null); } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[import] setImportRunning failed');
  }
}

/**
 * End a run that could not start: say why, name the telescope it was for, and clear the running flag.
 * The lock itself is released by the run function's outer `finally`.
 */
function abortRun(
  run: ImportRun,
  error: string,
  telescope: { id: string; name: string } | null,
  mismatch?: ImportStatus['driveMismatch'],
): void {
  run.status.error = error;
  run.status.driveMismatch = mismatch ?? null;
  run.status.running = false;
  run.status.telescopeId = telescope?.id ?? null;
  run.status.telescopeName = telescope?.name ?? null;
  clearRunningFlag();
}

/**
 * The common end of a run: no longer running, nothing current. A run that ended with an error still names its
 * telescope, so the telescope's own page can show the message and a change to its settings can clear it.
 */
function finishRun(run: ImportRun): void {
  if (run.cancelRequested && run.status.telescopeId) canceledAt.set(run.status.telescopeId, Date.now());
  run.status.running = false;
  run.status.currentObject = null;
  if (!run.status.error) {
    run.status.telescopeId = null;
    run.status.telescopeName = null;
  }
  clearRunningFlag();
}

/** When a sync from each telescope was last canceled, so auto-import leaves it alone for its own interval. */
const canceledAt = new Map<string, number>();

export function importCanceledAt(telescopeId: string): number {
  return canceledAt.get(telescopeId) ?? 0;
}

/** The run that holds the lock now, or the last one to finish. Replaced by every claim. */
let current: ImportRun = newRun(null, null);

/**
 * Request cancellation of the active import. When `runId` is given, only
 * cancels if it matches the currently active run — protects against a caller
 * that only knows about a run it itself started (e.g. the sub-frame sync
 * modal) killing an unrelated import that raced in and claimed the lock
 * after the caller's own run finished. Omit `runId` to keep the generic
 * "cancel whatever is running" behavior (the main cancel button).
 */
export function cancelImport(runId?: string): boolean {
  if (runId && runId !== current.status.runId) return false;
  current.cancelRequested = true;
  // Without an id this is the generic "cancel whatever is running": only a real run counts.
  return runId ? true : current.status.running;
}

/** True once a cancel was requested for the current or last run. A run whose cancel arrived
 *  during its final file finishes normally and never sets `status.cancelled`, so a loop over
 *  several telescopes must ask for the request itself. Reset when the next run starts. */
export function wasCancelRequested(): boolean {
  return current.cancelRequested || current.status.cancelled;
}

/**
 * Bounded concurrent worker pool over a dynamically-fed queue. Items arrive
 * via push() as they become available (e.g. a file finishing download) and
 * are drained by `concurrency` workers running `process`; call close() once
 * no more items will be pushed, then await drain() to wait for every
 * in-flight and queued item to finish. Used to let CPU-bound work (FITS
 * thumbnailing) overlap network-bound work (downloads) instead of the two
 * competing for the same await chain.
 */
export function createWorkerQueue<T>(concurrency: number, process: (item: T) => Promise<void>): {
  push: (item: T) => void;
  close: () => void;
  drain: () => Promise<void>;
} {
  const queue: T[] = [];
  let closed = false;
  const waiters: Array<() => void> = [];

  function wake(): void {
    while (waiters.length > 0 && (queue.length > 0 || closed)) {
      waiters.shift()?.();
    }
  }

  const workers = Array.from({ length: concurrency }, async () => {
    for (;;) {
      const item = queue.shift();
      if (item !== undefined) {
        await process(item);
        continue;
      }
      if (closed) return;
      await new Promise<void>(resolve => { waiters.push(resolve); });
    }
  });

  return {
    push(item: T) { queue.push(item); wake(); },
    close() { closed = true; wake(); },
    drain: () => Promise.all(workers).then(() => undefined),
  };
}

/**
 * Pre-generate 400×400 gallery thumbnails for a set of newly-imported objects
 * so the library grid loads instantly on first view. Uses the same
 * resolveObjectImagePath logic as the thumbnail route so the generated cache
 * key is always identical to what the route will look up. Runs up to 4
 * objects concurrently to saturate the sharp/libvips thread pool.
 */
/** Object ids that received at least one new file in this run. `resolve` is the run's own memo (see
 *  createImportObjectIdResolver); the default keeps the plain resolver for callers without one. */
function newFileObjectIds(
  files: ReadonlyArray<{ name: string }>,
  resolve: (rawName: string) => string = resolveImportObjectId,
): Set<string> {
  return new Set(files.map(f => resolve(f.name.split('/')[0])));
}

// If a previous run left importRunning = 1 in the DB, the server crashed mid-import.
// Surface that as an error so the client doesn't silently show "No sub-frames found".
{
  const prevMeta = stmts.getImportMeta.get();
  if (prevMeta?.importRunning) {
    current.status.error = 'The previous import was interrupted when the server restarted. Run the import again to finish it.';
    stmts.setImportRunning.run(0, null);
    log.warn('[library] Previous import was interrupted by a server restart');
  }
  const latest = stmts.getLatestHistory.get();
  if (latest) current.status.lastRun = latest.finishedAt;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Registers a bare library object for a RESTACKED target that doesn't exist
 * yet, so a Dwarf MegaStack of a target the user has never separately
 * imported a session for lands as a real object instead of archived bytes.
 *
 * Ordinary session folders already get this trust level with no gate at all
 * — the walker creates an object from whatever the device calls the target
 * folder, however implausible (this library has a real object literally
 * named "Unknown", because that's what the device wrote). Requiring RESTACKED
 * targets to already exist was a stricter bar than that, and the practical
 * effect was that a Dwarf resync of a target you hadn't yet imported an
 * ordinary session for silently dumped its MegaStack into `_archive/`
 * instead of the object it plainly named — see resolveRestackTargetId's own
 * doc for the two ways a target gets resolved.
 *
 * A no-op when the object already exists (and isn't soft-deleted) — the
 * RESTACKED loop then just attaches the processed image to it, which is the
 * "combine" side of create-or-combine. Mirrors the enrichment shape the main
 * per-target import loop and createManualObservation both use: a fresh
 * `index.objects` entry with no sessions (RESTACKED files aren't tied to a
 * single observing night — see addProcessedImage's 'dwarf-restack' source),
 * plus a `libraryObjects` row via resolveCatalogMeta so it shows up in the
 * UI immediately rather than waiting for this run's end-of-loop save.
 *
 * Callers must only call this once a file is actually in hand (copied to the
 * import temp dir), and must run the returned undo when nothing ends up
 * attached. An object created ahead of a copy that then failed was left behind
 * empty, and because it was created flat it raised the "your library needs a
 * one-time update" prompt over an object with nothing in it.
 *
 * A newly created (or revived, file-less) object is stamped nested, the same
 * shape `layoutForNewObject` gives every other new object. Leaving it at the
 * column's flat default meant the first raw-session sync of that target later
 * went through the flat path, which renames Dwarf files.
 *
 * Returns an undo that removes what this call created (or re-tombstones what it
 * revived), or null when the object already existed and nothing was changed.
 */
function ensureRestackObject(targetId: string, index: LibraryIndex, telescopeId: string | null): (() => void) | null {
  const prior = index.objects[targetId];
  if (prior && !prior.deleted) return null;
  const priorRow = stmts.getObject.get(targetId);
  // A live row the index did not know about is not ours to create or undo.
  if (priorRow && !priorRow.deleted) return null;
  const preferCaldwell = loadSettings().preferredCatalog === 'caldwell';
  const folderName = applyCatalogPreference(targetId, preferCaldwell);
  const lastImport = new Date().toISOString();
  index.objects[targetId] = { folderName, sessions: [], fileCount: 0, lastImport };
  try {
    db.transaction(() => {
      const cat = resolveCatalogMeta(targetId);
      stmts.upsertObject.run(
        targetId, folderName, 0, lastImport, 0, null,
        cat.catalogId, cat.objectName, cat.objectType, cat.constellation,
        cat.description, cat.magnitude, cat.ra, cat.dec, cat.distanceLy,
      );
      if (telescopeId) stmts.setObjectPrimaryTelescopeIfNull.run(telescopeId, targetId);
      // A revived tombstone that still has copied files keeps the layout those
      // files are stored in; anything without one starts nested.
      if (!hasManagedFilesStmt.get(targetId)) setObjectLayout(targetId, layoutForNewObject());
    })();
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err), targetId }, '[import] failed to create object for RESTACKED target');
  }
  return () => {
    try {
      if (priorRow) {
        stmts.markObjectDeleted.run(priorRow.deletedAt ?? new Date().toISOString(), targetId);
      } else {
        db.prepare('DELETE FROM libraryObjects WHERE objectId = ?').run(targetId);
      }
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err), targetId }, '[import] failed to undo RESTACKED object creation');
    }
    if (prior) index.objects[targetId] = prior;
    else delete index.objects[targetId];
  };
}

const hasManagedFilesStmt = db.prepare<[string], { one: number }>(
  'SELECT 1 AS one FROM libraryFiles WHERE objectId = ? AND sourceId IS NULL LIMIT 1',
);

// ─── SMB import ─────────────────────────────────────────────────────────────

// TODO(perf backlog, not this pass): the import loops below still call
// fs.existsSync/statSync/readdirSync synchronously against what may be a
// network-mounted library. That's the right long-term move — purgeJunkFiles
// and isLibraryAvailable already made the same conversion (async + a
// withTimeout wrapper) for the same reason — but it touches every loop in
// this file and deserves its own pass rather than a partial one bundled into
// the download-pipelining work above it.

/** Remove the folders a download made and then had nothing to put in. A folder that holds anything stays. */
async function removeEmptyFolders(objDir: string): Promise<void> {
  const entries = await fs.promises.readdir(objDir, { withFileTypes: true }).catch(() => []);
  for (const dir of [...entries.filter(e => e.isDirectory()).map(e => path.join(objDir, e.name)), objDir]) {
    await fs.promises.rmdir(dir).catch(() => { /* not empty: it stays */ });
  }
}

/**
 * Import all objects (or a specific one) from SMB to local library.
 * Skips files that are already present locally.
 *
 * When targetDate is provided, only files for that session date are fetched,
 * and FITS files are always included regardless of importFits setting.
 */
export async function runImport(
  targetObjectId?: string,
  targetDate?: string,
  options?: RunImportOptions,
): Promise<void> {
  // Set once this run mints its own run.status below (with a fresh runId).
  // Passed to releaseImportLock() so a watchdog-force-released run that later
  // wakes up from a hung await can't clobber a newer run that has since
  // claimed the lock and replaced `run.status` with its own object.
  const run = current;
  let myRunId: string | null = null;
  // Outer try/finally: callers claim the lock via claimImportLock() before
  // invoking, expecting it to always be released. Everything below this
  // point used to run unguarded until the inner try below: a throw
  // from selectActiveTransport, writeIdentityIfMissing, or markTransportSeen
  // would propagate to the route's .catch(console.error) with nobody
  // releasing, permanently 409-ing every future import. releaseImportLock()
  // is idempotent, so this is a pure safety net over the existing release
  // paths below, not a replacement for them.
  try {
  // Capture the id of the lock we were handed BEFORE anything can throw.
  // claimImportLock() mints it, so this is always the current owner's id; if a
  // throw below skipped the status reset further down, `finally` would
  // otherwise call releaseImportLock(null), which is a *conditional* release
  // and therefore a no-op against the stale non-null id still on run.status,
  // wedging every later import on 409 until the watchdog fired.
  myRunId = run.status.runId;
  // Resolve aliases so "C30" and "NGC7331" always land on the same objectId.
  if (targetObjectId) targetObjectId = resolveCanonicalId(targetObjectId);
  const baseProfile = options?.telescopeId ? getProfileById(options.telescopeId) : null;
  if (!baseProfile) {
    abortRun(run, 'No telescope was selected for this import. Open Settings, Hardware, and pick the telescope you want to pull from.', null);
    return;
  }
  // Resolve which transport (SMB vs USB) to use for this run. Local mount
  // wins when present; otherwise we use the configured SMB transport. The
  // selected transport's connection fields override the profile's legacy
  // mirror columns for the rest of this import.
  // `prepareActiveTransport` also follows a USB drive to wherever it is mounted now, and refuses a drive that belongs
  // to a different telescope rather than importing its files under this one.
  const prepared = await prepareActiveTransport(baseProfile);
  if (prepared.error) {
    abortRun(run, prepared.error, baseProfile, prepared.mismatch);
    return;
  }
  const activeTransport = prepared.transport;
  const profile: TelescopeProfile = activeTransport
    ? {
        ...baseProfile,
        connectionType: activeTransport.kind,
        hostname: activeTransport.hostname,
        shareName: activeTransport.shareName,
        username: activeTransport.username,
        password: activeTransport.password,
        localPath: activeTransport.localPath,
      }
    : baseProfile;
  // Local-fs profiles (Dwarf USB) have no hostname; require a localPath instead.
  const transportAddress = profile.connectionType === 'local' ? profile.localPath : profile.hostname;
  if (!transportAddress) {
    abortRun(run, profile.connectionType === 'local'
      ? `"${profile.name}" is set to USB mode but no local path is configured. Open Settings, Hardware, ${profile.name}, and set the path to your telescope's storage.`
      : `"${profile.name}" has no hostname configured. Open Settings, Hardware, ${profile.name}, and enter the telescope's IP address or hostname.`, profile);
    return;
  }
  run.walker = getWalkerConfig(profile.kind);
  const walkerBase = run.walker.basePath;

  log.info(
    {
      telescopeId: profile.id,
      telescopeName: profile.name,
      kind: profile.kind,
      transport: profile.connectionType ?? 'smb',
      address: transportAddress,
      targetObjectId: targetObjectId ?? null,
      targetDate: targetDate ?? null,
    },
    '[import] Starting import from %s (%s) at %s via %s%s%s',
    profile.name, profile.kind, transportAddress, profile.connectionType ?? 'smb',
    targetObjectId ? ` — object: ${targetObjectId}` : '',
    targetDate ? ` date: ${targetDate}` : '',
  );

  debugLog('import:start', `Telescope: "${profile.name}" (${profile.kind}) | Address: ${transportAddress} | Connection: ${profile.connectionType ?? 'smb'} | Walker base: ${walkerBase}`);
  if (targetObjectId) debugLog('import:start', `Target object: ${targetObjectId}${targetDate ? ` | Date: ${targetDate}` : ''}`);

  // Lock is managed by claimImportLock() — callers must acquire it first. The run keeps the id the
  // claim minted, and the cancel flag was reset by that claim: resetting it here would erase a cancel
  // that arrived while the transport was being prepared above.
  run.status = startedStatus(run, {
    runId: myRunId ?? randomUUID(),
    telescopeId: profile.id,
    telescopeName: profile.name,
    transportKind: activeTransport ? activeTransport.kind : profile.connectionType,
    manual: options?.manual ?? false,
  });
  myRunId = run.status.runId;
  run.newFiles = [];
  run.bytesNew = 0;
  run.objectsTouched = new Map();
  run.sessionsTouched = new Map();
  run.skips = new Map();

  // Stamp this run's deviceId from `.nebulis.dat` if the user has tracking
  // enabled (default) and we can read or write it. Used to key
  // sessionImportLog so the same file reached via SMB or USB collides on one
  // row. Best-effort: failures fall back to the profile's existing deviceId
  // (possibly null), in which case dedup falls back to the legacy
  // (telescopeId, remotePath) index.
  let runDeviceId: string | null = baseProfile.deviceId ?? null;
  if (activeTransport && baseProfile.trackDeviceIdentity) {
    try {
      // Storage with no ID yet gets this telescope's own, so one device reached two ways carries one ID.
      // A USB path can hold anything by now, so a drive is only written to when it has this telescope's own folders.
      const mayMark = activeTransport.kind !== 'local'
        || (await inspectDriveFor(activeTransport.localPath, profile.kind)).hasOwnFolders === true;
      let storageId: string | null;
      if (mayMark) {
        const probe = await writeIdentityIfMissing(activeTransport, { model: profile.model, deviceId: baseProfile.deviceId ?? undefined });
        // An ID that could not be written to the storage exists nowhere: keep it off the profile and out of the dedup key.
        storageId = probe.readonly ? null : probe.identity.deviceId;
      } else {
        storageId = (await readIdentity(activeTransport))?.deviceId ?? null;
      }
      markTransportSeen(activeTransport.id);
      const verdict = judgeStorageIdentity(baseProfile, storageId);
      if (verdict.action === 'adopt') {
        runDeviceId = verdict.deviceId;
        setProfileDeviceId(profile.id, runDeviceId);
      } else if (verdict.action === 'warn') {
        log.warn(
          { telescopeId: profile.id, transportId: activeTransport.id, found: verdict.found, reason: verdict.reason, owner: verdict.ownerName },
          verdict.reason === 'other-telescope'
            ? `[import] the storage carries ${verdict.ownerName ?? 'another telescope'}'s device id, not ${profile.name}'s; importing anyway`
            : `[import] the storage carries a different device id from ${profile.name}'s; importing anyway`,
        );
      }
    } catch (err) {
      log.warn(
        { err: err instanceof Error ? err.message : String(err), telescopeId: profile.id, transportId: activeTransport.id },
        '[import] device identity probe failed; carrying on with whatever runDeviceId we have',
      );
    }
  } else if (activeTransport) {
    // Still mark the transport seen even when identity is disabled so the
    // "last seen" timestamp on the row stays meaningful.
    markTransportSeen(activeTransport.id);
  }

  try {
  ensureLibraryDir();
  // File-type filters are per-telescope now. Pull them off the profile, with
  // global appSettings as a fallback for any field a profile happens to be
  // missing (shouldn't happen post-migration, but the merge keeps things safe
  // if a new field is added later). Per-session sync still force-enables FITS.
  const rawSettings = loadSettings();
  const profileSettings = {
    importJpg: profile.importJpg,
    importFits: profile.importFits,
    importThumbnails: profile.importThumbnails,
    importSubFrames: profile.importSubFrames,
    importVideos: profile.importVideos,
    archiveAllFiles: profile.archiveAllFiles,
  };
  const settings = targetDate
    ? { ...rawSettings, ...profileSettings, importFits: true }
    : { ...rawSettings, ...profileSettings };
  debugLog('import:settings', `JPG: ${settings.importJpg !== false}, FITS: ${settings.importFits !== false}, Thumbnails: ${settings.importThumbnails !== false}, Sub-frames: ${settings.importSubFrames === true}, Videos: ${settings.importVideos === true}, Archive-all: ${settings.archiveAllFiles === true}`)
  const preferCaldwell = rawSettings.preferredCatalog === 'caldwell';
  const index = loadIndex();
  // One resolution per folder name for the whole run: discovery asks the same
  // question several times (target filter, tombstone filter, then the object loop).
  const objectIdOf = createImportObjectIdResolver();

  const isDwarf = isDwarfKind(profile.kind);
  // 'other' also supports the documented "Generic SMB Layout" (nested
  // <object>/<YYYY-MM-DD>_<HHMM>/lights|subframes session folders), tried
  // first per object; any object with no such session folders falls back to
  // the flat SeeStar-style layout below, so an existing flat custom-SMB
  // setup keeps working unchanged.
  const isGeneric = profile.kind === 'other';
  // ASIAIR nests target folders under a capture-mode and frame-type pair
  // (Autorun|Plan/Light/<Target>, plus Live/<Target>), which no basePath can
  // express, so it gets its own discovery branch like Dwarf and generic do.
  const isAsiair = isAsiairKind(profile.kind);

  // Vendor-specific object discovery.
    let toImport: ObjectToImport[];
    const adoptedObjectIds: string[] = [];
    // Mosaic panels an earlier import filed on their own move to their mosaic first, so this run finds them in place.
    try {
      adoptedObjectIds.push(...adoptNebulisMosaicPanels(objectIdOf));
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err) }, '[import] could not merge mosaic panels into their mosaic');
    }
    if (isDwarf) {
      debugLog('import:discover', `Dwarf: scanning ${transportAddress} for objects`);
      const discovered = await discoverDwarfObjects(profile);
      debugLog('import:discover', `Dwarf: found ${discovered.length} object(s) total`);
      if (discovered.length > 0) debugLog('import:discover', `Objects: ${discovered.map(o => o.folderName).join(', ')}`);
      toImport = discovered
        .filter(o => !targetObjectId || objectIdOf(o.folderName) === targetObjectId)
        .filter(o => !index.objects[objectIdOf(o.folderName)]?.deleted)
        .map(o => ({
          objectName: o.folderName,
          subFolderName: null,
          dwarfSessionFolders: o._dwarfSessionFolders ?? [],
          dwarfSessionBase: o._dwarfSessionBase,
          genericSessionFolders: [],
        }));
    } else if (isAsiair) {
      debugLog('import:discover', `ASIAIR: scanning ${transportAddress} for objects`);
      const discovered = await discoverAsiairObjects(profile);
      debugLog('import:discover', `ASIAIR: found ${discovered.length} object(s) total`);
      if (discovered.length > 0) debugLog('import:discover', `Objects: ${discovered.map(o => o.folderName).join(', ')}`);
      toImport = discovered
        .filter(o => !targetObjectId || objectIdOf(o.folderName) === targetObjectId)
        .filter(o => !index.objects[objectIdOf(o.folderName)]?.deleted)
        .map(o => ({
          objectName: o.folderName,
          subFolderName: null,
          dwarfSessionFolders: [],
          genericSessionFolders: [],
          asiairObject: o,
        }));
      // Panel frames an earlier import filed under the plain target move to the mosaic first, so this run finds them in place.
      for (const o of toImport) {
        const mosaic = asiairPanelsOf(o.asiairObject?._asiairSources ?? []);
        if (!mosaic) continue;
        const from = objectIdOf(mosaic.base);
        const to = objectIdOf(o.objectName);
        try {
          const moved = adoptAsiairMosaicPanels(from, to, mosaic.panels);
          if (moved > 0) {
            adoptedObjectIds.push(from, to);
            log.info({ from, to, moved }, '[import] ASIAIR mosaic panels moved out of the plain target');
          }
        } catch (err) {
          log.warn({ err: err instanceof Error ? err.message : String(err), objectName: o.objectName }, '[import] could not move ASIAIR mosaic panels out of the plain target');
        }
      }
    } else {
      // Generic ('other') sources may follow the documented Generic SMB
      // Layout (nested session folders). Try that first — anything it finds
      // is excluded from the flat listing below so it isn't processed twice.
      let genericObjects: GenericDiscoveredObject[] = [];
      if (isGeneric) {
        debugLog('import:discover', `Generic: scanning ${transportAddress} for the documented session-folder layout`);
        try {
          genericObjects = await discoverGenericObjects(profile);
          if (genericObjects.length > 0) debugLog('import:discover', `Generic: ${genericObjects.length} object(s) with session folders: ${genericObjects.map(o => o.folderName).join(', ')}`);
        } catch (err) {
          log.warn({ err: err instanceof Error ? err.message : String(err) }, '[import] generic-layout discovery failed; falling back to flat layout only');
        }
      }
      const genericObjectNames = new Set(genericObjects.map(o => o.folderName));

      debugLog('import:discover', `SeeStar: connecting to ${transportAddress}, listing ${walkerBase || '/'}`);
      // Per-object listings later in this run are already isolated (each is
      // its own try/catch that skips just that object on failure). This root
      // listing has no such fallback — a failure here aborts the entire run
      // — so it gets one retry for a transient SMB blip before propagating.
      let entries: Array<{ name: string; type: 'dir' | 'file'; size?: number }>;
      try {
        entries = await smbListDir(walkerBase, profile);
      } catch (err) {
        log.warn({ err: err instanceof Error ? err.message : String(err), walkerBase }, '[import] root listing failed, retrying once');
        entries = await smbListDir(walkerBase, profile);
      }
      const objectFolders = entries.filter(e => e.type === 'dir' && isObjectFolder(e.name) && !genericObjectNames.has(e.name) && !wideCaptureForFolder(e.name));
      // The wide camera's Star Trails, Milky Way and meteor folders name no target; each family is one shared object.
      const wideFolders = entries.filter(e => e.type === 'dir' && !genericObjectNames.has(e.name) && wideCaptureForFolder(e.name)?.import === true);
      const subFolders = entries.filter(e => e.type === 'dir' && isSubFolder(e.name));
      debugLog('import:discover', `SeeStar: found ${objectFolders.length} object folder(s), ${subFolders.length} sub folder(s)`);
      if (objectFolders.length > 0) debugLog('import:discover', `Objects: ${objectFolders.map(e => e.name).join(', ')}`);

      // Container folders (e.g. SeeStar dumps all planetary images into
      // Planetary_Photo regardless of which planet was imaged) are the only
      // ones worth peeking inside: expand those into one entry per target name.
      //
      // Unlike the folder-import wizard, this path deliberately does not apply
      // planObjectFolder's split/rename rules to ordinary folders. The device
      // already names each folder for its target, so re-deriving names from
      // filenames could rename objects already in the library, and peeking
      // inside every folder would cost an SMB round trip each. See
      // objectDiscovery.ts, which owns both policies.
      const expandedEntries: ObjectToImport[] = [];
      const normalFolders: typeof objectFolders = [];

      for (const entry of objectFolders) {
        if (!isContainerFolder(entry.name)) {
          normalFolders.push(entry);
          continue;
        }
        try {
          const innerPath = walkerBase ? `${walkerBase}/${entry.name}` : entry.name;
          const innerEntries = await smbListDir(innerPath, profile);
          const innerFiles = innerEntries.filter(e => e.type === 'file');
          debugLog('import:discover', `SeeStar: container folder "${entry.name}" expanded — ${innerFiles.length} file(s)`);
          const { byTarget } = groupByTarget(innerFiles.map(e => e.name));
          for (const [target, fileNames] of byTarget) {
            debugLog('import:discover', `SeeStar: container "${entry.name}" → target "${target}" (${fileNames.length} file(s))`);
            expandedEntries.push({
              objectName: target,
              // Containers hold planetary captures, which never produce
              // sub-frames, so there is no `<container>_sub` to attach.
              subFolderName: null,
              dwarfSessionFolders: [],
              genericSessionFolders: [],
              remoteFolderName: entry.name,
              fileNameFilter: new Set(fileNames),
            });
          }
        } catch {
          // Cannot peek inside — fall back to importing as a regular folder.
          normalFolders.push(entry);
        }
      }

      toImport = [
        ...genericObjects
          .filter(o => !targetObjectId || objectIdOf(o.folderName) === targetObjectId)
          .filter(o => !index.objects[objectIdOf(o.folderName)]?.deleted)
          .map(o => ({
            objectName: o.folderName,
            subFolderName: null,
            dwarfSessionFolders: [],
            genericSessionFolders: o._genericSessionFolders ?? [],
          })),
        ...(targetObjectId
          ? normalFolders.filter(e => objectIdOf(stripCaptureModeSuffix(e.name)) === targetObjectId)
          : normalFolders
        )
          .filter(e => !index.objects[objectIdOf(stripCaptureModeSuffix(e.name))]?.deleted)
          .map(objEntry => {
            // `Lunar_video` and `Lunar` are one object; the suffix is a SeeStar
            // capture mode, not part of the target name. The `_sub` lookup still
            // keys on the raw folder name: a `_video` folder never has a `_sub`
            // companion, and stripping first could wrongly attach the stills
            // folder's `_sub` to it.
            const objectName = stripCaptureModeSuffix(objEntry.name);
            return {
              objectName,
              // The stripped name is the library destination; the raw folder is
              // still where the files are read from on the share.
              remoteFolderName: objectName === objEntry.name ? undefined : objEntry.name,
              subFolderName: subFolders.find(s => getObjectFromSubFolder(s.name) === objEntry.name)?.name ?? null,
              dwarfSessionFolders: [],
              genericSessionFolders: [],
            };
          }),
        ...wideFolders
          .map(e => ({ folder: e.name, capture: wideCaptureForFolder(e.name)!.capture }))
          .filter(w => !targetObjectId || objectIdOf(w.capture.objectName) === targetObjectId)
          .filter(w => !index.objects[objectIdOf(w.capture.objectName)]?.deleted)
          .map(w => ({
            objectName: w.capture.objectName,
            remoteFolderName: w.folder,
            subFolderName: null,
            dwarfSessionFolders: [],
            genericSessionFolders: [],
          })),
        ...expandedEntries
          .filter(e => !targetObjectId || objectIdOf(e.objectName) === targetObjectId)
          .filter(e => !index.objects[objectIdOf(e.objectName)]?.deleted),
      ];
    }

    if (targetObjectId && toImport.length === 0) {
      log.warn({ telescopeId: profile.id, targetObjectId }, '[import] no folder on the telescope matches the requested object; nothing to copy');
    }
    run.status.objectsTotal = toImport.length;
    debugLog('import:queue', `${toImport.length} object(s) queued for import`);

    // Enrichment (Wikipedia/SIMBAD) and weather backfill are both external
    // network calls; running them per-object inside the download loop stalled
    // progress on their latency between every object's files. Collected here
    // and run in a post-pass after the loop, same as commitFolderImport.
    // Objects the mosaic move changed count as touched, so their thumbnails and counts are rebuilt.
    const touchedObjectIds = new Set<string>(adoptedObjectIds);

    for (const obj of toImport) {
      if (run.cancelRequested) { run.status.error = 'Import canceled. Files already downloaded were kept; the rest will be picked up on the next run.'; run.status.cancelled = true; break; }
      const { objectName } = obj;
      run.status.currentObject = objectName;
      debugLog('import:object', `Processing: ${objectName}`);

      // Decide the on-disk shape before enumerating files, because it changes
      // both where a file lands and whether its name is rewritten. An object
      // that already exists keeps whatever shape it has — mixing both inside
      // one folder would put some of a session beside the folder holding the
      // rest, which no read path could explain.
      const objIdForLayout = objectIdOf(objectName);
      const objectLayout = layoutForImport(objIdForLayout, !!index.objects[objIdForLayout]);

      // What the device holds for this object, as the unified per-file shape. The per-device
      // listing and naming rules live in importListing.ts.
      const listing = await listObjectImportFiles({
        profile,
        obj,
        objectName,
        objectLayout,
        settings,
        walker: run.walker,
        skips: run.skips,
      });
      if (listing.files === null) {
        if (listing.error) run.status.error = run.status.error ? `${run.status.error}; ${listing.error}` : listing.error;
        run.status.objectsDone++;
        continue;
      }
      // Computed before the tombstone filter below: the index (and its
      // deletedSessions) is keyed by canonical id, not the raw telescope
      // folder name, so an aliased folder ("NGC 7089", "C63", "Lunar") must
      // resolve to the same id used to look up deletedSessions or a deleted
      // session silently re-imports on the next run.
      const objIdNormalized = objIdForLayout;

      // The wide camera's folders hold only the pictures themselves (the trails, the Milky Way frames, the meteor hits), so the JPG setting,
      // which exists to skip a stack's duplicate previews, does not apply to them.
      const classifySettings = wideCaptureForObjectId(objIdNormalized) ? { ...settings, importJpg: true } : settings;
      const hasPriorImport = !!index.objects[objIdNormalized];
      // Snapshotted now, before this object's own index entry is overwritten further down: it's the
      // "did this night already have a session" signal for the touched-sessions summary below, sourced
      // for free from the index already loaded rather than an extra DB query.
      const priorSessionDates = new Set(index.objects[objIdNormalized]?.sessions ?? []);

      // Reuse the object's stored folder name if it already exists in the library. Otherwise this
      // always lands on the canonical id, which diverges from a folder a prior import (e.g. via the
      // folder wizard) created under the literal source name, orphaning those files even though both
      // designations resolve to the same object (e.g. importing "C63" from the telescope when files
      // already live under "NGC7293").
      const existingSmbFolderName = index.objects[objIdNormalized]?.folderName;
      const newObjectFolderName = applyCatalogPreference(objIdNormalized, preferCaldwell);
      const objLocalDir = safeObjectDir(existingSmbFolderName || newObjectFolderName);

      // This object's recorded file rows, read at most once per object. The plan's up-to-date check
      // and the heldElsewhere map below both want the same list; scanning it twice used to make a
      // big object's row read the dominant cost of a tick with nothing new to pull.
      let objectRowsCache: LibraryFileRow[] | null = null;
      const objectRows = (): LibraryFileRow[] => (objectRowsCache ??= getLibraryFilesForObject(objIdNormalized));

      const panelBase = asiairPanelsOf(obj.asiairObject?._asiairSources ?? [])?.base;
      const panelBaseId = panelBase ? objectIdOf(panelBase) : null;

      // Decide what to do with this object before touching anything (importPlan.ts is pure). Run
      // applies the plan below: tally the skips, then move on or download.
      const plan = planObjectImport({
        files: listing.files,
        settings: classifySettings,
        tombstonedDates: new Set(index.objects[objIdNormalized]?.deletedSessions ?? []),
        // A mosaic's panel frames may have been deleted while they still sat under the plain target.
        tombstonedFiles: panelBaseId
          ? new Set([...deletedFileKeys(objIdNormalized), ...deletedFileKeys(panelBaseId)])
          : deletedFileKeys(objIdNormalized),
        targetDate,
        hasPriorImport,
        priorSessionDates,
        localFolder: objLocalDir ? path.basename(objLocalDir) : null,
        recordedFiles: () => {
          const recorded = new Map<string, RecordedFile>();
          for (const row of objectRows()) {
            if (!row.sourceId) recorded.set(row.relPath, { bytes: row.bytes, missing: row.missingSince !== null });
          }
          return recorded;
        },
      });
      for (const skip of plan.skips) countSkip(run.skips, skip.reason, 1, skip.size, skip.name ? [skip.name] : undefined);
      run.status.skipped = summarizeSkips(run.skips);
      if (plan.removed.byType > 0) debugLog('import:object', `${objectName}: ${plan.removed.byType} file(s) filtered by type settings`);
      if (plan.removed.byTombstone > 0) debugLog('import:object', `${objectName}: ${plan.removed.byTombstone} file(s) filtered by tombstoned session`);
      if (plan.removed.byDate > 0) debugLog('import:object', `${objectName}: ${plan.removed.byDate} file(s) filtered by non-matching date`);
      const allFiles = plan.files;
      debugLog('import:object', `${objectName}: ${allFiles.length} file(s) to consider (after filtering)${hasPriorImport ? ' (prior import exists)' : ' (new object)'}`);

      if (plan.action === 'skip-empty') {
        log.info({ objectName }, '[import] Skipping empty folder');
        run.status.objectsDone++;
        continue;
      }
      if (!objLocalDir) {
        log.warn({ objectName }, '[import] Skipping object with unsafe name');
        run.status.objectsDone++;
        continue;
      }
      if (plan.action === 'up-to-date') {
        const bytes = allFiles.reduce((sum, f) => sum + (f.size ?? 0), 0);
        debugLog('import:object', `${objectName}: all ${allFiles.length} file(s) already recorded; nothing to do`);
        run.status.filesTotal += allFiles.length;
        run.status.filesDone += allFiles.length;
        run.status.skippedFiles += allFiles.length;
        run.status.bytesTotal += bytes;
        run.status.bytesDone += bytes;
        // Still handed to the post-import pipeline, as before: enrichment retries for an object that
        // never got its description, and it has its own cooldown.
        touchedObjectIds.add(objIdNormalized);
        run.status.objectsDone++;
        continue;
      }
      if (!fs.existsSync(objLocalDir)) {
        fs.mkdirSync(objLocalDir, { recursive: true });
        debugLog('import:object', `Created library directory: ${objLocalDir}`);
      }

      run.status.filesTotal += allFiles.length;
      run.status.bytesTotal += allFiles.reduce((sum, f) => sum + (f.size || 0), 0);
      run.status.currentObjectFilesTotal = allFiles.length;
      run.status.currentObjectFilesDone = 0;

      const sessionSet = new Set<string>();
      let fileCount = 0;
      let downloadErrors = 0;
      let newForObject = 0;
      let damagedForObject = 0;
      let firstDownloadError: string | null = null;
      let downloadsCanceled = false;
      // Accumulated per object, flushed in one transaction after the download
      // pool — one fsync for the whole object instead of one per file.
      const pendingFileRows: RecordFileInput[] = [];

      // FITS thumbnailing runs on its own bounded worker pool: previously it
      // was awaited inline right after each file's write, so the CPU-bound
      // sharp/libvips work stalled the next file's download instead of
      // overlapping it.
      const thumbnailQueue = createWorkerQueue<string>(4, async localPath => {
        await generateFitsThumbnail(localPath).catch(err =>
          log.warn({ file: path.basename(localPath), err: err instanceof Error ? err.message : String(err) }, '[thumb] thumbnail failed'),
        );
      });

      const objFolderName = path.basename(objLocalDir);
      /** Object-relative destination for a file: `<session>/<name>` when nested. */
      const destRelFor = (file: ImportFile): string =>
        file.sessionFolder ? `${file.sessionFolder}/${file.localName}` : file.localName;
      /** Note this object as touched by the run (deduped, first call wins the
       *  isNew flag) — called only when a file actually lands, so an object
       *  with nothing new to pull never appears. */
      const recordTouchedObject = (): void => {
        if (!run.objectsTouched.has(objIdNormalized)) {
          run.objectsTouched.set(objIdNormalized, { objectId: objIdNormalized, name: objectName, isNew: !hasPriorImport });
        }
      };
      /** Same idea for the observing night: isNew reflects whether this
       *  object+date combination existed before this run started. */
      const recordTouchedSession = (date: string): void => {
        const sessionKey = `${objIdNormalized}|${date}`;
        if (!run.sessionsTouched.has(sessionKey)) {
          run.sessionsTouched.set(sessionKey, {
            objectId: objIdNormalized,
            objectName,
            date,
            isNew: !priorSessionDates.has(date),
          });
        }
      };
      /** Record the per-file row. `date` from the walker is an observing night
       *  (already rolled), not a raw capture instant, so it is only pinned as
       *  an override when the filename itself yields no date to derive from —
       *  passing a rolled night in as captureDate would roll it a second time
       *  on every read. Same rule the backfill uses. */
      const recordFile = (file: ImportFile, bytes: number, localPath: string): void => {
        const parsed = parseFilename(file.localName);
        // An undated JPEG (a phone or DSLR picture) joins the session its EXIF date names, so its row must carry that
        // night too, or the session list claims it while the night opens without it.
        const sessionDate = parsed.date
          ? null
          : file.date ?? (/\.jpe?g$/i.test(file.localName) ? exifNight(localPath) : null);
        pendingFileRows.push({
          objectId: objIdNormalized,
          folderName: objFolderName,
          sessionFolder: file.sessionFolder,
          fileName: file.localName,
          originalName: file.originalName,
          role: roleForFile(file.localName, { fromSubFolder: file.fromSub }),
          captureDate: parsed.date ?? null,
          captureTime: parsed.timestamp ? parsed.timestamp.slice(-6) : null,
          sessionDateOverride: sessionDate,
          telescopeId: profile.id,
          bytes,
          sourcePath: file.remotePath,
        });
      };

      // Files this object already holds under a *different* session folder
      // (a night-named folder from the flat→nested migration, say), keyed by
      // original name + size. Without this the path-only "exists" check in
      // writeFileIntoLibrary misses them and a device-named copy of every
      // file lands beside the migrated one.
      // Keyed by original name and size, so the lookup per file is one map read; scanning every
      // entry per file was quadratic for an object with tens of thousands of sub-frames.
      const heldElsewhere = new Map<string, string[]>();
      if (objectLayout === 'nested') {
        for (const row of objectRows()) {
          if (row.sourceId || row.missingSince || !row.bytes) continue;
          const key = `${row.originalName}|${row.bytes}`;
          const paths = heldElsewhere.get(key);
          if (paths) paths.push(row.relPath); else heldElsewhere.set(key, [row.relPath]);
        }
      }
      const alreadyHeldElsewhere = (file: ImportFile, destRel: string): boolean => {
        if (heldElsewhere.size === 0 || !file.size || !file.sessionFolder) return false;
        const destPath = `${objFolderName}/${destRel}`;
        for (const relPath of heldElsewhere.get(`${file.originalName}|${file.size}`) ?? []) {
          if (relPath !== destPath && fs.existsSync(path.join(getLibraryDir(), relPath))) return true;
        }
        return false;
      };

      const downloadOne = async (file: ImportFile): Promise<void> => {
        const destRel = destRelFor(file);
        if (alreadyHeldElsewhere(file, destRel)) {
          debugLog('import:file', `Skip (held in another session folder): ${objectName}/${destRel}`);
          run.status.filesDone++;
          run.status.currentObjectFilesDone++;
          run.status.skippedFiles++;
          run.status.bytesDone += file.size || 0;
          fileCount++;
          if (file.date) sessionSet.add(file.date);
          return;
        }
        debugLog('import:file', `Downloading: ${objectName}/${destRel}${file.size != null ? ` (${(file.size / 1024).toFixed(0)} KB)` : ''}`);
        const outcome = await writeFileIntoLibrary(
          {
            source: file.remotePath,
            destRel,
            expectedSize: file.size,
            // The row's byte count is what the last write here produced. When it matches the file on
            // disk while the scope reports another size, the difference is an edit made here (rotate,
            // Edit), and pulling the scope's copy back would silently throw that edit away.
            knownLocalBytes: getLibraryFileRow(`${objFolderName}/${destRel}`)?.bytes,
            sourceKind: 'transport',
          },
          { profile, objectDir: objLocalDir, thumbnailQueue },
        );

        if (outcome.status === 'error') {
          downloadErrors++;
          if (!firstDownloadError) firstDownloadError = outcome.reason;
          recordFailedFile(run.status, `${objectName}/${file.localName}`, outcome.reason);
          debugLog('import:error', `Download failed: ${objectName}/${file.localName} — ${outcome.reason}`);
          log.error({ file: file.localName, reason: outcome.reason }, '[import] Download failed');
          run.status.filesDone++;
          run.status.currentObjectFilesDone++;
          run.status.bytesDone += file.size || 0;
          return;
        }

        if (outcome.status === 'damaged') {
          countSkip(run.skips, outcome.reason, 1, outcome.bytes, [`${objectName}/${destRel}`]);
          run.status.skipped = summarizeSkips(run.skips);
          damagedForObject++;
          run.status.filesDone++;
          run.status.currentObjectFilesDone++;
          run.status.bytesDone += file.size || 0;
          return;
        }

        if (outcome.status === 'exists') {
          debugLog('import:file', `Skip (exists): ${objectName}/${destRel}`);
          run.status.filesDone++;
          run.status.currentObjectFilesDone++;
          run.status.skippedFiles++;
          run.status.bytesDone += file.size || 0;
          fileCount++;
          // Still record it: a re-run is how files imported before this table
          // existed acquire a row without waiting for the boot backfill.
          recordFile(file, outcome.bytes, outcome.localPath);
          if (file.date) {
            sessionSet.add(file.date);
          } else if (/\.jpe?g$/i.test(file.localName)) {
            const d = exifNight(outcome.localPath);
            if (d) sessionSet.add(d);
          }
          return;
        }

        // outcome.status === 'new'
        const { localPath, bytes } = outcome;
        debugLog('import:file', `Saved: ${objectName}/${destRel} (${(bytes / 1024).toFixed(0)} KB)`);
        fileCount++;
        run.status.filesDone++;
        run.status.currentObjectFilesDone++;
        run.status.bytesDone += bytes;
        run.newFiles.push({ name: `${objectName}/${destRel}`, size: bytes });
        newForObject++;
        run.bytesNew += bytes;
        recordTouchedObject();
        recordFile(file, bytes, localPath);
        // A device sidecar carries the authoritative record of the run that
        // produced these frames. Parsed here, once the file is on disk.
        if (isCaptureInfoSidecar(file.localName)) {
          ingestCaptureInfoFile(
            objIdNormalized,
            `${objFolderName}/${destRel}`,
            file.sessionFolder ?? '',
            file.date,
          );
        }

        if (file.date) {
          sessionSet.add(file.date);
          recordTouchedSession(file.date);
        } else if (/\.jpe?g$/i.test(file.localName)) {
          // Streamed copies never held the bytes in memory — read the EXIF
          // date back off disk instead of a Buffer we don't have.
          const d = exifNight(localPath);
          if (d) { sessionSet.add(d); recordTouchedSession(d); }
        }
      };

      // Fetch with concurrency 2 within each object over SMB (SeeStar's SMB
      // server is weak and chokes on more parallel requests than that) or
      // FTP (Dwarf's transport already serializes every operation against a
      // target through its own connection queue — see the `queues` map in
      // smb.ftp.ts — so raising this wouldn't add real overlap there and
      // isn't worth the risk of surprising it). A local USB mount has
      // neither bottleneck: a plugged-in drive can comfortably serve more
      // parallel reads, and 2 needlessly throttled large USB imports.
      const DOWNLOAD_CONCURRENCY = profile.connectionType === 'local' ? 6 : 2;
      const downloadQueue = allFiles.slice();
      await Promise.all(Array.from({ length: DOWNLOAD_CONCURRENCY }, async () => {
        while (downloadQueue.length > 0) {
          if (run.cancelRequested) { downloadsCanceled = true; break; }
          const file = downloadQueue.shift();
          if (!file) break;
          await downloadOne(file);
        }
      }));
      thumbnailQueue.close();
      await thumbnailQueue.drain();

      // One transaction for every file row this object produced (new + skipped), written before the
      // object/session rows below so a crash can't leave the object pointing at files with no row.
      // It must also stay ahead of the session reconcile further down: resolverFor() reads these rows,
      // and a file whose name carries no date takes its night from the row's pinned date. Moving this
      // into the object's own transaction would drop those nights from the session list.
      recordLibraryFiles(pendingFileRows);

      if (downloadsCanceled) {
        run.status.error = 'Import canceled. Files already downloaded were kept; the rest will be picked up on the next run.';
        run.status.cancelled = true;
      }

      if (downloadErrors > 0) {
        // Surface the actual reason (e.g. the SMB status) instead of a generic
        // "is it reachable" line, which masks protocol-level failures.
        const detail = firstDownloadError ? ` (${firstDownloadError})` : '';
        const msg = `${downloadErrors} file(s) failed to download for ${objectName}${detail}.`;
        run.status.error = run.status.error ? `${run.status.error}; ${msg}` : msg;
      }

      // Also count existing local files not in SMB allFiles list
      // (e.g. from previous imports with different settings)
      try {
        // Layout-aware: a nested object's files live one level down. Dot-prefixed
        // entries are Nebulis bookkeeping (.thumbs, the per-file manifest) and
        // are excluded by listObjectFiles, so they never inflate fileCount.
        const existingLocal = listObjectFiles(objLocalDir, objectLayout);
        const identity = resolverFor(objIdNormalized);
        for (const entry of existingLocal) {
          const night = identity.session(entry.relPath);
          if (night) {
            sessionSet.add(night);
          } else if (/\.jpe?g$/i.test(entry.fileName)) {
            const d = exifNight(path.join(objLocalDir, entry.relPath));
            if (d) sessionSet.add(d);
          }
        }
        fileCount = existingLocal.length;
      } catch (err) {
        log.warn({ err: err instanceof Error ? err.message : String(err), objectName }, '[import] existing-local file count failed; fileCount may undercount pre-existing files');
      }

      // Nothing but damaged files came from a target the library does not have: make no empty object for it.
      if (fileCount === 0 && damagedForObject > 0 && !hasPriorImport) {
        await removeEmptyFolders(objLocalDir);
        run.status.objectsDone++;
        continue;
      }

      index.objects[objIdNormalized] = {
        // The directory the files actually went to (sanitised), not the raw name: every read rebuilds the path from this.
        folderName: objFolderName,
        sessions: Array.from(sessionSet).sort(),
        fileCount,
        lastImport: new Date().toISOString(),
        // Carried over: the tombstone check above reads this same entry, so two folders that
        // resolve to one object (Lunar and Lunar_video, an alias pair) must still see the
        // tombstones when the second one is processed.
        deletedSessions: index.objects[objIdNormalized]?.deletedSessions,
      };

      // Gallery image intentionally left null — the library card falls back
      // to the shared catalog cache (`/api/catalog/:id/image`), which is
      // populated by the "Offline Catalog Data" download in Settings.

      touchedObjectIds.add(objIdNormalized);

      // Save this object to SQLite immediately so files aren't orphaned if the
      // server crashes before the end-of-loop saveIndex() call.
      const objId = objIdNormalized;
      const objMeta = index.objects[objId];
      try {
        db.transaction(() => {
          const cat = resolveCatalogMeta(objId, objMeta.folderName);
          stmts.upsertObject.run(
            objId, objMeta.folderName, objMeta.fileCount, objMeta.lastImport,
            objMeta.deleted ? 1 : 0, objMeta.deletedAt || null,
            cat.catalogId, cat.objectName, cat.objectType, cat.constellation,
            cat.description, cat.magnitude, cat.ra, cat.dec, cat.distanceLy
          );
          // The synthetic Star Trails and Videos objects have no catalog
          // entry, so resolveCatalogMeta above just wrote generic
          // placeholders ('Unknown' type, empty description) that
          // upsertObject's own COALESCE would never revisit on a later
          // re-import. Patch on every import instead — it writes the same
          // fixed constants each time, so this also self-heals any row
          // created before this patch existed.
          if (objId === getStartrailsObjectId()) {
            patchStartrailsObjectMeta(objId);
          } else if (objId === getVideosObjectId()) {
            patchVideosObjectMeta(objId);
          }
          if (wideCaptureForObjectId(objId)) patchWideCaptureObjectMeta(objId);
          // First-to-import-wins on the per-object color/attribution. A later
          // import from a different profile won't overwrite this — the user
          // can use Settings → Telescope → Move to consciously transfer
          // ownership when replacing hardware.
          stmts.setObjectPrimaryTelescopeIfNull.run(profile.id, objId);
          // Stamp the on-disk shape onto the object row. This has to come after
          // the upsert above — setObjectLayout is an UPDATE, and running it
          // before the row exists silently does nothing, leaving every read
          // path listing a nested object as if it were flat.
          if (objectLayout === 'nested' || getObjectLayout(objId) !== 'nested') {
            setObjectLayout(objId, objectLayout);
          }
          // Don't clearSessions here. Existing rows for this object that
          // belong to other profiles must be preserved. The upsert below
          // adds new dates and the COALESCE inside addSessionStamped keeps
          // attribution stable on already-stamped dates.
          for (const date of objMeta.sessions) {
            stmts.addSessionStamped.run(objId, date, profile.id);
          }
        })();
      } catch (saveErr) {
        log.error({ objectName, err: saveErr instanceof Error ? saveErr.message : String(saveErr) }, '[import] Failed to save index');
      }

      // Audit trail: one row per object per import run that actually did
      // something. Answers "why did I get a duplicate?" / "what changed?"
      // debugging questions. Nothing reads this table for dedup (that runs off
      // libraryFiles + the manifests), so a "skipped / no new files" row has no
      // value — and the auto-import scheduler produces one per object on every
      // tick, which grew this table to hundreds of thousands of rows. Only
      // `imported` and `failed` outcomes are recorded now.
      try {
        const remotePath = walkerBase ? `${walkerBase}/${objectName}` : objectName;
        const outcome = downloadErrors > 0 ? 'failed' : (newForObject > 0 ? 'imported' : 'skipped');
        const message = downloadErrors > 0
          ? `${downloadErrors} file(s) failed`
          : `${newForObject} new file(s)`;
        if (outcome !== 'skipped') {
          for (const sessionDate of objMeta.sessions) {
            stmts.insertSessionImportLog.run(
              profile.id, remotePath, new Date().toISOString(),
              objId, sessionDate, outcome, message, runDeviceId,
            );
          }
        }
      } catch (err) {
        // This write is the audit trail itself, so its own failure needs to
        // be visible rather than silently discarded along with it.
        log.warn({ err: err instanceof Error ? err.message : String(err), objectId: objId }, '[import] session import log write failed');
      }

      // Mirror the rows next to the files so this object can be rebuilt
      // without the database. Best-effort by design (see writeObjectManifest).
      writeObjectManifest(objId, objFolderName);

      run.status.objectsDone++;
    }

    // The device-wide side folders below are walked on a manual sync, when this run copied something,
    // or when they were last walked long ago (see deviceSweep.ts). Most hourly ticks find nothing and
    // skip them, which is most of a Dwarf's run over FTP.
    const sweepDevice = shouldSweepDevice({
      profileId: profile.id,
      manual: run.status.manual,
      foundNewFiles: run.newFiles.length > 0,
    });

    // RESTACKED: DWARFLAB's cloud-combined MegaStack (or a Siril/PixInsight
    // restack synced back down) of an existing target — tied to an object,
    // not to any single observation. Runs after the per-target loop above so
    // a target this same sync just created from ordinary session folders is
    // already in `index.objects` and counts as a match.
    //
    // Candidates are collected for the WHOLE RESTACKED tree up front (exactly
    // like calibration frames), then only the files actually turned into
    // processed images are subtracted from what gets archived — rather than
    // assuming every file lives one level down inside a per-stack subfolder.
    // Real layout is unverified, and a loose file sitting directly in
    // RESTACKED/ must still be preserved as bytes, never silently dropped —
    // but a subfolder that resolves to a target id (however it resolves) now
    // gets an object created for it via ensureRestackObject rather than being
    // archived just because nothing imported that target yet. See
    // ensureRestackObject's own doc for why "existing object required" was
    // dropped as a gate.
    if (isDwarf && sweepDevice && !run.cancelRequested) {
      run.status.currentObject = 'RESTACKED (MegaStack)';
      try {
        await migrateRestackedToSharedRootOnce();
        const restackedPath = path.posix.join(walkerBase, RESTACKED_FOLDER);
        const allCandidates = await collectRemoteArchiveCandidates(profile, walkerBase, [RESTACKED_FOLDER], { shouldCancel: () => run.cancelRequested });
        const matchedRelPaths = new Set<string>();
        // Derive the subfolder set and each subfolder's file list from
        // allCandidates: collectRemoteArchiveCandidates already walked the
        // entire RESTACKED tree just above. Re-listing the root and then every
        // subfolder a second time doubled this pass's listing latency on every
        // import (including every scheduled auto-import tick), and over FTP —
        // one serialized control connection — that is the whole cost.
        const filesBySubfolder = new Map<string, Array<{ name: string; size: number; remotePath: string; relPath: string }>>();
        for (const c of allCandidates) {
          const parts = c.relPath.split('/');
          // parts[0] is RESTACKED_FOLDER. Only direct file children of a
          // subfolder are import candidates (matches the old type==='file'
          // filter on a per-subfolder listing). Root-level files and any
          // more-deeply-nested ones stay in allCandidates and fall through to
          // the archive pass below unchanged.
          if (parts.length !== 3 || parts[1].startsWith('.')) continue;
          const list = filesBySubfolder.get(parts[1]) ?? [];
          list.push({ name: parts[2], size: c.size, remotePath: c.remotePath, relPath: c.relPath });
          filesBySubfolder.set(parts[1], list);
        }
        let matched = 0;
        for (const [subName, files] of filesBySubfolder) {
          let shotsInfoTarget: string | null = null;
          if (files.some(f => f.name === SHOTS_INFO_FILENAME)) {
            try {
              const shotsInfoPath = path.posix.join(restackedPath, subName, SHOTS_INFO_FILENAME);
              shotsInfoTarget = targetFromShotsInfo(JSON.parse((await smbGetFile(shotsInfoPath, 65536, profile)).toString('utf8')));
            } catch { /* shotsInfo.json unreadable/invalid -- fall back to the folder name */ }
          }
          const targetId = resolveRestackTargetId(subName, shotsInfoTarget);
          if (!targetId) continue; // nothing plausible to name an object after — stays in allCandidates, archived below
          // shotsInfo.json carries no date, only RA/DEC/target — the capture
          // night lives in the subfolder's own trailing timestamp instead
          // (e.g. "..._20250709-010411632"), same token every file inside it
          // shares. Null when the name doesn't carry one; that's the old
          // "No specific session" behavior, not a regression.
          const restackDate = extractDateFromSessionFolder(subName);

          // Dwarf queues a RESTACKED subfolder before it has anything in it —
          // an interrupted/still-running restack leaves an empty directory
          // with no shotsInfo.json to resolve against. Nothing to attach to
          // an object yet, so don't create one from an empty folder's name:
          // ensureRestackObject only runs once there's a real file in hand.
          const hasImportableFile = files.some(f =>
            (isRenderableProcessedName(f.name) || isStoredOnlyProcessedName(f.name)) && !isDwarfThumbnailPreviewName(f.name));
          if (!hasImportableFile) continue; // stays in allCandidates, archived below (usually nothing — empty dir)
          // Created lazily, once the first file has actually been copied, and
          // undone if nothing attaches: a failed download must not leave an
          // empty object behind (see ensureRestackObject).
          let objectReady = false;
          let undoCreate: (() => void) | null = null;
          let attachedHere = 0;
          for (const f of files) {
            if (!isRenderableProcessedName(f.name) && !isStoredOnlyProcessedName(f.name)) continue;
            // Dwarf's redundant low-res preview of stacked.jpg -- never worth
            // a processed-image row. Leave it unmatched so it still lands in
            // the archive with everything else, bytes preserved either way.
            if (isDwarfThumbnailPreviewName(f.name)) continue;
            const relPath = f.relPath;
            if (hasRestackedImage(targetId, f.name)) { matchedRelPaths.add(relPath); attachedHere++; continue; } // already imported on a prior sync
            const tmpPath = path.join(IMPORT_TMP_BASE, `restack_${randomUUID()}_${path.basename(f.name)}`);
            try {
              await fs.promises.mkdir(IMPORT_TMP_BASE, { recursive: true });
              await copyTransportFile(f.remotePath, tmpPath, profile);
              const damage = await damageReason(f.name, tmpPath);
              if (damage) {
                countSkip(run.skips, damage, 1, f.size ?? 0, [relPath]);
                run.status.skipped = summarizeSkips(run.skips);
                await fs.promises.unlink(tmpPath);
                continue;
              }
              if (!objectReady) { undoCreate = ensureRestackObject(targetId, index, profile.id); objectReady = true; }
              addProcessedImage(targetId, restackDate, tmpPath, f.name, mimeTypeForExtension(f.name), subName, '', null, 'dwarf-restack');
              matched++;
              attachedHere++;
              matchedRelPaths.add(relPath);
            } catch (err) {
              log.warn({ err: err instanceof Error ? err.message : String(err), folder: subName, file: f.name }, '[import] RESTACKED file failed; skipping');
              try { await fs.promises.unlink(tmpPath); } catch { /* best-effort */ }
            }
          }
          if (attachedHere === 0) undoCreate?.();
        }
        const toArchive = allCandidates.filter(c => !matchedRelPaths.has(c.relPath));
        if (toArchive.length > 0) {
          // relPath already comes back "RESTACKED/<subfolder>/<file>" (see
          // collectRemoteArchiveCandidates's folders param below), so the
          // destination root is the library root itself, not
          // getRestackArchiveDir() — that would double up the RESTACKED
          // segment. getRestackArchiveDir() is for callers that just want
          // the resolved path (e.g. import status reporting).
          await downloadToArchive(profile, toArchive, getLibraryDir(), { shouldCancel: () => run.cancelRequested });
        }
        debugLog('import:dwarf', `RESTACKED: ${matched} file(s) matched to an object, ${toArchive.length} file(s) archived (no matching object)`);
      } catch {
        // No RESTACKED folder on this device/model, or listing it failed —
        // identical to "none found", never surfaced as an import error.
        debugLog('import:dwarf', 'RESTACKED folder not present or unreadable — skipping');
      }
    }

    // Calibration frames: CALI_FRAME/DWARF_DARK are specific to the physical
    // telescope unit and are never observations of anything, so they are
    // pulled straight into the archive rather than the object model — same
    // non-destructive philosophy as the folder-import wizard's archive mode
    // (archiveFolders.ts), just reachable over the live transport instead of
    // local disk. Unlike the wizard, this runs on every sync,
    // unconditionally: a folder-import user has to opt into "archive
    // everything", but a live-synced Dwarf's calibration data has nowhere
    // else to go and no reason to be left behind.
    //
    // SeeStar's `darklibrary/` is the same case: it sits at the share root
    // beside MyWorks, so the object walker never reads it. Unlike the other
    // two it is regenerated by the device under the same file names, so a
    // changed file replaces the archived one in place (the old copy is kept
    // under `.replaced/`) rather than piling up `name (1).fit` duplicates.
    //
    // All three honor the profile's "sync calibration frames" switch, which
    // defaults on.
    const isSeestar = isSeestarKind(profile.kind);
    if ((isDwarf || isAsiair || isSeestar) && sweepDevice && profile.syncCalibrationFrames !== false && !run.cancelRequested) {
      run.status.currentObject = 'Calibration frames';
      try {
        // ASIAIR keeps its calibration under the capture-mode folders
        // (Autorun/Dark, Plan/Flat, ...) with no target of their own, which is
        // the same situation as Dwarf's CALI_FRAME and gets the same answer.
        // Its base is the resolved ASIAIR root rather than walkerBase, which is
        // '' for this kind: removable media nests the tree under `ASIAir/`.
        const archiveBase = isAsiair ? await resolveAsiairRoot(profile) : isSeestar ? '' : walkerBase;
        const archiveFolders = isAsiair
          ? ASIAIR_CALIBRATION_PATHS
          : isSeestar ? [SEESTAR_DARK_LIBRARY_FOLDER] : ['CALI_FRAME', 'DWARF_DARK'];
        // Not every device has every folder; collectRemoteArchiveCandidates
        // lists each independently and simply finds nothing for one that's
        // absent (FTP and local drives list a missing directory empty; SMB
        // throws, and the walk recognizes that error and moves on).
        // Only the ASIAIR sweep gets the phantom-tree limits: Dwarf's CALI_FRAME
        // and DWARF_DARK are ordinary folders that need the default walk.
        const candidates = await collectRemoteArchiveCandidates(profile, archiveBase, archiveFolders, {
          shouldCancel: () => run.cancelRequested,
          ...(isAsiair ? ASIAIR_CALIBRATION_WALK : {}),
        });
        if (candidates.length > 0) {
          const archived = await downloadToArchive(profile, candidates, getArchiveDir(profile.id), {
            shouldCancel: () => run.cancelRequested,
            replaceChanged: isSeestar,
          });
          debugLog('import:dwarf', `Calibration archive: ${archived.copied} new (${archived.replaced} replaced), ${archived.alreadyPresent} already archived, ${archived.failed} failed`);
        }
      } catch (err) {
        log.warn({ err: err instanceof Error ? err.message : String(err) }, '[import] calibration archive pass failed; continuing');
      }
    }

    // Everything else a Dwarf keeps at its true storage root: object import
    // above only ever walks inside walkerBase ('Astronomy'), so a sibling
    // folder the device writes for its own purposes (e.g. Burst/,
    // Normal_Photos/, Panoramas/) is never read by anything and a user has no
    // way to get a copy of it off the device otherwise. Same
    // unconditional-archive philosophy as calibration frames above, just
    // aimed at the root instead of a fixed folder name so it keeps working if
    // a firmware update adds or renames one of these. 'Astronomy', the
    // calibration folder names, and VIDEOS_FOLDER are excluded so this pass
    // never re-archives what another pass already claims (whether or not a
    // given device actually nests those under Astronomy or exposes them at
    // the root too) — Videos/ specifically is claimed by the object-import
    // pass above (listDwarfVideoFiles), which keeps every clip and its
    // matched preview as real session files; archiving it here too would
    // silently double its storage for no benefit.
    if (isDwarf && sweepDevice && !run.cancelRequested) {
      run.status.currentObject = 'Other device folders';
      try {
        const rootEntries = await smbListDir('', profile);
        const claimed = new Set([walkerBase, 'CALI_FRAME', 'DWARF_DARK', VIDEOS_FOLDER]);
        // A 'local' transport's root IS profile.localPath (see smb.local.ts,
        // e.g. a Dwarf exposing USB storage at /Volumes/DWARF_3) — an
        // ordinary directory on the host, not the device. If the Nebulis
        // library itself was relocated onto that same volume, its folder
        // sits right there as an unclaimed "device" folder and this pass
        // would archive it into its own _archive dir, which then gets
        // rediscovered and re-archived on every subsequent sync: an
        // exponentially self-nesting copy that fills the disk. Exclude any
        // top-level entry that is, or contains, the resolved library dir.
        const libraryDir = profile.connectionType === 'local' && profile.localPath
          ? path.resolve(getLibraryDir())
          : null;
        const otherFolders = rootEntries
          .filter(e => e.type === 'dir' && !claimed.has(e.name))
          .filter((e) => {
            if (!libraryDir) return true;
            const candidate = path.resolve(profile.localPath, e.name);
            return candidate !== libraryDir && !libraryDir.startsWith(candidate + path.sep);
          })
          .map(e => e.name);
        if (otherFolders.length > 0) {
          const candidates = await collectRemoteArchiveCandidates(profile, '', otherFolders, { shouldCancel: () => run.cancelRequested });
          if (candidates.length > 0) {
            const archived = await downloadToArchive(profile, candidates, getArchiveDir(profile.id), {
              shouldCancel: () => run.cancelRequested,
            });
            debugLog('import:dwarf', `Other device folders archive: ${archived.copied} new, ${archived.alreadyPresent} already archived, ${archived.failed} failed`);
          }
        }
      } catch (err) {
        log.warn({ err: err instanceof Error ? err.message : String(err) }, '[import] other-device-folders archive pass failed; continuing');
      }
    }

    // A run that hit an error does not count as a walk, so the next tick tries again.
    if (sweepDevice && !run.cancelRequested && !run.status.error) markDeviceSwept(profile.id);

    // An ASIAIR's own logs of its nights (lib/asiair/captureLog.ts): one listing, then only new or grown files. Every
    // sync, not only on a sweep, so the night under way is followed hour by hour.
    if (isAsiairKind(profile.kind) && !run.cancelRequested) {
      try {
        await syncAsiairLogs(profile, { shouldCancel: () => run.cancelRequested });
      } catch (err) {
        log.warn({ err: err instanceof Error ? err.message : String(err) }, '[import] ASIAIR log pass failed; continuing');
      }
    }

    // Each object was already saved to DB inside the per-object transaction
    // above. Only the meta timestamp remains. Calling saveIndex(index, ...) here
    // would re-assert the snapshot loaded at import start for every library
    // object, including ones not touched by this run — resurrecting sessions
    // deleted while the import was running and overwriting folderNames changed
    // by concurrent moves.
    const lastImportTs = new Date().toISOString();
    try {
      stmts.updateMetaLastImport.run(lastImportTs);
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err) }, '[import] updateMetaLastImport failed');
    }
    run.status.lastRun = lastImportTs;

    // Everything that follows an import (catalog enrichment, weather, gallery and
    // session thumbnails, sub-frame headers) is one shared pipeline: see
    // postImport.ts. The import waits for its foreground stages only.
    await runPostImport({
      reason: 'telescope-import',
      touched: touchedObjectIds,
      withNewFiles: newFileObjectIds(run.newFiles, objectIdOf),
      onThumbnailProgress: p => { run.status.warmingThumbnails = p; },
    }).foreground;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    debugLog('import:error', `Fatal: ${reason}`);
    // Also log at normal level: previously a fatal import failure was only
    // captured via debugLog (off by default) and run.status.error, so a user
    // whose import silently pulled nothing saw no error in the log at all until
    // they enabled debug logging.
    log.error(
      {
        telescopeId: profile.id,
        telescopeName: profile.name,
        transport: profile.connectionType ?? 'smb',
        address: transportAddress,
        err: reason,
      },
      '[import] Import from %s failed: %s', profile.name, reason,
    );
    run.status.error = friendlyImportError(err, profile);
  } finally {
    run.status.skipped = summarizeSkips(run.skips);
    debugLog('import:done', `Finished — objects: ${run.status.objectsDone}/${run.status.objectsTotal}, new files: ${run.newFiles.length}, bytes: ${run.bytesNew}${run.status.error ? ` | error: ${run.status.error}` : ''}`);
    // Logged at info level, not just debug: "the import pulled fewer files than
    // are on my telescope" is the single most common confusion, and the answer
    // should be in the normal log rather than behind a debug flag.
    if (run.status.skipped.length > 0) {
      const total = run.status.skipped.reduce((n, s) => n + s.count, 0);
      // The info line carries counts only. Each reason can hold up to SKIP_SAMPLE_CAP filenames, which made one
      // line many kilobytes long. The names stay in the import history row (what the UI reads) and in the debug line.
      log.info(
        {
          telescopeId: run.status.telescopeId,
          telescopeName: run.status.telescopeName,
          skipped: run.status.skipped.map(s => ({ reason: s.reason, label: s.label, count: s.count, bytes: s.bytes })),
        },
        '[import] Left out %d file(s): %s',
        total,
        run.status.skipped.map(s => `${s.count} ${s.label}`).join('; '),
      );
      log.debug(
        { telescopeId: run.status.telescopeId, skipped: run.status.skipped },
        '[import] Left out files, with sample names',
      );
    }
    // Save history record + system-log summary (one writer for all four paths).
    await writeImportHistory(run.status, {
      newFiles: run.newFiles,
      bytesNew: run.bytesNew,
      objectsTouched: run.objectsTouched,
      sessionsTouched: run.sessionsTouched,
      source: 'telescope',
    });
    // New images may have landed; drop the gallery walk cache so they appear
    // on the next /all-images call instead of waiting out the TTL.
    if (run.newFiles.length > 0) invalidateAllImagesCache();
    finishRun(run);
  }
  } finally {
    releaseImportLock(myRunId);
  }
}

/**
 * Sync only raw sub-frame (.fit/.fits) files for a specific session from the
 * telescope's _sub companion folder. Strictly filters by date so no files from
 * other sessions bleed through. Skips files already present locally.
 */
export async function syncSessionSubFrames(
  targetObjectId: string,
  targetDate: string,
  options?: RunImportOptions,
): Promise<void> {
  // See runImport's matching declaration for why this is captured and passed
  // to releaseImportLock().
  const run = current;
  const rollup = options?.rollup;
  let myRunId: string | null = null;
  // Outer try/finally: same reasoning as runImport's — resolveCanonicalId,
  // getProfileById, and selectActiveTransport below all ran unguarded before
  // the inner try, so a throw there leaked the lock permanently.
  // releaseImportLock() is idempotent, so this layers over the existing
  // release paths below rather than replacing them.
  try {
  // See runImport's matching capture.
  myRunId = run.status.runId;
  // Resolve aliases so "C63" and "NGC7293" always land on the same objectId,
  // matching runImport. Also strip spaces so the id matches
  // the DB primary key convention (normalizeObjectId) before any lookup below.
  targetObjectId = resolveCanonicalId(normalizeObjectId(targetObjectId));
  // Look up the telescope first so we can stamp its name onto run.status
  // even on the early-return error paths below.
  const baseProfile = options?.telescopeId ? getProfileById(options.telescopeId) : null;

  // Mirror runImport: select the active transport (USB wins over SMB when present)
  // so sub-frame sync uses the same connection as a regular import would.
  const prepared: Awaited<ReturnType<typeof prepareActiveTransport>> = baseProfile
    ? await prepareActiveTransport(baseProfile)
    : { transport: null, error: null };
  const activeTransport = prepared.transport;
  const profile: TelescopeProfile | null = baseProfile && activeTransport
    ? {
        ...baseProfile,
        connectionType: activeTransport.kind,
        hostname: activeTransport.hostname,
        shareName: activeTransport.shareName,
        username: activeTransport.username,
        password: activeTransport.password,
        localPath: activeTransport.localPath,
      }
    : baseProfile;

  // Lock is managed by claimImportLock() — callers must acquire it first. The run keeps the id the
  // claim minted, and the cancel flag was reset by that claim: resetting it here would erase a cancel
  // that arrived while the transport was being prepared above.
  run.status = startedStatus(run, {
    runId: myRunId ?? randomUUID(),
    currentObject: targetObjectId,
    telescopeId: profile?.id ?? null,
    telescopeName: profile?.name ?? null,
    transportKind: activeTransport ? activeTransport.kind : (profile?.connectionType ?? null),
    objectsTotal: 1,
    filesErrored: 0,
    // A sub-frame sync asks for one session's raw frames by date. Everything it passes over is out
    // because the caller narrowed the request, not because a filter dropped it, so `skipped` stays
    // empty: there is nothing here to explain.
    // Always explicit: a sub-frame sync is only ever fired from a user-initiated route, never the scheduler.
    manual: true,
  });
  myRunId = run.status.runId;

  // Own the shared run accumulators unless this call is one night of a
  // whole-object roll-up (syncObjectSubFrames resets once and writes the
  // single history row itself).
  if (rollup) {
    // Shared by reference: every night adds to the caller's lists and maps. Only the byte count
    // is a plain number, so it is added back when the night ends (see the outer finally).
    run.newFiles = rollup.newFiles;
    run.objectsTouched = rollup.objectsTouched;
    run.sessionsTouched = rollup.sessionsTouched;
    run.skips = rollup.skips;
  }

  // A USB drive that belongs to a different telescope: say so rather than sync from it.
  if (prepared.error) {
    abortRun(run, prepared.error, baseProfile, prepared.mismatch);
    return;
  }

  // Local-fs profiles (Dwarf USB) have no hostname; require localPath instead.
  const transportAddress = profile?.connectionType === 'local' ? profile.localPath : profile?.hostname;
  if (!profile || !transportAddress) {
    abortRun(run, profile
      ? (profile.connectionType === 'local'
        ? `"${profile.name}" is set to USB mode but no local path is configured. Open Settings, Hardware, ${profile.name}, and set the path to your telescope's storage.`
        : `"${profile.name}" has no hostname configured. Open Settings, Hardware, ${profile.name}, and enter the telescope's IP address or hostname.`)
      : 'No telescope was selected for this sync. Open Settings, Hardware, and pick the telescope you want to pull from.', profile);
    return;
  }
  run.walker = getWalkerConfig(profile.kind);
  const walkerBase = run.walker.basePath;
  // Existing objects keep whatever shape they were imported with (see
  // libraryLayout.ts) — this sync must land files in the same shape runImport
  // would have used, or a nested object ends up with sub-frames scattered at
  // its root alongside the per-session folders the rest of its files live in.
  const objectLayout = getObjectLayout(targetObjectId);

  log.info(
    {
      telescopeId: profile.id,
      telescopeName: profile.name,
      kind: profile.kind,
      transport: profile.connectionType ?? 'smb',
      address: transportAddress,
      objectId: targetObjectId,
      date: targetDate,
    },
    '[subframe-sync] Starting sub-frame sync for %s session %s from %s (%s) at %s',
    targetObjectId, targetDate, profile.name, profile.kind, transportAddress,
  );

  debugLog('subframe-sync:start', `Telescope: "${profile.name}" (${profile.kind}) | Address: ${transportAddress} | Object: ${targetObjectId} | Date: ${targetDate} | Walker base: ${walkerBase}`);

  try {
  ensureLibraryDir();
  const index = loadIndex();

    // Never re-import tombstoned sessions (strict policy) — matches runImport's
    // deleted-session check (planObjectImport). Without this, syncing sub-frames
    // for a deleted session silently resurrects it.
    if (index.objects[targetObjectId]?.deletedSessions?.includes(targetDate)) {
      run.status.error = `The ${targetDate} session for "${targetObjectId}" was deleted and cannot be re-synced. Delete it again after syncing if this was unintentional.`;
      return;
    }

    // What the telescope holds for this object and night: the per-device rules live in importListing.ts.
    const found = await listSubFrameCandidates({
      profile,
      targetObjectId,
      targetDate,
      objectLayout,
      walkerBase,
      cached: (key, load) => cachedListing(rollup, key, load),
    });
    if (found.candidates === null) {
      run.status.error = found.error;
      return;
    }
    const deletedFiles = deletedFileKeys(targetObjectId);
    const candidates: SubFrameCandidate[] = found.candidates.filter(
      f => f.size == null || !deletedFiles.has(deletedFileKey(f.localName, f.size)),
    );

    const objLocalDir = safeObjectDir(getFolderName(targetObjectId));
    if (!objLocalDir) {
      run.status.error = `Cannot sync sub-frames for "${targetObjectId}": the object's folder name is unsafe.`;
      return;
    }
    if (!fs.existsSync(objLocalDir)) {
      fs.mkdirSync(objLocalDir, { recursive: true });
    }

    /** Object-relative destination for a file: `<session>/<name>` when nested. */
    const destRelFor = (file: SubFrameCandidate): string =>
      file.sessionFolder ? `${file.sessionFolder}/${file.localName}` : file.localName;

    // Only count files that actually need downloading. Already-present files
    // would otherwise be swept through synchronously before the client's first
    // status poll, making the progress bar open halfway full.
    //
    // "Present" means present at the length the telescope reports, not merely
    // present under the right name. A copy cut short by a dropped connection used
    // to be counted as done by the bare existsSync() below, so "Sync all
    // sub-frames" answered "already synced" and could never repair it. A
    // candidate whose size the listing did not give is taken at its word (there
    // is nothing to compare), and `forceRedownload` re-fetches regardless.
    const toDownload = candidates.filter(f => {
      if (options?.forceRedownload) return true;
      let onDisk: number;
      try {
        onDisk = fs.statSync(path.join(objLocalDir, destRelFor(f))).size;
      } catch {
        return true;
      }
      return f.size != null && f.size > 0 ? onDisk !== f.size : false;
    });
    run.status.filesTotal = toDownload.length;
    run.status.skippedFiles = candidates.length - toDownload.length;
    debugLog('subframe-sync:files', `${toDownload.length} file(s) to download, ${run.status.skippedFiles} already present`);

    let downloadErrors = 0;
    const objFolderName = path.basename(objLocalDir);
    // A sub-frame sync only ever touches an object + night that already exist,
    // so `isNew` is always false. Populated so the run lands in Sync History
    // with the same touched-objects/sessions detail every other path records.
    const noteTouched = (): void => {
      if (!run.objectsTouched.has(targetObjectId)) {
        run.objectsTouched.set(targetObjectId, { objectId: targetObjectId, name: objFolderName, isNew: false });
      }
      const sessionKey = `${targetObjectId}|${targetDate}`;
      if (!run.sessionsTouched.has(sessionKey)) {
        run.sessionsTouched.set(sessionKey, { objectId: targetObjectId, objectName: objFolderName, date: targetDate, isNew: false });
      }
    };

    // Same worker-pool + shared FITS-thumbnail queue as runImport's downloadOne.
    // This path used to download one frame at a time and then thumbnail them all
    // one at a time, which for the hundreds of raw frames it exists to move made
    // it the slowest path in the app — and the one users watch a progress bar
    // for.
    const thumbnailQueue = createWorkerQueue<string>(4, async localPath => {
      await generateFitsThumbnail(localPath).catch(err =>
        log.warn({ file: path.basename(localPath), err: err instanceof Error ? err.message : String(err) }, '[thumb] thumbnail failed'),
      );
    });

    const DOWNLOAD_CONCURRENCY = profile.connectionType === 'local' ? 6 : 2;
    const downloadQueue = toDownload.slice();
    await Promise.all(Array.from({ length: DOWNLOAD_CONCURRENCY }, async () => {
      while (downloadQueue.length > 0) {
        if (run.cancelRequested) break;
        const file = downloadQueue.shift();
        if (!file) break;
        const destRel = destRelFor(file);
        debugLog('subframe-sync:file', `Downloading: ${file.localName}${file.size != null ? ` (${(file.size / 1024).toFixed(0)} KB)` : ''}`);
        const outcome = await writeFileIntoLibrary(
          {
            source: file.remotePath,
            destRel,
            expectedSize: file.size,
            // Deliberately no knownLocalBytes here: a sub-frame row now records the size on disk,
            // so passing it would make an interrupted copy look like an edit and stop the heal.
            sourceKind: 'transport',
          },
          { profile, objectDir: objLocalDir, thumbnailQueue, force: options?.forceRedownload === true },
        );
        if (outcome.status === 'error') {
          downloadErrors++;
          recordFailedFile(run.status, `${objFolderName}/${destRel}`, outcome.reason);
          debugLog('subframe-sync:error', `Download failed: ${file.localName} — ${outcome.reason}`);
          log.error({ file: file.localName, reason: outcome.reason }, '[subframe-sync] Sub-frame download failed');
        } else if (outcome.status === 'damaged') {
          countSkip(run.skips, outcome.reason, 1, outcome.bytes, [`${objFolderName}/${destRel}`]);
          run.status.skipped = summarizeSkips(run.skips);
        } else {
          debugLog('subframe-sync:file', `Saved: ${file.localName} (${(outcome.bytes / 1024).toFixed(0)} KB)`);
          if (outcome.status === 'new') {
            run.newFiles.push({ name: `${objFolderName}/${destRel}`, size: outcome.bytes });
            run.bytesNew += outcome.bytes;
            noteTouched();
          }
        }
        // Counts every attempt, success or fail, so the progress bar reaches
        // 100%. syncObjectSubFrames subtracts filesErrored for its real total.
        run.status.filesDone++;
      }
    }));
    thumbnailQueue.close();
    await thumbnailQueue.drain();

    // A cancel does not end the run here: the frames that did land still need their file rows, the
    // session and object update, a history row and the post-import stages below. Returning at this
    // point left them on disk with no row until the nightly index pass found them.
    if (run.cancelRequested) {
      run.status.error = 'Sub-frame sync canceled. Files already downloaded were kept; the rest will be picked up on the next run.';
      run.status.cancelled = true;
    } else if (downloadErrors > 0) {
      run.status.error = `${downloadErrors} of ${toDownload.length} sub-frame downloads failed. Check that ${profile.name} stayed reachable and try the sync again.`;
    }

    // Record every candidate that is on disk, not just the ones downloaded on
    // this run, so a re-sync gives rows to sub-frames pulled down before this
    // table existed. Roles are 'sub' by construction: this whole path only
    // ever handles raw frames.
    {
      const subFrameRows: RecordFileInput[] = [];
      for (const file of candidates) {
        const localPath = path.join(objLocalDir, destRelFor(file));
        // The row describes the bytes that are actually here. Recording the device's size instead
        // would let a half-copied sub-frame pass for a complete one later, and Free up space has to
        // trust these counts to decide what is safe to delete from the scope.
        let bytes: number;
        try { bytes = fs.statSync(localPath).size; } catch { continue; } // not on disk (download failed)
        const parsed = parseFilename(file.localName);
        subFrameRows.push({
          objectId: targetObjectId,
          folderName: objFolderName,
          sessionFolder: file.sessionFolder,
          fileName: file.localName,
          originalName: file.originalName,
          role: 'sub',
          captureDate: parsed.date ?? null,
          captureTime: parsed.timestamp ? parsed.timestamp.slice(-6) : null,
          sessionDateOverride: parsed.date ? null : targetDate,
          telescopeId: profile.id,
          bytes,
          sourcePath: file.remotePath,
        });
      }
      recordLibraryFiles(subFrameRows);
      writeObjectManifest(targetObjectId, objFolderName);
    }

    // Refresh index entry — create one if this is the first sync for this object
    const existing = index.objects[targetObjectId];
    const folderName = getFolderName(targetObjectId);
    const sessionSet = new Set<string>(existing?.sessions ?? []);
    sessionSet.add(targetDate);
    try {
      // Layout-aware count: a flat readdirSync undercounts a nested object,
      // whose files sit one level down in per-session directories.
      const localFiles = listObjectFiles(objLocalDir, objectLayout);
      index.objects[targetObjectId] = {
        ...(existing ?? { folderName, deletedSessions: [] }),
        folderName,
        sessions: Array.from(sessionSet).sort(),
        fileCount: localFiles.length,
        lastImport: new Date().toISOString(),
      };
    } catch { /* ignore */ }

    // Per-object write only — mirrors runImport's per-object save. Calling
    // saveIndex(index, ...) here would persist the FULL snapshot loaded at run
    // start for every object in the library, not just this one: it stamps
    // every untagged session library-wide with this telescope, claims
    // primaryTelescopeId for every unclaimed object, and re-asserts stale
    // folderNames/deleted flags/sessions for objects this run never touched.
    const objMeta = index.objects[targetObjectId];
    if (objMeta) {
      try {
        db.transaction(() => {
          const cat = resolveCatalogMeta(targetObjectId, objMeta.folderName);
          stmts.upsertObject.run(
            targetObjectId, objMeta.folderName, objMeta.fileCount, objMeta.lastImport,
            objMeta.deleted ? 1 : 0, objMeta.deletedAt || null,
            cat.catalogId, cat.objectName, cat.objectType, cat.constellation,
            cat.description, cat.magnitude, cat.ra, cat.dec, cat.distanceLy
          );
          stmts.setObjectPrimaryTelescopeIfNull.run(profile.id, targetObjectId);
          for (const date of objMeta.sessions) {
            stmts.addSessionStamped.run(targetObjectId, date, profile.id);
          }
          if (objMeta.deletedSessions) {
            for (const date of objMeta.deletedSessions) {
              stmts.addSessionTombstone.run(targetObjectId, date, new Date().toISOString());
            }
          }
        })();
      } catch (saveErr) {
        log.error({ objectId: targetObjectId, err: saveErr instanceof Error ? saveErr.message : String(saveErr) }, '[subframe-sync] Failed to save index');
      }
    }
    const lastImportTs = new Date().toISOString();
    try { stmts.updateMetaLastImport.run(lastImportTs); } catch { /* best-effort */ }
    run.status.lastRun = lastImportTs;

    // Land in Sync History like every other import path. Suppressed
    // for a night driven by syncObjectSubFrames, which writes one roll-up row.
    if (!rollup) {
      run.status.skipped = summarizeSkips(run.skips);
      await writeImportHistory(run.status, {
        newFiles: run.newFiles,
        bytesNew: run.bytesNew,
        objectsTouched: run.objectsTouched,
        sessionsTouched: run.sessionsTouched,
        source: 'subframe',
      });
      void runPostImport({
        reason: 'subframe-sync',
        touched: run.objectsTouched.keys(),
        withNewFiles: newFileObjectIds(run.newFiles),
      });
    }
  } catch (err) {
    run.status.error = friendlyImportError(err, profile);
  } finally {
    finishRun(run);
    run.status.objectsDone = 1;
  }
  } finally {
    if (rollup) {
      rollup.bytesNew += run.bytesNew;
      rollup.lastStatus = { ...run.status };
    }
    releaseImportLock(myRunId);
  }
}

/**
 * Sync raw sub-frames for EVERY session of one object from the telescope, by
 * running syncSessionSubFrames once per night.
 *
 * Lock model mirrors runAllTelescopesImport: the caller (route) claims the lock
 * for the first night, each syncSessionSubFrames releases it in its own
 * finally, and this re-claims before the next night. If the auto-import
 * scheduler wins a between-nights re-claim, the remaining nights are reported
 * as skipped and picked up next time.
 *
 * Each night is synced against the telescope that captured it
 * (getSessionTelescopeId), so an object shot across two rigs still pulls each
 * night's sub-frames from the right device.
 *
 * While the run is active the status reflects the night currently syncing
 * (its counters reset to 0 per night, same as a single-session sync). Once the
 * loop finishes it is overwritten once with the run total so a client's
 * end-of-run check (filesDone === 0 → "nothing new") sees real numbers.
 */
export async function syncObjectSubFrames(
  targetObjectId: string,
  options?: RunImportOptions,
): Promise<void> {
  const canonicalId = resolveCanonicalId(normalizeObjectId(targetObjectId));
  // The route claimed the lock for the first night; this is that claim's run.
  const run = current;

  let dates: string[];
  try {
    const meta = loadIndex().objects[canonicalId];
    const deleted = new Set(meta?.deletedSessions ?? []);
    dates = [...new Set(meta?.sessions ?? [])].filter(d => !deleted.has(d)).sort();
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '[subframe-sync] Failed to read library index');
    run.status.error = "Could not read the library to find this object's nights. Check the server logs and try again.";
    run.status.running = false;
    clearRunningFlag();
    releaseImportLock(run.status.runId);
    return;
  }

  if (dates.length === 0) {
    // Present a finished, empty run so the client's modal resolves cleanly
    // instead of hanging on "connecting".
    run.status = {
      ...run.status,
      running: false,
      runId: randomUUID(),
      currentObject: null,
      telescopeId: null,
      telescopeName: null,
      transportKind: null,
      objectsTotal: 0,
      objectsDone: 0,
      filesTotal: 0,
      filesDone: 0,
      skippedFiles: 0,
      skipped: [],
      error: null,
      cancelled: false,
      startedAt: new Date().toISOString(),
      manual: true,
    };
    try { stmts.setImportRunning.run(0, null); } catch { /* best-effort */ }
    releaseImportLock();
    return;
  }

  log.info({ objectId: canonicalId, nights: dates.length }, '[subframe-sync] Syncing sub-frames for all %d nights of %s', dates.length, canonicalId);

  // The route claimed the lock for the first night. Every later night re-claims with this same id, so
  // the id a client saw first still cancels the whole operation.
  const operationRunId = run.status.runId ?? undefined;

  // Each night is its own run with its own claim, so this sweep owns the totals: every night adds to
  // `acc`, and this writes the single Sync History row at the end.
  const runStartedAt = new Date().toISOString();
  const acc = newRollupAccumulators();

  let totalDownloaded = 0;
  let totalSkipped = 0;
  let nightsWithoutSubs = 0;
  let cancelled = false;
  // Set when another run took the lock between two nights. What was synced so far is still recorded.
  let lostLockBeforeNight: number | null = null;
  const errors: string[] = [];
  const failedFiles: FailedFile[] = [];
  let filesErrored = 0;

  for (let i = 0; i < dates.length; i++) {
    // The lock is held (by the route) on the first pass; syncSessionSubFrames
    // released it in its finally on every pass after that, so re-claim.
    if (i > 0 && !claimImportLock(operationRunId)) {
      lostLockBeforeNight = i;
      break;
    }

    // Each night is pulled from the telescope that captured it (getSessionTelescopeId); the caller's
    // telescope is only the fallback for a night the library has no attribution for. The session-driven
    // "sync after imaging" passes its own telescope here, and letting that win made it ask the whole
    // sweep of one rig — reporting every foreign night as "no sub-frames on this telescope" instead of
    // fetching it from its own scope.
    const telescopeId = getSessionTelescopeId(canonicalId, dates[i]) ?? options?.telescopeId ?? undefined;
    acc.lastStatus = null;
    try {
      await syncSessionSubFrames(canonicalId, dates[i], { ...(options ?? {}), telescopeId, rollup: acc });
    } catch (err) {
      errors.push(`${dates[i]}: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }

    // filesDone counts every attempt this night; subtract the failures so a
    // night where every frame 404s contributes 0, not "downloaded N files".
    // Read through a function: the night wrote it, which the compiler cannot see from here.
    const night = lastNightStatus(acc);
    if (night) {
      totalDownloaded += Math.max(0, night.filesDone - (night.filesErrored ?? 0));
      totalSkipped += night.skippedFiles;
      filesErrored += night.filesErrored ?? 0;
      failedFiles.push(...(night.failedFiles ?? []));
    }
    if (wasCancelRequested()) { cancelled = true; break; }
    const nightError = night?.error;
    if (nightError) {
      // A night with no sub-frames on the telescope is skipped, not an error.
      if (isNoSubFramesForNight(nightError)) nightsWithoutSubs++;
      else errors.push(`${dates[i]}: ${nightError}`);
    }
  }

  if (lostLockBeforeNight !== null) {
    errors.push(
      `Sub-frame sync stopped after ${lostLockBeforeNight} of ${dates.length} nights: another import claimed the lock. ` +
      `Run it again to finish ${dates.slice(lostLockBeforeNight).join(', ')}.`,
    );
    log.warn({ objectId: canonicalId }, '[import] %s', errors[errors.length - 1]);
  }

  // syncSessionSubFrames released the lock in its own finally on the last pass. Re-claim just long
  // enough to publish the run total so a client polling right now sees consistent final numbers. Not
  // when another run holds it: its status is not ours to overwrite.
  const reclaimed = lostLockBeforeNight === null && claimImportLock(operationRunId);
  // A damaged file was attempted and not saved.
  const damaged = (acc.skips.get('damaged-fits')?.count ?? 0) + (acc.skips.get('damaged-image')?.count ?? 0);
  totalDownloaded = Math.max(0, totalDownloaded - damaged);
  const noneHadSubs = totalDownloaded === 0 && totalSkipped === 0 && damaged === 0 && errors.length === 0 && !cancelled;
  const nightsHandled = lostLockBeforeNight ?? dates.length;
  // The telescope each night was pulled from (every night of one object uses the same profile), so
  // the history row says where the sub-frames came from instead of reading as a folder import.
  const lastNight = lastNightStatus(acc);
  const finalStatus: ImportStatus = {
    ...(lastNight ?? run.status),
    running: false,
    runId: operationRunId ?? run.status.runId,
    currentObject: null,
    telescopeId: lastNight?.telescopeId ?? null,
    telescopeName: lastNight?.telescopeName ?? null,
    transportKind: lastNight?.transportKind ?? null,
    objectsTotal: dates.length,
    objectsDone: nightsHandled,
    filesTotal: totalDownloaded,
    filesDone: totalDownloaded,
    // When nothing was downloaded and nothing was already present, leave both
    // counters at 0 with no error so the client shows its plain "no sub-frames
    // found for this object" state instead of a red failure.
    skippedFiles: noneHadSubs ? 0 : totalSkipped,
    skipped: summarizeSkips(acc.skips),
    // The whole run's failures, not only the last night's (which the spread above carries).
    filesErrored,
    failedFiles,
    error: errors.length > 0
      ? [...new Set(errors)].join('; ')
      : cancelled
        ? 'Sub-frame sync canceled. Nights already synced were kept; the rest will be picked up next time.'
        : null,
    cancelled,
    startedAt: runStartedAt,
    lastRun: new Date().toISOString(),
    manual: true,
  };
  if (reclaimed) current.status = finalStatus;
  if (nightsWithoutSubs > 0 && !noneHadSubs) {
    log.info(
      { objectId: canonicalId, nightsWithoutSubs, downloaded: totalDownloaded },
      '[subframe-sync] %d of %d nights had no sub-frames on the telescope and were skipped',
      nightsWithoutSubs, dates.length,
    );
  }

  // One Sync History entry for the whole "sync all sub-frames" run, whether it finished, was canceled
  // or lost the lock: the nights that did sync still have files that need their post-import work.
  await writeImportHistory(finalStatus, {
    newFiles: acc.newFiles,
    bytesNew: acc.bytesNew,
    objectsTouched: acc.objectsTouched,
    sessionsTouched: acc.sessionsTouched,
    source: 'subframe',
  });
  void runPostImport({
    reason: 'subframe-sync',
    touched: acc.objectsTouched.keys(),
    withNewFiles: newFileObjectIds(acc.newFiles),
  });

  if (reclaimed) releaseImportLock(operationRunId);
}

/**
 * Run runImport once per auto-import-enabled telescope, sequentially.
 * Stamps each scope's sessions with its own id; lock is released between runs
 * so status reflects the most recent telescope.
 *
 * Sequential rather than parallel to keep the existing import-lock + status
 * model intact. SMB throughput is rarely the bottleneck on a home network and
 * parallel fan-out would need a per-telescope status panel — out of scope for v1.
 */
export async function runAllTelescopesImport(): Promise<void> {
  // Manual sweep: hit every non-archived telescope that has connection
  // details. Skipping the auto-import toggle here is deliberate — that
  // toggle controls the *scheduler*; a user clicking "Import Now" or
  // POSTing /library/import is explicitly asking for a sync now.
  //
  // getManualImportProfiles() is wrapped on its own: at this point the
  // caller has already claimed the lock for us, so a throw here (e.g. a DB
  // error) used to leak it permanently — nothing downstream would ever
  // release it. Once the loop below starts, ownership of the lock transfers
  // to each runImport() call (or to whichever process wins a between-
  // telescopes re-claim), so a blanket release after this point would
  // force-release a lock this function no longer owns.
  let profiles;
  try {
    profiles = getManualImportProfiles();
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, '[import] getManualImportProfiles failed');
    current.status.error = 'Failed to load telescope profiles. Check the server logs and try again.';
    releaseImportLock();
    return;
  }
  if (profiles.length === 0) {
    current.status.error = 'No telescopes are configured yet. Add one in Settings, Hardware.';
    // Caller (route handler / scheduler) already claimed the lock — release
    // it here so subsequent imports aren't permanently blocked. Without this
    // the lock leaks and every future import returns 409 IMPORT_RUNNING.
    current.status.telescopeId = null;
    current.status.telescopeName = null;
    releaseImportLock();
    return;
  }
  // Caller has already claimed the lock for the first profile. Each runImport
  // releases it in its finally, so re-claim before starting the next telescope.
  const sweepRunId = current.status.runId ?? undefined;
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
      await runImport(undefined, undefined, { telescopeId: profile.id, manual: true });
      const status = getImportStatus();
      log.info(
        { telescope: profile.name, filesDone: status.filesDone, skipped: status.skippedFiles, objects: status.objectsDone, error: status.error ?? null },
        '[import] Manual import completed',
      );
    } catch (err) {
      log.error({ telescope: profile.name, err: err instanceof Error ? err.message : String(err) }, '[import] runImport failed');
    }
    // Cancel means the whole sweep: the next runImport resets the flag, so without this the
    // remaining telescopes would start as if nothing had been asked.
    if (wasCancelRequested()) return;
  }
}

// ─── Status / history ────────────────────────────────────────────────────────

export function getImportStatus(): ImportStatus {
  return { ...current.status };
}

/** Forget the last run's error for this telescope: its settings changed, so the message may no longer be true. */
export function clearImportError(telescopeId: string): void {
  if (current.status.running || current.status.telescopeId !== telescopeId) return;
  current.status.error = null;
  current.status.driveMismatch = null;
}

/** Releases the shared library lock taken by the current import claim. */
let releaseLibraryLock: (() => void) | null = null;

/**
 * Atomically claim the import lock. Returns true if the lock was acquired,
 * false if an import is already running. Callers must use this before calling
 * runImport / syncSessionSubFrames to prevent the TOCTOU race where two
 * requests both see running===false.
 */
export function claimImportLock(runId?: string): boolean {
  if (current.status.running) return false;
  // Shared with the archive, linked scans and repairs: an import must not start
  // while any of them is mid-run, and none of them may start while this holds.
  const release = acquireLibraryLock('import');
  if (release === null) return false;
  releaseLibraryLock = release;
  // Every claim starts a new run: its own status, counters, file list and cancel flag, so nothing a
  // previous run does later can reach it. The id is minted HERE, not when a run function starts:
  // `releaseImportLock(runId)` is a conditional release, so the owner id has to exist from the
  // moment the lock is held, or a run that threw before its own status reset would release with an
  // id that matches nothing and leave the lock held until the watchdog fired.
  // `runId` lets a multi-step operation (every night of "sync all sub-frames", every telescope of a
  // sweep) keep ONE id across its claims, so the id a client saw first still cancels the whole thing.
  const run = newRun(runId ?? randomUUID(), current.status.lastRun);
  run.status.running = true;
  current = run;
  try { stmts.setImportRunning.run(1, new Date().toISOString()); } catch { /* best-effort */ }
  return true;
}

/**
 * Release the import lock without running an import. Used by callers that
 * claimed the lock but run a synchronous operation (e.g. drag-and-drop upload)
 * rather than an async import function that releases in its own finally block.
 *
 * `runId`, when passed, must match the run currently holding the lock
 * (`current.status.runId`) or this is a no-op. Without it, a run that was
 * force-released as stale by the watchdog (see forceReleaseStaleLock) but is
 * still executing a hung await can wake up later, reach its own finally
 * block, and release a *different*, newer run's lock out from under it —
 * `current.status` is a single shared mutable object, so by then it may belong
 * entirely to that newer run. Callers that never mint their own runId (e.g.
 * the pre-loop early-return paths in runAllTelescopesImport, or a synchronous
 * claim/release pair with no intervening await) omit the argument and keep
 * the old unconditional behavior, since there's no ownership race for them
 * to guard against.
 */
export function releaseImportLock(runId?: string | null): void {
  if (runId !== undefined && current.status.runId !== runId) return;
  current.status.running = false;
  releaseLibraryLock?.();
  releaseLibraryLock = null;
  try { stmts.setImportRunning.run(0, null); } catch { /* best-effort */ }
}

/**
 * Force-release the import lock when it has been held far longer than any
 * real import should take. Insurance against a lock-leak path this module
 * doesn't already guard against (a genuinely hung SMB call, an unhandled
 * rejection outside every try/finally here) — see the watchdog in
 * housekeeping.ts's auto-import tick. Sets a loud, visible error so whoever
 * looks at the import status understands why their in-progress run vanished.
 */
export function forceReleaseStaleLock(reason: string): void {
  log.error('[import] %s', reason);
  current.status.error = reason;
  releaseImportLock();
}

/**
 * When the lock was claimed, per the DB row claimImportLock() writes
 * atomically alongside importRunning. Used by the stale-lock watchdog
 * instead of current.status.startedAt: the in-memory field isn't set until a
 * run function does its full status reset partway through (after profile/
 * transport validation), so a hang before that point would leave it holding
 * a stale value from whatever run completed previously.
 */
export function getImportLockStartedAt(): string | null {
  try {
    return stmts.getImportMeta.get()?.importStartedAt ?? null;
  } catch {
    return null;
  }
}

/** The observing night an undated photo's EXIF stamp puts it on. */
function exifNight(filePath: string): string | null {
  const taken = exifDateTimeFromFile(filePath);
  return taken && observingNightDate(taken.date, taken.time);
}

/**
 * Append a message to current.status.error without clearing existing progress
 * state. Used when a multi-telescope sweep (runAllTelescopesImport,
 * housekeeping's runDueTelescopesImport) has to give up on the remaining
 * telescopes because a between-telescopes lock re-claim lost a race —
 * earlier telescopes in the same sweep may have already completed
 * successfully, so a full overwrite of current.status would erase their result.
 */
export function appendImportStatusError(message: string): void {
  log.warn('[import] %s', message);
  current.status.error = current.status.error ? `${current.status.error}; ${message}` : message;
}

// ─── Folder-import wizard: commit (phase 2) ──────────────────────────────────

/** Default final date for a derived session: the file's own observing night
 *  (see `observingNightDate` — this must match how `summarizeSessions` bucketed
 *  it during scan, so the sessionMap keys line up), except the unsorted bucket
 *  which is dropped unless the user assigned it a date. */
function resolveTargetDate(
  sessionMap: Record<string, string | null>,
  derivedDate: string | null,
  derivedTime: string | null,
  fileName: string,
): string | null {
  const night = derivedDate ? observingNightDate(derivedDate, derivedTime, fileName) : null;
  const key = night ?? UNSORTED_KEY;
  if (Object.prototype.hasOwnProperty.call(sessionMap, key)) {
    return sessionMap[key];
  }
  return night; // null for unsorted → dropped by default
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Phase 2 of the folder-import wizard: apply the user-reviewed plan.
 *
 * The plan carries only decisions (object → catalog mapping, per-session final
 * dates, skips). The folder is re-walked here and dates are re-derived exactly
 * as the scan did, so the client's paths are never trusted and scan/commit
 * can't drift. Files are copied into the library, renamed when needed so the
 * read path reproduces the assigned session date, then libraryObjects /
 * librarySessions are written via the shared saveIndex (which also runs catalog
 * enrichment), and weather is backfilled.
 *
 * Callers must claim the import lock first (the route does).
 */
export async function commitFolderImport(plan: CommitPlan): Promise<void> {
  if (!current.status.running) {
    if (!claimImportLock()) return;
  }
  // The claim above (or the caller's) made this the run that holds the lock.
  const run = current;

  // See runImport's matching declaration for why this is captured and passed
  // to releaseImportLock().
  let myRunId: string | null = null;

  // Outer try/finally: by this point we (the caller, or the claim above)
  // hold the lock unconditionally for the rest of this call. Everything
  // below — including ensureLibraryDir/loadSettings/loadIndex, which ran
  // unguarded before the inner try — used to leak the lock on a throw, and
  // the inner finally below only ever reset run.status.running in memory,
  // never persisting the release via setImportRunning, so a restart right
  // after a normal commit would wrongly report an interrupted import.
  // releaseImportLock() is idempotent, so this layers over (and fixes) the
  // existing release paths rather than conflicting with them.
  try {
  // See runImport's matching capture.
  myRunId = run.status.runId;
  const rootPath = plan.rootPath;
  if (!fs.existsSync(rootPath) || !fs.statSync(rootPath).isDirectory()) {
    run.status.running = false;
    clearRunningFlag();
    throw new Error(`The path "${rootPath}" is not a folder the server can read.`);
  }
  // Never treat the upload staging area itself as an import source. It is our
  // scratch space, and `stagedSource` below would delete it on completion,
  // taking every other in-flight upload session with it.
  if (isImportStagingBase(rootPath)) {
    run.status.running = false;
    clearRunningFlag();
    throw new Error('That folder is Nebulis\'s own upload staging area. Choose the folder that holds your images.');
  }

  // Whether this import reads from the wizard's upload staging area rather
  // than a folder of the user's own. Staged files are ours to delete: the copy
  // loop drops each one as soon as it has landed in the library, so a large
  // upload no longer needs room for two full copies at once. An in-place
  // import must obviously never touch its source.
  const stagedSource = isStagedPath(plan.rootPath);

  const commitProfile = plan.telescopeId ? getProfileById(plan.telescopeId) : null;
  // Only a configuration of the chosen telescope is stamped; anything else
  // is ignored rather than failing the import.
  const commitOpticalConfigId = commitProfile && plan.opticalConfigId
    && getOpticalConfigsForProfile(commitProfile.id).some(c => c.id === plan.opticalConfigId)
    ? plan.opticalConfigId
    : null;
  // Same id as the claim, and the cancel flag was reset by it (see runImport).
  run.status = startedStatus(run, {
    runId: myRunId ?? randomUUID(),
    telescopeId: commitProfile?.id ?? null,
    telescopeName: commitProfile?.name ?? null,
    // Always explicit: a folder import is only ever fired from the user-driven commit wizard, never the scheduler.
    manual: true,
  });
  myRunId = run.status.runId;
  run.newFiles = [];
  run.bytesNew = 0;
  run.objectsTouched = new Map();
  run.sessionsTouched = new Map();
  run.skips = new Map();

  ensureLibraryDir();
  const baseSettings = loadSettings();
  const overrides: Record<string, unknown> = {};
  if (plan.importSubFrames !== undefined) overrides.importSubFrames = plan.importSubFrames;
  if (plan.importFits !== undefined) overrides.importFits = plan.importFits;
  if (plan.archiveAllFiles !== undefined) overrides.archiveAllFiles = plan.archiveAllFiles;
  const settings = Object.keys(overrides).length > 0
    ? { ...baseSettings, ...overrides }
    : baseSettings;
  const index = loadIndex();

  log.info(
    { rootPath, objects: plan.objects.length, importFits: settings.importFits, importSubFrames: settings.importSubFrames },
    '[folder-import] starting',
  );
  debugLog('import:folder-commit',
    `Manual folder import: ${rootPath}  |  ${plan.objects.filter(o => !o.skip).length} object(s) to import` +
    `${plan.telescopeId ? ` | assigned telescope: ${plan.telescopeId}` : ''}`);
  debugLog('import:folder-commit',
    `Effective settings → JPG:${settings.importJpg !== false} FITS:${settings.importFits !== false} ` +
    `Archive-all:${settings.archiveAllFiles === true} ` +
    `Thumbs:${settings.importThumbnails !== false} Subs:${settings.importSubFrames === true} ` +
    `Video:${settings.importVideos === true}`);

  try {
    // Non-observation folders (CALI_FRAME, RESTACKED, ...) are dropped inside
    // collectObjectSources, so commit and the scan agree without this call site
    // needing to know the rule. The excluded names are only needed for the
    // scan's user-facing report. Passing the same telescopeKind the scan used
    // (resolved from plan.telescopeId, exactly as the scan resolves it from
    // the request's telescopeId) keeps the vendor-base-path descent agreeing
    // between the two phases too.
    const { sources, excludedFolders, resolvedRoot } = collectObjectSources(rootPath, commitProfile?.kind);

    // Archive mode is a promise about bytes, not about the object model: these
    // folders are copied verbatim into the library's reserved `_archive`
    // directory and never registered as objects. Without this the folder-level
    // exclusion sat upstream of every file-level setting, so "archive
    // everything" silently still dropped calibration frames and restacks. See
    // archiveFolders.ts.
    //
    // Calibration frames (CALI_FRAME/DWARF_DARK, and every bias/dark/flat/
    // flat-dark folder name calibrationFolders.ts recognizes — singular or
    // plural) are specific to the physical telescope/rig and are never
    // observations of anything, so — like the live-sync path — they are
    // always archived, not gated behind archiveAllFiles: a folder-import user
    // has to opt into "archive everything" for daytime photos and burst
    // captures, but calibration data has nowhere else to go regardless.
    // RESTACKED is handled separately, after the main object loop below
    // (matched subfolders become processed images instead of archived bytes);
    // `restackedFolderName` is carved out here so it isn't double-archived by
    // the "everything else" pass.
    // A calibration folder can be nested under an ASIAIR capture mode
    // ("Autorun/Dark", "Plan/Flat"), so classify by the last path segment.
    // Comparing the whole relative name against the bare folder names dropped
    // every ASIAIR calibration frame instead of always-archiving it.
    const isCalibrationFolderEntry = (rel: string): boolean =>
      isCalibrationFolderName(rel.split('/').pop() ?? rel);
    const calibrationFolderNames = excludedFolders.filter(isCalibrationFolderEntry);
    const restackedFolderName = excludedFolders.find(f => isRestackedFolder(f)) ?? null;
    const otherExcludedFolders = excludedFolders.filter(
      f => !isCalibrationFolderEntry(f) && f !== restackedFolderName,
    );
    const archiveCandidates = [
      ...collectArchiveCandidates(resolvedRoot, calibrationFolderNames),
      ...(settings.archiveAllFiles === true ? collectArchiveCandidates(resolvedRoot, otherExcludedFolders) : []),
    ];
    const planByFolder = new Map<string, CommitObjectPlan>();
    for (const p of plan.objects) planByFolder.set(p.folderName, p);

    /** Sources the user kept, each paired with the plan that selected it. The
     *  pairing is built here rather than re-looked-up in the copy loop below:
     *  a second `planByFolder.get()` there would hand back `undefined` as far
     *  as the compiler is concerned, and the only way to use it would be to
     *  assert the lookup can't miss. Carrying the plan forward proves it. */
    const active: Array<{ source: ObjectSource; objPlan: CommitObjectPlan }> = [];
    for (const s of sources) {
      const p = planByFolder.get(s.folderName);
      if (p && !p.skip) active.push({ source: s, objPlan: p });
    }
    run.status.objectsTotal = active.length;

    // When two source folders map to the same library object, they must land
    // in the same on-disk folder. First mapping wins the folder name.
    const dirByObjectId = new Map<string, string>();
    const folderNameByObjectId = new Map<string, string>();
    // Session dates this run actually copied a new file for, per object. Used
    // below to scope telescope attribution to sessions this import created —
    // reconciling from disk pulls in every date already on disk for the
    // object, including sessions from earlier imports before any telescope
    // was known, and those must stay untagged.
    const importedDatesByObjectId = new Map<string, Set<string>>();
    /** Shape each object was written with, stamped onto its row after the
     *  upsert below. setObjectLayout is an UPDATE, so doing it earlier (before
     *  the row exists) silently no-ops and leaves a nested folder read as flat. */
    const layoutByObjectId = new Map<string, LibraryLayout>();

    /** Write one object's row, layout and sessions. Called at the end of each object's turn, and
     *  safe to call again for the same object (two source folders mapping to it): every statement
     *  is an upsert. Per-object writes, not saveIndex(index, ...): the session set reconciled from
     *  disk includes every date already on disk, not just what this run copied, so only dates in
     *  importedDatesByObjectId (files this run copied) are stamped with the selected telescope;
     *  every other date, including untagged sessions from earlier imports, gets a plain addSession. */
    const persistCommittedObject = (objectId: string): void => {
      const meta = index.objects[objectId];
      if (!meta) return;
      const stampedDates = importedDatesByObjectId.get(objectId) ?? null;
      try {
        db.transaction(() => {
          const cat = resolveCatalogMeta(objectId, meta.folderName);
          stmts.upsertObject.run(
            objectId, meta.folderName, meta.fileCount, meta.lastImport,
            meta.deleted ? 1 : 0, meta.deletedAt || null,
            cat.catalogId, cat.objectName, cat.objectType, cat.constellation,
            cat.description, cat.magnitude, cat.ra, cat.dec, cat.distanceLy
          );
          // Same self-heal as the live-sync path: fixed constants for a reserved id, safe to
          // re-apply on every import.
          if (objectId === getStartrailsObjectId()) {
            patchStartrailsObjectMeta(objectId);
          } else if (objectId === getVideosObjectId()) {
            patchVideosObjectMeta(objectId);
          }
          if (commitProfile) stmts.setObjectPrimaryTelescopeIfNull.run(commitProfile.id, objectId);
          const chosenLayout = layoutByObjectId.get(objectId);
          if (chosenLayout) setObjectLayout(objectId, chosenLayout);
          for (const date of meta.sessions) {
            if (commitProfile && stampedDates?.has(date)) {
              // Force, not addSessionStamped: this date is confirmed to have received new files
              // from commitProfile in this run, so it must win attribution even if an earlier
              // import from a different telescope already claimed this (objectId, date) session.
              stmts.addSessionStampedForce.run(objectId, date, commitProfile.id);
              if (commitOpticalConfigId) setSessionOpticalConfig(objectId, date, commitOpticalConfigId);
            } else {
              stmts.addSession.run(objectId, date);
            }
          }
          if (meta.deletedSessions) {
            for (const date of meta.deletedSessions) {
              stmts.addSessionTombstone.run(objectId, date, new Date().toISOString());
            }
          }
        })();
      } catch (saveErr) {
        log.error({ objectId, err: saveErr instanceof Error ? saveErr.message : String(saveErr) }, '[folder-import] Failed to save index');
      }
    };

    // Pre-walk every selected source before copying anything. This is the same
    // total work as walking inside the loop below (one walk per source), moved
    // earlier so the import knows its full size up front. Two things need
    // that: the free-space preflight, which has to run before the first write
    // rather than discovering ENOSPC halfway through; and the progress bar,
    // which used to watch filesTotal climb as objects were reached.
    //
    // The walk's own tally is carried through to run.status rather than
    // discarded: the scan reported the same counts before the user confirmed,
    // but the commit runs with the plan's per-import importFits /
    // importSubFrames overrides, so the two can legitimately differ and the
    // commit's numbers are the ones that describe what actually landed.
    //
    // The walk result rides along with each entry (rather than living in a
    // side map keyed by source) so the copy loop below reads it by
    // destructuring instead of a lookup it would then have to assert on.
    const walked: Array<{ source: ObjectSource; objPlan: CommitObjectPlan; files: WalkedFile[] }> = [];
    let plannedBytes = 0;
    let largestFileBytes = 0;
    // scanImportFolder surfaces this same per-object cap (MAX_FILES_PER_OBJECT
    // in folderScan.ts) via ScanResult.truncated and the wizard warns the user
    // before they commit. This loop used to destructure the walk result and
    // drop `truncated` on the floor, so an object over the cap imported its
    // first 50k files and reported plain success with no sign anything was
    // left behind.
    const truncatedFolders: string[] = [];
    const siteTimeZone = activeSiteTimeZone();
    for (const { source, objPlan } of active) {
      const { files, skipped: walkSkips, truncated: sourceTruncated } = await walkObjectFiles(source, settings, siteTimeZone);
      for (const [reason, v] of walkSkips) countSkip(run.skips, reason, v.count, v.bytes, v.samples);
      if (sourceTruncated) truncatedFolders.push(source.folderName);
      walked.push({ source, objPlan, files });
      run.status.filesTotal += files.length;
      for (const f of files) {
        plannedBytes += f.size;
        if (f.size > largestFileBytes) largestFileBytes = f.size;
      }
    }
    // Archived files count toward the run's size for both the progress bar and
    // the free-space preflight below. They are real copies onto the library
    // volume and leaving them out of the total would under-reserve exactly the
    // case where the user asked for the most data.
    for (const candidate of archiveCandidates) {
      run.status.filesTotal++;
      plannedBytes += candidate.size;
      if (candidate.size > largestFileBytes) largestFileBytes = candidate.size;
    }

    run.status.bytesTotal = plannedBytes;
    if (truncatedFolders.length > 0) {
      const msg = `Hit the per-object file limit for ${truncatedFolders.join(', ')} — only the first files found were imported. Split large folders and import them separately to get the rest.`;
      run.status.error = run.status.error ? `${run.status.error}; ${msg}` : msg;
    }

    // Free-space preflight. When the source is the upload staging area on the
    // same volume as the library, the copy loop below deletes each staged file
    // as soon as it lands, so net usage stays flat and only one file's worth of
    // headroom is actually needed. Every other case (staging on another volume,
    // or an in-place import from the user's own folder) genuinely adds the
    // whole import to the library's volume.
    const libraryVolumeDir = getLibraryDir();
    const requiredOnLibraryVolume = stagedSource && onSameVolume(IMPORT_TMP_BASE, libraryVolumeDir)
      ? largestFileBytes
      : plannedBytes;
    const space = checkFreeSpace(libraryVolumeDir, requiredOnLibraryVolume, 'to import these files');
    if (!space.ok) {
      log.warn(
        { required: space.requiredBytes, free: space.freeBytes, path: space.path, plannedBytes },
        '[folder-import] refused: not enough free space',
      );
      // The staged upload is discarded by the cleanup below, as it is on any
      // other failure, so the user isn't left with a full disk on top of a
      // failed import. Say so rather than letting them find out by re-opening
      // the wizard.
      throw new Error(
        (space.message ?? 'Not enough free space to import these files.') +
        (stagedSource ? ' The uploaded copy has been discarded, so nothing is left taking up room.' : ''),
      );
    }

    for (const { source, objPlan, files } of walked) {
      if (run.cancelRequested) {
        run.status.error = stagedSource
          ? 'Import canceled. Files already copied were kept. The rest of your uploaded copy is kept for up to six hours; start the import again to finish it.'
          : 'Import canceled. Files already copied were kept; the rest will be picked up on the next run.';
        run.status.cancelled = true;
        break;
      }
      run.status.currentObject = source.folderName;

      const rawTargetInput = (objPlan.targetObjectId || source.folderName).trim();
      const normalizedTarget = normalizeObjectId(rawTargetInput);
      let targetObjectId = resolveCanonicalId(normalizedTarget);
      // When the ID didn't resolve via alias, also try a catalog name lookup so
      // free-text like "California Nebula" or "CALIFORNIA NEBULA" → "NGC1499".
      // The exact-name fallback is punctuation-insensitive, so a user folder
      // named "Bodes Galaxy" still resolves to "Bode's Galaxy".
      if (targetObjectId === normalizedTarget) {
        const byName = getCatalogEntryByName(rawTargetInput) ?? findCatalogEntryByExactName(rawTargetInput);
        if (byName) targetObjectId = resolveCanonicalId(byName.id);
      }
      // A user-created reclassify redirect (Object Detail → "..." → Reclassify)
      // wins over the catalog's own resolution: it exists specifically because
      // the catalog/alias answer for this designation was wrong for this
      // library. Checked both pre- and post-alias so a redirect set from an
      // already-alias-folded object still applies.
      targetObjectId =
        getDesignationRedirect(normalizedTarget) ?? getDesignationRedirect(targetObjectId) ?? existingSpelling(targetObjectId);
      if (!targetObjectId) {
        log.warn({ folder: source.folderName }, '[folder-import] Skipping folder: empty target id');
        run.status.objectsDone++;
        continue;
      }

      // Resolve (and remember) the destination folder for this object id.
      let objLocalDir = dirByObjectId.get(targetObjectId) ?? null;
      if (!objLocalDir) {
        // If the object already exists in the library, reuse its stored folder
        // name so previously imported files aren't orphaned by a rename (e.g.
        // importing a folder called "Andromeda" into an object already stored as
        // "M 31" would move the library pointer to "Andromeda" and leave every
        // prior session's files invisible on the old path).
        const existingFolderName = index.objects[targetObjectId]?.folderName;
        const requestedFolder = existingFolderName
          ? existingFolderName
          : (objPlan.targetFolderName || source.folderName).trim();
        objLocalDir = safeObjectDir(requestedFolder);
        if (!objLocalDir) {
          log.warn({ folder: source.folderName }, '[folder-import] Skipping folder: unsafe folder name');
          run.status.objectsDone++;
          continue;
        }
        if (!fs.existsSync(objLocalDir)) fs.mkdirSync(objLocalDir, { recursive: true });
        dirByObjectId.set(targetObjectId, objLocalDir);
        folderNameByObjectId.set(targetObjectId, path.basename(objLocalDir));
      }
      // Bound to a const so the closures below keep the narrowing the block
      // above established: a captured `let` widens back to `string | null`
      // inside a closure body, which is what used to force a `!` there.
      const objectDir: string = objLocalDir;

      log.info(
        { source: source.folderName, targetObjectId, dest: path.basename(objLocalDir) },
        '[folder-import] object',
      );

      // Snapshotted now, before this object's own index entry is overwritten
      // at the end of this iteration — see the telescope import path for the
      // same pattern. Two source folders targeting the same new object within
      // one run correctly report only the first as "new": by the second
      // iteration the index already reflects the first's write.
      const hasPriorImport = !!index.objects[targetObjectId];
      const priorSessionDates = new Set(index.objects[targetObjectId]?.sessions ?? []);
      const touchedObjectName = path.basename(objLocalDir);
      const recordTouchedObject = (): void => {
        if (!run.objectsTouched.has(targetObjectId)) {
          run.objectsTouched.set(targetObjectId, { objectId: targetObjectId, name: touchedObjectName, isNew: !hasPriorImport });
        }
      };
      const recordTouchedSession = (date: string): void => {
        const sessionKey = `${targetObjectId}|${date}`;
        if (!run.sessionsTouched.has(sessionKey)) {
          run.sessionsTouched.set(sessionKey, {
            objectId: targetObjectId,
            objectName: touchedObjectName,
            date,
            isNew: !priorSessionDates.has(date),
          });
        }
      };

      // `files` was walked once up front (see the pre-pass above), not here:
      // the free-space preflight needs the whole import's byte total before
      // the first file is copied.

      // Existing objects keep their shape; brand-new ones are created nested.
      const objectLayout = layoutByObjectId.get(targetObjectId)
        ?? layoutForImport(targetObjectId, !!index.objects[targetObjectId]);
      layoutByObjectId.set(targetObjectId, objectLayout);

      // Taken names, per destination directory. Flat objects have one bucket
      // (keyed ''), nested objects one per session folder — which is the whole
      // point: `stacked.jpg` in two different session directories is not a
      // collision and must not trigger a rename.
      const usedByDir = new Map<string, Set<string>>();
      const usedIn = (dir: string): Set<string> => {
        let set = usedByDir.get(dir);
        if (!set) {
          set = new Set<string>();
          try { for (const f of fs.readdirSync(path.join(objectDir, dir))) set.add(f); }
          catch { /* directory does not exist yet */ }
          usedByDir.set(dir, set);
        }
        return set;
      };

      /** Session directory this file belongs in, '' for a flat object.
       *
       *  A folder mirroring a Dwarf (the NAS-copy case this wizard exists for)
       *  has the device's own session directory in each file's relPath, so it
       *  is reused verbatim — same result as importing from the device itself.
       *  Anything else groups by the resolved night, matching what the
       *  re-nesting migration does for legacy objects. */
      const sessionDirFor = (file: WalkedFile, night: string): string => {
        if (objectLayout !== 'nested') return '';
        const srcDir = path.dirname(file.relPath);
        const base = srcDir === '.' ? null : path.basename(srcDir);
        // A mosaic's panel folders are session folders too, but they belong
        // inside the capture's own session folder rather than beside it:
        // `<mosaic parent>/<panel>/<file>`. Keeping the panel as a sub-directory
        // is what lets one session hold several panels without their identical
        // `shotsInfo.json` / `stacked.jpg` names colliding.
        if (base && isDwarfMosaicPanelFolder(base)) {
          const parentName = path.basename(path.dirname(srcDir));
          if (isDwarfMosaicFolder(parentName)) {
            const parent = sanitizeSessionFolder(parentName);
            const panel = sanitizeSessionFolder(base);
            if (parent && panel) return `${parent}/${panel}`;
          }
        }
        const source = base && isDwarfSessionFolder(base) ? base : null;
        return sessionFolderFor(source, night, null) ?? night;
      };

      // What this object already holds from each source file, by the source
      // path recorded when it was copied. A flat object's name embeds the
      // capture time in the site's zone (canonicalImportName), so the name a
      // re-run would build changes when that zone does (an upgrade that started
      // reading FITS DATE-OBS as UTC, or a different active site). Matching by
      // that name alone then copied the same file in a second time.
      const priorBySource = new Map<string, { relPath: string; bytes: number }>();
      for (const row of getLibraryFilesForObject(targetObjectId)) {
        if (row.sourcePath && !row.sourceId && !row.missingSince) priorBySource.set(row.sourcePath, row);
      }

      let canceledMidObject = false;
      const folderFileRows: RecordFileInput[] = [];
      for (const file of files) {
        if (run.cancelRequested) { canceledMidObject = true; break; }
        const target = resolveTargetDate(objPlan.sessionMap, file.derived.date, file.derived.time, file.name);
        if (!target || !ISO_DATE.test(target)) {
          log.info({ file: file.name, derivedDate: file.derived.date ?? null, reason: 'date-dropped' }, '[folder-import] skip');
          // Not counted in skippedFiles: that number is rendered as "already
          // synced", which these files are not. They were dropped.
          countSkip(run.skips, 'date-dropped', 1, 0, [file.name]);
          run.status.filesDone++;
          continue;
        }

        // Never re-import tombstoned sessions (strict policy) — matches
        // runImport's deleted-session check (planObjectImport). Without this, a
        // user who deletes a session and re-runs the wizard against a source
        // folder that still has those files silently resurrects it.
        if (index.objects[targetObjectId]?.deletedSessions?.includes(target)
          || deletedFileKeys(targetObjectId).has(deletedFileKey(file.name, file.size))) {
          log.info({ file: file.name, objectId: targetObjectId, date: target, reason: 'deleted-session' }, '[folder-import] skip');
          countSkip(run.skips, 'deleted-session');
          run.status.filesDone++;
          continue;
        }

        const sessionDir = sessionDirFor(file, target);
        const used = usedIn(sessionDir);

        const prior = priorBySource.get(file.relPath);
        if (prior && prior.bytes === file.size) {
          const priorPath = path.join(getLibraryDir(), prior.relPath);
          let same = false;
          try { same = fs.existsSync(priorPath) && (await classifyExistingCopy(priorPath, file.absPath)) === 'identical'; }
          catch { same = false; }
          if (same) {
            log.info({ file: prior.relPath, objectId: targetObjectId }, '[folder-import] exists (same source file)');
            run.status.skippedFiles++;
            run.status.filesDone++;
            continue;
          }
        }

        // Idempotency: the deterministic "natural" name (no dedup) tells us
        // whether this file was already imported on a previous run. Nested
        // objects keep the source name, so that name IS the natural one.
        const naturalName = objectLayout === 'nested'
          ? file.name
          : canonicalImportName(file.name, target, file.derived.date, file.derived.time, EMPTY_NAMES);
        const naturalPath = path.join(objLocalDir, sessionDir, naturalName);
        if (fs.existsSync(naturalPath)) {
          // What is already at this name? "Same name" is not "same file": two different files can share a
          // name and a night (per-night subfolders that reuse names, two backups merged). The recorded
          // source path is the fast answer for a re-run; otherwise the bytes decide (see existingCopy.ts).
          const naturalRel = `${path.basename(objLocalDir)}/${sessionDir ? `${sessionDir}/` : ''}${naturalName}`;
          let verdict: 'identical' | 'partial' | 'different';
          try {
            const recorded = getLibraryFileRow(naturalRel);
            if (recorded && recorded.sourcePath === file.relPath && fs.statSync(naturalPath).size === file.size) {
              verdict = 'identical';
            } else {
              verdict = await classifyExistingCopy(naturalPath, file.absPath);
            }
          } catch { verdict = 'different'; }

          if (verdict === 'identical') {
            log.info({ file: naturalName, objectId: targetObjectId }, '[folder-import] exists');
            run.status.skippedFiles++;
            run.status.filesDone++;
            used.add(naturalName);
            continue;
          }
          if (verdict === 'partial') {
            // A prior run's copy can have been interrupted before .tmp staging was added, leaving a
            // truncated file at the final name. It is a prefix of the source, so a retry heals it.
            log.warn({ file: naturalName, objectId: targetObjectId }, '[folder-import] re-copying partial file from a prior interrupted run');
            // The partial file occupies its own natural name, so leaving it in `used` made the naming
            // below dedup to a second copy. Drop the name so the retry reuses it; writeFileIntoLibrary's
            // size check overwrites the partial in place.
            used.delete(naturalName);
          }
          // 'different': another file owns this name. It stays in `used`, so the naming below gives this
          // one a numeric suffix and both survive.
        }

        // Nested: keep the source name. It only falls back to the canonical
        // rewrite if that exact name is somehow already taken *within this
        // session directory* — two source folders with no session dir of their
        // own merging into one night. Rare, but silently overwriting a file
        // would be much worse than an ugly name.
        const destName = objectLayout === 'nested' && !used.has(file.name)
          ? file.name
          : canonicalImportName(file.name, target, file.derived.date, file.derived.time, used);
        used.add(destName);
        const destRel = sessionDir ? `${sessionDir}/${destName}` : destName;
        const tmpDestPath = `${path.join(objLocalDir, destRel)}.tmp`;
        try {
          // Shared write primitive: `.tmp` + rename (so a crash mid-copy can't
          // leave a truncated file the exists-check above treats as "imported"
          // forever), containment guard, and the same partial-file heal every
          // other import path now uses.
          const outcome = await writeFileIntoLibrary(
            { source: file.absPath, destRel, expectedSize: file.size, sourceKind: 'localCopy' },
            { objectDir: objLocalDir },
          );
          if (outcome.status === 'error') throw new Error(outcome.reason);
          // Broken since the walk read it. The source stays where it is.
          if (outcome.status === 'damaged') {
            countSkip(run.skips, outcome.reason, 1, outcome.bytes, [file.relPath]);
            run.status.filesDone++;
            continue;
          }
          const size = outcome.bytes;
          // Release the staged copy now that the library has the file. Done
          // per file rather than by deleting the whole temp dir at the end,
          // which is what made an upload need double its own size in free
          // space for the entire run. Only ever applied to our own staging
          // area, and only after the copy has succeeded.
          if (stagedSource) {
            try { await fs.promises.unlink(file.absPath); } catch { /* swept later */ }
          }
          run.newFiles.push({ name: `${path.basename(objLocalDir)}/${destRel}`, size });
          run.bytesNew += size;
          run.status.filesDone++;
          recordTouchedObject();
          recordTouchedSession(target);
          insertImportLogSafe(rootPath, file.relPath, targetObjectId, target, 'imported', null);
          log.info({ file: destName, objectId: targetObjectId, date: target, bytes: size }, '[folder-import] imported');
          const importedDates = importedDatesByObjectId.get(targetObjectId) ?? new Set<string>();
          importedDates.add(target);
          importedDatesByObjectId.set(targetObjectId, importedDates);
          // `target` is the resolved session night, which for the unsorted
          // bucket is a date the user assigned by hand. Pin it as an override
          // whenever it doesn't match what the file's own date would derive to,
          // so the row keeps the user's decision instead of relying on the
          // timestamp canonicalImportName clamped into the name to reproduce it.
          const derivedNight = file.derived.date
            ? observingNightDate(file.derived.date, file.derived.time, file.name)
            : null;
          folderFileRows.push({
            objectId: targetObjectId,
            folderName: path.basename(objLocalDir),
            sessionFolder: sessionDir || null,
            fileName: destName,
            originalName: file.name,
            role: roleForFile(destName, { fromSubFolder: file.fromSubFolder }),
            captureDate: file.derived.date ?? null,
            captureTime: file.derived.time ?? null,
            sessionDateOverride: derivedNight === target ? null : target,
            telescopeId: plan.telescopeId ?? null,
            bytes: size,
            sourcePath: file.relPath,
          });
          if (isCaptureInfoSidecar(destName)) {
            ingestCaptureInfoFile(
              targetObjectId,
              `${path.basename(objLocalDir)}/${destRel}`,
              sessionDir,
              target,
            );
          }
        } catch (err) {
          try { await fs.promises.unlink(tmpDestPath); } catch { /* not created, or already gone */ }
          run.status.filesDone++;
          const message = err instanceof Error ? err.message : 'copy failed';
          // Its path under the chosen folder: the object's name may be a grouping of loose files, not a directory.
          recordFailedFile(run.status, path.relative(resolvedRoot, file.absPath).split(path.sep).join('/'), message);
          insertImportLogSafe(rootPath, file.relPath, targetObjectId, target, 'error', message);
          log.warn({ file: file.name, objectId: targetObjectId, err: message }, '[folder-import] copy-error');
        }
      }

      // Before the session reconcile below, which reads these rows (see runImport's matching call): a
      // night the user assigned to undated files lives only in the row's pinned date.
      recordLibraryFiles(folderFileRows);

      if (canceledMidObject) {
        run.status.error = stagedSource
          ? 'Import canceled. Files already copied were kept. The rest of your uploaded copy is kept for up to six hours; start the import again to finish it.'
          : 'Import canceled. Files already copied were kept; the rest will be picked up on the next run.';
        run.status.cancelled = true;
      }

      // Refreshed once per object, same cadence as the telescope path, so the
      // polling UI can show the running total without re-sorting per file.
      run.status.skipped = summarizeSkips(run.skips);

      // Reconcile sessions + file count from disk so merges and the read-path
      // grouping (parseFilename + sessionNightFor per file) are reflected exactly.
      const sessionSet = new Set<string>();
      let fileCount = 0;
      try {
        // Layout-aware, and dot-prefixed bookkeeping (.thumbs, the manifest) is
        // excluded by listObjectFiles so it never counts as an imported file.
        const existing = listObjectFiles(objLocalDir, objectLayout);
        const identity = resolverFor(targetObjectId);
        for (const entry of existing) {
          const night = identity.session(entry.relPath);
          if (night) sessionSet.add(night);
        }
        fileCount = existing.length;
      } catch { /* ignore */ }

      log.info(
        { objectId: targetObjectId, sessions: Array.from(sessionSet), fileCount },
        '[folder-import] reconciled',
      );

      // If every session was dropped (or skipped) and the object didn't exist
      // before, don't leave an empty object behind — remove the dir we made.
      if (fileCount === 0 && !index.objects[targetObjectId]) {
        try { fs.rmdirSync(objLocalDir); } catch { /* not empty / in use — leave it */ }
        dirByObjectId.delete(targetObjectId);
        run.status.objectsDone++;
        continue;
      }

      index.objects[targetObjectId] = {
        folderName: folderNameByObjectId.get(targetObjectId) ?? path.basename(objLocalDir),
        sessions: Array.from(sessionSet).sort(),
        fileCount,
        lastImport: new Date().toISOString(),
        // Carried over so a second source folder for this object still sees its tombstones.
        deletedSessions: index.objects[targetObjectId]?.deletedSessions,
      };

      // Saved now, with this object's files, not after the archive passes: a failure or a restart
      // later in the run must not leave copied files (and, for an upload, a deleted source) behind
      // an object the library does not know about.
      persistCommittedObject(targetObjectId);

      writeObjectManifest(targetObjectId, path.basename(objLocalDir));

      run.status.objectsDone++;
    }

    // RESTACKED: match each subfolder to a library object by name (same as
    // the live-sync path), creating the object via ensureRestackObject when
    // this is the first thing to ever land against that target, and land its
    // files as processed images instead of archived bytes.
    //
    // Candidates are collected for the WHOLE RESTACKED tree up front (exactly
    // like calibration frames), then only the files actually turned into
    // processed images are subtracted from what gets archived — rather than
    // assuming every file lives one level down inside a per-stack subfolder.
    // Real layout is unverified, and a loose file sitting directly in
    // RESTACKED/ must still be preserved as bytes, never silently dropped —
    // but a subfolder that resolves to a target id (however it resolves) no
    // longer needs a pre-existing object to match; see ensureRestackObject.
    let restackArchiveCandidates: ArchiveCandidate[] = [];
    if (restackedFolderName && !run.cancelRequested) {
      run.status.currentObject = 'RESTACKED (MegaStack)';
      // A failed one-time migration must not take the run down: the objects are already saved.
      try { await migrateRestackedToSharedRootOnce(); } catch (err) {
        log.warn({ err: err instanceof Error ? err.message : String(err) }, '[folder-import] RESTACKED migration failed; continuing');
      }
      const allRestackedCandidates = collectArchiveCandidates(resolvedRoot, [restackedFolderName]);
      const matchedRelPaths = new Set<string>();
      const restackedDir = path.join(resolvedRoot, restackedFolderName);
      let subs: fs.Dirent[] = [];
      try {
        subs = fs.readdirSync(restackedDir, { withFileTypes: true }).filter(e => e.isDirectory());
      } catch { /* unreadable — falls through to archiving the whole tree below */ }

      let restackMatched = 0;
      for (const sub of subs) {
        const subDir = path.join(restackedDir, sub.name);
        let shotsInfoTarget: string | null = null;
        try {
          shotsInfoTarget = targetFromShotsInfo(JSON.parse(fs.readFileSync(path.join(subDir, SHOTS_INFO_FILENAME), 'utf8')));
        } catch { /* no shotsInfo.json, or it's unreadable/invalid -- fall back to the folder name */ }
        const targetId = resolveRestackTargetId(sub.name, shotsInfoTarget);
        if (!targetId) continue; // nothing plausible to name an object after — stays in allRestackedCandidates, archived below
        // See the live-sync RESTACKED block above: shotsInfo.json has no date
        // field, so this comes from the subfolder's own trailing timestamp.
        const restackDate = extractDateFromSessionFolder(sub.name);

        let files: string[] = [];
        try {
          files = fs.readdirSync(subDir).filter(n => isRenderableProcessedName(n) || isStoredOnlyProcessedName(n));
        } catch { continue; }
        // Dwarf queues a RESTACKED subfolder before it has anything in it —
        // see the live-sync block's identical guard for why this must run
        // before ensureRestackObject, not after.
        if (!files.some(n => !isDwarfThumbnailPreviewName(n))) continue; // stays in allRestackedCandidates, archived below
        // Created lazily once a file is copied, and undone if nothing attaches
        // (see ensureRestackObject and the live-sync block).
        let objectReady = false;
        let undoCreate: (() => void) | null = null;
        let attachedHere = 0;
        for (const f of files) {
          // Dwarf's redundant low-res preview of stacked.jpg -- never worth a
          // processed-image row. Leave it unmatched so it still lands in the
          // archive with everything else, bytes preserved either way.
          if (isDwarfThumbnailPreviewName(f)) continue;
          const relPath = `${restackedFolderName}/${sub.name}/${f}`;
          if (hasRestackedImage(targetId, f)) { matchedRelPaths.add(relPath); attachedHere++; continue; } // already imported on a prior run
          const srcPath = path.join(subDir, f);
          const damage = await damageReason(f, srcPath);
          if (damage) {
            countSkip(run.skips, damage, 1, 0, [relPath]);
            continue;
          }
          // addProcessedImage moves its input, so it needs a copy it owns. That
          // copy goes in our own temp dir, never beside the source: the import
          // must not write into the user's folder (which may also be read-only,
          // e.g. a mounted card, where this used to fail every file).
          const tmpPath = path.join(IMPORT_TMP_BASE, `restack_${randomUUID()}_${path.basename(f)}`);
          try {
            fs.mkdirSync(IMPORT_TMP_BASE, { recursive: true });
            fs.copyFileSync(srcPath, tmpPath);
            if (!objectReady) { undoCreate = ensureRestackObject(targetId, index, commitProfile?.id ?? null); objectReady = true; }
            addProcessedImage(targetId, restackDate, tmpPath, f, mimeTypeForExtension(f), sub.name, '', null, 'dwarf-restack');
            restackMatched++;
            attachedHere++;
            matchedRelPaths.add(relPath);
          } catch (err) {
            log.warn({ err: err instanceof Error ? err.message : String(err), file: f }, '[folder-import] RESTACKED file failed; skipping');
            try { fs.unlinkSync(tmpPath); } catch { /* best-effort */ }
          }
        }
        if (attachedHere === 0) undoCreate?.();
      }
      // relPath is remapped from whatever case the source folder actually used
      // (restackedFolderName) to the canonical RESTACKED_ROOT_DIR_NAME, so every
      // run lands in the same folder regardless of source casing — otherwise a
      // case-sensitive filesystem could split restacks across "RESTACKED" and
      // "Restacked". Done here, inside the block where restackedFolderName is
      // proven non-null, rather than at the copy site below where it isn't.
      // Only relPath (the destination) changes; absPath still points at the
      // source file copyToArchive reads from.
      restackArchiveCandidates = allRestackedCandidates
        .filter(c => !matchedRelPaths.has(c.relPath))
        .map(c => ({ ...c, relPath: RESTACKED_ROOT_DIR_NAME + c.relPath.slice(restackedFolderName.length) }));
      debugLog('import:dwarf', `RESTACKED: ${restackMatched} file(s) matched to an object, ${restackArchiveCandidates.length} file(s) archived (no matching object)`);
      // Which restack files fall through to the archive is only known now, after
      // matching. The archive pass below ticks filesDone once per file, so they
      // join the total here; without this the bar read "319 of 312".
      for (const c of restackArchiveCandidates) {
        run.status.filesTotal++;
        run.status.bytesTotal += c.size;
      }
    }

    // Archive pass. Runs after the objects so a canceled or failed run has
    // already saved the observations, which are the data the user came for.
    // Nothing here writes a DB row: these files are bytes in the library, not
    // objects, which is the whole point (see archiveFolders.ts).
    //
    // Two destinations, not one: calibration frames stay telescope-scoped
    // under _archive/<telescopeId>/ (two Dwarfs can have distinct CALI_FRAME
    // data), but restack leftovers go to the shared RESTACKED/ root at the
    // library root — see getRestackArchiveDir's doc. Their relPaths were
    // already remapped to the canonical RESTACKED_ROOT_DIR_NAME where they
    // were collected above.
    if (archiveCandidates.length > 0 && !run.cancelRequested) {
      run.status.currentObject = 'Archived folders';
      const archived = await copyToArchive(archiveCandidates, getArchiveDir(commitProfile?.id ?? null), {
        shouldCancel: () => run.cancelRequested,
        onFile: () => { run.status.filesDone++; },
        onError: (c, reason) => recordArchiveFailure(run.status, c.relPath, reason),
        deleteSourceAfterCopy: stagedSource,
      });
      run.status.archivedFiles = archived.copied + archived.alreadyPresent;
      run.status.archivePath = getArchiveDir(commitProfile?.id ?? null);
      run.bytesNew += archived.bytesCopied;
      log.info(
        { folders: excludedFolders, ...archived, dest: run.status.archivePath },
        '[folder-import] archived non-observation folders',
      );
    }
    if (restackArchiveCandidates.length > 0 && !run.cancelRequested) {
      run.status.currentObject = 'Archived folders';
      const archived = await copyToArchive(restackArchiveCandidates, getLibraryDir(), {
        shouldCancel: () => run.cancelRequested,
        onFile: () => { run.status.filesDone++; },
        onError: (c, reason) => recordArchiveFailure(run.status, c.relPath, reason),
        deleteSourceAfterCopy: stagedSource,
      });
      run.status.restackArchivedFiles = archived.copied + archived.alreadyPresent;
      run.status.restackArchivePath = getRestackArchiveDir();
      run.bytesNew += archived.bytesCopied;
      log.info(
        { ...archived, dest: run.status.restackArchivePath },
        '[folder-import] archived unmatched RESTACKED files',
      );
    }

    // Every touched object was already saved at the end of its own turn (persistCommittedObject
    // above). Only the meta timestamp remains. The index snapshot of untouched objects may be
    // stale, so nothing here re-saves it: that could resurrect sessions the user deleted while the
    // import ran, or overwrite folderNames changed by concurrent moves.
    index.lastImport = new Date().toISOString();
    stmts.updateMetaLastImport.run(index.lastImport);
    run.status.lastRun = index.lastImport;

    // Rows exist now (saveIndex above), so enrichment has something to update.
    await runPostImport({
      reason: 'folder-import',
      touched: dirByObjectId.keys(),
      withNewFiles: newFileObjectIds(run.newFiles),
      onThumbnailProgress: p => { run.status.warmingThumbnails = p; },
    }).foreground;
  } catch (err) {
    const raw = err instanceof Error ? err.message : 'Folder import failed.';
    const lower = raw.toLowerCase();
    if (lower.includes('enospc') || lower.includes('no space left')) {
      // The preflight above catches this before any copying starts, so
      // reaching here means the disk filled from something else while the
      // import ran. Say so plainly instead of surfacing a raw errno.
      run.status.error = stagedSource
        ? `The disk ran out of space during the import, so it stopped partway. Files ` +
          `that had already been imported are kept, but the rest of the upload could ` +
          `not be saved. Free up space, then upload the remaining folders again.`
        : `The disk ran out of space during the import, so it stopped partway. Free up ` +
          `space and run the import again: already-imported files are kept, so it will ` +
          `pick up where it left off.`;
    } else if (lower.includes('eacces') || lower.includes('eperm') || lower.includes('permission denied')) {
      run.status.error = `The server cannot read "${rootPath}". Check the folder's permissions.`;
    } else if (lower.includes('enoent') || lower.includes('no such file')) {
      run.status.error = `The folder "${rootPath}" disappeared during the import. Reconnect the drive and try again.`;
    } else {
      run.status.error = raw;
    }
  } finally {
    run.status.skipped = summarizeSkips(run.skips);
    run.status.filesImported = run.newFiles.length;
    // Set as the run's error so history, alerts and the other apps all show the failure.
    if (run.status.failedFiles?.length) {
      const msg = copyFailureMessage(run.status.filesErrored ?? 0);
      run.status.error = run.status.error ? `${run.status.error}; ${msg}` : msg;
    }
    await writeImportHistory(run.status, {
      newFiles: run.newFiles,
      bytesNew: run.bytesNew,
      objectsTouched: run.objectsTouched,
      sessionsTouched: run.sessionsTouched,
      source: 'folder',
    });
    log.info(
      {
        objects: run.status.objectsDone,
        newFiles: run.newFiles.length,
        alreadyPresent: run.status.skippedFiles,
        skipped: run.status.skipped,
        error: run.status.error ?? null,
      },
      '[folder-import] done',
    );
    if (run.newFiles.length > 0) invalidateAllImagesCache();
    // Auto-cleanup the temp dir created by /import/upload-temp once the commit
    // completes (success or error). The copy loop already unlinked each staged
    // file as it landed, so by now this is mostly empty directories plus
    // anything that was skipped or failed. isStagedPath resolves before
    // comparing, so a client-supplied rootPath can never point this at an
    // arbitrary directory.
    // A cancel or a failed copy keeps what was not copied yet, so it can be finished or tried again: the staged copy is
    // the only one the browser uploaded. The hourly purge reclaims it if the person never comes back.
    if (stagedSource && !run.status.cancelled && !run.status.filesErrored) {
      try { await removeStagedUpload(rootPath); } catch (err) {
        // A leftover staged dir isn't fatal (the hourly sweep in
        // housekeeping.ts reclaims it eventually) but silently failing here
        // hides a growing disk-space leak if it happens repeatedly.
        log.warn({ err: err instanceof Error ? err.message : String(err), rootPath }, '[folder-import] staged upload cleanup failed');
      }
    }
    // Last: a client told the run is over may look at once for what it left behind.
    run.status.running = false;
    run.status.currentObject = null;
  }
  } finally {
    releaseImportLock(myRunId);
  }
}

function recordArchiveFailure(status: ImportStatus, relPath: string, reason: string): void {
  log.warn({ file: relPath, err: reason }, '[folder-import] archive copy-error');
  recordFailedFile(status, relPath, reason);
}

/** A count only: this text reaches alerts, which can leave the server. The names are in `failedFiles`. */
function copyFailureMessage(count: number): string {
  return `${count} file${count === 1 ? '' : 's'} could not be copied. Run the import again to retry.`;
}

/** Shared empty set for canonicalImportName's no-dedup "natural name" lookup.
 *  canonicalImportName never mutates `used`, so a single instance is safe. */
const EMPTY_NAMES: ReadonlySet<string> = new Set<string>();

/** Folder imports have no telescope, so sessionImportLog's NOT NULL telescopeId
 *  gets a sentinel. Best-effort: a logging failure must not abort the import. */
function insertImportLogSafe(
  rootPath: string,
  relPath: string,
  objectId: string,
  sessionDate: string,
  outcome: string,
  message: string | null,
): void {
  try {
    stmts.insertSessionImportLog.run(
      'folder-import',
      `${rootPath}/${relPath}`,
      new Date().toISOString(),
      objectId,
      sessionDate,
      outcome,
      message,
      null, // deviceId — folder imports have no paired device
    );
  } catch { /* best-effort */ }
}

