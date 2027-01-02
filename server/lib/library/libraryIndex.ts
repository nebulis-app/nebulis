/**
 * The library index: what is in the library, answered from the database.
 *
 * ── Why ─────────────────────────────────────────────────────────────────────
 * Every page that listed observations, nights or an object's files used to walk the
 * disk synchronously on each request (`listObjectFiles`). On a 40,000-file library
 * behind a Docker bind mount or an SMB share that was 15 seconds with the event loop
 * blocked the whole time, and the cost grew with the library and with how slow the
 * disk was. The `libraryFiles` table already holds one row per file, so read paths
 * ask it instead, and this module keeps it honest.
 *
 * ── The two halves ──────────────────────────────────────────────────────────
 * 1. {@link listIndexedEntries} is the read seam. For an object the reconciler has
 *    fully walked once (`libraryObjects.indexedAt`), it rebuilds the same
 *    `ObjectFileEntry[]` the walk returned from rows, with zero filesystem calls.
 *    Until then it falls back to the walk, so nothing vanishes while an upgraded
 *    install builds its index.
 * 2. {@link reconcileLibraryIndex} is the only code that reads the disk to learn what
 *    changed outside the app (a file copied in by hand, a file deleted in Finder).
 *    It is asynchronous, one folder at a time, yields between folders, and skips a
 *    folder whose modification time has not moved. A full pass ignores the
 *    modification times, because an SMB share can cache them.
 *
 * ── What it must never do ───────────────────────────────────────────────────
 * It never writes, renames or deletes anything on disk (manifests included, those
 * stay an import-time job) and it never drops a row. The worst failure is telling
 * the user a file is gone when the share merely dropped, so a row is marked
 * `missingSince` only when its folder was read successfully without it. An
 * unreachable root, an empty root, every object folder missing at once, or any read
 * error other than "not found" changes nothing and says so in the status.
 */
import fs from 'fs';
import path from 'path';
import db from '../db.js';
import { getLibraryDir } from '../libraryPath.js';
import { isLibraryBusy } from '../libraryBusy.js';
import { errnoCode } from '../errors.js';
import { log } from '../logger.js';
import { isHiddenOrSystemFile, observingNightDate, parseFilename, type ParsedFilename } from '../telescopeFiles.js';
import { extractDateFromSessionFolder, extractTimestampFromSessionFolder } from '../walkers/dwarfWalker.js';
import {
  isSessionFolderEntry,
  listObjectFiles,
  type LibraryLayout,
  type ObjectFileEntry,
} from './libraryLayout.js';
import { objectRelativePath, recordLibraryFiles, resolverFor, roleForFile, sessionDateForRow, type RecordFileInput } from './libraryFiles.js';

/** Mirrors the walk's depth cap inside a session folder (libraryLayout.ts MAX_SESSION_DEPTH). */
const MAX_DIR_DEPTH = 4;
/** How long a quick pass trusts folder modification times before a full pass is due. */
export const FULL_PASS_INTERVAL_MS = 7 * 86_400_000;

// ─── What a file name says, stored once ──────────────────────────────────────

/** Bump when parseFilename's answers change, so every row is re-derived by the next pass. */
// 2: ASIAIR names with a decimal camera angle (`_16.0deg_`, from a rotator) parse as subs.
export const PARSER_VERSION = 2;

/** The parts of a parsed file name the calendar reads, as stored on a row. */
export interface FileFacts {
  type: ParsedFilename['type'];
  extension: string;
  timestamp: string | undefined;
  isThumbnail: boolean;
}

/** The facts for a file name. The only place the stored columns are computed. */
export function deriveFileFacts(fileName: string): FileFacts {
  const p = parseFilename(fileName);
  return { type: p.type, extension: p.extension, timestamp: p.timestamp, isThumbnail: p.isThumbnail };
}

/** An entry listed from rows, with its facts when the row has them. */
export interface IndexedEntry extends ObjectFileEntry {
  facts?: FileFacts;
  /** Size and modification time from the row, when the index has read them. A reader that has both
   *  needs no `stat`, which on a network library costs milliseconds per file. */
  stat?: { size: number; mtimeMs: number };
}

/** A row's size and time as a reader wants them, or undefined when the index has not read the time yet. The time is
 *  kept exactly as `stat` gave it, so a reader that rounds it builds the same URL it built from the disk. */
export function rowStat(row: { bytes: number; mtimeMs: number | null }): { size: number; mtimeMs: number } | undefined {
  return row.mtimeMs === null ? undefined : { size: row.bytes, mtimeMs: row.mtimeMs };
}

/**
 * Size and modification time of library files from the index, keyed by relPath, for the ones the index has read and
 * not seen go missing. A caller that would otherwise `stat` each file (frame analysis checks a stored measurement
 * still matches its file) asks here first and stats only what is absent: on a network library a night of frames
 * cost a second and a half of stats, against one query here.
 */
export function indexedFileStats(relPaths: readonly string[]): Map<string, { size: number; mtimeMs: number }> {
  const out = new Map<string, { size: number; mtimeMs: number }>();
  const CHUNK = 500; // under SQLite's default bound-parameter limit
  for (let i = 0; i < relPaths.length; i += CHUNK) {
    const chunk = relPaths.slice(i, i + CHUNK);
    const rows = db.prepare<string[], { relPath: string; bytes: number; mtimeMs: number | null }>(
      `SELECT relPath, bytes, mtimeMs FROM libraryFiles
        WHERE missingSince IS NULL AND relPath IN (${chunk.map(() => '?').join(',')})`,
    ).all(...chunk);
    for (const row of rows) {
      const stat = rowStat(row);
      if (stat) out.set(row.relPath, stat);
    }
  }
  return out;
}

/** The facts for an entry: the stored ones when it has them, the parse otherwise. */
export function factsOf(entry: IndexedEntry): FileFacts {
  return entry.facts ?? deriveFileFacts(entry.fileName);
}

const PARSED_TYPES = new Set<string>(['stacked', 'sub', 'thumbnail', 'video', 'other']);
function isParsedType(value: string | null): value is FileFacts['type'] {
  return value !== null && PARSED_TYPES.has(value);
}

const staleFactsStmt = db.prepare<[number, number], { id: number; fileName: string }>(
  'SELECT id, fileName FROM libraryFiles WHERE parserVersion IS NOT ? LIMIT ?',
);
const writeFactsStmt = db.prepare(
  'UPDATE libraryFiles SET parsedType = ?, parsedExt = ?, parsedStamp = ?, parsedThumb = ?, parserVersion = ? WHERE id = ?',
);
const writeFactsBatch = db.transaction((rows: Array<{ id: number; fileName: string }>) => {
  for (const r of rows) {
    const f = deriveFileFacts(r.fileName);
    writeFactsStmt.run(f.type, f.extension, f.timestamp ?? null, f.isThumbnail ? 1 : 0, PARSER_VERSION, r.id);
  }
});

/** Derive facts for every row that has none, or has them from an older parser. Database only, in batches. */
export async function deriveStaleFacts(): Promise<number> {
  let total = 0;
  for (;;) {
    const batch = staleFactsStmt.all(PARSER_VERSION, 2000);
    if (batch.length === 0) return total;
    writeFactsBatch(batch);
    total += batch.length;
    await yieldToEventLoop();
  }
}

// ─── Read seam ───────────────────────────────────────────────────────────────

const indexedAtStmt = db.prepare<[string], { indexedAt: string | null }>(
  'SELECT indexedAt FROM libraryObjects WHERE objectId = ?',
);
interface LiveRow {
  relPath: string; fileName: string; bytes: number; mtimeMs: number | null;
  parsedType: string | null; parsedExt: string | null; parsedStamp: string | null; parsedThumb: number | null; parserVersion: number | null;
}
const liveRowsStmt = db.prepare<[string], LiveRow>(
  `SELECT relPath, fileName, bytes, mtimeMs, parsedType, parsedExt, parsedStamp, parsedThumb, parserVersion
     FROM libraryFiles WHERE objectId = ? AND sourceId IS NULL AND missingSince IS NULL ORDER BY relPath`,
);
/** Everything but the sub-frames, which are nearly all of a library and never a picture. */
const livePicturesStmt = db.prepare<[string], LiveRow & { captureDate: string | null; captureTime: string | null; sessionDateOverride: string | null }>(
  `SELECT relPath, fileName, bytes, mtimeMs, parsedType, parsedExt, parsedStamp, parsedThumb, parserVersion,
          captureDate, captureTime, sessionDateOverride
     FROM libraryFiles
    WHERE objectId = ? AND role IN ('stacked', 'preview', 'thumbnail', 'video', 'metadata', 'unknown')
      AND sourceId IS NULL AND missingSince IS NULL ORDER BY relPath`,
);
const folderSeenStmt = db.prepare<[string], { one: number }>(
  "SELECT 1 AS one FROM libraryDirScan WHERE objectId = ? AND dirRel = '' LIMIT 1",
);

const liveManagedRowStmt = db.prepare<[string], { one: number }>(
  'SELECT 1 AS one FROM libraryFiles WHERE objectId = ? AND +sourceId IS NULL AND missingSince IS NULL LIMIT 1',
);

/** True once the reconciler has fully walked this object's folder at least once. */
export function isObjectIndexed(objectId: string): boolean {
  return (indexedAtStmt.get(objectId)?.indexedAt ?? null) !== null;
}

/**
 * Whether an indexed object's folder existed when the index last looked. Replaces the
 * per-request `existsSync` on the read path. An object that is not indexed yet has no
 * answer, and callers keep using the disk for it.
 */
export function indexedFolderExists(objectId: string): boolean {
  return folderSeenStmt.get(objectId) !== undefined;
}

/**
 * Whether the object's folder is there, as the read paths ask before listing it. An indexed object
 * answers from the index (the folder existed when the reconciler last looked); an object that is not
 * indexed yet still asks the disk.
 */
export function objectFolderPresent(objectId: string, objDir: string): boolean {
  if (!isObjectIndexed(objectId)) return fs.existsSync(objDir);
  // Files can reach a folder the index last saw missing (a night moved onto an object that had only logged nights),
  // and their rows are there before the next pass is. A pass marks the rows of a folder that is gone, so a live row
  // means the folder is there.
  return indexedFolderExists(objectId) || liveManagedRowStmt.get(objectId) !== undefined;
}

/** The files the walk would have returned for this object, taken from rows. `extra` adds to each entry from its row. */
function entriesFromRows<R extends LiveRow, X>(rows: R[], layout: LibraryLayout, extra: (row: R) => X): (IndexedEntry & X)[] {
  const out: (IndexedEntry & X)[] = [];
  for (const row of rows) {
    const rel = objectRelativePath(row.relPath);
    const segments = rel.split('/');
    if (segments.some(s => s.startsWith('.'))) continue;
    const facts: FileFacts | undefined = row.parserVersion === PARSER_VERSION && isParsedType(row.parsedType)
      ? { type: row.parsedType, extension: row.parsedExt ?? '', timestamp: row.parsedStamp ?? undefined, isThumbnail: row.parsedThumb === 1 }
      : undefined;
    if (segments.length === 1) {
      out.push({ relPath: rel, fileName: row.fileName, sessionFolder: null, facts, stat: rowStat(row), ...extra(row) });
      continue;
    }
    // The walk never descends in a flat object, nor into processed/ and the other
    // reserved folders, though rows exist for files there.
    if (layout !== 'nested') continue;
    if (!isSessionFolderEntry(segments[0])) continue;
    if (segments.length - 1 > MAX_DIR_DEPTH) continue;
    out.push({ relPath: rel, fileName: row.fileName, sessionFolder: segments[0], facts, stat: rowStat(row), ...extra(row) });
  }
  return out;
}

/**
 * The read seam. Same shape as `listObjectFiles`, but an indexed object costs no
 * filesystem calls. `objDir` is only touched by the fallback.
 */
export function listIndexedEntries(objectId: string, objDir: string, layout: LibraryLayout): IndexedEntry[] {
  if (!isObjectIndexed(objectId)) return listObjectFiles(objDir, layout);
  return entriesFromRows(liveRowsStmt.all(objectId), layout, () => ({}));
}

/** The object's files other than sub-frames, each with its night: what a list of pictures needs. */
export function listIndexedPictures(objectId: string, objDir: string, layout: LibraryLayout): (IndexedEntry & { night: string | null })[] {
  if (isObjectIndexed(objectId)) return entriesFromRows(livePicturesStmt.all(objectId), layout, row => ({ night: sessionDateForRow(row) }));
  const identity = resolverFor(objectId);
  return listObjectFiles(objDir, layout).map(entry => ({ ...entry, night: identity.session(entry.relPath) }));
}

// ─── Status ──────────────────────────────────────────────────────────────────

export type LibraryIndexResult = 'ok' | 'partial' | 'unreachable' | 'busy';

export interface LibraryIndexStatus {
  running: boolean;
  objectsTotal: number;
  objectsIndexed: number;
  filesIndexed: number;
  filesMissing: number;
  lastQuickAt: string | null;
  lastFullAt: string | null;
  lastResult: LibraryIndexResult | null;
  lastError: string | null;
  rootReachable: boolean;
  /** Folders handled so far in the pass that is running, null when idle. */
  progress: { done: number; total: number } | null;
}

interface StateRow {
  lastQuickAt: string | null;
  lastFullAt: string | null;
  lastResult: string | null;
  lastError: string | null;
  rootReachable: number;
}

const stateStmt = db.prepare<[], StateRow>('SELECT * FROM libraryIndexState WHERE id = 1');
let progress: { done: number; total: number } | null = null;
let inFlight: Promise<LibraryIndexSummary> | null = null;
let inFlightFull = false;

function isResult(value: string | null): value is LibraryIndexResult {
  return value === 'ok' || value === 'partial' || value === 'unreachable' || value === 'busy';
}

/**
 * The managed files a pass did not find. The `+` keeps SQLite off the sourceId index: nearly every row has a null
 * sourceId, so that index means one table read per file, with the whole server waiting. Without it SQLite uses
 * idx_libraryFiles_missing, which holds only the missing files.
 */
const MISSING_MANAGED_FILES = 'FROM libraryFiles WHERE +sourceId IS NULL AND missingSince IS NOT NULL';

export function getLibraryIndexStatus(): LibraryIndexStatus {
  const state = stateStmt.get();
  const count = (sql: string): number => db.prepare<[], { n: number }>(sql).get()?.n ?? 0;
  const lastResult = state?.lastResult ?? null;
  const filesMissing = count(`SELECT COUNT(*) AS n ${MISSING_MANAGED_FILES}`);
  return {
    running: inFlight !== null,
    objectsTotal: count('SELECT COUNT(*) AS n FROM libraryObjects WHERE deleted = 0'),
    objectsIndexed: count('SELECT COUNT(*) AS n FROM libraryObjects WHERE deleted = 0 AND indexedAt IS NOT NULL'),
    // Counted from the sourceId index alone; asking for missingSince IS NULL here would read every row.
    filesIndexed: count('SELECT COUNT(*) AS n FROM libraryFiles WHERE sourceId IS NULL') - filesMissing,
    filesMissing,
    lastQuickAt: state?.lastQuickAt ?? null,
    lastFullAt: state?.lastFullAt ?? null,
    lastResult: isResult(lastResult) ? lastResult : null,
    lastError: state?.lastError ?? null,
    rootReachable: (state?.rootReachable ?? 1) === 1,
    progress,
  };
}

export interface MissingFileRow {
  objectId: string;
  /** Library-relative path (`<folder>/<object-relative path>`), what the disk is checked against. */
  relPath: string;
  fileName: string;
  bytes: number;
  /** When a pass first failed to find it. */
  missingSince: string;
}

export interface MissingFilesList {
  files: MissingFileRow[];
  /** Every missing file, which can be more than `files` when the list is capped. */
  total: number;
}

export const MISSING_FILES_LIMIT_DEFAULT = 500;
export const MISSING_FILES_LIMIT_MAX = 2000;

/**
 * The files counted as `filesMissing`: what the index holds but a pass did not find on disk. Same filter as the count,
 * so the list always adds up to the number on the card. Ordered by object then path so a folder's files sit together.
 */
export function listMissingFiles(limit: number = MISSING_FILES_LIMIT_DEFAULT): MissingFilesList {
  const capped = Math.min(Math.max(Math.trunc(limit) || MISSING_FILES_LIMIT_DEFAULT, 1), MISSING_FILES_LIMIT_MAX);
  const files = db.prepare<[number], MissingFileRow>(
    `SELECT objectId, relPath, fileName, bytes, missingSince ${MISSING_MANAGED_FILES}
     ORDER BY objectId, relPath LIMIT ?`,
  ).all(capped);
  const total = db.prepare<[], { n: number }>(
    `SELECT COUNT(*) AS n ${MISSING_MANAGED_FILES}`,
  ).get()?.n ?? 0;
  return { files, total };
}

/** True when the weekly full pass is due (or has never run). */
export function isFullPassDue(now: number = Date.now()): boolean {
  const last = stateStmt.get()?.lastFullAt ?? null;
  if (!last) return true;
  const at = Date.parse(last);
  return !Number.isFinite(at) || now - at >= FULL_PASS_INTERVAL_MS;
}

// ─── Deriving a row for a file the app did not import ────────────────────────

/**
 * The observing night a session folder stands for, derived the way an import does
 * (import.ts dwarfFolderNightDate): a Dwarf folder's own start time, or the canonical
 * `YYYY-MM-DD_HH-MM-SS` folder a SeeStar import builds. Null when the name says nothing.
 */
export function nightFromSessionFolder(sessionFolder: string): string | null {
  const dwarfDate = extractDateFromSessionFolder(sessionFolder);
  if (dwarfDate) {
    const ts = extractTimestampFromSessionFolder(sessionFolder);
    const hms = ts?.match(/(\d{2})-(\d{2})-(\d{2})(?:-\d+)?$/);
    return observingNightDate(dwarfDate, hms ? `${hms[1]}${hms[2]}${hms[3]}` : null);
  }
  const canonical = sessionFolder.match(/^(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})$/);
  if (canonical) return observingNightDate(canonical[1], `${canonical[2]}${canonical[3]}${canonical[4]}`);
  return null;
}

/** Whether a file belongs in the table at all: image, FITS, video or a known sidecar,
 *  never OS junk or the app's own `sky_` and `gallery_` artwork. */
function isIndexable(fileName: string, atObjectRoot: boolean): boolean {
  if (isHiddenOrSystemFile(fileName)) return false;
  if (atObjectRoot && (fileName.startsWith('sky_') || fileName.startsWith('gallery_'))) return false;
  return roleForFile(fileName) !== 'unknown';
}

// ─── The reconciler ──────────────────────────────────────────────────────────

export interface LibraryIndexOptions {
  /** Ignore folder modification times and list every folder. */
  full?: boolean;
  /** Only these objects. Omit for the whole library. */
  objectIds?: readonly string[];
  /** Why the pass runs, for the log. */
  reason?: string;
}

export interface LibraryIndexSummary {
  result: LibraryIndexResult;
  full: boolean;
  objectsChecked: number;
  objectsIndexed: number;
  filesAdded: number;
  filesMarkedMissing: number;
  filesRestored: number;
  error: string | null;
}

interface ObjectRow {
  objectId: string;
  folderName: string | null;
  layout: string | null;
  indexedAt: string | null;
}

interface ManagedRow {
  relPath: string;
  missingSince: string | null;
}

interface ManagedRows {
  /** Rows that live under the object's current folder, keyed object-relative. */
  current: Map<string, ManagedRow>;
  /** Rows left under an old folder name after a rename/reclassification. */
  misplaced: ManagedRow[];
}

interface ObjectPlan {
  adds: RecordFileInput[];
  missing: string[];
  restored: string[];
  /** Folders listed this pass (written to libraryDirScan), and folders that vanished. */
  scanned: Array<{ dirRel: string; parentRel: string | null; mtimeMs: number }>;
  vanishedDirs: string[];
}

/** One macrotask turn, so a long pass never starves requests. */
function yieldToEventLoop(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve));
}

function dirOfRel(objRel: string): string {
  const slash = objRel.lastIndexOf('/');
  return slash < 0 ? '' : objRel.slice(0, slash);
}

/** A read error that says "this path does not exist", as opposed to "I could not look". */
function isNotFound(err: unknown): boolean {
  const code = errnoCode(err);
  return code === 'ENOENT' || code === 'ENOTDIR';
}

class ObjectUnreadable extends Error {}

/**
 * Walk one object's folder and work out what to change, without changing anything.
 * Throws {@link ObjectUnreadable} on any error that is not "not found", and
 * `ENOENT` when the object folder itself is gone.
 */
async function planObject(
  object: ObjectRow,
  libraryDir: string,
  full: boolean,
  managedRows: ManagedRows,
): Promise<ObjectPlan> {
  const folderName = object.folderName || object.objectId;
  const managed = managedRows.current;
  const objDir = path.join(libraryDir, folderName);
  const nested = object.layout === 'nested';
  const useMtimes = !full && object.indexedAt !== null;

  const storedDirs = new Map<string, { parentRel: string | null; mtimeMs: number }>();
  for (const r of db.prepare<[string], { dirRel: string; parentRel: string | null; mtimeMs: number }>(
    'SELECT dirRel, parentRel, mtimeMs FROM libraryDirScan WHERE objectId = ?',
  ).all(object.objectId)) storedDirs.set(r.dirRel, { parentRel: r.parentRel, mtimeMs: r.mtimeMs });

  // A row outside the object's current folder can never be found by this walk. This happens when a merge moves the
  // bytes but an old relPath row survives. Keep it separate from the object-relative map: folding both paths through
  // objectRelativePath() used to make the stale row and its live replacement collide, so the full pass saw neither as
  // missing and every indexed read listed the frame twice.
  const plan: ObjectPlan = {
    adds: [],
    missing: managedRows.misplaced.filter(r => !r.missingSince).map(r => r.relPath),
    restored: [],
    scanned: [],
    vanishedDirs: [],
  };
  // Directory (object-relative) -> the file names found in it, for the dirs listed this pass.
  const listed = new Map<string, Set<string>>();

  const visit = async (dirRel: string, parentRel: string | null, depth: number): Promise<void> => {
    const abs = dirRel ? path.join(objDir, dirRel) : objDir;
    let mtimeMs: number;
    try {
      mtimeMs = (await fs.promises.stat(abs)).mtimeMs;
    } catch (err) {
      if (isNotFound(err) && dirRel !== '') { plan.vanishedDirs.push(dirRel); return; }
      if (isNotFound(err)) throw err;
      throw new ObjectUnreadable(err instanceof Error ? err.message : String(err));
    }

    const stored = storedDirs.get(dirRel);
    if (useMtimes && stored && stored.mtimeMs === mtimeMs) {
      // Unchanged: trust its rows, and still descend into the folders it is known to hold.
      for (const [childRel, c] of storedDirs) {
        if (c.parentRel === dirRel && childRel !== dirRel) await visit(childRel, dirRel, depth + 1);
      }
      return;
    }

    const names = new Set<string>();
    const subdirs: string[] = [];
    try {
      const dir = await fs.promises.opendir(abs);
      for await (const ent of dir) {
        if (ent.name.startsWith('.')) continue;
        if (ent.isFile()) { names.add(ent.name); continue; }
        if (!ent.isDirectory()) continue;
        if (!nested) continue;
        // Only the object level has reserved folders (processed/ and friends); inside a session
        // folder every directory is a device sub-folder, as in the walk.
        if (depth === 0 && !isSessionFolderEntry(ent.name)) continue;
        if (depth >= MAX_DIR_DEPTH) continue;
        subdirs.push(ent.name);
      }
    } catch (err) {
      if (isNotFound(err) && dirRel !== '') { plan.vanishedDirs.push(dirRel); return; }
      if (isNotFound(err)) throw err;
      throw new ObjectUnreadable(err instanceof Error ? err.message : String(err));
    }

    listed.set(dirRel, names);
    plan.scanned.push({ dirRel, parentRel, mtimeMs });

    const segments = dirRel === '' ? [] : dirRel.split('/');
    const sessionFolder = segments[0] ?? null;
    for (const name of names) {
      const objRel = dirRel ? `${dirRel}/${name}` : name;
      const existing = managed.get(objRel);
      if (existing) {
        if (existing.missingSince) plan.restored.push(existing.relPath);
        continue;
      }
      if (!isIndexable(name, dirRel === '')) continue;
      const parsed = parseFilename(name);
      // Only a file new to the index is statted, once, so a pass over a settled library does no per-file work.
      let bytes = 0;
      let fileMtimeMs: number | null = null;
      try {
        const st = await fs.promises.stat(path.join(abs, name));
        bytes = st.size;
        fileMtimeMs = st.mtimeMs;
      } catch { /* vanished mid-pass: recorded as empty, marked missing next pass */ }
      plan.adds.push({
        objectId: object.objectId,
        folderName,
        sessionFolder: dirRel || null,
        fileName: name,
        bytes,
        mtimeMs: fileMtimeMs,
        role: roleForFile(name, { fromSubFolder: /_sub$/i.test(sessionFolder ?? '') }),
        captureDate: parsed.date ?? null,
        captureTime: parsed.timestamp ? parsed.timestamp.slice(-6) : null,
        // Nested files carry no date of their own, their folder does. A file with neither stays
        // undated, which is how the walk has always treated it.
        sessionDateOverride: parsed.date || !sessionFolder ? null : nightFromSessionFolder(sessionFolder),
      });
    }

    await yieldToEventLoop();
    for (const sub of subdirs) await visit(dirRel ? `${dirRel}/${sub}` : sub, dirRel, depth + 1);

    // A folder this one used to hold that no longer exists.
    for (const [childRel, c] of storedDirs) {
      if (c.parentRel !== dirRel || childRel === dirRel) continue;
      const childName = childRel.slice(childRel.lastIndexOf('/') + 1);
      if (!subdirs.includes(childName) && !plan.vanishedDirs.includes(childRel)) plan.vanishedDirs.push(childRel);
    }
  };

  await visit('', null, 0);

  // Rows whose folder was listed this pass and whose file was not in it.
  for (const [objRel, row] of managed) {
    if (row.missingSince) continue;
    const names = listed.get(dirOfRel(objRel));
    if (!names) continue;
    if (!names.has(objRel.slice(objRel.lastIndexOf('/') + 1))) plan.missing.push(row.relPath);
  }
  // Rows under a folder that has gone.
  for (const dirRel of plan.vanishedDirs) {
    for (const [objRel, row] of managed) {
      if (row.missingSince || plan.missing.includes(row.relPath)) continue;
      if (objRel.startsWith(`${dirRel}/`)) plan.missing.push(row.relPath);
    }
  }
  return plan;
}

const markMissingStmt = db.prepare(
  'UPDATE libraryFiles SET missingSince = ? WHERE relPath = ? AND sourceId IS NULL AND missingSince IS NULL',
);
const restoreStmt = db.prepare(
  'UPDATE libraryFiles SET missingSince = NULL WHERE relPath = ? AND sourceId IS NULL AND missingSince IS NOT NULL',
);
const upsertDirStmt = db.prepare(
  `INSERT INTO libraryDirScan (objectId, dirRel, parentRel, mtimeMs, scannedAt) VALUES (?, ?, ?, ?, ?)
   ON CONFLICT(objectId, dirRel) DO UPDATE SET parentRel = excluded.parentRel, mtimeMs = excluded.mtimeMs, scannedAt = excluded.scannedAt`,
);
// substr, not LIKE: session folder names are full of underscores, which LIKE treats as wildcards.
const deleteDirTreeStmt = db.prepare(
  'DELETE FROM libraryDirScan WHERE objectId = ? AND (dirRel = ? OR substr(dirRel, 1, ?) = ?)',
);
const deleteAllDirsStmt = db.prepare('DELETE FROM libraryDirScan WHERE objectId = ?');
const setIndexedStmt = db.prepare('UPDATE libraryObjects SET indexedAt = ? WHERE objectId = ?');

function managedRows(object: ObjectRow): ManagedRows {
  const current = new Map<string, ManagedRow>();
  const misplaced: ManagedRow[] = [];
  const folderName = object.folderName || object.objectId;
  // Folder names match without regard to case, as everywhere else (COLLATE NOCASE): on macOS `m31/` and `M31/` are
  // one folder, and a row must not be marked missing for the case of its folder name.
  const prefix = `${folderName}/`;
  for (const r of db.prepare<[string], { relPath: string; missingSince: string | null }>(
    'SELECT relPath, missingSince FROM libraryFiles WHERE objectId = ? AND sourceId IS NULL',
  ).all(object.objectId)) {
    const head = r.relPath.slice(0, prefix.length);
    if (head === prefix || head.toLowerCase() === prefix.toLowerCase()) current.set(r.relPath.slice(prefix.length), r);
    else misplaced.push(r);
  }
  return { current, misplaced };
}

const applyPlan = db.transaction((object: ObjectRow, plan: ObjectPlan, folderGone: boolean) => {
  const now = new Date().toISOString();
  recordLibraryFiles(plan.adds);
  for (const relPath of plan.missing) markMissingStmt.run(now, relPath);
  for (const relPath of plan.restored) restoreStmt.run(relPath);
  if (folderGone) {
    deleteAllDirsStmt.run(object.objectId);
  } else {
    for (const dirRel of plan.vanishedDirs) deleteDirTreeStmt.run(object.objectId, dirRel, dirRel.length + 1, `${dirRel}/`);
    for (const d of plan.scanned) upsertDirStmt.run(object.objectId, d.dirRel, d.parentRel, d.mtimeMs, now);
  }
  setIndexedStmt.run(now, object.objectId);
});

function recordState(patch: Partial<Record<'lastQuickAt' | 'lastFullAt' | 'lastResult' | 'lastError', string | null>> & { rootReachable?: boolean }): void {
  const sets: string[] = [];
  const values: Array<string | number | null> = [];
  for (const key of ['lastQuickAt', 'lastFullAt', 'lastResult', 'lastError'] as const) {
    if (key in patch) { sets.push(`${key} = ?`); values.push(patch[key] ?? null); }
  }
  if (patch.rootReachable !== undefined) { sets.push('rootReachable = ?'); values.push(patch.rootReachable ? 1 : 0); }
  if (sets.length === 0) return;
  db.prepare(`UPDATE libraryIndexState SET ${sets.join(', ')} WHERE id = 1`).run(...values);
}

// ─── Sizes and modification times ────────────────────────────────────────────

const STAT_POOL = 8;
const STAT_BATCH = 400;
const writeStatStmt = db.prepare('UPDATE libraryFiles SET bytes = ?, mtimeMs = ? WHERE id = ?');
const writeStatBatch = db.transaction((rows: Array<{ id: number; bytes: number; mtimeMs: number }>) => {
  for (const r of rows) writeStatStmt.run(r.bytes, r.mtimeMs, r.id);
});

/**
 * Read the size and modification time of managed files into their rows, so the read paths never `stat` a file per
 * request. A quick pass reads only rows that have no time yet (a fresh import, or a library indexed before the column
 * was filled); a full pass reads every live row again, which is how a picture replaced by hand on the share gets its
 * new time. Asynchronous, a few files at a time, and database only on the write side. A file that cannot be read is
 * left as it was: marking it missing is the folder walk's job.
 */
async function refreshFileStats(libraryDir: string, full: boolean, wanted: ReadonlySet<string> | null): Promise<number> {
  const rows = db.prepare<[], { id: number; objectId: string; relPath: string; bytes: number; mtimeMs: number | null }>(
    `SELECT id, objectId, relPath, bytes, mtimeMs FROM libraryFiles
      WHERE sourceId IS NULL AND missingSince IS NULL${full ? '' : ' AND mtimeMs IS NULL'}`,
  ).all().filter(r => !wanted || wanted.has(r.objectId));
  let updated = 0;
  for (let start = 0; start < rows.length; start += STAT_BATCH) {
    if (isLibraryBusy()) break;
    const batch = rows.slice(start, start + STAT_BATCH);
    const changed: Array<{ id: number; bytes: number; mtimeMs: number }> = [];
    let next = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const row = batch[next++];
        if (!row) return;
        try {
          const st = await fs.promises.stat(path.join(libraryDir, row.relPath));
          const mtimeMs = st.mtimeMs;
          if (row.mtimeMs !== mtimeMs || row.bytes !== st.size) changed.push({ id: row.id, bytes: st.size, mtimeMs });
        } catch { /* unreadable right now: keep what the row has */ }
      }
    };
    await Promise.all(Array.from({ length: STAT_POOL }, worker));
    if (changed.length > 0) writeStatBatch(changed);
    updated += changed.length;
    await yieldToEventLoop();
  }
  return updated;
}

function emptySummary(full: boolean): LibraryIndexSummary {
  return { result: 'ok', full, objectsChecked: 0, objectsIndexed: 0, filesAdded: 0, filesMarkedMissing: 0, filesRestored: 0, error: null };
}

async function runPass(opts: LibraryIndexOptions): Promise<LibraryIndexSummary> {
  const full = opts.full === true;
  const summary = emptySummary(full);
  const libraryDir = getLibraryDir();
  const scoped = opts.objectIds !== undefined;

  if (isLibraryBusy()) {
    summary.result = 'busy';
    return summary;
  }

  // The root must be readable, and an empty root where objects were indexed is an unplugged
  // drive's mount point, not a library that lost everything.
  let rootEntries: string[];
  try {
    rootEntries = await fs.promises.readdir(libraryDir);
  } catch (err) {
    summary.result = 'unreachable';
    summary.error = err instanceof Error ? err.message : String(err);
    recordState({ lastResult: 'unreachable', lastError: summary.error, rootReachable: false });
    log.warn({ err: summary.error }, '[library-index] library folder not readable, nothing changed');
    return summary;
  }

  const wanted = opts.objectIds ? new Set(opts.objectIds) : null;
  const objects = db.prepare<[], ObjectRow>(
    'SELECT objectId, folderName, layout, indexedAt FROM libraryObjects WHERE deleted = 0 ORDER BY objectId',
  ).all().filter(o => !wanted || wanted.has(o.objectId));

  const hasRowsStmt = db.prepare<[string], { one: number }>(
    'SELECT 1 AS one FROM libraryFiles WHERE objectId = ? AND sourceId IS NULL AND missingSince IS NULL LIMIT 1',
  );
  const visibleRoot = rootEntries.filter(n => !n.startsWith('.'));
  if (visibleRoot.length === 0 && objects.some(o => hasRowsStmt.get(o.objectId) !== undefined)) {
    summary.result = 'unreachable';
    summary.error = 'The library folder is empty';
    recordState({ lastResult: 'unreachable', lastError: summary.error, rootReachable: false });
    log.warn('[library-index] library folder is empty but objects are indexed, nothing changed');
    return summary;
  }

  progress = { done: 0, total: objects.length };
  const gone: Array<{ object: ObjectRow; plan: ObjectPlan }> = [];
  let withRows = 0;

  for (const object of objects) {
    if (isLibraryBusy()) { summary.result = 'busy'; break; }
    const managed = managedRows(object);
    const hasLiveRows = [...managed.current.values(), ...managed.misplaced].some(r => !r.missingSince);
    if (hasLiveRows) withRows++;
    try {
      const plan = await planObject(object, libraryDir, full, managed);
      applyPlan(object, plan, false);
      summary.filesAdded += plan.adds.length;
      summary.filesMarkedMissing += plan.missing.length;
      summary.filesRestored += plan.restored.length;
      summary.objectsIndexed++;
    } catch (err) {
      if (isNotFound(err)) {
        // The object's own folder is not there. Held until the end: if every folder with files
        // is missing, that is the share, not the user.
        gone.push({ object, plan: { adds: [], missing: [...managed.current.values(), ...managed.misplaced].filter(r => !r.missingSince).map(r => r.relPath), restored: [], scanned: [], vanishedDirs: [] } });
        if (!hasLiveRows) { applyPlan(object, { adds: [], missing: [], restored: [], scanned: [], vanishedDirs: [] }, true); summary.objectsIndexed++; }
      } else {
        summary.result = 'unreachable';
        summary.error = err instanceof Error ? err.message : String(err);
        log.warn({ err: summary.error, objectId: object.objectId }, '[library-index] folder could not be read, pass stopped');
        break;
      }
    }
    summary.objectsChecked++;
    progress = { done: summary.objectsChecked, total: objects.length };
    await yieldToEventLoop();
  }

  if (summary.result === 'ok') {
    const gonesWithRows = gone.filter(g => g.plan.missing.length > 0);
    if (gonesWithRows.length > 0 && gonesWithRows.length === withRows) {
      summary.result = 'unreachable';
      summary.error = 'Every object folder is missing';
      log.warn('[library-index] every object folder is missing, treating the library as unreachable');
    } else {
      for (const g of gonesWithRows) {
        applyPlan(g.object, g.plan, true);
        summary.filesMarkedMissing += g.plan.missing.length;
        summary.objectsIndexed++;
      }
    }
  }

  // Database only, so it is safe whatever happened on the disk: rows added by an import, renamed files, a parser bump.
  if (summary.result !== 'unreachable') await deriveStaleFacts();
  if (summary.result === 'ok') await refreshFileStats(libraryDir, full, wanted);

  const now = new Date().toISOString();
  if (summary.result === 'unreachable') {
    recordState({ lastResult: 'unreachable', lastError: summary.error, rootReachable: false });
  } else if (!scoped && summary.result === 'ok') {
    recordState({
      lastQuickAt: now,
      ...(full ? { lastFullAt: now } : {}),
      lastResult: 'ok',
      lastError: null,
      rootReachable: true,
    });
  } else if (summary.result === 'ok') {
    recordState({ rootReachable: true });
  }
  log.info({ ...summary, reason: opts.reason ?? null }, '[library-index] pass finished');
  return summary;
}

/**
 * Bring the index up to date with the disk. One pass at a time: a call made while a pass
 * runs returns that pass's result instead of starting another.
 */
export function reconcileLibraryIndex(opts: LibraryIndexOptions = {}): Promise<LibraryIndexSummary> {
  if (inFlight) {
    // A full pass asked for while a quick one runs must still happen, once the quick one is done.
    if (opts.full === true && !inFlightFull) return inFlight.then(() => reconcileLibraryIndex(opts));
    return inFlight;
  }
  inFlightFull = opts.full === true;
  const run = runPass(opts)
    .catch((err: unknown): LibraryIndexSummary => {
      const message = err instanceof Error ? err.message : String(err);
      log.warn({ err: message }, '[library-index] pass failed');
      recordState({ lastResult: 'partial', lastError: message });
      return { ...emptySummary(opts.full === true), result: 'partial', error: message };
    })
    .finally(() => {
      inFlight = null;
      progress = null;
    });
  inFlight = run;
  return run;
}

/** Test seam: forget the in-memory pass state. */
export function resetLibraryIndexForTests(): void {
  inFlight = null;
  progress = null;
}
