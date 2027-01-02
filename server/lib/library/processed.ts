/**
 * Library — processed-image domain.
 *
 * User-uploaded post-processing results stored under `<objectFolder>/processed/`
 * with a row per file in `sessionProcessedImages`.
 */
import fs from 'fs';
import path from 'path';
import { ILLEGAL_FS_CHARS } from './importNaming.js';
import { isErrnoException } from '../errors.js';
import { isLibraryAvailable } from '../libraryPath.js';
import { moveFileAcrossDevices } from './moveFile.js';
import { ReplaceFileError, swapInPlace } from './replaceFile.js';
import {
  hasImageVersions,
  imageVersionById,
  imageVersionFile,
  pushImageVersion,
  pushUnlessAlreadyStored,
  rekeyImageVersions,
  sha256FileSync,
} from './imageVersions.js';
import { FITS_THUMBNAIL_PIPELINE_VERSION } from '../fitsThumbnail.js';
import { isDwarfThumbnailPreviewName } from './dwarfRestack.js';
import {
  stmts,
  getFolderName,
  resolveContainedObjectDir as resolveContainedObjectDirShared,
  LIBRARY_API_BASE,
  syncProcessingStatus,
  forgetProcessedImage,
  type ProcessedImageRow,
  type ProcessedImageSource,
} from './objects.js';
import { getRunDates } from './processingRuns.js';
import { recordLibraryFile } from './libraryFiles.js';
import { moveImageFavorites } from './favorites.js';

// Single source of truth for every processed-image format: which extensions
// are accepted, whether each can be rendered in an <img> tag, and the MIME
// type to record for it. RENDERABLE_PROCESSED / STORED_PROCESSED / the upload
// fileFilter / the browser-download MIME lookup in server/routes/library.ts
// all derive from this instead of re-listing extensions by hand.
//
// Renderable formats get a thumbnail in the processed-images grid and are the
// only ones eligible to become a session's auto-picked primary image (see
// getLocalSessions / getLocalObservations in observations.ts) — an XISF or
// 32-bit FITS can't be handed to an <img> tag.
//
// Stored-only formats are the output of a real processing workflow. A
// PixInsight or Siril user's deliverable is an XISF or a 32-bit FITS, and
// refusing those meant Nebulis could not hold the finished work it exists to
// organize. The grid shows them as a file card with a download button.
// `.fits` is deliberately included even though telescope FITS arrives via
// import: a calibrated or integrated stack coming *back* from an external tool
// is a processed image, and there was previously no way to store one. MIME
// types are real IANA types where one exists, so a browser download names and
// handles the file correctly; falling back to image/jpeg would tell the
// client an XISF is a renderable JPEG, so callers must use the shared
// 'application/octet-stream' fallback in processedImageMimeType, never guess.
const PROCESSED_FORMATS: Record<string, { mime: string; renderable: boolean }> = {
  jpg:  { mime: 'image/jpeg', renderable: true },
  jpeg: { mime: 'image/jpeg', renderable: true },
  png:  { mime: 'image/png', renderable: true },
  tif:  { mime: 'image/tiff', renderable: true },
  tiff: { mime: 'image/tiff', renderable: true },
  fit:  { mime: 'application/fits', renderable: false },
  fits: { mime: 'application/fits', renderable: false },
  fts:  { mime: 'application/fits', renderable: false },
  xisf: { mime: 'application/x-xisf', renderable: false },
  psd:  { mime: 'image/vnd.adobe.photoshop', renderable: false },
  xcf:  { mime: 'image/x-xcf', renderable: false },
  dng:  { mime: 'image/x-adobe-dng', renderable: false },
  cr2:  { mime: 'image/x-canon-cr2', renderable: false },
  cr3:  { mime: 'image/x-canon-cr3', renderable: false },
  nef:  { mime: 'image/x-nikon-nef', renderable: false },
  arw:  { mime: 'image/x-sony-arw', renderable: false },
};

const extensionsWhere = (renderable: boolean) =>
  Object.keys(PROCESSED_FORMATS).filter(ext => PROCESSED_FORMATS[ext].renderable === renderable);

const RENDERABLE_PROCESSED = new RegExp(`\\.(${extensionsWhere(true).join('|')})$`, 'i');
const STORED_PROCESSED = new RegExp(`\\.(${extensionsWhere(false).join('|')})$`, 'i');

// The subset of STORED_PROCESSED that /fits-thumbnail can actually render.
// Mirrors that route's own check in server/routes/library.ts.
const FITS_PROCESSED = /\.f(?:it|its|ts)$/i;

export function isRenderableProcessedName(name: string): boolean {
  return RENDERABLE_PROCESSED.test(name);
}

export function isStoredOnlyProcessedName(name: string): boolean {
  return STORED_PROCESSED.test(name);
}

/** MIME type for a processed-image upload's filename, keyed off its
 *  extension. Falls back to 'application/octet-stream' for anything outside
 *  PROCESSED_FORMATS (isRenderableProcessedName/isStoredOnlyProcessedName
 *  should already have gated the upload, so this is a last-resort default,
 *  never a signal that the file is safe to render). */
export function processedImageMimeType(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  return PROCESSED_FORMATS[ext]?.mime || 'application/octet-stream';
}

export function isFitsProcessedName(name: string): boolean {
  return FITS_PROCESSED.test(name);
}

/** Server-rendered JPEG thumbnail URL for a stored-only processed image, or
 *  null when the format has no renderer (XISF, PSD, RAW, ...). Same
 *  generate-if-missing route and cache-busting version query the ordinary
 *  FITS subframe grid uses (observations.ts) — a RESTACKED .fits file gets
 *  the identical treatment instead of falling back to a bare file-card icon. */
function thumbUrlFor(filename: string, libPath: string): string | null {
  if (!isFitsProcessedName(filename)) return null;
  return `${LIBRARY_API_BASE}/fits-thumbnail?v=${FITS_THUMBNAIL_PIPELINE_VERSION}&path=${encodeURIComponent(libPath)}`;
}

/** Bounded 2048 px JPEG for the full-screen viewer. A processing deliverable is
 *  routinely the largest file in the library (a 100-200 MB linear TIFF, a
 *  50 MB PNG), so opening one must never fetch or decode the original.
 *  `url` stays the path to the true file for Download. Null for a stored-only
 *  format with no renderer (XISF, PSD, RAW). */
function previewUrlFor(filename: string, libPath: string, uploadedAt: string): string | null {
  if (isFitsProcessedName(filename)) {
    return `${LIBRARY_API_BASE}/fits-thumbnail?v=${FITS_THUMBNAIL_PIPELINE_VERSION}&size=preview&path=${encodeURIComponent(libPath)}`;
  }
  if (isRenderableProcessedName(filename)) return processedResizeUrl(libPath, uploadedAt, 2048);
  return null;
}

/** A grid-sized picture of a processed image, or null when its format has no
 *  renderer. For lists outside this module (the Retrospective page). */
export function processedGridUrl(folderName: string, filename: string, uploadedAt: string): string | null {
  const libPath = `${folderName}/processed/${filename}`;
  if (isRenderableProcessedName(filename)) return processedResizeUrl(libPath, uploadedAt);
  return thumbUrlFor(filename, libPath);
}

/** The full-width version of the same, or null when the format has no renderer. */
export function processedViewUrl(folderName: string, filename: string, uploadedAt: string): string | null {
  return previewUrlFor(filename, `${folderName}/processed/${filename}`, uploadedAt);
}

/** The `?v=` stamp of a processed image: its `uploadedAt`, which every in-place save and restore moves. */
export function processedVersionStamp(uploadedAt: string | null): number {
  return (uploadedAt && Date.parse(uploadedAt)) || 0;
}

/**
 * The resize route's URL for a renderable processed image, stamped with its `uploadedAt`. The route lets a browser
 * keep a response for a day, and the image editor saves over the file under the same path, so an unstamped URL
 * keeps showing the old pixels everywhere except the editor (whose own preview route is never cached).
 * Omit `size` for the grid tier the route renders by default.
 */
export function processedResizeUrl(libPath: string, uploadedAt: string | null, size?: number): string {
  const dims = size ? `w=${size}&h=${size}&` : '';
  return `${LIBRARY_API_BASE}/file/thumbnail?${dims}path=${encodeURIComponent(libPath)}&v=${processedVersionStamp(uploadedAt)}`;
}

/** Resolve `<LIBRARY_DIR>/<folder for objectId>[/...extra]`, refusing to
 *  return a path outside LIBRARY_DIR. getFolderName falls back to the raw
 *  objectId on a DB miss, so a crafted objectId with traversal tokens would
 *  otherwise escape the library root for every function in this module that
 *  reads, writes, or deletes a processed image.
 *
 *  Delegates to the shared helper rather than repeating the `path.resolve` +
 *  prefix test: the local copy allowed the library root itself (`.`) through,
 *  and the shared version is the one place that rule now lives. */
function resolveContainedObjectDir(objectId: string, ...extra: string[]): string {
  const dir = resolveContainedObjectDirShared(objectId, ...extra);
  if (!dir) {
    throw new Error(`Object id "${objectId}" resolves outside the library`);
  }
  return dir;
}

/**
 * Pick an on-disk name for an uploaded processed image that keeps the user's
 * original filename intact (so it matches whatever the telescope/stacking app
 * called it) instead of the opaque `<id>.<ext>` this used to write. Only
 * deviates from the original when it collides with a file already in `dir` or
 * contains characters the filesystem can't hold.
 */
function uniqueProcessedFilename(dir: string, originalName: string): string {
  const dot = originalName.lastIndexOf('.');
  const rawStem = dot > 0 ? originalName.slice(0, dot) : originalName;
  const ext = dot > 0 ? originalName.slice(dot).toLowerCase() : '';
  const stem = rawStem.replace(ILLEGAL_FS_CHARS, '_').trim() || 'file';

  let candidate = `${stem}${ext}`;
  for (let counter = 2; fs.existsSync(path.join(dir, candidate)); counter++) {
    candidate = `${stem} (${counter})${ext}`;
  }
  return candidate;
}

// ─── Types ──────────────────────────────────────────────────────────────────

export interface ProcessedImageRecord {
  id: string;
  objectId: string;
  /** NULL for an image not tied to any single observing night (currently
   *  only Dwarf RESTACKED auto-imports — see `source`). */
  date: string | null;
  filename: string;
  originalName: string;
  title: string;
  notes: string;
  size: number;
  mimeType: string;
  uploadedAt: string;
  /** When the picture was first added. Unlike `uploadedAt`, a save or restore in place does not move it. */
  createdAt?: string;
  url: string;
  /** Relative library path (folderName/processed/filename) — safe to pass to /library/file. */
  path: string;
  /** Server-rendered thumbnail for a FITS processed image; null for anything
   *  else (renderable formats need no separate thumbnail, and other
   *  stored-only formats like XISF have no renderer). */
  thumbUrl: string | null;
  /** Bounded 2048 px JPEG for full-screen viewing. Null for a stored-only
   *  format with no renderer. `url` is still the true original for Download. */
  previewUrl: string | null;
  runId: string | null;
  /** All session dates the run covers, sorted, when runId is set and covers
   *  more than one night. Null for single-session images so the UI only
   *  needs to check truthiness to decide whether to show a "combined" badge. */
  runDates: string[] | null;
  source: ProcessedImageSource;
  /** The picture has recoverable prior states (see imageVersions.ts), so the
   *  viewer offers History. */
  hasHistory: boolean;
  /** Where it was published (its AstroBin page, its Reddit post), or null when nothing says so. */
  publication: ProcessedImagePublication | null;
}

/** Where a processed picture was published, each address with the time it was given (ISO). */
export interface ProcessedImagePublication {
  astrobinUrl: string | null;
  astrobinAt: string | null;
  redditUrl: string | null;
  redditAt: string | null;
}

/** The picture's publication, or null when it has no address. */
export function getProcessedImagePublication(id: string): ProcessedImagePublication | null {
  const row = stmts.getPublication.get(id);
  return row && (row.astrobinUrl || row.redditUrl) ? { ...row } : null;
}

/**
 * Set where a picture was published. A field left out keeps its value; null or empty clears it. An address given
 * anew (or changed) is dated now; one sent again unchanged keeps its day.
 */
export function setProcessedImagePublication(
  id: string,
  patch: { astrobinUrl?: string | null; redditUrl?: string | null },
  now: Date = new Date(),
): ProcessedImageRecord | null {
  if (!stmts.getProcessedImage.get(id)) return null;
  const had = stmts.getPublication.get(id) ?? { astrobinUrl: null, astrobinAt: null, redditUrl: null, redditAt: null };
  const next = (url: string | null | undefined, oldUrl: string | null, oldAt: string | null): [string | null, string | null] => {
    if (url === undefined) return [oldUrl, oldAt];
    const v = url?.trim() || null;
    if (!v) return [null, null];
    return [v, v === oldUrl ? oldAt : now.toISOString()];
  };
  const [astrobinUrl, astrobinAt] = next(patch.astrobinUrl, had.astrobinUrl, had.astrobinAt);
  const [redditUrl, redditAt] = next(patch.redditUrl, had.redditUrl, had.redditAt);
  if (!astrobinUrl && !redditUrl) stmts.deletePublication.run(id);
  else stmts.putPublication.run(id, astrobinUrl, astrobinAt, redditUrl, redditAt);
  return getProcessedImageRecord(id);
}

// ─── CRUD ───────────────────────────────────────────────────────────────────

/** Full-image URL for a processed image, carrying an `uploadedAt`-derived
 *  version query so a browser (which caches `/processed-images/:id` for an
 *  hour) fetches fresh bytes after the file is overwritten in place by the
 *  image editor's "Save". The route ignores the param. */
function processedImageUrl(id: string, uploadedAt: string): string {
  return `${LIBRARY_API_BASE}/processed-images/${id}?v=${processedVersionStamp(uploadedAt)}`;
}

function withRunDates(row: ProcessedImageRow, folderName: string): ProcessedImageRecord {
  const dates = getRunDates(row.runId);
  const path = `${folderName}/processed/${row.filename}`;
  return {
    ...row,
    url: processedImageUrl(row.id, row.uploadedAt),
    path,
    thumbUrl: thumbUrlFor(row.filename, path),
    previewUrl: previewUrlFor(row.filename, path, row.uploadedAt),
    runDates: dates && dates.length > 1 ? dates : null,
    hasHistory: hasImageVersions(`proc:${row.id}`),
    publication: getProcessedImagePublication(row.id),
  };
}

/** List all processed images for a session, newest first. Excludes Dwarf's
 *  redundant `stacked_thumbnail.*` preview (see isDwarfThumbnailPreviewName)
 *  so it never shows even for a row imported before this filter existed. */
export function getProcessedImages(objectId: string, date: string): ProcessedImageRecord[] {
  const folderName = getFolderName(objectId);
  return stmts.getProcessedImages.all(objectId, date)
    .filter(r => !isDwarfThumbnailPreviewName(r.originalName))
    .map(r => withRunDates(r, folderName));
}

/** List all processed images for an object across all sessions, newest first.
 *  Same `stacked_thumbnail.*` exclusion as getProcessedImages. */
export function getAllProcessedImagesForObject(objectId: string): ProcessedImageRecord[] {
  const folderName = getFolderName(objectId);
  return stmts.getAllProcessedImagesForObject.all(objectId)
    .filter(r => !isDwarfThumbnailPreviewName(r.originalName))
    .map(r => withRunDates(r, folderName));
}

/** Get a single processed image record by id (null if not found). */
export function getProcessedImageRecord(id: string): ProcessedImageRecord | null {
  const row = stmts.getProcessedImage.get(id);
  if (!row) return null;
  return withRunDates(row, getFolderName(row.objectId));
}

/** Replace a processed image's notes (how it was processed). The file and every other field stay. */
export function setProcessedImageNotes(id: string, notes: string): ProcessedImageRecord | null {
  if (!stmts.getProcessedImage.get(id)) return null;
  stmts.updateProcessedImageNotes.run(notes, id);
  return getProcessedImageRecord(id);
}

/** Save an uploaded (or auto-imported) processed image to disk and record it
 *  in the DB. `runId` links it to a processingRuns row (see processingRuns.ts)
 *  when the upload combines more than one session; omit for the common
 *  single-session case. `date` is null for an image not tied to any single
 *  observing night (a Dwarf RESTACKED file, tagged `source: 'dwarf-restack'`
 *  — see dwarfRestack.ts). */
export function addProcessedImage(
  objectId: string,
  date: string | null,
  sourcePath: string,
  originalName: string,
  mimeType: string,
  title: string,
  notes: string,
  runId: string | null = null,
  source: ProcessedImageSource = 'user',
): ProcessedImageRecord {
  const id = `proc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const processedDir = resolveContainedObjectDir(objectId, 'processed');
  if (!fs.existsSync(processedDir)) fs.mkdirSync(processedDir, { recursive: true });

  const filename = uniqueProcessedFilename(processedDir, originalName);
  const destPath = path.join(processedDir, filename);
  const size = fs.statSync(sourcePath).size;
  moveFileAcrossDevices(sourcePath, destPath);

  const uploadedAt = new Date().toISOString();
  stmts.insertProcessedImage.run(id, objectId, date, filename, originalName, title, notes, size, mimeType, uploadedAt, runId, source);
  syncProcessingStatus(objectId);

  const folderName = getFolderName(objectId);
  const runDates = getRunDates(runId);
  const recordPath = `${folderName}/processed/${filename}`;
  return {
    id, objectId, date, filename, originalName, title, notes,
    size, mimeType, uploadedAt, runId, source,
    url: processedImageUrl(id, uploadedAt),
    path: recordPath,
    thumbUrl: thumbUrlFor(filename, recordPath),
    previewUrl: previewUrlFor(filename, recordPath, uploadedAt),
    runDates: runDates && runDates.length > 1 ? runDates : null,
    hasHistory: false,
    publication: null,
  };
}

/**
 * Overwrite an existing processed image's file bytes in place, keeping its DB
 * row and id. This backs the image editor's "Save" (vs "Save a copy", which
 * calls addProcessedImage and creates a separate row).
 *
 * The bytes being destroyed are copied into the image version store before the
 * new file lands, so every prior state stays recoverable (`imageVersions.ts`).
 * A same-name overwrite keeps the on-disk `filename` — a new state of one
 * picture, not a rename — so its path, its favorites and its `?v=` anchor stay
 * put; a genuinely different name rotates as before. Title, notes, runId and the
 * session date are left untouched: this swaps the picture, not the identity.
 */
export function replaceProcessedImageFile(
  id: string,
  sourcePath: string,
  originalName: string,
  mimeType: string,
): ProcessedImageRecord | null {
  const row = stmts.getProcessedImage.get(id);
  if (!row) {
    try { fs.unlinkSync(sourcePath); } catch { /* best-effort */ }
    return null;
  }

  const processedDir = resolveContainedObjectDir(row.objectId, 'processed');
  if (!fs.existsSync(processedDir)) fs.mkdirSync(processedDir, { recursive: true });

  const oldPath = path.join(processedDir, row.filename);
  const sameName = originalName === row.originalName;
  const filename = sameName ? row.filename : uniqueProcessedFilename(processedDir, originalName);
  const destPath = path.join(processedDir, filename);
  const size = fs.statSync(sourcePath).size;
  // Keep the bytes this overwrite destroys. A missing old file (a row orphaned by a
  // hand delete on disk) has nothing to keep, so the overwrite proceeds without it.
  if (fs.existsSync(oldPath)) pushImageVersion(`proc:${id}`, oldPath, row.mimeType);
  moveFileAcrossDevices(sourcePath, destPath);
  if (oldPath !== destPath) {
    try { fs.unlinkSync(oldPath); } catch { /* best-effort */ }
  }

  const uploadedAt = new Date().toISOString();
  stmts.updateProcessedImageFile.run(filename, originalName, size, mimeType, uploadedAt, id);

  const folderName = getFolderName(row.objectId);
  const recordPath = `${folderName}/processed/${filename}`;
  // A rename moved the file to a new name, so its favorite moves with it. A same-name
  // overwrite kept the path, so this is a no-op for it.
  moveImageFavorites(`${folderName}/processed/${row.filename}`, recordPath);
  const runDates = getRunDates(row.runId);
  return {
    id,
    objectId: row.objectId,
    date: row.date,
    filename,
    originalName,
    title: row.title,
    notes: row.notes,
    size,
    mimeType,
    uploadedAt,
    runId: row.runId,
    source: row.source,
    url: processedImageUrl(id, uploadedAt),
    path: recordPath,
    thumbUrl: thumbUrlFor(filename, recordPath),
    previewUrl: previewUrlFor(filename, recordPath, uploadedAt),
    runDates: runDates && runDates.length > 1 ? runDates : null,
    // This overwrite kept the bytes it destroyed, so the picture has history now.
    hasHistory: true,
    publication: getProcessedImagePublication(id),
  };
}

/** True when this exact Dwarf RESTACKED file has already been imported for
 *  this object, so a re-sync doesn't accumulate duplicate rows. */
export function hasRestackedImage(objectId: string, originalName: string): boolean {
  return !!stmts.getRestackedImageByName.get(objectId, originalName);
}

/**
 * Restore a prior version of a processed image over it. The version's bytes are
 * written over the file under its own name, so the path, the favorite and every
 * cached URL anchor stay put; only `uploadedAt` moves, which is what the `?v=` on
 * the record's URL is keyed to, so clients re-fetch instead of showing the old
 * pixels. The displaced state is pushed into the version store first (unless its
 * bytes are already stored), which makes the restore itself reversible.
 */
export function restoreProcessedFileVersion(versionId: string): { restored: boolean; bytes: number } {
  const version = imageVersionById(versionId);
  if (!version || !version.ownerKey.startsWith('proc:')) {
    throw new ReplaceFileError(404, 'NOT_FOUND', 'No such version of a processed image');
  }
  const id = version.ownerKey.slice('proc:'.length);
  const row = stmts.getProcessedImage.get(id);
  if (!row) throw new ReplaceFileError(404, 'NOT_FOUND', 'Processed image not found');
  const file = imageVersionFile(versionId);
  if (!file) throw new ReplaceFileError(404, 'NOT_FOUND', 'That version is no longer stored');
  const abs = resolveContainedObjectDir(row.objectId, 'processed', row.filename);
  let live: fs.Stats;
  try { live = fs.statSync(abs); } catch { throw new ReplaceFileError(404, 'NOT_FOUND', 'Processed image not found'); }
  if (!live.isFile()) throw new ReplaceFileError(404, 'NOT_FOUND', 'Processed image not found');
  if (sha256FileSync(abs) === sha256FileSync(file.abs)) return { restored: false, bytes: live.size };

  // `keep` pins the row being restored: at the cap the eviction must not delete the very
  // bytes this restore is about to read.
  pushUnlessAlreadyStored(version.ownerKey, abs, row.mimeType, { keep: versionId });
  swapInPlace(abs, file.abs);
  const after = fs.statSync(abs);
  // The file kept its name, so only the stamp the `?v=` is keyed to moves.
  stmts.updateProcessedImageFile.run(row.filename, row.originalName, after.size, row.mimeType, new Date().toISOString(), id);
  return { restored: true, bytes: after.size };
}

/**
 * Where a processed image lives on disk (null if there is no such record).
 * Returns the path rather than the bytes so the route can stream it; a file
 * missing from disk is reported by the streaming helper as a 404.
 */
export function getProcessedImageFile(id: string): { abs: string; name: string; mimeType: string } | null {
  const row = stmts.getProcessedImage.get(id);
  if (!row) return null;
  const abs = resolveContainedObjectDir(row.objectId, 'processed', row.filename);
  return { abs, name: row.originalName, mimeType: row.mimeType };
}

/**
 * Move a processed image back into its night's telescope-image folder: the
 * reverse of promoting a library file to processed (see the `from-file` route).
 *
 * The file lands in `sessionFolder` (nested layout) or at object level (flat)
 * and is registered as a library file pinned to `date` through
 * `sessionDateOverride`, so a name `parseFilename` can't read (a PixInsight
 * export, say) still belongs to this night. The processed row goes away only
 * after the file is in place. A crowned session image that pointed at the
 * processed copy follows the file to its new path.
 *
 * Returns the new library-relative path, or null when the row does not exist.
 */
export function moveProcessedImageToLibrary(
  id: string,
  opts: { sessionFolder: string | null; telescopeId: string | null },
): string | null {
  const row = stmts.getProcessedImage.get(id);
  if (!row || !row.date) return null;

  const folderName = getFolderName(row.objectId);
  const srcPath = resolveContainedObjectDir(row.objectId, 'processed', row.filename);
  const destDir = opts.sessionFolder
    ? resolveContainedObjectDir(row.objectId, opts.sessionFolder)
    : resolveContainedObjectDir(row.objectId);
  if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });

  const filename = uniqueProcessedFilename(destDir, row.originalName || row.filename);
  const destPath = path.join(destDir, filename);
  moveFileAcrossDevices(srcPath, destPath);

  recordLibraryFile({
    objectId: row.objectId,
    folderName,
    sessionFolder: opts.sessionFolder,
    fileName: filename,
    sessionDateOverride: row.date,
    telescopeId: opts.telescopeId,
    bytes: fs.statSync(destPath).size,
  });

  const processedRel = `${folderName}/processed/${row.filename}`;
  const newRel = opts.sessionFolder ? `${folderName}/${opts.sessionFolder}/${filename}` : `${folderName}/${filename}`;
  if (stmts.getSessionImage.get(row.objectId, row.date)?.sessionImage === processedRel) {
    stmts.setSessionImage.run(newRel, row.objectId, row.date);
  }
  stmts.deleteProcessedImageRow.run(id);
  stmts.deletePublication.run(id);
  syncProcessingStatus(row.objectId);
  moveImageFavorites(processedRel, newRel);
  // The picture kept its history and gained a new identity: a processed row's versions
  // follow the file to its library path, so what was recoverable still is.
  rekeyImageVersions(`proc:${id}`, `file:${newRel}`);
  return newRel;
}

/** Delete a processed image record and its file from disk. */
export function deleteProcessedImage(id: string): void {
  const row = stmts.getProcessedImage.get(id);
  if (!row) return;
  const filePath = resolveContainedObjectDir(row.objectId, 'processed', row.filename);
  // The row goes only once the file is gone. The index never walks `processed/`, so a row dropped after a
  // failed unlink would leave a file nothing can see or delete again.
  try {
    fs.unlinkSync(filePath);
  } catch (err) {
    if (!isErrnoException(err) || err.code !== 'ENOENT') throw err;
  }
  forgetProcessedImage(row);
  syncProcessingStatus(row.objectId);
}

/**
 * Forget an object's processed images whose files are gone. Run when a deleted object is restored: deleting it used to
 * keep these rows, so an object deleted by an older version comes back listing pictures that never load.
 * Does nothing while the library is unreachable, because then every file looks missing.
 */
export async function dropMissingProcessedImages(objectId: string): Promise<void> {
  const rows = stmts.getAllProcessedImagesForObject.all(objectId);
  if (rows.length === 0 || !(await isLibraryAvailable())) return;
  let dropped = 0;
  for (const row of rows) {
    const filePath = resolveContainedObjectDir(objectId, 'processed', row.filename);
    if (!filePath) continue;
    try {
      await fs.promises.access(filePath);
    } catch (err) {
      if (!isErrnoException(err) || err.code !== 'ENOENT') continue;
      forgetProcessedImage(row);
      dropped++;
    }
  }
  if (dropped > 0) syncProcessingStatus(objectId);
}
