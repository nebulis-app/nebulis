/**
 * Library — import staging area.
 *
 * The folder-import wizard's upload step reconstructs the user's folder tree
 * under `{DATA_DIR}/import-tmp/<uuid>` before anything is imported, so a large
 * import transiently needs room for a second copy of every file. That temp
 * area lives on DATA_DIR's volume (the system drive on Windows) no matter
 * where the library itself points, which is how a 125 GB import filled a boot
 * disk that had plenty of room on the library drive.
 *
 * This module owns the staging path and everything that guards it: usage
 * reporting, purging, and the free-space preflight both the upload and the
 * commit run before they write. It deliberately depends on nothing but
 * `paths.ts` and the pure `uploadPath.ts` so it can be imported from routes, housekeeping, and the import
 * pipeline without a cycle.
 */
import fs from 'fs';
import path from 'path';
import { DATA_DIR } from '../paths.js';
import { stageUploadDestPath } from './uploadPath.js';

export const IMPORT_TMP_BASE = path.join(DATA_DIR, 'import-tmp');

/** Where an upload is written while it arrives. Beside the staging base, on the same volume, so placing a finished
 *  file in its session is a rename rather than a second copy. Its files are swept one by one. */
export const UPLOAD_INCOMING_DIR = path.join(DATA_DIR, 'upload-incoming');

/** A file this recent in {@link UPLOAD_INCOMING_DIR} may belong to a request still arriving, whatever floor the
 *  caller asked for: a finished file waits there until the rest of its batch is in. */
const INCOMING_MIN_AGE_MS = 60 * 60 * 1000;

/** Upload session ids are UUIDs; anything else is not ours to touch. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidTmpId(id: string): boolean {
  return UUID_RE.test(id);
}

/**
 * True when `p` resolves to the staging base or something inside it.
 *
 * Both sides are resolved first: the caller's path is client-supplied, and a
 * literal-prefix startsWith on an unresolved path can be defeated by a `../`
 * segment that still textually starts with the base.
 */
export function isStagedPath(p: string): boolean {
  const resolved = path.resolve(p);
  return resolved === IMPORT_TMP_BASE || resolved.startsWith(IMPORT_TMP_BASE + path.sep);
}

/**
 * True only for the staging base itself, not a session directory inside it.
 *
 * The base is Nebulis's own scratch space. It is never a legitimate import
 * source: the folder picker can reach it, and treating it as "staged" would let
 * the post-commit cleanup delete the whole area, taking every other in-flight
 * upload session's files with it. Session directories (`base/<uuid>`) are the
 * real staged sources and must stay deletable, so this is narrower than
 * `isStagedPath` on purpose.
 */
export function isImportStagingBase(p: string): boolean {
  return path.resolve(p) === IMPORT_TMP_BASE;
}

/**
 * Where an upload session's files go: a folder of the name the person picked, inside the session dir, or the session
 * dir itself when `folderName` is missing or is not one plain folder name.
 */
export function stagedRootFor(sessionDir: string, folderName: unknown): string {
  if (typeof folderName !== 'string' || folderName.trim() === '' || /[\\/]/.test(folderName)) return sessionDir;
  return stageUploadDestPath(sessionDir, folderName) ?? sessionDir;
}

/** Delete the whole upload session that `rootPath` is in, which is one level above it when the folder kept its name. */
export async function removeStagedUpload(rootPath: string): Promise<void> {
  const [session] = path.relative(IMPORT_TMP_BASE, path.resolve(rootPath)).split(path.sep);
  if (!isStagedPath(rootPath) || !session || session === '..') return;
  await fs.promises.rm(path.join(IMPORT_TMP_BASE, session), { recursive: true, force: true });
}

function dirSize(dir: string): { bytes: number; files: number } {
  let bytes = 0, files = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return { bytes, files };
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      const sub = dirSize(full);
      bytes += sub.bytes; files += sub.files;
    } else if (e.isFile()) {
      try { bytes += fs.statSync(full).size; } catch { /* skip */ }
      files++;
    }
  }
  return { bytes, files };
}

export interface PurgeResult {
  deleted: number;
  errors: number;
  bytes: number;
  /** Sessions left alone because they were touched inside `minAgeMs`. */
  skippedActive: number;
}

/** Delete what a crash or a restart left in {@link UPLOAD_INCOMING_DIR}. */
function purgeIncoming(minAgeMs: number, result: PurgeResult): void {
  let names: string[];
  try {
    names = fs.readdirSync(UPLOAD_INCOMING_DIR);
  } catch {
    return;
  }
  const floor = Math.max(minAgeMs, INCOMING_MIN_AGE_MS);
  for (const name of names) {
    const file = path.join(UPLOAD_INCOMING_DIR, name);
    try {
      const stat = fs.statSync(file);
      if (Date.now() - stat.mtimeMs < floor) continue;
      fs.rmSync(file, { force: true });
      result.deleted++;
      result.bytes += stat.size;
    } catch {
      result.errors++;
    }
  }
}

/**
 * Delete staged upload sessions older than `minAgeMs`.
 *
 * The age floor is what keeps this from deleting an upload that is still
 * arriving: each batch writes into its session dir, which refreshes the dir's
 * mtime. Callers that run unattended (boot, nightly) pass a long age; the
 * manual "clean up" button passes a short one, because the user is looking at
 * the screen and an import that is genuinely running is refused higher up.
 */
/**
 * `isImportRunning`, when passed, is re-checked on every entry rather than
 * once up front: an import can claim the lock after this sweep started
 * (e.g. the boot-time purge racing the first auto-import tick), and this
 * loop's own `dirSize` walk is slow enough on a large staged upload that the
 * race window is real. Without it, a purge that starts first could delete
 * the very session dir a just-started import is reading from or writing
 * `<dest>.tmp` files into.
 */
export function purgeImportTmp(minAgeMs: number, isImportRunning?: () => boolean): PurgeResult {
  const result: PurgeResult = { deleted: 0, errors: 0, bytes: 0, skippedActive: 0 };
  purgeIncoming(minAgeMs, result);
  if (!fs.existsSync(IMPORT_TMP_BASE)) return result;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(IMPORT_TMP_BASE, { withFileTypes: true });
  } catch {
    return result;
  }

  const now = Date.now();
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (isImportRunning?.()) break;
    const dirPath = path.join(IMPORT_TMP_BASE, entry.name);
    try {
      const { mtimeMs } = fs.statSync(dirPath);
      // Clamped at zero: mtimeMs carries sub-millisecond precision while
      // Date.now() is truncated to whole milliseconds, so a directory written
      // this instant can read as very slightly in the future. Without the
      // clamp that negative age looks younger than any floor, and a purge with
      // a zero floor would skip everything it was asked to delete.
      const ageMs = Math.max(0, now - mtimeMs);
      if (ageMs < minAgeMs) {
        result.skippedActive++;
        continue;
      }
      // Measure before deleting so the caller can report what was reclaimed.
      const { bytes } = dirSize(dirPath);
      fs.rmSync(dirPath, { recursive: true, force: true });
      result.deleted++;
      result.bytes += bytes;
    } catch {
      result.errors++;
    }
  }
  return result;
}

/** Drop one upload session by id. Used when the wizard is dismissed mid-upload
 *  so an abandoned 100 GB staging dir doesn't wait for the sweeper. */
export function purgeImportTmpSession(tmpId: string): { deleted: boolean; bytes: number } {
  if (!isValidTmpId(tmpId)) return { deleted: false, bytes: 0 };
  const dirPath = path.join(IMPORT_TMP_BASE, tmpId);
  if (!fs.existsSync(dirPath)) return { deleted: false, bytes: 0 };
  const { bytes } = dirSize(dirPath);
  try {
    fs.rmSync(dirPath, { recursive: true, force: true });
    return { deleted: true, bytes };
  } catch {
    return { deleted: false, bytes: 0 };
  }
}

// ─── Free-space preflight ────────────────────────────────────────────────────

/** Headroom left free on top of whatever an import needs. Filling a disk to
 *  the last byte breaks far more than the import: SQLite's WAL, the logs, and
 *  on Windows the pagefile all need room to keep working. */
const SPACE_MARGIN_BYTES = 512 * 1024 * 1024;

export interface SpaceCheck {
  ok: boolean;
  path: string;
  freeBytes: number;
  requiredBytes: number;
  /** User-facing explanation, set only when `ok` is false. */
  message: string | null;
}

function freeBytesAt(p: string): number | null {
  try {
    const s = fs.statfsSync(p);
    return Number(s.bsize) * Number(s.bavail);
  } catch {
    return null;
  }
}

function gb(bytes: number): string {
  if (bytes < 1024 * 1024 * 1024) return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/**
 * Check that `dir`'s volume can take `bytes` more data, plus headroom.
 *
 * Returns ok when the volume can't be measured: refusing an import because
 * statfs failed on some unusual filesystem would be worse than letting it try
 * and surface a real ENOSPC.
 */
export function checkFreeSpace(dir: string, bytes: number, label: string): SpaceCheck {
  const required = bytes + SPACE_MARGIN_BYTES;
  const free = freeBytesAt(dir);
  if (free === null) {
    return { ok: true, path: dir, freeBytes: 0, requiredBytes: required, message: null };
  }
  if (free >= required) {
    return { ok: true, path: dir, freeBytes: free, requiredBytes: required, message: null };
  }
  return {
    ok: false,
    path: dir,
    freeBytes: free,
    requiredBytes: required,
    message:
      `Not enough free space ${label}. This needs about ${gb(required)} on ${dir} ` +
      `but only ${gb(free)} is available. Free up space, or move your library to a ` +
      `drive with more room in Settings, Storage.`,
  };
}

/** True when `a` and `b` sit on the same volume, so bytes freed on one are
 *  bytes gained on the other. Assumes different on any stat failure, which is
 *  the conservative direction for a space check. */
export function onSameVolume(a: string, b: string): boolean {
  try {
    return fs.statSync(a).dev === fs.statSync(b).dev;
  } catch {
    return false;
  }
}
