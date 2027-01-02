/**
 * The one "copy a file into the library" primitive.
 *
 * `runImport`, both sub-frame sync paths, and `remoteArchive.downloadToArchive`
 * each grew their own copy of: containment guard → already-present skip (plus a
 * partial-file heal) → `<dest>.tmp` → size check → `rename` → thumbnail enqueue,
 * with the streamed-vs-buffered transport branch duplicated in every one. Every
 * behavioral fix had to be hand-ported 2-3x, and several ports never happened.
 *
 * This module owns the write. It deliberately does NOT touch `importStatus`,
 * `importNewFiles`, or the database — the caller owns all run-level bookkeeping
 * so the primitive stays reusable by the archive path too.
 */
import fs from 'fs';
import path from 'path';
import { smbCopyFileTo } from '../smb.js';
import type { TelescopeProfile } from '../telescopes.js';
import { debugLog } from '../debugLogger.js';
import { damageReason, type DamageReason } from '../imageIntegrity.js';

const FITS_RE = /\.f(?:it|its|ts)$/i;

/**
 * Copy one file's bytes straight to `destPath`.
 *
 * Every transport streams to disk: a `local` USB mount is already a filesystem, FTP streams its data
 * socket, smbclient (Linux, Docker) gets straight to a path, and on macOS and Windows the mounted
 * share or UNC path is copied with the operating system's file copy. None of them holds the file in
 * RAM, which matters for SeeStar video and master FITS (a real OOM risk) and for a whole-object Dwarf
 * sub-frame sync, and Node refuses to read a file over 2 GiB into a Buffer at all. `expectedSize`
 * sizes the smbclient timeout. Writes directly to `destPath`; the caller adds `.tmp`+rename when it
 * needs atomicity.
 */
export async function copyTransportFile(
  source: string,
  destPath: string,
  profile: TelescopeProfile,
  expectedSize?: number,
): Promise<number> {
  await smbCopyFileTo(source, destPath, profile, expectedSize);
  return (await fs.promises.stat(destPath)).size;
}

/**
 * Failures a second try can get past: the device stopped answering for a moment (an ASIAIR busy writing a frame, weak
 * Wi-Fi at night). A refused login, a missing share or file, or a full disk fails the same way every time, so it is not
 * retried.
 */
const TRANSIENT_TRANSPORT_RE =
  /NT_STATUS_(?:IO_TIMEOUT|CONNECTION_RESET|CONNECTION_DISCONNECTED|CONNECTION_ABORTED)|Connection timed out|\bETIMEDOUT\b|\bECONNRESET\b|\bEPIPE\b/i;

export function isTransientTransportError(err: unknown): boolean {
  return TRANSIENT_TRANSPORT_RE.test(err instanceof Error ? err.message : String(err));
}

/** Waits before each retry of one file. Two retries: a short hiccup clears in seconds, a device that is really gone does not. */
export const TRANSPORT_RETRY_DELAYS_MS: readonly number[] = [2_000, 8_000];

/** Files of one device that failed in a row even after their retries, by telescope id. */
const failedInARow = new Map<string, number>();
const GIVE_UP_AFTER_FILES = 3;

let sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

/** Tests replace the wait so they don't spend ten seconds per file. */
export function setTransportRetrySleepForTests(fn: ((ms: number) => Promise<void>) | null): void {
  sleep = fn ?? ((ms: number) => new Promise(resolve => setTimeout(resolve, ms)));
  failedInARow.clear();
}

/**
 * Copy one file over the transport, trying again after a transient failure. The run used to count such a file as
 * failed at once and leave it for the next scheduled import, so a night of short timeouts read as a stream of errors
 * for files that arrived later anyway (#179).
 */
async function copyTransportFileWithRetries(
  source: string,
  destPath: string,
  profile: TelescopeProfile,
  expectedSize?: number,
): Promise<number> {
  // A device that is really gone would cost every remaining file the full wait. After a few files in a row failed even
  // with their retries, the rest get one try each, until a file gets through again.
  const retries = (failedInARow.get(profile.id) ?? 0) >= GIVE_UP_AFTER_FILES ? 0 : TRANSPORT_RETRY_DELAYS_MS.length;
  for (let attempt = 0; ; attempt++) {
    try {
      const bytes = await copyTransportFile(source, destPath, profile, expectedSize);
      failedInARow.delete(profile.id);
      return bytes;
    } catch (err) {
      const delay = attempt < retries ? TRANSPORT_RETRY_DELAYS_MS[attempt] : undefined;
      if (delay === undefined || !isTransientTransportError(err)) {
        if (isTransientTransportError(err)) failedInARow.set(profile.id, (failedInARow.get(profile.id) ?? 0) + 1);
        throw err;
      }
      await fs.promises.rm(destPath, { force: true }).catch(() => { /* nothing to clear */ });
      debugLog('import:file', `Retrying ${source} in ${delay / 1000}s after: ${err instanceof Error ? err.message : String(err)}`);
      await sleep(delay);
    }
  }
}

export interface LibraryWriteCandidate {
  /** Remote path (passed to the transport) for `sourceKind: 'transport'`, or an
   *  absolute local path for `sourceKind: 'localCopy'` (the folder wizard). */
  source: string;
  /** Object-relative destination, posix-style: `<session>/<name>` when nested,
   *  or just `<name>` for a flat object. */
  destRel: string;
  /** Size the discovery step reported, if known. Drives the size-mismatch guard
   *  (transport only) and the partial-file heal. */
  expectedSize?: number;
  /** The byte count `libraryFiles` holds for this path, if a row exists. A local
   *  file whose size matches the row (and not the scope) was written by us, not
   *  left behind half-copied, so an edit made in Nebulis is not overwritten by
   *  the next sync. Omitted when there is no row: the old heal applies. */
  knownLocalBytes?: number;
  sourceKind: 'transport' | 'localCopy';
}

export interface LibraryWriteCtx {
  /** The transport to pull from. Only read for `sourceKind: 'transport'`; the
   *  folder wizard's `localCopy` never needs one. */
  profile?: TelescopeProfile;
  /** Absolute object directory. Created if it does not exist yet. */
  objectDir: string;
  /** FITS files that actually land are pushed here for thumbnail generation.
   *  Omit to skip per-file thumbnailing (the folder wizard and archive path). */
  thumbnailQueue?: { push: (localPath: string) => void };
  /** Overwrite a file that already looks complete. Only a user saying "download these again" sets
   *  this: the same-length check below cannot tell two 4K frames apart, so a wrong copy under the
   *  right name is otherwise indistinguishable from a finished one. The write still goes to
   *  `<dest>.tmp` and is renamed into place, so the existing copy survives a failed transfer. */
  force?: boolean;
}

export type LibraryWriteOutcome =
  | { status: 'new'; bytes: number; localPath: string }
  | { status: 'exists'; bytes: number; localPath: string }
  /** A FITS file or picture that is certainly broken: nothing was saved, so the next run tries it again. */
  | { status: 'damaged'; bytes: number; reason: DamageReason }
  | { status: 'error'; reason: string };

/**
 * Write one file into the library.
 *
 * - Refuses any destination that resolves outside `objectDir`.
 * - Skips a file already present at full size; re-copies one whose on-disk size
 *   doesn't match `expectedSize` (a prior run interrupted mid-write — the
 *   folder wizard's heal, now applied everywhere).
 * - Copies to `<dest>.tmp`, checks the size (transport sources only, matching
 *   the old telescope path), then renames.
 * - Keeps out a FITS file that is certainly broken (fitsIntegrity.ts), leaving any copy already there.
 * - Enqueues a landed FITS file for thumbnailing when a queue was given.
 */
export async function writeFileIntoLibrary(
  candidate: LibraryWriteCandidate,
  ctx: LibraryWriteCtx,
): Promise<LibraryWriteOutcome> {
  const objRoot = path.resolve(ctx.objectDir);
  const localPath = path.resolve(objRoot, candidate.destRel);
  if (localPath !== objRoot && !localPath.startsWith(objRoot + path.sep)) {
    return { status: 'error', reason: `Refusing to write outside object directory: ${candidate.destRel}` };
  }

  const tmpPath = `${localPath}.tmp`;
  try {
    if (fs.existsSync(localPath)) {
      let onDiskBytes = 0;
      try { onDiskBytes = fs.statSync(localPath).size; } catch { /* treat as truncated */ }
      const truncated = candidate.expectedSize != null
        && candidate.expectedSize > 0
        && onDiskBytes !== candidate.expectedSize
        // Unless the size is exactly what we recorded writing: a replacement (rotate/Edit)
        // updates the row, so a file that matches its row is not a half-copied file.
        && !(candidate.knownLocalBytes != null && onDiskBytes === candidate.knownLocalBytes);
      if (!truncated && !ctx.force) {
        return { status: 'exists', bytes: onDiskBytes || candidate.expectedSize || 0, localPath };
      }
      // else: fall through and overwrite the partial file (or the copy the caller asked to replace)
    }

    await fs.promises.mkdir(path.dirname(localPath), { recursive: true });

    let bytes: number;
    if (candidate.sourceKind === 'localCopy') {
      await fs.promises.copyFile(candidate.source, tmpPath);
      bytes = (await fs.promises.stat(tmpPath)).size;
    } else {
      if (!ctx.profile) throw new Error('writeFileIntoLibrary: a transport candidate needs ctx.profile');
      bytes = await copyTransportFileWithRetries(candidate.source, tmpPath, ctx.profile, candidate.expectedSize);
      if (candidate.expectedSize != null && bytes !== candidate.expectedSize) {
        throw new Error(`Size mismatch: expected ${candidate.expectedSize}, got ${bytes} bytes`);
      }
    }

    const damage = await damageReason(localPath, tmpPath);
    if (damage) {
      await fs.promises.rm(tmpPath, { force: true });
      return { status: 'damaged', bytes, reason: damage };
    }

    await fs.promises.rename(tmpPath, localPath);

    if (ctx.thumbnailQueue && FITS_RE.test(localPath)) {
      ctx.thumbnailQueue.push(localPath);
    }

    return { status: 'new', bytes, localPath };
  } catch (err) {
    try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
    return { status: 'error', reason: err instanceof Error ? err.message : String(err) };
  }
}
