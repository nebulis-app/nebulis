/**
 * Types shared between `import.ts` (the run engine) and `importHistory.ts`
 * (the one writer of an `importHistory` row).
 *
 * Split out of `import.ts` so `importHistory.ts` can depend on these shapes
 * without depending on the 4000+ line module that used to declare them —
 * before this split, `importHistory.ts -> import.ts` (type-only) and
 * `import.ts -> importHistory.ts` (real, for `writeImportHistory`) formed the
 * repo's one import cycle. `import type` is erased at build (no
 * `verbatimModuleSyntax` in server/tsconfig.json), so it was never a runtime
 * cycle, but it still meant importHistory.ts couldn't be typechecked in
 * isolation from import.ts.
 */
import type { TransportKind } from '../telescopeTransports.js';
import type { DriveMismatch } from '../driveBindingState.js';
import type { ImportSkipSummary } from './importFilter.js';

export type FailureCode = 'permission' | 'missing' | 'diskFull' | 'readError';

export interface FailedFile {
  /** Path as it appears in the source, e.g. `M 31/stacked.jpg`. */
  name: string;
  /** Never holds a path (see safeFailure). */
  reason: string;
  /** Set for the common causes, so a client can word them in its own language. */
  code?: FailureCode;
}

const ERRNO_CODES: Record<string, FailureCode> = {
  EACCES: 'permission', EPERM: 'permission', ENOENT: 'missing', ENOSPC: 'diskFull', EDQUOT: 'diskFull', EIO: 'readError',
};

const CODE_REASONS: Record<FailureCode, string> = {
  permission: 'Permission denied',
  missing: 'File not found',
  diskFull: 'The disk is full',
  readError: 'The disk reported a read or write error',
};

export function isFailureCode(value: unknown): value is FailureCode {
  return typeof value === 'string' && Object.hasOwn(CODE_REASONS, value);
}

const REASON_CAP = 160;

/** Import status and history are readable by any signed-in user, and a raw error can carry server paths, share
 *  addresses or a command line. Common causes are reworded; anything else is cut at its first path. */
function safeFailure(raw: string): Pick<FailedFile, 'reason' | 'code'> {
  const errno = /(?:^|\s)(EACCES|EPERM|ENOENT|ENOSPC|EDQUOT|EIO):/.exec(raw)?.[1];
  if (errno) {
    const code = ERRNO_CODES[errno];
    return { reason: CODE_REASONS[code], code };
  }
  const line = raw.split('\n')[0];
  const path = line.search(/\S*[\\/]/);
  const reason = (path < 0 ? line : line.slice(0, path)).trim().slice(0, REASON_CAP);
  return { reason: reason || 'The file could not be copied' };
}

/** Enough to name what went wrong without a full disk turning the status, which
 *  is polled every second, into thousands of entries. */
const FAILED_FILE_CAP = 200;

/** `reason` is the raw error: the caller logs it, and only a path-free form is kept here. */
export function recordFailedFile(status: ImportStatus, name: string, reason: string): void {
  status.filesErrored = (status.filesErrored ?? 0) + 1;
  const list = (status.failedFiles ??= []);
  if (list.length < FAILED_FILE_CAP) list.push({ name, ...safeFailure(reason) });
}

export interface ImportStatus {
  running: boolean;
  /** Unique id minted when this run started. Lets a caller cancel exactly
   *  the run it started (see cancelImport) instead of whatever import
   *  happens to be active — e.g. the sub-frame sync modal closing must not
   *  kill an unrelated auto-import that raced in and claimed the lock. Null
   *  when no import has ever run in this process. */
  runId: string | null;
  currentObject: string | null;
  /** Telescope driving the current import run. Null for folder imports and
   *  drag-and-drop uploads, since those have no telescope context. */
  telescopeId: string | null;
  /** Human-readable name of the telescope (e.g. "Dwarf II", "Living-room
   *  SeeStar"). Lets the UI say "Importing M31 from Dwarf II" without
   *  another round-trip. Null when telescopeId is null. */
  telescopeName: string | null;
  /** Which transport this run is using. Drives the "via Wi-Fi" / "via USB"
   *  hint in the import progress UI so users with both transports
   *  configured can see which one the auto-import is actually pulling
   *  from. Null for non-telescope imports. */
  transportKind: TransportKind | null;
  objectsTotal: number;
  objectsDone: number;
  filesTotal: number;
  filesDone: number;
  currentObjectFilesTotal: number;
  currentObjectFilesDone: number;
  bytesTotal: number;
  bytesDone: number;
  skippedFiles: number;
  /** Files this run tried to copy or download and failed on. `filesDone` counts
   *  every attempt (so the progress bar still completes), so successes are never
   *  to be read from it alone. Unset when nothing failed outside a sub-frame sync.
   *  Optional so the other status literals stay unchanged. */
  filesErrored?: number;
  /** The first files that could not be copied, with the reason. Capped (see
   *  recordFailedFile); `filesErrored` holds the full count. */
  failedFiles?: FailedFile[];
  /** Files a folder import added to the library. `filesDone` counts every file
   *  handled, including failed and already present ones, so it is not this. */
  filesImported?: number;
  /** Files this run found on the telescope but will not import, grouped by
   *  why, largest group first. Distinct from `skippedFiles`, which counts
   *  files that were already present locally.
   *
   *  Without this the only signal is a file count lower than what is on the
   *  device, which reads as the import losing files rather than as a filter
   *  doing its job. The folder-import wizard has reported this since it
   *  shipped; the telescope path used to leave it in the debug log. */
  skipped: ImportSkipSummary[];
  lastRun: string | null;
  error: string | null;
  /** Set with `error` when a USB drive was refused and no telescope owns it, so it can be re-paired from the error. */
  driveMismatch?: DriveMismatch | null;
  /** True when `error` describes a user-requested cancellation rather than a
   *  genuine failure. Lets callers show a canceled run differently (or not
   *  at all) from an error that needs the user's attention — the Library
   *  page's error banner skips it entirely, since a cancellation is
   *  something the user just did, not new information. The run is still
   *  recorded in Sync History either way. */
  cancelled: boolean;
  startedAt: string | null;
  warmingThumbnails: { done: number; total: number } | null;
  /** True when the user explicitly triggered this run (Sync Now, a
   *  per-object/session sync, a folder import), false for the scheduled
   *  auto-import tick. Threaded into the importHistory row so a zero-new-file
   *  run the user asked for directly can still surface in Sync History,
   *  while a routine background tick that (correctly) found nothing stays
   *  hidden. */
  manual: boolean;
  /** Files copied into the reserved `_archive` directory by this run, and where
   *  it is on disk. Only ever non-zero for a folder import with archive mode
   *  on. Present so the wizard can say the calibration folders were kept:
   *  preserving bytes the user cannot find does not read as "it worked".
   *  Optional so the two telescope-import status literals, which can never
   *  archive anything, stay unchanged. */
  archivedFiles?: number;
  archivePath?: string | null;
  /** Same idea as archivedFiles/archivePath, but for RESTACKED leftovers that
   *  never matched a library object — a separate count and path because they
   *  land in the shared RESTACKED/ root, not the telescope-scoped archive
   *  (see getRestackArchiveDir). */
  restackArchivedFiles?: number;
  restackArchivePath?: string | null;
}

export interface TouchedObject {
  objectId: string;
  /** Display name as it appeared in the source this run (telescope folder
   *  name or import-wizard target), matching the first path segment of the
   *  entries in `files`. */
  name: string;
  /** True if this object had no prior import before this run created it. */
  isNew: boolean;
}

export interface TouchedSession {
  objectId: string;
  objectName: string;
  /** Observing night, YYYY-MM-DD. */
  date: string;
  /** True if this object+date had no prior session before this run. */
  isNew: boolean;
}
