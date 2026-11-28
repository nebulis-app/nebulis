/**
 * Library: replace one existing picture's pixels in place (the Mac viewer's Rotate and Edit).
 *
 * Every replacement first copies the bytes it is about to destroy into the image
 * version store (`imageVersions.ts`): the first push of a picture is its untouched
 * Original and is never evicted, later pushes are its prior edited states. The new
 * bytes are written beside the target and renamed over it, so a failure part way
 * leaves the old file intact — and a failure while copying into the store aborts the
 * whole edit, so no overwrite can ever run without its superseded state preserved.
 *
 * `original-backups`, the directory scheme this module used before the store, is
 * imported into it once at boot (`importLegacyOriginalBackups`); the constant stays
 * because the sweep reads that layout. The store's files live under
 * `{DATA_DIR}/image-versions/`, never next to the user's files, so linked folders are
 * never cluttered and directory walkers never list a version.
 */
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import db from '../db.js';
import { DATA_DIR } from '../paths.js';
import { resolveLibraryFile } from './fileResolver.js';
import { markGeometryEdited } from '../annotate/geometryEdits.js';
import {
  imageVersionById,
  imageVersionFile,
  originalVersionFile,
  ownerKeyForLibraryFile,
  pushImageVersion,
  pushUnlessAlreadyStored,
  sha256FileSync,
} from './imageVersions.js';

export const ORIGINAL_BACKUPS_DIR = path.join(DATA_DIR, 'original-backups');

/** The owner key of a library picture's version history. The relPath is the display slot's name. */
function ownerKey(relPath: string): string {
  return `file:${relPath}`;
}

/** The MIME of a picture the kind checks have already limited to JPEG or PNG. */
function mimeOfPicture(abs: string): string {
  return /\.png$/i.test(abs) ? 'image/png' : 'image/jpeg';
}

export class ReplaceFileError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = 'ReplaceFileError';
  }
}

type Kind = 'jpeg' | 'png';

function kindOfName(name: string): Kind | null {
  const ext = path.extname(name).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'jpeg';
  if (ext === '.png') return 'png';
  return null;
}

function kindOfBytes(head: Buffer): Kind | null {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpeg';
  if (head.length >= 4 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return 'png';
  return null;
}

/**
 * Copy `source` beside `target` and rename it over, so a crash or a full disk part way
 * leaves the target's old bytes intact. Shared by every write this module makes, and
 * by the processed-image restore (the two modules are the only writers of a picture
 * in place; a fix to one copy must reach the other, the reason `moveFileAcrossDevices`
 * exists).
 */
export function swapInPlace(target: string, source: string): void {
  const tmp = path.join(path.dirname(target), `.${path.basename(target)}.nebulis-${randomUUID()}.tmp`);
  try {
    fs.copyFileSync(source, tmp);
    fs.renameSync(tmp, target);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* nothing staged */ }
    throw err;
  }
}

/** The kept first original of `relPath`, or null when the picture was never replaced. */
export function originalBackupFile(relPath: string): string | null {
  const owner = ownerKeyForLibraryFile(relPath);
  if (!owner) return null;
  return originalVersionFile(owner)?.abs ?? null;
}

/**
 * Put the kept original back over the picture. The history stays: the edit the
 * restore displaced is pushed first (unless its bytes already exist as a version), so
 * a person can change their mind and restore the edited state back. Restoring over
 * bytes that are already the original's is a no-op, not a new version — the Mac's
 * revert button stays visible once history exists, and repeated clicks must not
 * stack duplicates.
 */
export function restoreOriginalBackup(relPath: string, opts: { confirmLinked: boolean }): { bytes: number } {
  const resolved = resolveLibraryFile(relPath);
  if (!resolved) throw new ReplaceFileError(404, 'FILE_NOT_FOUND', 'That file is not in the library');
  if (resolved.sourceId !== null && !opts.confirmLinked) {
    throw new ReplaceFileError(409, 'LINKED_REPLACE_UNCONFIRMED', 'This file is in a linked folder. Confirm that Nebulis may rewrite it.');
  }
  const owner = ownerKey(relPath);
  const original = originalVersionFile(owner);
  if (!original) throw new ReplaceFileError(404, 'NO_ORIGINAL', 'There is no saved original for this picture');
  let live: fs.Stats;
  try { live = fs.statSync(resolved.abs); } catch { throw new ReplaceFileError(404, 'FILE_NOT_FOUND', 'That file is no longer on disk'); }
  if (!live.isFile()) throw new ReplaceFileError(404, 'FILE_NOT_FOUND', 'That is not a file');
  if (sha256FileSync(resolved.abs) === sha256FileSync(original.abs)) return { bytes: live.size };

  // The displaced current state joins the history unless the store already holds these bytes.
  // `keep` pins the row being restored: at the cap, the eviction would otherwise delete the
  // oldest non-original row to make room — and the oldest is often the one being restored,
  // which would destroy the bytes this restore is about to read.
  pushUnlessAlreadyStored(owner, resolved.abs, mimeOfPicture(resolved.abs), { keep: original.id });
  swapInPlace(resolved.abs, original.abs);
  const after = fs.statSync(resolved.abs);
  updateRow.run(after.size, Math.floor(after.mtimeMs), relPath);
  // The original's frame is the captured one again. The old geometry mark went stale on
  // the new mtime all by itself (it is keyed to the mtime it was made at), so the FITS
  // header describes the picture to annotations again with nothing to clear.
  return { bytes: after.size };
}

/**
 * Restore any prior version of a library picture over it, through the same guards and
 * the same atomic write a replace uses. The displaced current state is pushed first,
 * so the restore is reversible. A non-original version has the frame it was edited to,
 * so it is marked geometry-edited: the FITS twin's header no longer describes it.
 */
export function restoreLibraryFileVersion(
  versionId: string,
  opts: { confirmLinked: boolean },
): { restored: boolean; bytes: number } {
  const version = imageVersionById(versionId);
  if (!version || !version.ownerKey.startsWith('file:')) {
    throw new ReplaceFileError(404, 'NOT_FOUND', 'No such version of a library picture');
  }
  const relPath = version.ownerKey.slice('file:'.length);
  const resolved = resolveLibraryFile(relPath);
  if (!resolved) throw new ReplaceFileError(404, 'FILE_NOT_FOUND', 'That file is not in the library');
  if (resolved.sourceId !== null && !opts.confirmLinked) {
    throw new ReplaceFileError(409, 'LINKED_REPLACE_UNCONFIRMED', 'This file is in a linked folder. Confirm that Nebulis may rewrite it.');
  }
  const file = imageVersionFile(versionId);
  if (!file) throw new ReplaceFileError(404, 'NOT_FOUND', 'That version is no longer stored');
  let live: fs.Stats;
  try { live = fs.statSync(resolved.abs); } catch { throw new ReplaceFileError(404, 'FILE_NOT_FOUND', 'That file is no longer on disk'); }
  if (!live.isFile()) throw new ReplaceFileError(404, 'FILE_NOT_FOUND', 'That is not a file');
  if (sha256FileSync(resolved.abs) === sha256FileSync(file.abs)) return { restored: false, bytes: live.size };

  // `keep` pins the row being restored: at the cap the eviction would otherwise be free to
  // delete it — the oldest non-original row is frequently the restore target — leaving the
  // restore to fail on the very bytes the person just asked for.
  pushUnlessAlreadyStored(version.ownerKey, resolved.abs, mimeOfPicture(resolved.abs), { keep: versionId });
  swapInPlace(resolved.abs, file.abs);
  const after = fs.statSync(resolved.abs);
  updateRow.run(after.size, Math.floor(after.mtimeMs), relPath);
  if (version.isOriginal !== 1) markGeometryEdited(relPath);
  return { restored: true, bytes: after.size };
}

const updateRow = db.prepare('UPDATE libraryFiles SET bytes = ?, mtimeMs = ? WHERE relPath = ?');

export interface ReplaceResult { backedUp: boolean; bytes: number }

/** Swap the file at `relPath` for the staged upload at `stagedPath`. The caller deletes the staged file. */
export function replaceLibraryFile(relPath: string, stagedPath: string, opts: { confirmLinked: boolean }): ReplaceResult {
  const resolved = resolveLibraryFile(relPath);
  if (!resolved) throw new ReplaceFileError(404, 'FILE_NOT_FOUND', 'That file is not in the library');
  if (resolved.sourceId !== null && !opts.confirmLinked) {
    throw new ReplaceFileError(409, 'LINKED_REPLACE_UNCONFIRMED', 'This file is in a linked folder. Confirm that Nebulis may rewrite it.');
  }
  const target = resolved.abs;
  let stat: fs.Stats;
  try { stat = fs.statSync(target); } catch { throw new ReplaceFileError(404, 'FILE_NOT_FOUND', 'That file is no longer on disk'); }
  if (!stat.isFile()) throw new ReplaceFileError(404, 'FILE_NOT_FOUND', 'That is not a file');

  const targetKind = kindOfName(target);
  if (!targetKind) throw new ReplaceFileError(415, 'UNSUPPORTED_FORMAT', 'Only JPEG and PNG pictures can be rewritten');
  const head = Buffer.alloc(8);
  const fd = fs.openSync(stagedPath, 'r');
  try { fs.readSync(fd, head, 0, 8, 0); } finally { fs.closeSync(fd); }
  if (kindOfBytes(head) !== targetKind) {
    throw new ReplaceFileError(415, 'FORMAT_MISMATCH', `The new picture must be a ${targetKind.toUpperCase()} like the original`);
  }

  // Keep what this write destroys before destroying it. A throw here aborts the edit
  // with the target untouched, so an overwrite can never lose the prior state.
  const pushed = pushImageVersion(ownerKey(relPath), target, mimeOfPicture(target));

  swapInPlace(target, stagedPath);
  const after = fs.statSync(target);
  updateRow.run(after.size, Math.floor(after.mtimeMs), relPath);
  // `backedUp` kept its shape from the original-backups era: true only when this
  // replace created the picture's Original entry.
  return { backedUp: pushed.isOriginal, bytes: after.size };
}

/**
 * Import the `original-backups` directory scheme into the version store, once, at
 * boot. Each `<sha1(relPath)[:16]>/` folder holds the untouched original this module
 * stashed before its first-ever replacement, plus a `source.txt` naming the relPath.
 * The bytes become that picture's Original version; the folder goes away. Safe to run
 * on every boot: a folder whose owner already has an Original is simply dropped, so a
 * crash between the copy and the cleanup retries cleanly next boot.
 */
export function importLegacyOriginalBackups(): { imported: number } {
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(ORIGINAL_BACKUPS_DIR, { withFileTypes: true }); } catch { return { imported: 0 }; }
  let imported = 0;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(ORIGINAL_BACKUPS_DIR, entry.name);
    try {
      const relPath = fs.readFileSync(path.join(dir, 'source.txt'), 'utf8').trim();
      const owner = relPath ? ownerKeyForLibraryFile(relPath) : null;
      // The picture's own file need not exist (it may since have been deleted): the
      // history is keyed to the slot, not to a file that is on disk right now. But a
      // relPath the resolver refuses — a linked source that is currently unlinked or
      // disabled — is a *maybe*: its backup is the only untouched copy of a file
      // Nebulis never owned. Leave the folder for the next boot rather than dropping
      // the one pristine copy on a "cannot resolve right now".
      if (!owner) continue;
      const names = fs.readdirSync(dir).filter(n => n !== 'source.txt');
      if (names.length === 1 && fs.statSync(path.join(dir, names[0])).isFile()) {
        if (!originalVersionFile(owner)) {
          pushImageVersion(owner, path.join(dir, names[0]), mimeOfPicture(names[0]));
          imported++;
        }
      }
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (err) {
      // One unreadable folder never blocks the rest or the boot; it is retried next time.
      console.warn(`[library] could not import an original backup folder: ${err instanceof Error ? err.message : err}`);
    }
  }
  return { imported };
}
