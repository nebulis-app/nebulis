/**
 * The per-file record for the local library.
 *
 * ── Why this exists ─────────────────────────────────────────────────────────
 * The library was originally "filesystem as database": there was no per-file
 * table, and `getLocalSessions` / `getLocalFiles` decided which session a file
 * belonged to by running `parseFilename(name).date` through `sessionNightFor`
 * at read time. That had one hard consequence: **a file whose name did not
 * parse was invisible after import**, so the importer had to rewrite filenames
 * to stamp a target and session timestamp into them.
 *
 * The renaming was never the goal. It was the price of throwing away the
 * source's own folder structure, which is where the capture date actually
 * lived (a Dwarf session folder is
 * `DWARF_RAW_TELE_IC 1396_EXP_60_GAIN_60_2026-07-05-23-25-49-658`, and the
 * files inside it are `stacked.jpg`, `stacked-16_*.fits` — no date at all).
 * Flat per-object folder → discarded folder name → forced rename.
 *
 * This table records what the filename used to have to encode. Once a file's
 * identity is a row rather than a string, the importer can keep the name the
 * telescope gave it, and files that carry no parseable date at all (sidecars
 * like `shotsInfo.json`) can be stored instead of dropped.
 *
 * ── The one subtlety: dates are stored raw, nights are derived ──────────────
 * `captureDate` / `captureTime` hold the RAW capture instant. The observing
 * night is computed on read via `observingNightDate`, which consults the
 * user's `groupObservingNights` setting. Storing a resolved night instead
 * would freeze that toggle for every imported file, because flipping it has to
 * move every session boundary in the app at once. `sessionDateOverride` is the
 * escape hatch for a date a user pinned by hand and always wins.
 *
 * This module deliberately stays low in the import graph: `db`, `libraryPath`,
 * `telescopeFiles`, and `importFilter` (which itself depends on nothing higher).
 * `objects.ts` imports *this*, so anything richer here (e.g. `getFolderName`)
 * would create a cycle; folder/object mapping is read straight from
 * `libraryObjects` instead.
 */
import fs from 'fs';
import path from 'path';
import db from '../db.js';
import { getLibraryDir } from '../libraryPath.js';
import {
  parseFilename,
  isRealFile,
  observingNightDate,
  sessionNightFor,
  FITS_EXTENSIONS,
} from '../telescopeFiles.js';
import { isDwarfMasterStack } from './importFilter.js';
import { isReservedLibraryDir } from './archiveFolders.js';
import { isRecord, parseJsonRecord } from '../typeGuards.js';
import { forgetDeletedFrames, forgetFrameRows, bumpFrameAnalysisCache } from '../frameAnalysis/cache.js';

/** What a file *is*, decided once at import instead of re-guessed per read.
 *
 *  `preview` covers rendered rasters that aren't the science frame (a stacking
 *  app's JPG/PNG export). `metadata` covers sidecars that were previously
 *  dropped outright because they aren't images. `unknown` is the deliberate
 *  catch-all: storing a file we can't classify is strictly better than the old
 *  behavior of silently refusing it, and it keeps "we chose to drop this" and
 *  "we couldn't index this" from collapsing into the same code path. */
export type LibraryFileRole =
  | 'stacked'
  | 'sub'
  | 'thumbnail'
  | 'preview'
  | 'video'
  | 'metadata'
  | 'unknown';

export interface LibraryFileRow {
  id: number;
  objectId: string;
  relPath: string;
  fileName: string;
  originalName: string;
  role: LibraryFileRole;
  captureDate: string | null;
  captureTime: string | null;
  sessionDateOverride: string | null;
  telescopeId: string | null;
  bytes: number;
  sourcePath: string | null;
  importedAt: string;
  /** Which linked (non-copied) library source owns this file, or null for a
   *  file the app itself copied into the managed library. See
   *  fileResolver.ts. */
  sourceId: string | null;
  /** Linked-source bookkeeping for incremental rescans (null for a managed
   *  row, which is never rescanned this way). */
  mtimeMs: number | null;
  missingSince: string | null;
}

/** Everything needed to record one imported file. `fileName` is what landed on
 *  disk; `originalName` is what the source called it. They are equal whenever
 *  nothing was renamed, which is the goal state. */
export interface RecordFileInput {
  objectId: string;
  folderName: string;
  /** Session directory inside the object folder, for nested objects. Omit (or
   *  pass null) for a flat object, where files sit at object level. */
  sessionFolder?: string | null;
  fileName: string;
  originalName?: string;
  role?: LibraryFileRole;
  captureDate?: string | null;
  captureTime?: string | null;
  sessionDateOverride?: string | null;
  telescopeId?: string | null;
  bytes?: number;
  /** The file's modification time exactly as `stat` reports it, when the caller already has it. Left out, the next index pass
   *  fills it in, and until then readers ask the disk. */
  mtimeMs?: number | null;
  sourcePath?: string | null;
}

/** Sidecar and companion files that carry real information about a capture but
 *  are not themselves images. Kept separate from `isRealFile`'s allowlist,
 *  which gates the gallery and thumbnailing and must stay image-only. */
const METADATA_EXTENSIONS = new Set(['.json', '.txt', '.xml', '.csv', '.log']);

/** Classify a file by name. Roles are recorded at import time so this runs
 *  once per file rather than on every read, but it stays exported and pure so
 *  the backfill and the tests can reuse the exact same rule. */
export function roleForFile(
  fileName: string,
  opts: { fromSubFolder?: boolean } = {},
): LibraryFileRole {
  const lower = fileName.toLowerCase();
  const ext = lower.slice(lower.lastIndexOf('.'));
  if (METADATA_EXTENSIONS.has(ext)) return 'metadata';

  // The Dwarf master integration is a stack, not a preview, even though its
  // extension is .tif. See isDwarfMasterStack.
  if (isDwarfMasterStack(fileName)) return 'stacked';

  const parsed = parseFilename(fileName);
  if (parsed.isThumbnail) return 'thumbnail';
  // The directory outranks the filename: everything inside a `_sub` folder is
  // a sub-frame however it happens to be named. Mirrors classifyImportFile.
  // Except on extension: a sub-frame is FITS, so a JPG/PNG sitting in a `_sub`
  // folder is a preview of one, not one. parseFilename applies the same rule to
  // the names it recognizes; this covers the names it doesn't.
  if ((opts.fromSubFolder === true || parsed.type === 'sub') && FITS_EXTENSIONS.has(ext)) return 'sub';
  if (parsed.type === 'stacked') return 'stacked';
  if (parsed.type === 'video') return 'video';
  if (ext === '.jpg' || ext === '.jpeg' || ext === '.png' || ext === '.tif' || ext === '.tiff') {
    return 'preview';
  }
  if (ext === '.fit' || ext === '.fits' || ext === '.fts') return 'stacked';
  return 'unknown';
}

/**
 * The observing night a recorded file belongs to.
 *
 * This is the function that replaces `sessionNightFor(parseFilename(name))` as
 * the authority on session membership. A hand-pinned date wins; otherwise the
 * raw capture date is rolled through the user's current grouping setting.
 * Returns null for a file with no known capture date (a sidecar, or something
 * imported from a source that carried no date anywhere) — such a file belongs
 * to the object but to no particular night.
 */
export function sessionDateForRow(
  row: Pick<LibraryFileRow, 'fileName' | 'captureDate' | 'captureTime' | 'sessionDateOverride'>,
): string | null {
  if (row.sessionDateOverride) return row.sessionDateOverride;
  if (!row.captureDate) return null;
  return observingNightDate(row.captureDate, row.captureTime, row.fileName);
}

const insertFileStmt = db.prepare(
  `INSERT INTO libraryFiles
     (objectId, relPath, fileName, originalName, role, captureDate, captureTime,
      sessionDateOverride, telescopeId, bytes, mtimeMs, sourcePath, importedAt)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
   ON CONFLICT(relPath) DO UPDATE SET
     objectId = excluded.objectId,
     fileName = excluded.fileName,
     role = excluded.role,
     captureDate = excluded.captureDate,
     captureTime = excluded.captureTime,
     telescopeId = COALESCE(libraryFiles.telescopeId, excluded.telescopeId),
     bytes = excluded.bytes,
     -- A re-import may have rewritten the file, so a time the caller did not supply is forgotten, not kept:
     -- the next index pass reads it again.
     mtimeMs = excluded.mtimeMs,
     sourcePath = COALESCE(excluded.sourcePath, libraryFiles.sourcePath),
     -- originalName and sessionDateOverride are first-write-wins: a re-import
     -- must not forget what the source called the file, nor silently undo a
     -- date the user pinned by hand.
     originalName = COALESCE(libraryFiles.originalName, excluded.originalName),
     sessionDateOverride = COALESCE(libraryFiles.sessionDateOverride, excluded.sessionDateOverride)`,
);

function insertOneFileRow(input: RecordFileInput): void {
  const relPath = input.sessionFolder
    ? `${input.folderName}/${input.sessionFolder}/${input.fileName}`
    : `${input.folderName}/${input.fileName}`;
  // Only parse the filename when the caller left a date field undefined — the
  // import paths pass both captureDate and captureTime explicitly, so the
  // parse (once per file, thousands per run) was pure waste there.
  const needsParse = input.captureDate === undefined || input.captureTime === undefined;
  const parsed = needsParse ? parseFilename(input.fileName) : null;
  const captureDate = input.captureDate !== undefined ? input.captureDate : (parsed?.date ?? null);
  const captureTime = input.captureTime !== undefined
    ? input.captureTime
    : (parsed?.timestamp ? parsed.timestamp.slice(-6) : null);

  insertFileStmt.run(
    input.objectId,
    relPath,
    input.fileName,
    input.originalName ?? input.fileName,
    input.role ?? roleForFile(input.fileName),
    captureDate,
    captureTime,
    input.sessionDateOverride ?? null,
    input.telescopeId ?? null,
    input.bytes ?? 0,
    input.mtimeMs ?? null,
    input.sourcePath ?? null,
    new Date().toISOString(),
  );
}

const recordFilesTxn = db.transaction((inputs: RecordFileInput[]) => {
  for (const input of inputs) insertOneFileRow(input);
});

/**
 * Record (or refresh) a batch of files in one transaction. Keyed on relPath, so
 * re-importing the same file updates its row rather than duplicating it.
 *
 * `better-sqlite3` in WAL mode commits (and fsyncs the WAL) once per statement
 * run outside an explicit transaction, so the old per-file `recordLibraryFile`
 * meant ~2,000 fsync round-trips for a 2,000-file import. The import paths now
 * accumulate rows per object and flush them here once.
 */
export function recordLibraryFiles(inputs: RecordFileInput[]): void {
  if (inputs.length === 0) return;
  recordFilesTxn(inputs);
}

/** Single-file convenience — the backfill and one-off callers. */
export function recordLibraryFile(input: RecordFileInput): void {
  insertOneFileRow(input);
}

/**
 * Record (or refresh, on a rescan) a batch of linked-source files. A separate
 * path from `recordLibraryFiles` rather than an extension of `RecordFileInput`:
 * a linked file's relPath is `@src/<sourceId>/<sourcePath>` (already fully
 * formed by the attribution engine, see treeAttribution.ts), not built here
 * from a `folderName`/`sessionFolder`/`fileName` triple the way a managed
 * file's is — the two write shapes have too little in common to share one
 * input type without one side growing fields that are always ignored.
 *
 * Same upsert-by-relPath behavior as the managed path: re-committing an
 * unchanged file on rescan updates it in place rather than duplicating it,
 * and clears `missingSince` — a file a rescan finds again is no longer missing.
 */
export interface RecordLinkedFileInput {
  objectId: string;
  /** The full '@src/<sourceId>/<sourcePath>' identifier — the file's relPath. */
  relPath: string;
  sourceId: string;
  /** Path relative to the source's own rootPath — see fileResolver.ts. */
  sourcePath: string;
  fileName: string;
  originalName?: string;
  role: LibraryFileRole;
  captureDate: string | null;
  captureTime: string | null;
  telescopeId: string | null;
  bytes: number;
  mtimeMs: number;
}

const insertLinkedFileStmt = db.prepare(
  `INSERT INTO libraryFiles
     (objectId, relPath, fileName, originalName, role, captureDate, captureTime,
      telescopeId, bytes, sourceId, sourcePath, mtimeMs, missingSince, importedAt)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
   ON CONFLICT(relPath) DO UPDATE SET
     objectId = excluded.objectId,
     fileName = excluded.fileName,
     role = excluded.role,
     captureDate = excluded.captureDate,
     captureTime = excluded.captureTime,
     telescopeId = COALESCE(libraryFiles.telescopeId, excluded.telescopeId),
     bytes = excluded.bytes,
     sourceId = excluded.sourceId,
     sourcePath = excluded.sourcePath,
     mtimeMs = excluded.mtimeMs,
     missingSince = NULL,
     originalName = COALESCE(libraryFiles.originalName, excluded.originalName)`,
);

const recordLinkedFilesTxn = db.transaction((inputs: RecordLinkedFileInput[]) => {
  for (const input of inputs) {
    insertLinkedFileStmt.run(
      input.objectId, input.relPath, input.fileName, input.originalName ?? input.fileName,
      input.role, input.captureDate, input.captureTime, input.telescopeId, input.bytes,
      input.sourceId, input.sourcePath, input.mtimeMs, new Date().toISOString(),
    );
  }
});

export function recordLinkedLibraryFiles(inputs: RecordLinkedFileInput[]): void {
  if (inputs.length === 0) return;
  recordLinkedFilesTxn(inputs);
}

/** Mark a linked file missing on the first rescan that can't find it, or
 *  delete its row on the second consecutive miss (contract Open Question 2's
 *  two-strikes rule). Returns the relPaths actually deleted, so a caller can
 *  fold an object's file-count/session state.  */
export function markLinkedFilesMissing(
  relPaths: readonly string[],
  /** A row already flagged is deleted only once it has been flagged this long. 0
   *  deletes on the second miss regardless of how soon it came. */
  minMissingMs = 0,
  nowMs: number = Date.now(),
): { markedMissing: string[]; deleted: string[] } {
  const markedMissing: string[] = [];
  const deleted: string[] = [];
  const tx = db.transaction(() => {
    for (const relPath of relPaths) {
      const row = selectByRelPathStmt.get(relPath);
      if (!row || !row.sourceId) continue;
      if (row.missingSince) {
        const since = Date.parse(row.missingSince);
        // An unparseable stamp counts as "just flagged": keep the row.
        if (!Number.isFinite(since) || nowMs - since < minMissingMs) continue;
        deleteByRelPathStmt.run(relPath);
        deleted.push(relPath);
      } else {
        db.prepare('UPDATE libraryFiles SET missingSince = ? WHERE relPath = ?').run(new Date(nowMs).toISOString(), relPath);
        markedMissing.push(relPath);
      }
    }
  });
  tx();
  return { markedMissing, deleted };
}

const selectByObjectStmt = db.prepare<[string], LibraryFileRow>(
  'SELECT * FROM libraryFiles WHERE objectId = ?',
);
const selectByRelPathStmt = db.prepare<[string], LibraryFileRow>(
  'SELECT * FROM libraryFiles WHERE relPath = ?',
);
const countByObjectStmt = db.prepare<[string], { n: number }>(
  'SELECT COUNT(*) as n FROM libraryFiles WHERE objectId = ?',
);

/**
 * Which of these telescope files already have a copy in the library. A file counts as copied when a row carries the same name (the
 * name the source gave it, or the name on disk) and the same byte count. Sub-frame names hold the target and a capture timestamp, so
 * a name plus a size is specific enough without working out which object the source folder maps to. A file listed without a size
 * is matched on its name alone. Returns the names that have a copy.
 */
export function copiedSourceFileNames(files: ReadonlyArray<{ name: string; size?: number }>): Set<string> {
  const copied = new Set<string>();
  const sizeByName = new Map(files.map(f => [f.name, f.size] as const));
  const names = [...sizeByName.keys()];
  const CHUNK = 400; // two bound names per file keeps this under SQLite's variable limit
  for (let i = 0; i < names.length; i += CHUNK) {
    const chunk = names.slice(i, i + CHUNK);
    const marks = chunk.map(() => '?').join(',');
    const rows = db
      .prepare<string[], { fileName: string; originalName: string; bytes: number }>(
        `SELECT fileName, originalName, bytes FROM libraryFiles WHERE originalName IN (${marks}) OR fileName IN (${marks})`,
      )
      .all(...chunk, ...chunk);
    for (const row of rows) {
      for (const name of [row.originalName, row.fileName]) {
        if (!sizeByName.has(name)) continue;
        const size = sizeByName.get(name);
        if (size == null || size === row.bytes) copied.add(name);
      }
    }
  }
  return copied;
}

export function getLibraryFilesForObject(objectId: string): LibraryFileRow[] {
  return selectByObjectStmt.all(objectId);
}

export function getLibraryFileRow(relPath: string): LibraryFileRow | undefined {
  return selectByRelPathStmt.get(relPath);
}

/** True when this object has any recorded files. Read paths use it to decide
 *  whether the table can be trusted for this object or whether they should
 *  fall back to parsing filenames off disk (an object imported before the
 *  backfill ran, or one whose files were dropped in by hand). */
export function hasRecordedFiles(objectId: string): boolean {
  return (countByObjectStmt.get(objectId)?.n ?? 0) > 0;
}

/** Cheap indexed COUNT(*), used as a change proxy to skip re-deriving
 *  expensive per-file aggregates (see dominantTelescopeByDate above and
 *  reconcileSessionTelescopesFromFiles in observations.ts) when nothing
 *  about the object's files has changed since the last read. */
export function countLibraryFilesForObject(objectId: string): number {
  return countByObjectStmt.get(objectId)?.n ?? 0;
}

/**
 * The telescope that actually captured this night, derived from the per-file
 * attribution recorded at import.
 *
 * `librarySessions.telescopeId` is a single value written first-write-wins, so
 * it goes stale whenever a night's files come from a different scope than the
 * one that first created the row (a legacy mis-stamp, a NULL row later claimed
 * by a boot backfill, or a night that genuinely mixes two telescopes). The
 * files themselves are ground truth: each `libraryFiles` row carries the id of
 * the telescope whose import wrote it.
 *
 * Returns the id with the most files for the night, or null when no file in the
 * night carries an id (nothing imported through the per-file pipeline yet).
 */
export function dominantTelescopeForSession(objectId: string, date: string): string | null {
  return dominantTelescopeByDate(objectId).get(date) ?? null;
}

/** The per-date telescope attribution is memoized per objectId keyed by its current row count rather
 *  than rescanned on every observation-detail or session-list read. Adding or removing files changes
 *  that count, so it is a reliable proxy for "this object's attribution data changed" — EXCEPT for an
 *  in-place change to a row's `telescopeId`, which keeps the count. The one path that does that
 *  (`reassignSessionTelescope`, `reassignAllSessionsTelescope`) must drop the cache. */
const dominantTelescopeCache = new Map<string, { count: number; map: Map<string, string> }>();

/** Forget an object's cached per-date telescope map. Needed by any path that edits
 *  `libraryFiles.telescopeId` in place: the cache is keyed on the row count, which does not move. */
export function invalidateDominantTelescopeCache(objectId: string): void {
  dominantTelescopeCache.delete(objectId);
}

/** Forget every object's cached per-date telescope map, for an edit of `libraryFiles.telescopeId`
 *  across the whole library (reassigning every night of one telescope to another). */
export function clearDominantTelescopeCache(): void {
  dominantTelescopeCache.clear();
}

/** Same as {@link dominantTelescopeForSession} but for every night of an
 *  object in a single pass over its file rows — for list views that resolve
 *  many sessions at once. */
export function dominantTelescopeByDate(objectId: string): Map<string, string> {
  const count = countByObjectStmt.get(objectId)?.n ?? 0;
  const cached = dominantTelescopeCache.get(objectId);
  if (cached && cached.count === count) return cached.map;

  const counts = new Map<string, Map<string, number>>();
  for (const row of selectByObjectStmt.all(objectId)) {
    if (!row.telescopeId) continue;
    const date = sessionDateForRow(row);
    if (!date) continue;
    let perDate = counts.get(date);
    if (!perDate) { perDate = new Map(); counts.set(date, perDate); }
    perDate.set(row.telescopeId, (perDate.get(row.telescopeId) ?? 0) + 1);
  }
  const out = new Map<string, string>();
  for (const [date, perDate] of counts) {
    let winner: string | null = null;
    let best = 0;
    for (const [id, n] of perDate) {
      if (n > best) { winner = id; best = n; }
    }
    if (winner) out.set(date, winner);
  }
  dominantTelescopeCache.set(objectId, { count, map: out });
  return out;
}

const deleteByRelPathStmt = db.prepare('DELETE FROM libraryFiles WHERE relPath = ?');
const deleteByObjectStmt = db.prepare('DELETE FROM libraryFiles WHERE objectId = ?');

export function deleteLibraryFileRow(relPath: string): void {
  deleteByRelPathStmt.run(relPath);
  // Every delete path in the library ends here, so the frame analysis cascade lives here too: a
  // measurement or a decision keyed by a path nothing can name again would outlive the file.
  forgetFrameRows(relPath);
}

export function deleteLibraryFileRowsForObject(objectId: string): void {
  // The paths have to be read before the rows go, so each file's frame analysis can be dropped with it.
  for (const row of getLibraryFilesForObject(objectId)) forgetFrameRows(row.relPath);
  forgetDeletedFrames(objectId);
  deleteByObjectStmt.run(objectId);
}

/** Drop the rows for one observing night. Resolved in JS rather than SQL
 *  because the night is derived (grouping toggle + override), not a column. */
export function deleteLibraryFileRowsForSession(objectId: string, date: string): number {
  const rows = getLibraryFilesForObject(objectId).filter(r => sessionDateForRow(r) === date);
  const tx = db.transaction((victims: LibraryFileRow[]) => {
    for (const r of victims) deleteLibraryFileRow(r.relPath);
  });
  tx(rows);
  forgetDeletedFrames(objectId, date);
  return rows.length;
}

const updatePathStmt = db.prepare(
  'UPDATE libraryFiles SET relPath = ?, fileName = ?, objectId = ? WHERE relPath = ?',
);

/**
 * Follow a file that moved or was renamed on disk.
 *
 * `toObjectRelPath` is the destination relative to the object folder, so it may
 * carry a session directory (`<session>/stacked.jpg`). `fileName` stays the
 * bare basename — it is the file's name, not its address, and the read paths
 * rely on that distinction.
 */
export function moveLibraryFileRow(
  fromRelPath: string,
  toObjectId: string,
  toFolderName: string,
  toObjectRelPath: string,
): void {
  const fileName = toObjectRelPath.slice(toObjectRelPath.lastIndexOf('/') + 1);
  const toRelPath = `${toFolderName}/${toObjectRelPath}`;
  updatePathStmt.run(toRelPath, fileName, toObjectId, fromRelPath);
  followPathKeyedRows(fromRelPath, toRelPath);
}

/** Everything else keyed by a file's library path. A move that skips one of these silently loses it: the keep or
 *  reject, the measurement, the favorite star, the solved coordinates. A row already at the destination is replaced. */
const PATH_KEYED = [
  ['frameMetrics', 'relPath'],
  ['frameReview', 'relPath'],
  ['frameMeasureFailures', 'relPath'],
  ['fileWcs', 'relPath'],
  ['fileGeometryEdits', 'relPath'],
  ['fileSolveFailures', 'relPath'],
  ['subFrameHeaderCache', 'relPath'],
  ['imageFavorites', 'imagePath'],
  ['journalEntries', 'filePath'],
] as const;

function followPathKeyedRows(fromRelPath: string, toRelPath: string): void {
  if (fromRelPath === toRelPath) return;
  for (const [table, column] of PATH_KEYED) {
    db.prepare(`UPDATE OR REPLACE ${table} SET ${column} = ? WHERE ${column} = ?`).run(toRelPath, fromRelPath);
  }
  bumpFrameAnalysisCache();
}

const setOverrideStmt = db.prepare(
  'UPDATE libraryFiles SET sessionDateOverride = ? WHERE relPath = ?',
);

/** Pin a file to a session date by hand. This is what the folder wizard's
 *  "unsorted" bucket and any later reassignment should use instead of
 *  rewriting the file's name to make the derivation come out right. */
export function setSessionDateOverride(relPath: string, date: string | null): void {
  setOverrideStmt.run(date, relPath);
}

const assignLinkedStmt = db.prepare(
  'UPDATE libraryFiles SET objectId = ?, objectIdOverride = ? WHERE relPath = ? AND sourceId IS NOT NULL',
);

/** Give linked files to another object and pin them there, so a rescan does not send them back. Only the index changes:
 *  the files stay where the user keeps them. */
export function assignLinkedFileRows(relPaths: readonly string[], objectId: string): void {
  for (const relPath of relPaths) assignLinkedStmt.run(objectId, objectId, relPath);
  bumpFrameAnalysisCache();
}

/**
 * Per-object lookup used by the read paths.
 *
 * Existence stays the filesystem's job and identity becomes the table's. Read
 * paths still enumerate the directory (files can be deleted, restored, or
 * dropped in by hand outside the app, and the table must never claim a file
 * that isn't there), then ask this resolver what each one *is*.
 *
 * `session()` falls back to the historical filename derivation whenever a file
 * has no row. That fallback is what makes this change safe to ship
 * incrementally: an object imported before the backfill, or a file a user
 * copied into a library folder by hand, behaves exactly as it did before.
 */
/**
 * Keys are **object-relative paths**, not bare filenames: `stacked.jpg` for a
 * flat object, `<sessionFolder>/stacked.jpg` for a nested one. This matters —
 * every Dwarf session folder contains a `stacked.jpg`, so a basename-keyed map
 * would collapse every session of an object onto one row. Callers that only
 * have a filename (a flat object) can pass it directly, since for a flat object
 * the two forms are identical.
 */
export interface FileIdentityResolver {
  session(relPath: string): string | null;
  role(relPath: string): LibraryFileRole;
  originalName(relPath: string): string;
  has(relPath: string): boolean;
}

/** Strip the leading `<folderName>/` from a stored relPath, leaving the path
 *  relative to the object folder. Object folder names never contain a slash,
 *  so the first separator is always the boundary. */
export function objectRelativePath(relPath: string): string {
  const slash = relPath.indexOf('/');
  return slash >= 0 ? relPath.slice(slash + 1) : relPath;
}

/** The columns a resolver reads. A narrower select than the whole row: it runs once per object per request. */
type ResolverRow = Pick<LibraryFileRow, 'relPath' | 'fileName' | 'role' | 'originalName' | 'captureDate' | 'captureTime' | 'sessionDateOverride' | 'sourceId'>;
const resolverRowsStmt = db.prepare<[string], ResolverRow>(
  'SELECT relPath, fileName, role, originalName, captureDate, captureTime, sessionDateOverride, sourceId FROM libraryFiles WHERE objectId = ?',
);

export function resolverFor(objectId: string): FileIdentityResolver {
  const byPath = new Map<string, ResolverRow>();
  for (const row of resolverRowsStmt.all(objectId)) {
    byPath.set(objectRelativePath(row.relPath), row);
  }
  // The historical fallback parses a *filename*, so a nested path has to be
  // reduced to its basename before it can be asked the old question.
  const baseOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);

  return {
    has: (relPath) => byPath.has(relPath),
    session: (relPath) => {
      const row = byPath.get(relPath);
      if (row) return sessionDateForRow(row);
      return sessionNightFor(parseFilename(baseOf(relPath)));
    },
    role: (relPath) => byPath.get(relPath)?.role ?? roleForFile(baseOf(relPath)),
    originalName: (relPath) => byPath.get(relPath)?.originalName ?? baseOf(relPath),
  };
}

// ─── Manifest (rebuild-from-disk) ────────────────────────────────────────────

/** Per-object sidecar holding this object's rows.
 *
 *  The original filesystem-as-database design had one real virtue worth
 *  keeping: the library was inspectable and rebuildable without the SQLite
 *  file. A per-file table gives that up unless the rows also live next to the
 *  files, so every write to the table is mirrored into this manifest and
 *  `rebuildFromManifests()` can restore the table from disk alone.
 *
 *  Dot-prefixed so `isRealFile` already rejects it everywhere. */
export const MANIFEST_NAME = '.nebulis-files.json';

interface ManifestShape {
  version: 1;
  objectId: string;
  updatedAt: string;
  files: Array<Omit<LibraryFileRow, 'id' | 'objectId'>>;
}

type ManifestFile = ManifestShape['files'][number];

/** Every role, as a lookup. `satisfies Record<LibraryFileRole, true>` is what
 *  makes this safe to guard with: adding a role to the union without adding it
 *  here is a compile error, so the guard below can never silently start
 *  rejecting a valid role. */
const LIBRARY_FILE_ROLES = {
  stacked: true,
  sub: true,
  thumbnail: true,
  preview: true,
  video: true,
  metadata: true,
  unknown: true,
} satisfies Record<LibraryFileRole, true>;

function isLibraryFileRole(value: unknown): value is LibraryFileRole {
  return typeof value === 'string' && Object.hasOwn(LIBRARY_FILE_ROLES, value);
}

/** A nullable TEXT-ish field: anything that isn't a string reads as absent. */
function optionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/**
 * Validate one manifest entry field by field.
 *
 * A manifest is a file sitting in the library folder — on a USB drive or a
 * network share, editable by hand, and possibly written by an older version of
 * this app. It is not our own DB row until it has been checked, so nothing here
 * trusts the JSON's shape. `relPath` and `fileName` are required (without them
 * there is no file to restore); everything else degrades to a null/default
 * rather than dropping an otherwise-recoverable row, which matches the
 * backfill's "record what's there" philosophy.
 */
function parseManifestFile(value: unknown): ManifestFile | null {
  if (!isRecord(value)) return null;
  const { relPath, fileName, originalName, bytes, importedAt } = value;
  if (typeof relPath !== 'string' || relPath.length === 0) return null;
  if (typeof fileName !== 'string' || fileName.length === 0) return null;
  return {
    relPath,
    fileName,
    originalName: typeof originalName === 'string' ? originalName : fileName,
    role: isLibraryFileRole(value.role) ? value.role : 'unknown',
    captureDate: optionalString(value.captureDate),
    captureTime: optionalString(value.captureTime),
    sessionDateOverride: optionalString(value.sessionDateOverride),
    telescopeId: optionalString(value.telescopeId),
    bytes: typeof bytes === 'number' && Number.isFinite(bytes) ? bytes : 0,
    sourcePath: optionalString(value.sourcePath),
    importedAt: typeof importedAt === 'string' ? importedAt : new Date().toISOString(),
    // Always null: writeObjectManifest never writes a linked row (see its own
    // comment), so a row restored from a manifest is always managed, whatever
    // a hand-edited or older-version manifest file might otherwise claim.
    sourceId: null,
    mtimeMs: null,
    missingSince: null,
  };
}

/** Parse a manifest file's text. Returns null for anything that isn't a v1
 *  manifest object, which includes the case a bare `JSON.parse` used to make
 *  fatal: valid JSON that is `null`, where reading `.version` off the result
 *  threw a TypeError and aborted the whole rebuild sweep. */
function parseManifest(text: string): ManifestShape | null {
  const root = parseJsonRecord(text);
  if (!root) return null;
  if (root.version !== 1) return null;
  if (typeof root.objectId !== 'string' || root.objectId.length === 0) return null;
  if (!Array.isArray(root.files)) return null;
  const rawFiles: unknown[] = root.files;
  const files: ManifestFile[] = [];
  for (const entry of rawFiles) {
    const parsed = parseManifestFile(entry);
    if (parsed) files.push(parsed);
  }
  return {
    version: 1,
    objectId: root.objectId,
    updatedAt: typeof root.updatedAt === 'string' ? root.updatedAt : '',
    files,
  };
}

export function writeObjectManifest(objectId: string, folderName: string): void {
  const objDir = path.join(getLibraryDir(), folderName);
  if (!fs.existsSync(objDir)) return;
  // Linked (non-copied) rows are excluded: a manifest is a "rebuild this
  // managed folder's DB rows from disk" recovery mechanism written *into*
  // that folder, but a linked row's file doesn't live in it — its source of
  // truth is a rescan against the linked source, not a sidecar sitting next
  // to files it doesn't describe. An object can have both kinds (contract:
  // "linked and imported files coexist"); only the managed half is manifested.
  const rows = getLibraryFilesForObject(objectId).filter(row => row.sourceId === null);
  const manifest: ManifestShape = {
    version: 1,
    objectId,
    updatedAt: new Date().toISOString(),
    // id and objectId are omitted: id is a local autoincrement that means
    // nothing on another machine, and objectId is already on the envelope.
    // sourceId/mtimeMs/missingSince are omitted too: every row here is
    // managed (filtered above), so they are always null and restoring one
    // from this manifest always produces a managed row — see
    // parseManifestFile's matching hard-coded nulls.
    files: rows.map(row => ({
      relPath: row.relPath,
      fileName: row.fileName,
      originalName: row.originalName,
      role: row.role,
      captureDate: row.captureDate,
      captureTime: row.captureTime,
      sessionDateOverride: row.sessionDateOverride,
      telescopeId: row.telescopeId,
      bytes: row.bytes,
      sourcePath: row.sourcePath,
      importedAt: row.importedAt,
      sourceId: null,
      mtimeMs: null,
      missingSince: null,
    })),
  };
  const dest = path.join(objDir, MANIFEST_NAME);
  const tmp = `${dest}.tmp`;
  try {
    // Write-then-rename so a crash mid-write can't leave a truncated manifest
    // that would silently lose rows on the next rebuild.
    fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2));
    fs.renameSync(tmp, dest);
  } catch (err) {
    // A manifest is a convenience, never the authority. Failing to write one
    // must not fail an import that already put the file on disk.
    console.warn('[libraryFiles] Could not write manifest for %s:', objectId, err instanceof Error ? err.message : err);
    try { fs.rmSync(tmp, { force: true }); } catch { /* best effort */ }
  }
}

/** Restore table rows from the on-disk manifests. Returns the number of rows
 *  restored. Only fills gaps: an object that already has rows is left alone. */
export function rebuildFromManifests(): number {
  const libraryDir = getLibraryDir();
  if (!fs.existsSync(libraryDir)) return 0;
  let restored = 0;
  for (const folderName of fs.readdirSync(libraryDir)) {
    if (isReservedLibraryDir(folderName)) continue;
    // The database is asked first: only a gap needs the disk, and on a network library every read of a manifest
    // that would be thrown away held up the whole server at each start (about 26 s measured).
    const owner = db
      .prepare<[string], { objectId: string }>('SELECT objectId FROM libraryObjects WHERE folderName = ? AND deleted = 0')
      .get(folderName);
    if (owner && hasRecordedFiles(owner.objectId)) continue;
    const manifestPath = path.join(libraryDir, folderName, MANIFEST_NAME);
    if (!fs.existsSync(manifestPath)) continue;
    let manifest: ManifestShape | null;
    try {
      manifest = parseManifest(fs.readFileSync(manifestPath, 'utf-8'));
    } catch {
      continue;
    }
    if (!manifest) continue;
    // The manifest's own `objectId` field can be stale — a boot migration may
    // have rekeyed the object (space-strip, alias fold) after the manifest was
    // last written. The directory the manifest sits in is the ground truth, so
    // bind to whatever `libraryObjects` row owns that folder; only fall back to
    // the manifest's field when no row claims the folder.
    const objectId = owner?.objectId ?? manifest.objectId;
    if (!owner && hasRecordedFiles(objectId)) continue;
    const tx = db.transaction(() => {
      for (const f of manifest.files) {
        // Skip rows whose file is no longer on disk — the manifest is a
        // record of intent, the filesystem is the record of fact.
        if (!fs.existsSync(path.join(libraryDir, f.relPath))) continue;
        insertFileStmt.run(
          objectId, f.relPath, f.fileName, f.originalName, f.role,
          f.captureDate, f.captureTime, f.sessionDateOverride, f.telescopeId,
          // No time in a manifest: the next index pass reads it from the file.
          f.bytes, null, f.sourcePath, f.importedAt,
        );
        restored++;
      }
    });
    tx();
  }
  return restored;
}

// ─── Backfill ────────────────────────────────────────────────────────────────

/**
 * Populate the table from an existing library.
 *
 * Deliberately reproduces the OLD derivation exactly (`sessionNightFor` over
 * `parseFilename`) rather than trying to do better. The point of the backfill
 * is that the first read after upgrading returns precisely what the last read
 * before upgrading did — the date stops being *derived* and starts being
 * *recorded*, and nothing else changes on that boundary. Improving a date is a
 * separate, opt-in action (re-import), not something a migration should do
 * silently to a user's library.
 *
 * One asymmetry worth knowing: the old derivation produced a rolled observing
 * night, while the column wants a raw capture date. Passing the rolled night
 * back through the roller would double-roll it, so the parsed raw date is
 * stored when there is one, and the rolled night is pinned as an override only
 * when the file has no parseable date of its own to re-derive from.
 *
 * Idempotent: objects that already have rows are skipped, so it is safe to
 * call on every boot.
 */
export function backfillLibraryFiles(): { objects: number; files: number } {
  const libraryDir = getLibraryDir();
  if (!fs.existsSync(libraryDir)) return { objects: 0, files: 0 };

  const objectRows = db.prepare<[], { objectId: string; folderName: string }>(
    'SELECT objectId, folderName FROM libraryObjects WHERE deleted = 0',
  ).all();

  let objects = 0;
  let files = 0;
  for (const { objectId, folderName } of objectRows) {
    if (hasRecordedFiles(objectId)) continue;
    const objDir = path.join(libraryDir, folderName);
    if (!fs.existsSync(objDir)) continue;

    let entries: string[];
    try {
      entries = fs.readdirSync(objDir);
    } catch {
      continue;
    }
    // `sky_`/`gallery_` are app-generated artwork, not captures. Every existing
    // read path already excludes them by prefix; keep them out of the table so
    // the table never reports a file the old code wouldn't have.
    const candidates = entries.filter(
      f => isRealFile(f) && !f.startsWith('sky_') && !f.startsWith('gallery_'),
    );
    if (candidates.length === 0) continue;

    const tx = db.transaction(() => {
      for (const fileName of candidates) {
        const parsed = parseFilename(fileName);
        const night = sessionNightFor(parsed);
        let bytes = 0;
        try { bytes = fs.statSync(path.join(objDir, fileName)).size; } catch { /* best effort */ }
        recordLibraryFile({
          objectId,
          folderName,
          fileName,
          // Pre-backfill the on-disk name is all we have. Anything renamed on
          // the way in lost its source name before this table existed; that is
          // unrecoverable and honestly recorded as "same as on disk".
          originalName: fileName,
          role: roleForFile(fileName),
          captureDate: parsed.date ?? null,
          captureTime: parsed.timestamp ? parsed.timestamp.slice(-6) : null,
          sessionDateOverride: parsed.date ? null : night,
          bytes,
        });
        files++;
      }
    });
    tx();
    writeObjectManifest(objectId, folderName);
    objects++;
  }
  return { objects, files };
}

/**
 * Give every linked row the same date convention as every other import path: `captureDate`/`captureTime`
 * are the RAW instant, and `sessionDateForRow` derives the observing night on read.
 *
 * Linked folders used to store the resolved night instead, so their rows carried a different meaning
 * from a managed row's, and readers had to guess between the two conventions (see sessionSubFrames.ts's
 * history: the guess produced a phantom 24-hours-early instant that could land inside the previous
 * night's session of the same object). This converts existing rows once:
 *
 *  - A name that carries a date recovers the raw date exactly — the linked scan itself derived its night
 *    from the file name first, so re-parsing the stored name is how the raw value comes back. Idempotent:
 *    a row already raw rewrites to the same value, and no write happens.
 *  - A name with no date (a bare `stacked.jpg`, or a date that came from FITS/folder/mtime) cannot recover
 *    its raw date without the source file. Its stored date is pinned in `sessionDateOverride`, which is
 *    exactly the night the app showed before, so read-time rolling cannot move it again. Setting the
 *    override is also the idempotency marker: those rows are skipped on every later boot.
 *
 * Runs at boot before any request reads the library. It touches only the database, so it does not need
 * the library directory to be reachable.
 */
export function migrateLinkedCaptureDates(): { rows: number; objectIds: string[] } {
  const rows = db.prepare<[], {
    id: number; objectId: string; fileName: string;
    captureDate: string | null; captureTime: string | null; sessionDateOverride: string | null;
  }>(
    `SELECT id, objectId, fileName, captureDate, captureTime, sessionDateOverride
       FROM libraryFiles
      WHERE sourceId IS NOT NULL AND captureDate IS NOT NULL AND sessionDateOverride IS NULL`,
  ).all();
  const updateRaw = db.prepare('UPDATE libraryFiles SET captureDate = ?, captureTime = ? WHERE id = ?');
  const pinNight = db.prepare('UPDATE libraryFiles SET sessionDateOverride = ? WHERE id = ?');
  const addSession = db.prepare('INSERT OR IGNORE INTO librarySessions (objectId, date) VALUES (?, ?)');
  /** The nights this migration leaves behind, per object, so every one gets its session row. */
  const nights = new Map<string, Set<string>>();
  const noteNight = (objectId: string, date: string | null, time: string | null, fileName: string): void => {
    if (!date) return;
    const night = observingNightDate(date, time, fileName);
    let set = nights.get(objectId);
    if (!set) nights.set(objectId, set = new Set());
    set.add(night);
  };
  let changed = 0;
  db.transaction(() => {
    for (const row of rows) {
      const parsed = parseFilename(row.fileName);
      if (parsed.date) {
        const time = parsed.timestamp ? parsed.timestamp.slice(9, 15) : row.captureTime;
        if (row.captureDate !== parsed.date || row.captureTime !== time) {
          updateRaw.run(parsed.date, time, row.id);
          changed++;
          noteNight(row.objectId, parsed.date, time, row.fileName);
        }
      } else {
        if (!row.captureDate) continue; // the query filters these out; keeps the type honest
        // No date in the name: keep the night shown today, pinned so read-time rolling leaves it alone.
        pinNight.run(row.captureDate, row.id);
        changed++;
        let set = nights.get(row.objectId);
        if (!set) nights.set(row.objectId, set = new Set());
        set.add(row.captureDate);
      }
    }
    // Make sure every derived night still has its session row. Stale ones are pruned by the next rescan
    // or heal; nothing is deleted here, because a night with no file may be a note-only session.
    // A row whose object is gone (a source removed while the file row survived) is skipped: the session
    // table's foreign key would reject it anyway.
    const objectExists = db.prepare<[string], { one: number }>('SELECT 1 AS one FROM libraryObjects WHERE objectId = ?');
    for (const [objectId, set] of nights) {
      if (!objectExists.get(objectId)) continue;
      for (const night of set) addSession.run(objectId, night);
    }
  })();
  return { rows: changed, objectIds: [...nights.keys()] };
}
