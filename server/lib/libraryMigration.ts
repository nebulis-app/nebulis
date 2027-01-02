/**
 * Moves the library (imported images, FITS, sub-frames) to a new directory,
 * usually on a USB or external drive.
 *
 * Safety rules, in order:
 *   1. Validate the target (writable, distinct from source, not nested, enough
 *      free space, not already holding a different Nebulis library).
 *   2. Hold the shared library lock from start to finish, so no import, scan or
 *      archive run overlaps the move, and refuse other writes during the copy
 *      (isLibraryMigrating).
 *   3. Copy every file old → new. The source is NEVER modified or deleted.
 *      Anything that cannot be read or copied stops the move.
 *   4. Verify the copy (file count + total bytes match).
 *   5. Only then write the marker at the new location and flip the configured
 *      path. If any step before this fails, the old location stays live.
 *
 * The old copy is left in place. The caller tells the user to verify the new
 * location and remove the old copy themselves; this module never deletes it.
 */
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { log } from './logger.js';
import { reconcileAdoptedLibrary, type AdoptReconcileResult } from './library/adoptReconcile.js';
import {
  getLibraryDir,
  getDefaultLibraryDir,
  getLibraryId,
  setLibraryPath,
  setNetworkLibraryConfig,
  writeMarker,
  isRetiredCopy,
  retireLibraryCopy,
  readMarker,
  isDefaultLocation,
  isNetworkLocation,
  isLibraryAvailable,
  isLibraryPinned,
  MARKER_FILENAME,
} from './libraryPath.js';
import { setLibraryMigrating } from './libraryMaintenance.js';
import { acquireLibraryLock, libraryBusyMessage } from './libraryBusy.js';
import { RETIRED_MARKER_FILENAME } from './libraryLocator.js';
import {
  type NetworkLibraryConfig,
  resolveNetworkLibraryPath,
  ensureNetworkLibraryConnected,
  isNetworkLibraryMounted,
} from './libraryNetwork.js';
import { LIBRARY_TRASH_DIR } from './library/libraryTrash.js';

export type MigrationPhase =
  | 'idle'
  | 'validating'
  | 'copying'
  | 'verifying'
  | 'finalizing'
  | 'complete'
  | 'error';

export interface MigrationStatus {
  phase: MigrationPhase;
  fromPath: string | null;
  toPath: string | null;
  bytesTotal: number;
  bytesCopied: number;
  filesTotal: number;
  filesCopied: number;
  error: string | null;
  startedAt: number | null;
  completedAt: number | null;
  /** After success: the old location the user should verify, then delete. */
  previousPath: string | null;
  /** Where an older copy that was already in the chosen folder was renamed to, or null. */
  setAsidePath: string | null;
  /** After adopting an existing library: what was registered and cleaned up. */
  adopted: AdoptReconcileResult | null;
}

const status: MigrationStatus = {
  phase: 'idle',
  fromPath: null,
  toPath: null,
  bytesTotal: 0,
  bytesCopied: 0,
  filesTotal: 0,
  filesCopied: 0,
  error: null,
  startedAt: null,
  completedAt: null,
  previousPath: null,
  setAsidePath: null,
  adopted: null,
};

export function getMigrationStatus(): MigrationStatus {
  return { ...status };
}

function isActivePhase(p: MigrationPhase): boolean {
  return p === 'validating' || p === 'copying' || p === 'verifying' || p === 'finalizing';
}

class MigrationError extends Error {}

/** Bytes available to an unprivileged process on the volume holding `dir`. */
function freeBytesAt(dir: string): number | null {
  try {
    const s = fs.statfsSync(dir);
    return Number(s.bsize) * Number(s.bavail);
  } catch {
    return null;
  }
}

interface TreeStats {
  bytes: number;
  files: number;
}

/**
 * Entries excluded from both the copy and the verification.
 *
 *  - The marker file is regenerated at the destination, not copied.
 *  - macOS writes AppleDouble `._name` sidecars (and `.DS_Store`) onto volumes
 *    that don't support native extended attributes (exFAT/FAT/SMB external
 *    drives). The kernel creates them transparently as we copy, one per file and
 *    per directory, ~4 KB each. They are not part of the library; counting them
 *    made the destination look larger than the source and failed verification.
 *
 * Skipping them on both sides keeps the source and destination counts
 * reconcilable regardless of the destination filesystem.
 */
function isIgnoredName(name: string): boolean {
  return name === MARKER_FILENAME || name === RETIRED_MARKER_FILENAME || name === '.DS_Store' || name === LIBRARY_TRASH_DIR || name.startsWith('._');
}

/**
 * What a folder holds, for the measure and the copy. The library folder itself may not exist yet (moving it before the
 * first import), which counts as empty. Anything else that cannot be listed stops the move: skipped on both sides, it
 * passed the check at the end, and the old copy was then offered for deletion with those pictures still only in it.
 */
async function listForMove(dir: string, isRoot: boolean): Promise<fs.Dirent[]> {
  try {
    return (await fsp.readdir(dir, { withFileTypes: true })).filter(e => !isIgnoredName(e.name));
  } catch (err) {
    const code = err instanceof Error && 'code' in err ? err.code : undefined;
    if (isRoot && code === 'ENOENT') return [];
    throw new MigrationError(`Nebulis cannot read the folder ${dir}, so its files would be left behind. Nothing was moved. Fix its permissions and try again.`);
  }
}

/** A link points outside the library, so copying the library would not bring what it leads to. */
function linkError(full: string): MigrationError {
  return new MigrationError(`${full} is a link to another place, so its files would be left behind. Nothing was moved. Replace it with the real files, or remove it, and try again.`);
}

/** Recursively total the bytes and file count under a directory, skipping
 *  ignored entries (marker + OS sidecars). */
async function measureTree(dir: string, isRoot = true): Promise<TreeStats> {
  let bytes = 0;
  let files = 0;
  const entries = await listForMove(dir, isRoot);
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = await measureTree(full, false);
      bytes += sub.bytes;
      files += sub.files;
    } else if (entry.isFile()) {
      bytes += (await fsp.stat(full)).size;
      files += 1;
    } else if (entry.isSymbolicLink()) {
      throw linkError(full);
    }
  }
  return { bytes, files };
}

/** Copy a directory tree, updating progress counters as it goes. Ignored
 *  entries (marker + OS sidecars) are skipped; a fresh marker is written at
 *  finalize. */
async function copyTree(src: string, dest: string, isRoot = true): Promise<void> {
  await fsp.mkdir(dest, { recursive: true });
  const entries = await listForMove(src, isRoot);
  for (const entry of entries) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      await copyTree(from, to, false);
    } else if (entry.isFile()) {
      await fsp.copyFile(from, to);
      try {
        status.bytesCopied += (await fsp.stat(to)).size;
      } catch {
        /* progress only */
      }
      status.filesCopied += 1;
    }
  }
}

/** True when `child` is the same as or nested inside `parent`. */
function isSameOrInside(child: string, parent: string): boolean {
  const c = path.resolve(child);
  const p = path.resolve(parent);
  return c === p || c.startsWith(p + path.sep);
}

/**
 * Rename an old copy of this library out of the way. Copying into it would mix the two, and everything deleted since
 * the library left would come back. Nothing is removed: the copy stays beside the folder under a dated name.
 */
async function setAsideOldCopy(target: string): Promise<string | null> {
  if (!isRetiredCopy(target)) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const aside = `${path.resolve(target)} (old copy ${stamp})`;
  try {
    await fsp.rename(target, aside);
  } catch {
    throw new MigrationError(`${target} holds an old copy of this library that could not be renamed. Empty it or pick another folder.`);
  }
  log.info({ from: target, to: aside }, 'set an old library copy aside');
  return aside;
}

async function validate(source: string, target: string): Promise<void> {
  if (!path.isAbsolute(target)) {
    throw new MigrationError('Choose an absolute path for the new location.');
  }
  const resolvedTarget = path.resolve(target);
  const resolvedSource = path.resolve(source);

  if (resolvedTarget === resolvedSource) {
    throw new MigrationError('The new location is the same as the current one.');
  }
  if (isSameOrInside(resolvedSource, resolvedTarget)) {
    // The current library sits inside the chosen folder. When that folder is itself a library (the usual cause is an
    // empty library created inside the real one), moving can never work, but using it as it is can.
    const holdsLibrary = fs.existsSync(resolvedTarget) && readMarker(resolvedTarget) !== null;
    throw new MigrationError(holdsLibrary
      ? 'That folder is already a Nebulis library and the current library is inside it. Tick "Use an existing library" to use it as it is.'
      : 'The new location cannot be inside the current library, or contain it.');
  }
  if (isSameOrInside(resolvedTarget, resolvedSource)) {
    throw new MigrationError('The new location cannot be inside the current library, or contain it.');
  }
  // A library inside another library is how a second, empty one gets made by accident.
  const enclosing = path.dirname(resolvedTarget);
  if (fs.existsSync(enclosing) && readMarker(enclosing) !== null) {
    throw new MigrationError(`${enclosing} is already a Nebulis library. Choose a folder outside it, or tick "Use an existing library" to use that one.`);
  }

  // The parent must already exist. We never create a mount point: on macOS,
  // making /Volumes/X for an unmounted drive would write to the boot disk.
  const parent = path.dirname(resolvedTarget);
  if (!fs.existsSync(parent)) {
    throw new MigrationError(`The drive or folder for ${resolvedTarget} is not available. Connect it and try again.`);
  }

  // Target may be absent, empty, or already hold OUR library (a resumed move).
  // A folder with a different Nebulis marker, or any other files, is refused so
  // we never merge two libraries or overwrite unrelated data.
  if (fs.existsSync(resolvedTarget)) {
    const marker = readMarker(resolvedTarget);
    if (marker && marker.libraryId !== getLibraryId()) {
      throw new MigrationError('That folder already holds a different Nebulis library. Pick an empty folder.');
    }
    // Our own old copy is set aside before the files are copied, so it neither blocks the move nor mixes with it.
    if (!marker && !isRetiredCopy(resolvedTarget)) {
      const existing = (await fsp.readdir(resolvedTarget)).filter(n => !isIgnoredName(n));
      if (existing.length > 0) {
        throw new MigrationError('That folder is not empty. Pick an empty folder or a new one.');
      }
    }
  }

  const sourceSize = (await measureTree(resolvedSource)).bytes;
  const free = freeBytesAt(parent);
  if (free !== null && free < sourceSize) {
    const gb = (n: number) => (n / 1024 ** 3).toFixed(2);
    throw new MigrationError(
      `Not enough free space. The library needs ${gb(sourceSize)} GB but only ${gb(free)} GB is free.`,
    );
  }
}

/**
 * Adoption points the library at a folder that already holds one (a backup, or
 * the library left behind after the database was rebuilt) without copying.
 * Unlike a move it accepts any marker, since a backup of a deleted install
 * carries that install's old id, and it requires files so an empty or wrong
 * folder is not mistaken for the library.
 */
async function validateAdopt(source: string, target: string): Promise<void> {
  if (!path.isAbsolute(target)) {
    throw new MigrationError('Choose an absolute path for the existing library.');
  }
  const resolvedTarget = path.resolve(target);
  if (resolvedTarget === path.resolve(source)) {
    throw new MigrationError('That folder is already the current library.');
  }
  let entries: string[];
  try {
    entries = (await fsp.readdir(resolvedTarget)).filter(n => !isIgnoredName(n));
  } catch {
    throw new MigrationError(`The folder ${resolvedTarget} is not available. Connect it and try again.`);
  }
  if (entries.length === 0) {
    throw new MigrationError('That folder is empty. Pick the folder that holds your existing library.');
  }
}

async function adoptExisting(source: string, target: string, networkConfig?: NetworkLibraryConfig): Promise<void> {
  status.phase = 'finalizing';
  // A folder with no marker of ours was never created by Nebulis. Remember that in the marker, so a database reset
  // leaves it alone instead of deleting whatever the user pointed us at.
  const existing = readMarker(target);
  writeMarker(target, getLibraryId(), { adoptedUnverified: existing ? existing.adoptedUnverified === true : true });
  if (networkConfig) {
    setNetworkLibraryConfig(networkConfig);
  } else {
    const isDefaultTarget = path.resolve(target) === path.resolve(getDefaultLibraryDir());
    await setLibraryPath(isDefaultTarget ? '' : target);
  }
  // Nothing was copied, so there is no old copy for the user to clean up.
  status.previousPath = null;
  // The rows were written for the previous location, so bring them in line.
  // The location is already switched, so a failure here must not read as a failed move.
  try {
    status.adopted = await reconcileAdoptedLibrary({ lockHeld: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.warn({ err: message }, 'adopted library could not be reconciled');
    status.adopted = { registeredObjects: 0, retiredObjects: 0, staleRecordsRemoved: 0, skipped: message };
  }
  status.completedAt = Date.now();
  status.phase = 'complete';
  log.info({ from: source, to: target }, 'existing library adopted');
}

async function run(
  source: string,
  target: string,
  networkConfig?: NetworkLibraryConfig,
  adopt = false,
): Promise<void> {
  try {
    status.phase = 'validating';

    // macOS has a single fixed mount point, so connecting a target share would
    // unmount the source share and make the source resolve as empty — a silent
    // zero-file "success" that orphans every database row. Block network→network
    // there; the user can move to a local folder first, then to the new share.
    if (networkConfig && process.platform === 'darwin' && isNetworkLocation()) {
      throw new MigrationError(
        'Moving directly from one network share to another is not supported on macOS. Move the library to a local folder first, then to the new share.',
      );
    }

    // Refuse to migrate away from a relocated source that isn't connected right
    // now: copyTree treats a missing/empty source as empty, which would silently
    // create an empty library at the target and orphan every database row. The
    // default location always exists, so only relocated sources need the guard.
    if (!adopt && !isDefaultLocation() && !(await isLibraryAvailable())) {
      throw new MigrationError('The current library location is not connected. Reconnect it before moving the library.');
    }

    if (networkConfig) {
      // Connect (or fail fast) before validate() touches the filesystem, so
      // validate/copyTree/measureTree all operate on an already-live path
      // exactly as they do for a local/USB target — no changes needed there.
      // A connect that doesn't actually bring the share up must abort here:
      // otherwise, with an empty subpath, the target resolves to the bare
      // (unmounted) mount point and we would copy the whole library onto the
      // local boot disk and then flip the config to point at it.
      const reachable = await ensureNetworkLibraryConnected(networkConfig);
      if (!reachable || !(await isNetworkLibraryMounted())) {
        throw new MigrationError(
          'Could not connect to the network share. Check that it is online and the address, share name, and credentials are correct, then try again.',
        );
      }
      target = resolveNetworkLibraryPath(networkConfig);
      status.toPath = target;
    }
    if (adopt) {
      await validateAdopt(source, target);
      await adoptExisting(source, target, networkConfig);
      return;
    }
    await validate(source, target);
    status.setAsidePath = await setAsideOldCopy(target);

    const measured = await measureTree(source);
    status.bytesTotal = measured.bytes;
    status.filesTotal = measured.files;
    status.bytesCopied = 0;
    status.filesCopied = 0;

    setLibraryMigrating(true);

    status.phase = 'copying';
    await copyTree(source, target);

    status.phase = 'verifying';
    const copied = await measureTree(target);
    if (copied.files !== measured.files || copied.bytes !== measured.bytes) {
      throw new MigrationError(
        `Verification failed: copied ${copied.files} files (${copied.bytes} bytes), expected ${measured.files} (${measured.bytes}). The original library was not changed.`,
      );
    }

    status.phase = 'finalizing';
    writeMarker(target, getLibraryId());
    if (networkConfig) {
      setNetworkLibraryConfig(networkConfig);
    } else {
      // An empty configured path means "default location"; store '' when the
      // target IS the default so resolution stays clean.
      const isDefaultTarget = path.resolve(target) === path.resolve(getDefaultLibraryDir());
      await setLibraryPath(isDefaultTarget ? '' : target);
    }

    // The old copy stays, with its marker. Say it was moved, so nothing searching by library ID mistakes it for ours.
    retireLibraryCopy(source, target);
    status.previousPath = source;
    status.completedAt = Date.now();
    status.phase = 'complete';
    log.info({ from: source, to: target, files: copied.files, bytes: copied.bytes }, 'library migration complete');
  } catch (err) {
    status.error = err instanceof Error ? err.message : 'Migration failed.';
    status.phase = 'error';
    log.error({ from: source, to: target, err: status.error }, 'library migration failed');
    // Old location stays live (path was never flipped). Partial copy at the
    // target is harmless and can be removed or overwritten on retry.
  } finally {
    setLibraryMigrating(false);
  }
}

/**
 * Begin a migration to `target` (or, when `networkConfig` is given, to that
 * network share — `target` is then ignored and the real destination is
 * resolved once the share connects, inside run()). Returns immediately; poll
 * getMigrationStatus() for progress. Single-flight: throws if a migration is
 * already running.
 */
export function startMigration(
  target: string,
  networkConfig?: NetworkLibraryConfig,
  options: { adopt?: boolean } = {},
): MigrationStatus {
  if (isActivePhase(status.phase)) {
    throw new MigrationError('A migration is already in progress.');
  }
  if (isLibraryPinned()) {
    throw new MigrationError(
      'The library location is set by the LIBRARY_DIR environment variable. Change that to move the library.',
    );
  }
  const release = acquireLibraryLock('relocate');
  if (release === null) throw new MigrationError(libraryBusyMessage());
  const source = getLibraryDir();

  // Reset status for the new run. The network target isn't known yet (it
  // depends on connecting first) — run() fills in status.toPath once resolved.
  status.phase = 'validating';
  status.fromPath = source;
  status.toPath = networkConfig ? null : path.resolve(target);
  status.bytesTotal = 0;
  status.bytesCopied = 0;
  status.filesTotal = 0;
  status.filesCopied = 0;
  status.error = null;
  status.startedAt = Date.now();
  status.completedAt = null;
  status.previousPath = null;
  status.adopted = null;
  status.setAsidePath = null;

  // Fire and forget; progress is observed via getMigrationStatus().
  void run(source, networkConfig ? '' : path.resolve(target), networkConfig, options.adopt === true).finally(release);
  return getMigrationStatus();
}
