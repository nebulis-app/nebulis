/**
 * Library analysis: find records that no longer match what is on disk.
 *
 * Read-only by default. `analyzeLibrary` only reports; each `fix*` function
 * repairs exactly one category, so the user decides what to touch. The fixes drop
 * records that point at nothing, retire objects whose folder is gone (into the
 * existing trash, so restorable), correct the stored flat/nested flag, and, for
 * duplicate session files only, delete the second copy of a file once its bytes
 * are proven identical to the first (see duplicateSessions.ts).
 *
 * Callers must confirm the library is reachable first. An unmounted drive makes
 * every file look missing, and "fixing" that would wipe good records.
 * Rows belonging to linked folders (`sourceId` set) are never examined.
 *
 * "Missing" means a definite ENOENT and nothing else. A read error (permissions,
 * an I/O fault, a share that dropped mid-check) is `unreadable`: it is never
 * listed as stale, never repaired, and any unreadable path makes the repair
 * refuse to run, because it cannot tell which of its findings to trust.
 */
import path from 'path';
import db from '../db.js';
import { getLibraryDir, getDefaultLibraryDir, isLibraryPinned } from '../libraryPath.js';
import { probePath, directoryHoldsNothing } from '../fsProbe.js';
import { findLayoutDrift, reconcileLayoutFromDisk } from './libraryLayout.js';
import { listFlatObjects } from './libraryRenest.js';
import { findDuplicateSessionFiles, fixDuplicateSessionFiles, type DuplicateRepair } from './duplicateSessions.js';
import { deleteLibraryFileRow } from './libraryFiles.js';
import { refreshObjectFileCount } from './observations.js';
import { collectFromWindows } from './fileWindows.js';
import { invalidateAllImagesCache } from './gallery.js';
import { deleteProcessedImage } from './processed.js';
import { findUnknownFolders, type UnknownFolders } from './unknownFolders.js';
import { checkDatabase } from '../databaseCheck.js';

export interface MissingObject {
  objectId: string;
  folderName: string;
  /** File records still attached. They are stale by definition: the folder is gone. */
  fileRecords: number;
}

/** One affected file or folder; `path` is relative to the library folder. */
export interface AffectedPath { objectId: string; path: string }

/** What each count refers to, so the page can show it without a second scan. Each list is capped at
 *  AFFECTED_LIST_CAP; the counts are exact. Duplicates have their own listing (duplicateSessions.ts). */
export interface AffectedPaths {
  staleRecords: AffectedPath[];
  missingProcessed: AffectedPath[];
  missingObjects: AffectedPath[];
  layoutDrift: AffectedPath[];
  flatObjects: AffectedPath[];
}

export interface LibraryAnalysis {
  staleRecords: { count: number; objects: number };
  missingObjects: MissingObject[];
  /** Exact total; `missingObjects` is capped. */
  missingObjectCount: number;
  layoutDrift: number;
  flatObjects: number;
  /** The same capture stored in two session folders of one object. */
  duplicateFiles: { count: number; objects: number; bytes: number };
  /** Processed-image records (the Gallery's "Processed" cards) whose file is gone. */
  missingProcessed: { count: number; objects: number };
  /** Paths that could not be checked, so are excluded from every count above. A
   *  non-zero value means a repair will refuse until it is resolved. */
  unreadable: number;
  affected: AffectedPaths;
  /** Library folders no object uses. */
  unknownFolders: UnknownFolders;
  /** How many faults SQLite found in the database file. */
  databaseFaults: number;
  ranAt: string;
}

/** Thrown by a repair when some paths could not be checked. */
export class LibraryUnreadableError extends Error {
  constructor(public readonly unreadable: number) {
    super(`Could not check ${unreadable} path${unreadable === 1 ? '' : 's'}, so nothing was repaired.`);
    this.name = 'LibraryUnreadableError';
  }
}

/** A pinned `LIBRARY_DIR` whose folder is empty or absent: the bind-mounted share is almost certainly not there. The
 *  availability guard skips pinned libraries (no marker to check), so without this every record reads as stale and
 *  a repair would wipe the index. Callers pass it only when they have records that should be on disk. */
export async function pinnedLibraryLooksUnmounted(): Promise<boolean> {
  // Pinned, so the library folder is the override itself (getDefaultLibraryDir returns it).
  return isLibraryPinned() && directoryHoldsNothing(getDefaultLibraryDir());
}

const STAT_BATCH = 64;
/** Cap the object list in the payload; the count is still exact. */
const MISSING_OBJECT_LIST_CAP = 50;
/** Most paths listed per category. */
export const AFFECTED_LIST_CAP = 500;

function affectedList<T extends { objectId: string }>(rows: T[], pathOf: (row: T) => string): AffectedPath[] {
  return rows
    .map(row => ({ objectId: row.objectId, path: pathOf(row) }))
    .sort((a, b) => a.objectId.localeCompare(b.objectId, 'en', { numeric: true }) || a.path.localeCompare(b.path, 'en', { numeric: true }))
    .slice(0, AFFECTED_LIST_CAP);
}

const folderOf = (o: { objectId: string; folderName: string | null }): string => o.folderName || o.objectId;

interface FileRow { objectId: string; relPath: string }
const copiedRowsStmt = db.prepare<[number, number], FileRow>(
  'SELECT objectId, relPath FROM libraryFiles NOT INDEXED WHERE id > ? AND id <= ? AND sourceId IS NULL',
);
const countRecordsStmt = db.prepare<[string], { n: number }>('SELECT COUNT(*) AS n FROM libraryFiles WHERE objectId = ?');

async function findStaleRows(): Promise<{ stale: FileRow[]; unreadable: number }> {
  const rows = await collectFromWindows((above, upTo) => copiedRowsStmt.all(above, upTo), Infinity, 'oldest');
  if (rows.length > 0 && await pinnedLibraryLooksUnmounted()) return { stale: [], unreadable: rows.length };
  const root = getLibraryDir();
  const stale: FileRow[] = [];
  let unreadable = 0;
  for (let i = 0; i < rows.length; i += STAT_BATCH) {
    const batch = rows.slice(i, i + STAT_BATCH);
    const results = await Promise.all(batch.map(r => probePath(path.join(root, r.relPath))));
    batch.forEach((r, j) => {
      if (results[j] === 'missing') stale.push(r);
      else if (results[j] === 'error') unreadable++;
    });
  }
  return { stale, unreadable };
}

/** Live objects with no linked-folder files whose folder is not on disk.
 *  Only objects that once held files or a session qualify: an object with no records,
 *  no file count and no session never had a folder to lose, so its absence proves
 *  nothing. A session counts because every way of creating one (import, manual
 *  observation) creates the folder too, and because the "missing files" repair
 *  zeroes `fileCount` and deletes the rows, which would otherwise hide the object
 *  from this check whenever that repair ran first. */
async function findMissingObjects(): Promise<{ missing: MissingObject[]; unreadable: number }> {
  const root = getLibraryDir();
  const objs = db
    .prepare<[], { objectId: string; folderName: string }>(
      `SELECT o.objectId, o.folderName
       FROM libraryObjects o
       WHERE o.deleted = 0
         AND NOT EXISTS (SELECT 1 FROM libraryFiles f WHERE f.objectId = o.objectId AND f.sourceId IS NOT NULL)
         AND (
           o.fileCount > 0
           OR EXISTS (SELECT 1 FROM libraryFiles f WHERE f.objectId = o.objectId)
           OR EXISTS (SELECT 1 FROM librarySessions s WHERE s.objectId = o.objectId)
         )`,
    )
    .all();
  if (objs.length > 0 && await pinnedLibraryLooksUnmounted()) return { missing: [], unreadable: objs.length };
  const missing: MissingObject[] = [];
  let unreadable = 0;
  for (let i = 0; i < objs.length; i += STAT_BATCH) {
    const batch = objs.slice(i, i + STAT_BATCH);
    const results = await Promise.all(batch.map(o => probePath(path.join(root, o.folderName || o.objectId))));
    batch.forEach((o, j) => {
      if (results[j] === 'missing') missing.push({ ...o, fileRecords: countRecordsStmt.get(o.objectId)?.n ?? 0 });
      else if (results[j] === 'error') unreadable++;
    });
  }
  return { missing, unreadable };
}

interface ProcessedRow { id: string; objectId: string; filename: string; folderName: string | null }

/** Processed-image records whose file is no longer under `<object>/processed/`.
 *  They still render as Gallery cards, but with nothing behind them to open. */
async function findMissingProcessed(): Promise<{ missing: ProcessedRow[]; unreadable: number }> {
  const rows = db
    .prepare<[], ProcessedRow>(
      `SELECT p.id, p.objectId, p.filename, o.folderName
       FROM sessionProcessedImages p LEFT JOIN libraryObjects o ON o.objectId = p.objectId`,
    )
    .all();
  if (rows.length > 0 && await pinnedLibraryLooksUnmounted()) return { missing: [], unreadable: rows.length };
  const root = getLibraryDir();
  const missing: ProcessedRow[] = [];
  let unreadable = 0;
  for (let i = 0; i < rows.length; i += STAT_BATCH) {
    const batch = rows.slice(i, i + STAT_BATCH);
    const results = await Promise.all(
      batch.map(r => probePath(path.join(root, r.folderName || r.objectId, 'processed', r.filename))),
    );
    batch.forEach((r, j) => {
      if (results[j] === 'missing') missing.push(r);
      else if (results[j] === 'error') unreadable++;
    });
  }
  return { missing, unreadable };
}

export async function analyzeLibrary(): Promise<LibraryAnalysis> {
  const [staleResult, missingResult, processedResult] = await Promise.all([
    findStaleRows(), findMissingObjects(), findMissingProcessed(),
  ]);
  const { stale } = staleResult;
  const { missing } = missingResult;
  const drifted = await findLayoutDrift();
  const flat = listFlatObjects();
  const [unknownFolders, databaseFaults] = await Promise.all([findUnknownFolders(), checkDatabase()]);
  return {
    staleRecords: { count: stale.length, objects: new Set(stale.map(r => r.objectId)).size },
    missingObjects: missing.slice(0, MISSING_OBJECT_LIST_CAP),
    missingObjectCount: missing.length,
    layoutDrift: drifted.length,
    flatObjects: flat.length,
    duplicateFiles: (({ count, objects, bytes }) => ({ count, objects, bytes }))(await findDuplicateSessionFiles()),
    missingProcessed: {
      count: processedResult.missing.length,
      objects: new Set(processedResult.missing.map(r => r.objectId)).size,
    },
    unreadable: staleResult.unreadable + missingResult.unreadable + processedResult.unreadable,
    affected: {
      staleRecords: affectedList(stale, r => r.relPath),
      missingProcessed: affectedList(processedResult.missing, r => path.posix.join(folderOf(r), 'processed', r.filename)),
      missingObjects: affectedList(missing, folderOf),
      layoutDrift: affectedList(drifted, folderOf),
      flatObjects: affectedList(flat, folderOf),
    },
    unknownFolders,
    databaseFaults: databaseFaults.length,
    ranAt: new Date().toISOString(),
  };
}

/** Drop every file record whose file is gone. */
export async function fixStaleRecords(): Promise<{ removed: number }> {
  const { stale, unreadable } = await findStaleRows();
  if (unreadable > 0) throw new LibraryUnreadableError(unreadable);
  const touched = new Set<string>();
  db.transaction(() => {
    for (const r of stale) { deleteLibraryFileRow(r.relPath); touched.add(r.objectId); }
  })();
  for (const id of touched) refreshObjectFileCount(id);
  return { removed: stale.length };
}

/** Drop processed-image records whose file is gone. */
export async function fixMissingProcessed(): Promise<{ removed: number }> {
  const { missing, unreadable } = await findMissingProcessed();
  if (unreadable > 0) throw new LibraryUnreadableError(unreadable);
  db.transaction(() => {
    for (const r of missing) deleteProcessedImage(r.id);
  })();
  invalidateAllImagesCache();
  return { removed: missing.length };
}

/** Move objects whose folder is gone to the trash. Restorable from there, and
 *  notes, plans and observations attached to them are left intact. */
export async function fixMissingObjects(): Promise<{ retired: number }> {
  const { missing, unreadable } = await findMissingObjects();
  if (unreadable > 0) throw new LibraryUnreadableError(unreadable);
  const now = new Date().toISOString();
  const retire = db.prepare('UPDATE libraryObjects SET deleted = 1, deletedAt = ? WHERE objectId = ?');
  const dropRows = db.prepare('DELETE FROM libraryFiles WHERE objectId = ? AND sourceId IS NULL');
  db.transaction(() => {
    for (const o of missing) { dropRows.run(o.objectId); retire.run(now, o.objectId); }
  })();
  return { retired: missing.length };
}

export async function fixLayoutDrift(): Promise<{ fixed: number }> {
  return { fixed: await reconcileLayoutFromDisk() };
}

/** Delete the second copy of each file stored twice, after verifying the bytes match. */
export function fixDuplicateFiles(): Promise<DuplicateRepair> {
  return fixDuplicateSessionFiles();
}
