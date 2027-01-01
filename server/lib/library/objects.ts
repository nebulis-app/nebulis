/**
 * Library — core object domain.
 *
 * Owns the shared SQLite prepared statements (`stmts`), database migrations,
 * library-wide constants, and object-level CRUD/query helpers used across the
 * other library/* modules.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getLibraryDir } from '../libraryPath.js';
import type { Statement } from 'better-sqlite3';
import db from '../db.js';
import { getSettingsData } from '../telescopes.js';
import type { TransportKind } from '../telescopeTransports.js';
import {
  parseFilename,
  normalizeCatalogId,
  isRealFile,
} from '../telescopeFiles.js';
import { resolveCanonicalId, expandSearchAliases, getAliasesForCanonical, normalizeDesignation, isDesignationShaped } from '../catalogAliases.js';
import { getCatalogEntry } from '../catalogLookup.js';
import { getOverride } from '../catalogOverrides.js';
import { getBaseCatalogEntry } from '../../data/catalog.js';
import { DSO_RECORDS, recordFor } from '../../data/dsoCatalogData.js';
import { parseNicknames } from './nicknames.js';
import { parseGalleryCrop } from './galleryCrop.js';
import { SOLAR_SYSTEM_LOOKUP_KEYS } from '../../data/solar-system-catalog.js';
import { parseFitsHeader } from '../fitsParser.js';
import { log } from '../logger.js';
import { fetchWikipediaSummary } from '../wikipedia.js';
import { getCuratedDescription } from '../curatedDescriptions.js';
import { getLibraryObjectFilterTags } from './objectFilters.js';
import { isEnrichmentCoolingDown } from './enrichmentCooldown.js';
import { isReservedLibraryDir } from './archiveFolders.js';
import { resolveLibraryFile, LinkedFileReadOnlyError } from './fileResolver.js';
import { dropImageVersions, ownerKeysWithVersions } from './imageVersions.js';
import { removeEdit } from '../imageEdit/versions.js';
import {
  resolverFor,
  deleteLibraryFileRow,
  deleteLibraryFileRowsForObject,
  moveLibraryFileRow,
  writeObjectManifest,
  getLibraryFilesForObject,
  sessionDateForRow,
} from './libraryFiles.js';
import { existingSpelling } from './importObjectId.js';
import { listObjectFiles, getObjectLayout } from './libraryLayout.js';
import { forEachAtOnce, removeFile, removeFolder } from './libraryTrash.js';
import { listIndexedEntries, objectFolderPresent } from './libraryIndex.js';
import { rekeyLibraryObject } from './libraryRekey.js';
import { consolidateObjectFolder } from './libraryConsolidate.js';
import { setDesignationRedirect } from './designationRedirects.js';
import { deleteCaptureInfoForObject } from './captureInfo.js';
import { getStartrailsObjectId, patchStartrailsObjectMeta } from './dwarfStartrails.js';
import { getVideosObjectId, patchVideosObjectMeta } from './dwarfVideos.js';
import { WIDE_CAPTURES, getWideCaptureObjectId, patchWideCaptureObjectMeta } from './seestarWideCapture.js';
import { isMilkyWayName, MILKY_WAY_DESCRIPTION, MILKY_WAY_WIKI_URL } from '../milkyWayCuration.js';
import { looksLikeComet, isMovingObject } from './movingObject.js';
import { tidyUnknownName } from './tidyName.js';
import { picturedNightCounts } from './picturedNights.js';

// ─── Types ──────────────────────────────────────────────────────────────────

/** Where a target sits in the user's own processing pipeline (Siril/PixInsight/etc.).
 *
 *  It follows what the object holds (`syncProcessingStatus`): a processed image or an uploaded processing project file
 *  makes it "processed"; without one, a project that is not finished makes it "processing", and nothing at all
 *  "unprocessed". The user can still set any status by hand (a re-edit under way is "processing"); it holds until one of
 *  those next changes. */
export type ProcessingStatus = 'unprocessed' | 'processing' | 'processed';
export const PROCESSING_STATUSES: readonly ProcessingStatus[] = ['unprocessed', 'processing', 'processed'];
export function isProcessingStatus(value: unknown): value is ProcessingStatus {
  return typeof value === 'string' && PROCESSING_STATUSES.some((entry) => entry === value);
}

export interface LibraryIndex {
  version: number;
  objects: Record<string, LibraryObjectMeta>;
  lastImport: string | null;
}

export interface LibraryObjectMeta {
  folderName: string;
  sessions: string[];      // YYYY-MM-DD array
  fileCount: number;
  lastImport: string;      // ISO date
  deleted?: boolean;
  deletedAt?: string;      // ISO date
  deletedSessions?: string[];  // YYYY-MM-DD dates that must never be re-imported
}

// Row shape for libraryObjects after all migrations are applied. SQL trust
// boundary: columns are enforced by the CREATE TABLE + ALTER TABLE statements
// that run at module load (see migrationColumns below).
export interface LibraryObjectRow {
  objectId: string;
  folderName: string;
  fileCount: number;
  lastImport: string;
  deleted: number;
  deletedAt: string | null;
  galleryImage: string | null;
  galleryImageUserSet: number;
  /** JSON `{x,y,zoom}` — see GalleryCrop in gallery.ts. Null = uncropped. */
  galleryCrop: string | null;
  catalogId: string | null;
  objectName: string | null;
  objectType: string | null;
  constellation: string | null;
  description: string | null;
  magnitude: number | null;
  ra: string | null;
  dec: string | null;
  distanceLy: number | null;
  wikiUrl: string | null;
  sizeArcmin: string | null;
  /** JSON array of extra names learned from folder names; see nicknames.ts. */
  nicknames: string | null;
  primaryTelescopeId: string | null;
  /** See `ProcessingStatus` above. `NOT NULL DEFAULT 'unprocessed'` at the
   *  column level, so this is never actually NULL in practice — typed as the
   *  narrower `ProcessingStatus` at the row level would be a lie about what
   *  SQLite's type affinity actually enforces (nothing stops a stray value
   *  reaching the column outside `setProcessingStatus`), so it stays a plain
   *  string here and is narrowed with `isProcessingStatus` at the one read
   *  site that exposes it (`getLocalObjects`). */
  processingStatus: string;
}

export interface LibrarySessionRow {
  objectId: string;
  date: string;
  telescopeId: string | null;
  temperature: number | null;
  cloudCover: number | null;
  humidity: number | null;
  windSpeed: number | null;
  dewPoint: number | null;
  visibility: number | null;
  precipProb: number | null;
  sessionImage: string | null;
  /** Which observing site this session was captured from. NULL = not explicitly
   *  tagged, in which case the location comes from the capture files and only
   *  then from the default site. See server/lib/library/sessionLocation.ts. */
  siteId: string | null;
  /** Where the cached weather above was fetched. NULL predates the columns. */
  weatherLat: number | null;
  weatherLon: number | null;
  /** Optical train the user chose for this session; NULL = let the files
   *  decide. See server/lib/library/sessionOptics.ts. */
  opticalConfigId: string | null;
  /** FOCALLEN from the session's FITS, cached once `focalResolved` is 1. */
  fileFocalMm: number | null;
  focalResolved: number;
}

export interface LibraryMetaRow {
  id: number;
  version: number;
  lastImport: string | null;
  importRunning: number;
  importStartedAt: string | null;
}

/** 'dwarf-restack' rows come from an auto-imported Dwarf RESTACKED (MegaStack)
 *  file — see server/lib/library/dwarfRestack.ts. Everything else is a user
 *  upload. */
export type ProcessedImageSource = 'user' | 'dwarf-restack' | 'nebulis-stack';

/** SQL for pictures somebody processed: a stack, the telescope's own or one made here, is the raw material, not the result. */
export const IS_USER_PROCESSED_SQL = "source NOT IN ('dwarf-restack', 'nebulis-stack')";

export interface ProcessedImageRow {
  id: string;
  objectId: string;
  /** NULL for an image not tied to any single observing night (currently
   *  only Dwarf RESTACKED auto-imports — see the table comment above its
   *  CREATE TABLE). */
  date: string | null;
  filename: string;
  originalName: string;
  title: string;
  notes: string;
  size: number;
  mimeType: string;
  uploadedAt: string;
  runId: string | null;
  source: ProcessedImageSource;
}

/** A user-uploaded archive of an external post-processing project (a Siril
 *  `.siril`/log bundle, a PixInsight `.xipp`/process-icons/masters bundle,
 *  ...) — the working files behind a finished processed image, not the image
 *  itself. Object-scoped only (no session date): a project routinely draws on
 *  more than one night's subs, so there is no single observation to anchor it
 *  to, the same reasoning `sessionProcessedImages.date` being nullable exists
 *  for a Dwarf RESTACKED image. See server/lib/library/projectArchives.ts. */
export interface ProjectArchiveRow {
  id: string;
  objectId: string;
  filename: string;
  originalName: string;
  title: string;
  notes: string;
  /** Free-text, e.g. "PixInsight", "Siril" — not an enum, since users name
   *  their tools inconsistently (version suffixes, GraXpert, APP, ...) and
   *  nothing downstream branches on this value today. */
  software: string;
  size: number;
  mimeType: string;
  uploadedAt: string;
}

export interface ImportHistoryRow {
  id: number;
  startedAt: string;
  finishedAt: string;
  objectsTotal: number;
  filesTotal: number;
  newFiles: number;
  bytesTotal: number;
  bytesNew: number;
  error: string | null;
  files: string | null;
  telescopeId: string | null;
  telescopeName: string | null;
  transportKind: TransportKind | null;
  /** JSON-serialized ImportSkipSummary[], or NULL when nothing was skipped. */
  skipped: string | null;
  /** 1 if the user explicitly triggered this run, 0 for a scheduled auto-import tick. */
  manual: number;
  /** 1 when `error` describes a user-requested cancellation rather than a
   *  genuine failure, 0 (including rows written before this column existed)
   *  otherwise. */
  cancelled: number;
  /** JSON-serialized TouchedObject[], or NULL when nothing was tracked (rows
   *  written before this was added, or a run that added no files). */
  objectsTouched: string | null;
  /** JSON-serialized TouchedSession[], same NULL rule as objectsTouched. */
  sessionsTouched: string | null;
  /** 'telescope' | 'subframe' | 'folder', or NULL on rows written before it was recorded. */
  source: string | null;
  /** JSON {count, files}, or NULL when no file failed. */
  failures: string | null;
}

// ─── Constants ──────────────────────────────────────────────────────────────

export const LIBRARY_API_BASE = '/api/v1/library';

// ─── Migrations ─────────────────────────────────────────────────────────────

// Add columns introduced after the initial schema.
// Each migration is idempotent: SELECT to check, ALTER if missing.
const migrationColumns: Array<{ column: string; sql: string }> = [
  { column: 'galleryImage', sql: 'ALTER TABLE libraryObjects ADD COLUMN galleryImage TEXT' },
  { column: 'catalogId',    sql: 'ALTER TABLE libraryObjects ADD COLUMN catalogId TEXT' },
  { column: 'objectName',   sql: 'ALTER TABLE libraryObjects ADD COLUMN objectName TEXT' },
  { column: 'objectType',   sql: 'ALTER TABLE libraryObjects ADD COLUMN objectType TEXT' },
  { column: 'constellation',sql: 'ALTER TABLE libraryObjects ADD COLUMN constellation TEXT' },
  { column: 'description',  sql: 'ALTER TABLE libraryObjects ADD COLUMN description TEXT' },
  { column: 'magnitude',    sql: 'ALTER TABLE libraryObjects ADD COLUMN magnitude REAL' },
  { column: 'ra',           sql: 'ALTER TABLE libraryObjects ADD COLUMN ra TEXT' },
  { column: 'dec',          sql: 'ALTER TABLE libraryObjects ADD COLUMN dec TEXT' },
  { column: 'distanceLy',  sql: 'ALTER TABLE libraryObjects ADD COLUMN distanceLy REAL' },
  { column: 'wikiUrl',            sql: 'ALTER TABLE libraryObjects ADD COLUMN wikiUrl TEXT' },
  { column: 'nicknames',          sql: 'ALTER TABLE libraryObjects ADD COLUMN nicknames TEXT' },
  { column: 'sizeArcmin',        sql: 'ALTER TABLE libraryObjects ADD COLUMN sizeArcmin TEXT' },
  { column: 'galleryImageUserSet', sql: 'ALTER TABLE libraryObjects ADD COLUMN galleryImageUserSet INTEGER NOT NULL DEFAULT 0' },
  { column: 'galleryCrop', sql: 'ALTER TABLE libraryObjects ADD COLUMN galleryCrop TEXT' },
  // Negative cache for catalog enrichment. Without these, "needs enrichment" is
  // the *absence* of a result, so an object Wikipedia and SIMBAD cannot resolve
  // matches forever and is re-queried on every server start and every import.
  // See shouldSkipEnrichment.
  { column: 'enrichmentAttemptedAt', sql: 'ALTER TABLE libraryObjects ADD COLUMN enrichmentAttemptedAt TEXT' },
  { column: 'enrichmentAttempts', sql: 'ALTER TABLE libraryObjects ADD COLUMN enrichmentAttempts INTEGER NOT NULL DEFAULT 0' },
  // User-set processing-pipeline label (see ProcessingStatus above). Defaults
  // every pre-existing row to 'unprocessed' — accurate for a library that
  // predates the feature, and the same "nothing changes until you touch it"
  // rule every additive column in this table already follows.
  { column: 'processingStatus', sql: "ALTER TABLE libraryObjects ADD COLUMN processingStatus TEXT NOT NULL DEFAULT 'unprocessed'" },
];
const sessionMigrations: Array<{ column: string; sql: string }> = [
  { column: 'temperature',  sql: 'ALTER TABLE librarySessions ADD COLUMN temperature REAL' },
  { column: 'cloudCover',   sql: 'ALTER TABLE librarySessions ADD COLUMN cloudCover REAL' },
  { column: 'humidity',     sql: 'ALTER TABLE librarySessions ADD COLUMN humidity REAL' },
  { column: 'windSpeed',    sql: 'ALTER TABLE librarySessions ADD COLUMN windSpeed REAL' },
  { column: 'dewPoint',     sql: 'ALTER TABLE librarySessions ADD COLUMN dewPoint REAL' },
  { column: 'visibility',   sql: 'ALTER TABLE librarySessions ADD COLUMN visibility REAL' },
  { column: 'precipProb',   sql: 'ALTER TABLE librarySessions ADD COLUMN precipProb REAL' },
  { column: 'sessionImage', sql: 'ALTER TABLE librarySessions ADD COLUMN sessionImage TEXT' },
];
for (const m of migrationColumns) {
  try { db.prepare(`SELECT ${m.column} FROM libraryObjects LIMIT 0`).run(); }
  catch { db.prepare(m.sql).run(); }
}
for (const m of sessionMigrations) {
  try { db.prepare(`SELECT ${m.column} FROM librarySessions LIMIT 0`).run(); }
  catch { db.prepare(m.sql).run(); }
}

// Migrations for libraryMeta table
try { db.prepare('SELECT importRunning FROM libraryMeta LIMIT 0').run(); }
catch { db.prepare('ALTER TABLE libraryMeta ADD COLUMN importRunning INTEGER NOT NULL DEFAULT 0').run(); }
try { db.prepare('SELECT importStartedAt FROM libraryMeta LIMIT 0').run(); }
catch { db.prepare('ALTER TABLE libraryMeta ADD COLUMN importStartedAt TEXT').run(); }
// The catalog the library's copied columns were last resolved from; see refreshLibraryCatalogColumns.
try { db.prepare('SELECT catalogHash FROM libraryMeta LIMIT 0').run(); }
catch { db.prepare('ALTER TABLE libraryMeta ADD COLUMN catalogHash TEXT').run(); }

// Migration for libraryDeletedSessions: when a session was tombstoned, so the
// trash view can sort and show it. Rows written before this column existed
// carry NULL, which the trash view is written to tolerate rather than backfill
// with a fabricated date.
try { db.prepare('SELECT deletedAt FROM libraryDeletedSessions LIMIT 0').run(); }
catch { db.prepare('ALTER TABLE libraryDeletedSessions ADD COLUMN deletedAt TEXT').run(); }

// Ensure importHistory table exists (added after initial schema)
db.prepare(`CREATE TABLE IF NOT EXISTS importHistory (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  startedAt   TEXT NOT NULL,
  finishedAt  TEXT NOT NULL,
  objectsTotal INTEGER NOT NULL DEFAULT 0,
  filesTotal  INTEGER NOT NULL DEFAULT 0,
  newFiles    INTEGER NOT NULL DEFAULT 0,
  bytesTotal  INTEGER NOT NULL DEFAULT 0,
  bytesNew    INTEGER NOT NULL DEFAULT 0,
  error       TEXT,
  files       TEXT
)`).run();
try { db.prepare('SELECT 1 FROM importHistory LIMIT 0').run(); } catch { /* table exists */ }
db.prepare('CREATE INDEX IF NOT EXISTS idx_importHistory_finished ON importHistory(finishedAt DESC)').run();

// Per-history-row telescope + transport context. Added after initial schema
// so old rows are NULL; new rows get the telescope name + transport kind
// captured at the moment of the run. NULL means "no telescope context"
// (folder import or drag-and-drop upload).
{
  const ihCols = db.prepare<[], { name: string }>('PRAGMA table_info(importHistory)').all();
  if (!ihCols.some(c => c.name === 'telescopeId')) {
    db.prepare('ALTER TABLE importHistory ADD COLUMN telescopeId TEXT').run();
  }
  if (!ihCols.some(c => c.name === 'telescopeName')) {
    // Snapshotted at run time so a profile rename later doesn't rewrite
    // history. Same approach librarySessions uses for telescopeId.
    db.prepare('ALTER TABLE importHistory ADD COLUMN telescopeName TEXT').run();
  }
  if (!ihCols.some(c => c.name === 'transportKind')) {
    // 'smb' | 'local' | 'ftp' | NULL (no transport context).
    db.prepare('ALTER TABLE importHistory ADD COLUMN transportKind TEXT').run();
  }
  if (!ihCols.some(c => c.name === 'skipped')) {
    // JSON-serialized ImportSkipSummary[]: what the run found but did not
    // import, and why. NULL on rows written before this existed and on runs
    // that skipped nothing, so a NULL never means "we skipped things and lost
    // track of what they were".
    db.prepare('ALTER TABLE importHistory ADD COLUMN skipped TEXT').run();
  }
  if (!ihCols.some(c => c.name === 'manual')) {
    // 1 when the user explicitly triggered this run (Sync Now button, a
    // per-object/session sync), 0 for the scheduled auto-import tick. Lets
    // getHistory surface a zero-new-file run when the user asked for it
    // directly, while still hiding the routine "nothing changed" noise a
    // background tick produces every interval.
    db.prepare('ALTER TABLE importHistory ADD COLUMN manual INTEGER NOT NULL DEFAULT 0').run();
  }
  if (!ihCols.some(c => c.name === 'cancelled')) {
    // 1 when the run stopped because the user clicked Cancel, 0 for a
    // genuine failure. Lets Sync History show "Canceled" instead of
    // "Failed" without guessing from the error text.
    db.prepare('ALTER TABLE importHistory ADD COLUMN cancelled INTEGER NOT NULL DEFAULT 0').run();
  }
  if (!ihCols.some(c => c.name === 'objectsTouched')) {
    // JSON-serialized TouchedObject[]: which catalog objects this run added
    // files to, and whether the run created the object. NULL on rows written
    // before this existed and on runs that added no files, same rule as
    // `skipped` above.
    db.prepare('ALTER TABLE importHistory ADD COLUMN objectsTouched TEXT').run();
  }
  if (!ihCols.some(c => c.name === 'sessionsTouched')) {
    // JSON-serialized TouchedSession[]: which observation nights this run
    // added files to, and whether the run created the night. Same NULL rule.
    db.prepare('ALTER TABLE importHistory ADD COLUMN sessionsTouched TEXT').run();
  }
  if (!ihCols.some(c => c.name === 'source')) {
    // Which import path wrote the row: 'telescope', 'subframe' or 'folder'.
    // NULL on rows written before this existed. Without it a sub-frame sync
    // and a folder import both read as "no telescope" in Sync History.
    db.prepare('ALTER TABLE importHistory ADD COLUMN source TEXT').run();
  }
  if (!ihCols.some(c => c.name === 'failures')) {
    // JSON {count, files}: files the run could not copy. NULL when none failed.
    db.prepare('ALTER TABLE importHistory ADD COLUMN failures TEXT').run();
  }
}

// Ensure sessionProcessedImages table exists (added after initial schema).
// `date` is nullable: a Dwarf RESTACKED auto-import (see dwarfRestack.ts) is
// tied to an object but not to any single observing night, and NULL is what
// lets `getProcessedImages`'s `WHERE date = ?` keep excluding it from every
// per-session view for free, with no per-caller sentinel to remember.
// `source` distinguishes that auto-import from a user upload.
db.prepare(`CREATE TABLE IF NOT EXISTS sessionProcessedImages (
  id           TEXT PRIMARY KEY,
  objectId     TEXT NOT NULL,
  date         TEXT,
  filename     TEXT NOT NULL,
  originalName TEXT NOT NULL,
  title        TEXT NOT NULL DEFAULT '',
  notes        TEXT NOT NULL DEFAULT '',
  size         INTEGER NOT NULL DEFAULT 0,
  mimeType     TEXT NOT NULL DEFAULT '',
  uploadedAt   TEXT NOT NULL,
  source       TEXT NOT NULL DEFAULT 'user'
)`).run();
db.prepare('CREATE INDEX IF NOT EXISTS idx_sessionProcessedImages_session ON sessionProcessedImages(objectId, date)').run();

// Where a processed picture was published: the address of its AstroBin page and of its Reddit post, with the
// day each was given. A table of its own, so the picture rows and every query on them stay as they are.
db.prepare(`CREATE TABLE IF NOT EXISTS processedImagePublications (
  processedImageId TEXT PRIMARY KEY,
  astrobinUrl      TEXT,
  astrobinAt       TEXT,
  redditUrl        TEXT,
  redditAt         TEXT
)`).run();

// A processing run records which nights a processed image actually combines
// (a "day 1+2+3 stack" needs to say so), separate from `sessionProcessedImages.date`
// which stays the single anchor session the row is filed under for the
// existing per-session list endpoint.
db.prepare(`CREATE TABLE IF NOT EXISTS processingRuns (
  id        TEXT PRIMARY KEY,
  objectId  TEXT NOT NULL,
  title     TEXT NOT NULL DEFAULT '',
  notes     TEXT NOT NULL DEFAULT '',
  software  TEXT NOT NULL DEFAULT '',
  createdAt TEXT NOT NULL
)`).run();
db.prepare('CREATE INDEX IF NOT EXISTS idx_processingRuns_object ON processingRuns(objectId)').run();

db.prepare(`CREATE TABLE IF NOT EXISTS processingRunSessions (
  runId TEXT NOT NULL REFERENCES processingRuns(id) ON DELETE CASCADE,
  date  TEXT NOT NULL,
  PRIMARY KEY (runId, date)
)`).run();

// Processing-project archives (Siril/PixInsight project bundles, see
// ProjectArchiveRow above) — a fresh table, not a migration of anything
// older, so it needs no ALTER TABLE dance.
db.prepare(`CREATE TABLE IF NOT EXISTS projectArchives (
  id           TEXT PRIMARY KEY,
  objectId     TEXT NOT NULL,
  filename     TEXT NOT NULL,
  originalName TEXT NOT NULL,
  title        TEXT NOT NULL DEFAULT '',
  notes        TEXT NOT NULL DEFAULT '',
  software     TEXT NOT NULL DEFAULT '',
  size         INTEGER NOT NULL DEFAULT 0,
  mimeType     TEXT NOT NULL DEFAULT '',
  uploadedAt   TEXT NOT NULL
)`).run();
db.prepare('CREATE INDEX IF NOT EXISTS idx_projectArchives_object ON projectArchives(objectId)').run();

// sessionProcessedImages.runId — added after initial schema. NULL means the
// image predates processing runs; backfilled below into one-session runs so
// every processed image ends up with a run and "which nights" is uniform.
{
  const spiCols = db.prepare<[], { name: string }>('PRAGMA table_info(sessionProcessedImages)').all();
  if (!spiCols.some(c => c.name === 'runId')) {
    db.prepare('ALTER TABLE sessionProcessedImages ADD COLUMN runId TEXT').run();
  }
}
{
  // `date IS NOT NULL`: a Dwarf RESTACKED image (source: 'dwarf-restack') is
  // deliberately not anchored to a single observing night, and
  // sessionProcessedImages.date is nullable specifically for it (see the
  // rebuild below). processingRunSessions.date is NOT NULL — it exists to
  // record which nights a run combines, and "no nights" isn't a row it can
  // hold. Leaving these with runId NULL forever is correct, not a gap:
  // getRunDates(null) already returns null, the state every other read path
  // treats as "no run" for exactly this case.
  const orphaned = db
    .prepare<[], { objectId: string; date: string }>(
      'SELECT DISTINCT objectId, date FROM sessionProcessedImages WHERE runId IS NULL AND date IS NOT NULL',
    )
    .all();
  if (orphaned.length > 0) {
    const insertRun = db.prepare(
      `INSERT INTO processingRuns (id, objectId, title, notes, software, createdAt) VALUES (?, ?, '', '', '', ?)`,
    );
    const insertRunSession = db.prepare(
      'INSERT INTO processingRunSessions (runId, date) VALUES (?, ?)',
    );
    const setRunId = db.prepare(
      'UPDATE sessionProcessedImages SET runId = ? WHERE objectId = ? AND date = ? AND runId IS NULL',
    );
    const backfillRuns = db.transaction(() => {
      for (const { objectId, date } of orphaned) {
        const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        insertRun.run(runId, objectId, new Date().toISOString());
        insertRunSession.run(runId, date);
        setRunId.run(runId, objectId, date);
      }
    });
    backfillRuns();
  }
}

// sessionProcessedImages: relax `date` to nullable and add `source`, for
// databases created before Dwarf RESTACKED auto-import existed. SQLite can't
// drop a NOT NULL constraint with ALTER TABLE, so this is a one-time rebuild,
// guarded on the absence of `source` (added in the same rebuild, so its
// absence is a reliable "old schema" signal — safe to run this block on
// every boot since it becomes a no-op the moment the rebuild has happened
// once).
{
  const spiCols = db.prepare<[], { name: string }>('PRAGMA table_info(sessionProcessedImages)').all();
  if (!spiCols.some(c => c.name === 'source')) {
    db.transaction(() => {
      db.prepare(`CREATE TABLE sessionProcessedImages_new (
        id           TEXT PRIMARY KEY,
        objectId     TEXT NOT NULL,
        date         TEXT,
        filename     TEXT NOT NULL,
        originalName TEXT NOT NULL,
        title        TEXT NOT NULL DEFAULT '',
        notes        TEXT NOT NULL DEFAULT '',
        size         INTEGER NOT NULL DEFAULT 0,
        mimeType     TEXT NOT NULL DEFAULT '',
        uploadedAt   TEXT NOT NULL,
        runId        TEXT,
        source       TEXT NOT NULL DEFAULT 'user'
      )`).run();
      db.prepare(`INSERT INTO sessionProcessedImages_new
        (id, objectId, date, filename, originalName, title, notes, size, mimeType, uploadedAt, runId, source)
        SELECT id, objectId, date, filename, originalName, title, notes, size, mimeType, uploadedAt, runId, 'user'
        FROM sessionProcessedImages`).run();
      db.prepare('DROP TABLE sessionProcessedImages').run();
      db.prepare('ALTER TABLE sessionProcessedImages_new RENAME TO sessionProcessedImages').run();
      db.prepare('CREATE INDEX idx_sessionProcessedImages_session ON sessionProcessedImages(objectId, date)').run();
    })();
  }
}

// sessionProcessedImages.createdAt: when the picture was first added. `uploadedAt`
// moves on every in-place save and restore (it stamps the `?v=` of the URL), so it
// cannot date a picture. Rows from before this column take their `uploadedAt`.
{
  const spiCols = db.prepare<[], { name: string }>('PRAGMA table_info(sessionProcessedImages)').all();
  if (!spiCols.some(c => c.name === 'createdAt')) {
    db.transaction(() => {
      db.prepare('ALTER TABLE sessionProcessedImages ADD COLUMN createdAt TEXT').run();
      db.prepare('UPDATE sessionProcessedImages SET createdAt = uploadedAt').run();
    })();
  }
  // A trigger rather than a value at each insert, so no way of adding a picture can leave it out.
  db.prepare(`CREATE TRIGGER IF NOT EXISTS trg_sessionProcessedImages_createdAt
    AFTER INSERT ON sessionProcessedImages WHEN NEW.createdAt IS NULL
    BEGIN UPDATE sessionProcessedImages SET createdAt = NEW.uploadedAt WHERE id = NEW.id; END`).run();
}

// Migrate: strip spaces from objectIds ("M 16" → "M16", "IC 1318" → "IC1318")
{
  const spacedCountRow = db
    .prepare<[], { n: number }>(`SELECT COUNT(*) as n FROM libraryObjects WHERE instr(objectId, ' ') > 0`)
    .get();
  const spacedCount = spacedCountRow?.n ?? 0;
  if (spacedCount > 0) {
    console.log(`[library] Migrating ${spacedCount} object(s): normalizing objectIds (stripping spaces)...`);
    db.pragma('foreign_keys = OFF');
    const migrateIds = db.transaction(() => {
      const spaced = db
        .prepare<[], { objectId: string }>(`SELECT objectId FROM libraryObjects WHERE instr(objectId, ' ') > 0`)
        .all();
      for (const { objectId } of spaced) {
        const normalized = objectId.replace(/ /g, '');
        // Preserve folderName = original spaced name (if it matches objectId, meaning it was never explicitly set)
        db.prepare(`UPDATE libraryObjects SET folderName = ? WHERE objectId = ? AND (folderName = objectId OR folderName IS NULL OR folderName = '')`).run(objectId, objectId);
        // One helper moves the id across every table (incl. libraryFiles) and
        // carries every libraryObjects column (incl. layout). See libraryRekey.
        rekeyLibraryObject(objectId, normalized, { skipManifest: true });
      }
    });
    migrateIds();
    db.pragma('foreign_keys = ON');
    console.log(`[library] objectId normalization complete`);
  }
}

// Migrate: resolve catalog aliases to canonical IDs (e.g. "C30" → "NGC7331")
// DB operations only — file repair is handled separately by repairAliasDirectories().
{
  const allIds = db.prepare<[], { objectId: string }>('SELECT objectId FROM libraryObjects').all();
  const aliasRows = allIds.filter(({ objectId }) => resolveCanonicalId(objectId) !== objectId);

  if (aliasRows.length > 0) {
    console.log(`[library] Migrating ${aliasRows.length} object(s): resolving catalog aliases to canonical IDs...`);
    db.pragma('foreign_keys = OFF');
    const migrateAliases = db.transaction(() => {
      for (const { objectId } of aliasRows) {
        const canonical = resolveCanonicalId(objectId);
        // Preserve folderName = the original id, so disk access still resolves
        // (repairAliasDirectories moves the physical files separately).
        db.prepare(`UPDATE libraryObjects SET folderName = ? WHERE objectId = ? AND (folderName = objectId OR folderName IS NULL OR folderName = '')`).run(objectId, objectId);
        // One helper moves the id across every table (incl. libraryFiles) and,
        // on a simple rename, carries every libraryObjects column (incl.
        // layout); on a merge it folds fileCount/recency into the canonical row.
        rekeyLibraryObject(objectId, canonical, { skipManifest: true });
      }
    });
    migrateAliases();
    db.pragma('foreign_keys = ON');
    console.log(`[library] catalog alias normalization complete`);
  }
}

// Repair: undo objectId corruption from an earlier version of the two
// migrations above, which used a PREFIX designation match. "M31_mosaic",
// "NGC2244SatelliteCluster", "VdB126", "C2023A3(Tsuchinshan-ATLAS)" all merely
// start like a designation, so the whole string was uppercased ("M31_mosaic" →
// "M31_MOSAIC") and the object was recreated under the mangled id — WITHOUT its
// `layout` column and WITHOUT moving its `libraryFiles` rows. Every session of
// an affected (nested) object then read as empty. A related bug accreted "SH2-"
// prefixes ("SH2-108" → "SH2-2-2-...-108").
//
// `folderName` was preserved through every bad migration, and it is the real
// pre-corruption id, so it is the recovery source. Only rows whose id is
// provably a normalization artifact of `folderName` are touched; a legitimate
// fold ("C30" kept as folderName, row id "NGC7331") fails the canonical check
// and is left alone. Idempotent, and a no-op on a DB that never hit the bug.
{
  const collapseUpper = (s: string) => s.toUpperCase().replace(/\s+/g, '');
  const isSh2Accretion = (id: string, folder: string) =>
    /^SH2(?:-2)+-\d+$/.test(id) && id.replace(/^SH2(?:-2)+-/, 'SH2-') === folder;

  const candidates = db
    .prepare<[], { objectId: string; folderName: string }>(
      'SELECT objectId, folderName FROM libraryObjects WHERE folderName IS NOT NULL AND folderName != objectId',
    )
    .all()
    .filter(({ objectId, folderName }) =>
      resolveCanonicalId(folderName) === folderName &&
      (collapseUpper(folderName) === objectId || isSh2Accretion(objectId, folderName)));

  if (candidates.length > 0) {
    console.log(`[library] Repairing ${candidates.length} object(s) with a corrupted objectId (restoring from folderName)...`);
    db.pragma('foreign_keys = OFF');
    db.transaction(() => {
      for (const { objectId, folderName } of candidates) {
        const mode = rekeyLibraryObject(objectId, folderName);
        console.log(`[library]   ${objectId} → ${folderName} (${mode})`);
      }
    })();
    db.pragma('foreign_keys = ON');
    console.log('[library] objectId corruption repair complete');
  }
}

// Repair: a mosaic capture's filename puts the "mosaic" mode token BEFORE the
// target (SeeStar: "Stacked_210_mosaic_NGC 6992_10.0s_LP_..."), but
// parseFilename's Stacked_ pattern didn't know to treat it as a separate
// token, so any object imported via the folder-import wizard (or the
// planetary-container expansion, both of which derive the object name from
// filenames rather than trusting an existing folder) landed with objectId
// "mosaic_<designation>" — e.g. "mosaic_IC4605" — instead of
// "<designation>_mosaic", the suffix form every live-synced mosaic object
// already uses and the only form normalizeCatalogId/DESIGNATION_RE know how
// to resolve to catalog data. The object was left with no catalog match:
// type "Unknown", no coordinates, no "Tonight" score. Fixed going forward in
// parseFilename; this repairs objects already imported under the broken id.
//
// Only rewrites ids where stripping the "mosaic_" prefix leaves something
// provably designation-shaped, so a legitimate custom object name that merely
// starts with "Mosaic_..." is never touched. Idempotent, and a no-op on a DB
// that never hit the bug.
{
  const MOSAIC_PREFIX_RE = /^(?:mosai[ck]|mosiac)_(.+)$/i;
  const candidates = db
    .prepare<[], { objectId: string }>('SELECT objectId FROM libraryObjects')
    .all()
    .map(({ objectId }) => {
      const m = objectId.match(MOSAIC_PREFIX_RE);
      if (!m || !isDesignationShaped(m[1])) return null;
      return { objectId, fixed: `${normalizeDesignation(m[1])}_mosaic` };
    })
    .filter((c): c is { objectId: string; fixed: string } => c !== null);

  if (candidates.length > 0) {
    console.log(`[library] Repairing ${candidates.length} mosaic object(s) with a misparsed objectId...`);
    db.pragma('foreign_keys = OFF');
    db.transaction(() => {
      for (const { objectId, fixed } of candidates) {
        db.prepare(`UPDATE libraryObjects SET folderName = ? WHERE objectId = ? AND (folderName = objectId OR folderName IS NULL OR folderName = '')`).run(objectId, objectId);
        const mode = rekeyLibraryObject(objectId, fixed, { skipManifest: true });
        console.log(`[library]   ${objectId} → ${fixed} (${mode})`);
      }
    })();
    db.pragma('foreign_keys = ON');
    console.log('[library] mosaic objectId repair complete');
  }
}

/**
 * Undo the folder rename an earlier startup repair (`repairSpaceDirectories`)
 * did to objects whose folder name contains spaces ("C 5/" → "C5/").
 *
 * That repair renamed the directory and rewrote `libraryObjects.folderName`,
 * but every `libraryFiles.relPath` still began with the original spaced name,
 * so each affected object lost all of its files (the page showed "No images
 * yet" while the folder was full). It also broke the rule that a library keeps
 * the folder naming of the system it came from. The repair no longer runs;
 * this puts back what it changed.
 *
 * Deliberately narrow, because it renames a directory: it acts only when the
 * file records of an object all agree on one folder name that does not exist on
 * disk, the object's current folder name is exactly that name with its spaces
 * removed, and that folder does exist. Anything else (both folders present, a
 * rename that is not purely space-stripping, records that disagree) is left
 * alone and logged. The file records are never touched: they were right all
 * along. Idempotent, and a no-op once nothing is out of step.
 */
export function restoreSpaceStrippedFolders(): number {
  let restored = 0;
  try {
    const LIBRARY_DIR = getLibraryDir();
    if (!fs.existsSync(LIBRARY_DIR)) return 0;

    const objects = db.prepare<[], { objectId: string; folderName: string | null }>(
      'SELECT objectId, folderName FROM libraryObjects WHERE deleted = 0',
    ).all();
    const recorded = db.prepare<[string], { folder: string }>(
      `SELECT DISTINCT substr(relPath, 1, instr(relPath, '/') - 1) AS folder
         FROM libraryFiles WHERE objectId = ? AND sourceId IS NULL AND instr(relPath, '/') > 0`,
    );

    for (const { objectId, folderName } of objects) {
      if (!folderName) continue;
      const folders = recorded.all(objectId).map(r => r.folder);
      if (folders.length !== 1) continue;
      const original = folders[0];
      if (original === folderName) continue;
      if (original.replace(/\s+/g, '') !== folderName) continue;

      const fromDir = path.join(LIBRARY_DIR, folderName);
      const toDir = path.join(LIBRARY_DIR, original);
      if (!fs.existsSync(fromDir)) continue;
      if (fs.existsSync(toDir)) {
        console.warn(`[library] FolderRestore: "${original}/" and "${folderName}/" both exist for ${objectId}; leaving both as they are`);
        continue;
      }
      try {
        fs.renameSync(fromDir, toDir);
        db.prepare('UPDATE libraryObjects SET folderName = ? WHERE objectId = ?').run(original, objectId);
        restored++;
        console.log(`[library] FolderRestore: renamed "${folderName}/" back to "${original}/" for ${objectId}`);
      } catch (err) {
        console.warn(`[library] FolderRestore: ${objectId}:`, err instanceof Error ? err.message : err);
      }
    }
  } catch (err) {
    console.warn('[library] restoreSpaceStrippedFolders failed:', err instanceof Error ? err.message : err);
  }
  return restored;
}

/**
 * Scan the library directory for subdirectories whose names are catalog aliases
 * (e.g. "C30") and move their files into the canonical object's directory.
 *
 * The target directory is always the one the DB's existing folderName points to —
 * never the raw canonical ID string. This prevents creating a new directory when
 * the object's files live in a folder with a different format (e.g. "NGC 7331"
 * with a space). folderName is never modified here; only fileCount is updated.
 */
export function repairAliasDirectories(): void {
  try {
    const LIBRARY_DIR = getLibraryDir();
    if (!fs.existsSync(LIBRARY_DIR)) return;
    const entries = fs.readdirSync(LIBRARY_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (isReservedLibraryDir(entry.name)) continue;
      const canonical = resolveCanonicalId(entry.name);
      if (canonical === entry.name) continue;

      const canonRow = db.prepare<[string], { folderName: string }>(
        'SELECT folderName FROM libraryObjects WHERE objectId = ?'
      ).get(canonical);
      if (!canonRow) continue;

      const aliasDir  = path.join(LIBRARY_DIR, entry.name);
      const targetDir = path.join(LIBRARY_DIR, canonRow.folderName);
      if (path.resolve(aliasDir) === path.resolve(targetDir)) continue;

      try {
        if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
        let moved = 0;
        for (const fname of fs.readdirSync(aliasDir)) {
          const src = path.join(aliasDir, fname);
          if (!fs.statSync(src).isFile()) continue;
          const dst = path.join(targetDir, fname);
          if (!fs.existsSync(dst)) {
            fs.renameSync(src, dst);
            // Keep the file's record pointing at its new address (no-op when
            // the file has no row).
            moveLibraryFileRow(`${entry.name}/${fname}`, canonical, canonRow.folderName, fname);
            moved++;
          }
        }
        // Remove alias dir if now empty
        const remaining = fs.readdirSync(aliasDir).filter(f => {
          try { return fs.statSync(path.join(aliasDir, f)).isFile(); } catch { return false; }
        });
        if (remaining.length === 0) try { fs.rmdirSync(aliasDir); } catch { /* in use */ }

        if (moved > 0) {
          const fileCount = fs.readdirSync(targetDir).filter(f => {
            try { return fs.statSync(path.join(targetDir, f)).isFile(); } catch { return false; }
          }).length;
          db.prepare('UPDATE libraryObjects SET fileCount = ? WHERE objectId = ?')
            .run(fileCount, canonical);
          console.log(`[library] Repair: moved ${moved} file(s) from "${entry.name}/" to "${canonRow.folderName}/"`);
        }
      } catch (err) {
        console.warn(`[library] Repair: could not process "${entry.name}":`, err instanceof Error ? err.message : err);
      }
    }
  } catch (err) {
    console.warn('[library] repairAliasDirectories failed:', err instanceof Error ? err.message : err);
  }
}

/**
 * Removes any .tmp files left behind by a previously crashed import so they don't block future downloads (the existsSync check would
 * otherwise skip them forever). Called after the server is listening and only when the library is reachable: on a network share this
 * walk takes tens of seconds, so it must never run while the module loads. Asynchronous, so it never blocks a request either.
 */
export async function sweepStaleTmpFiles(): Promise<void> {
  const removeTmp = async (dir: string): Promise<void> => {
    for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) await removeTmp(path.join(dir, entry.name));
      else if (entry.name.endsWith('.tmp')) await fs.promises.unlink(path.join(dir, entry.name)).catch(() => { /* ignore */ });
    }
  };
  try {
    const libraryDir = getLibraryDir();
    if (fs.existsSync(libraryDir)) await removeTmp(libraryDir);
  } catch { /* best-effort */ }
}

// Clear ALL auto-set gallery images on startup so they are re-evaluated on next load.
// This self-heals any stale fallbacks (e.g. a telescope sky_ file that was auto-set
// before a Hubble/catalog image was downloaded). User-chosen images are preserved.
const clearedStacked = db.prepare(`UPDATE libraryObjects SET galleryImage = NULL WHERE galleryImageUserSet = 0 AND galleryImage IS NOT NULL`).run();

// Note: auto-set stacked gallery images were previously backfilled here with
// a per-object live CDS fetch. That's been removed — the library card now
// falls back to `/api/catalog/:id/image` which serves from the catalog
// download cache. Users run the "Offline Catalog Data" download in Settings
// to populate survey imagery for every imported object in one pass.
if (clearedStacked.changes > 0) {
  console.log(`[library] Cleared ${clearedStacked.changes} auto-set gallery images — will re-evaluate on next load to pick up any newly downloaded catalog images.`);
}

// ─── Prepared statements (shared) ───────────────────────────────────────────

/** Which Sync History rows to list. */
export type HistoryFilter = 'all' | 'new' | 'failed';

interface HistoryQuery {
  filter: HistoryFilter;
  telescopeId: string | null;
  limit: number;
  offset: number;
}

// The base clause is the "worth surfacing" rule (see getHistory below); the
// rest narrows it by filter and source.
const HISTORY_WHERE = `(newFiles > 0 OR error IS NOT NULL OR manual = 1)
  AND (@telescopeId IS NULL OR telescopeId = @telescopeId)
  AND (@filter = 'all'
    OR (@filter = 'new' AND newFiles > 0 AND error IS NULL)
    OR (@filter = 'failed' AND error IS NOT NULL))`;

export const stmts = {
  // Library objects
  getObject: db.prepare<[string], LibraryObjectRow>('SELECT * FROM libraryObjects WHERE objectId = ?'),
  getObjectByFolderName: db.prepare<[string], { objectId: string; folderName: string }>(
    'SELECT objectId, folderName FROM libraryObjects WHERE folderName = ?',
  ),
  // Used by getLibraryObjectCoords below — the pre-canonicalization id (e.g. a
  // Caldwell number) and the canonical id can each match a different stored
  // row, so both are checked.
  getObjectCoords: db.prepare<[string, string], { ra: string | null; dec: string | null }>(
    'SELECT ra, dec FROM libraryObjects WHERE (objectId = ? OR objectId = ?) AND deleted = 0 LIMIT 1',
  ),
  // Used by getObjectInfo below — server/routes/catalog.ts's GET /:id/info.
  getObjectInfo: db.prepare<[string], {
    objectName: string | null; objectType: string | null; constellation: string | null;
    magnitude: number | null; description: string | null; ra: string | null; dec: string | null;
    distanceLy: number | null; wikiUrl: string | null; sizeArcmin: string | null;
  }>(
    `SELECT objectName, objectType, constellation, magnitude, description, ra, dec,
     distanceLy, wikiUrl, sizeArcmin FROM libraryObjects WHERE objectId = ? AND deleted = 0`,
  ),
  // Used by getObjectCatalogFallback below — server/routes/catalog.ts's
  // GET /:id fallback for objects with no static catalog entry.
  getObjectCatalogFallback: db.prepare<[string], {
    objectId: string; objectName: string | null; objectType: string | null;
    constellation: string | null; magnitude: number | null; ra: string | null;
    dec: string | null; distanceLy: number | null; sizeArcmin: string | null;
    description: string | null;
  }>(
    `SELECT objectId, objectName, objectType, constellation, magnitude, ra, dec, distanceLy, sizeArcmin, description
     FROM libraryObjects WHERE objectId = ? AND deleted = 0 LIMIT 1`,
  ),
  // Used by getLibraryObjectNames below. Selects only these 3 columns (not `getAllObjects`'s `SELECT *`),
  // since callers want folder names for the whole library.
  getObjectNames: db.prepare<[], { objectId: string; folderName: string; objectName: string | null }>(
    'SELECT objectId, folderName, objectName FROM libraryObjects WHERE deleted = 0',
  ),
  getAllObjects: db.prepare<[], LibraryObjectRow>('SELECT * FROM libraryObjects WHERE deleted = 0'),
  searchObjects: db.prepare<[string, string, string], LibraryObjectRow>(
    `SELECT * FROM libraryObjects WHERE deleted = 0 AND (
       objectName LIKE ? ESCAPE '!' OR objectId LIKE ? ESCAPE '!' OR catalogId LIKE ? ESCAPE '!'
     )`,
  ),
  upsertObject: db.prepare(
    `INSERT INTO libraryObjects (objectId, folderName, fileCount, lastImport, deleted, deletedAt,
       catalogId, objectName, objectType, constellation, description, magnitude, ra, dec, distanceLy)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(objectId) DO UPDATE SET folderName = COALESCE(libraryObjects.folderName, excluded.folderName), fileCount = excluded.fileCount,
     lastImport = excluded.lastImport, deleted = excluded.deleted, deletedAt = excluded.deletedAt,
     catalogId = COALESCE(catalogId, excluded.catalogId),
     objectName = COALESCE(objectName, excluded.objectName),
     objectType = COALESCE(objectType, excluded.objectType),
     constellation = COALESCE(constellation, excluded.constellation),
     description = COALESCE(description, excluded.description),
     magnitude = COALESCE(magnitude, excluded.magnitude),
     ra = COALESCE(ra, excluded.ra),
     dec = COALESCE(dec, excluded.dec),
     distanceLy = COALESCE(distanceLy, excluded.distanceLy)`
  ),
  markObjectDeleted: db.prepare(
    'UPDATE libraryObjects SET deleted = 1, deletedAt = ? WHERE objectId = ?'
  ),
  // Un-tombstones an object: re-eligible for sync, and visible again in
  // getLocalObjects. Does not touch fileCount or folderName — the local files
  // were already removed at delete time and are not restored by this. See
  // restoreLocalObject.
  restoreObject: db.prepare(
    'UPDATE libraryObjects SET deleted = 0, deletedAt = NULL WHERE objectId = ?'
  ),
  getDeletedObjectRows: db.prepare<[], LibraryObjectRow>(
    'SELECT * FROM libraryObjects WHERE deleted = 1 ORDER BY deletedAt DESC'
  ),
  updateObjectFileCount: db.prepare(
    'UPDATE libraryObjects SET fileCount = ? WHERE objectId = ?'
  ),
  // `.changes` tells the route layer whether objectId actually matched a row
  // (see setProcessingStatus below) — same "let the UPDATE itself answer
  // existence" approach reassignSessionTelescope already uses for sessions.
  setProcessingStatus: db.prepare(
    'UPDATE libraryObjects SET processingStatus = ? WHERE objectId = ? AND deleted = 0'
  ),
  // What `syncProcessingStatus` reads: the processed images and processing projects an object holds. A Dwarf's own
  // re-stack is filed as a processed image by the import, and a Nebulis stack by the stacking job, but nobody processed
  // anything: they do not count.
  countProcessingContent: db.prepare<[string, string], { n: number }>(
    `SELECT (SELECT COUNT(*) FROM sessionProcessedImages WHERE objectId = ? AND ${IS_USER_PROCESSED_SQL})
          + (SELECT COUNT(*) FROM projectArchives WHERE objectId = ?) AS n`,
  ),
  countOpenProjects: db.prepare<[string], { n: number }>(
    'SELECT COUNT(*) AS n FROM projects WHERE objectId = ? AND finishedAt IS NULL',
  ),

  // Sessions
  getSessions: db.prepare<[string], LibrarySessionRow>('SELECT * FROM librarySessions WHERE objectId = ? ORDER BY date ASC'),
  // Bulk variant used by `getLocalObjects` to avoid N+1: returns every
  // librarySessions row in a single query, ordered so callers can group by
  // objectId without re-sorting per group. (Audit 4.1.)
  getAllSessions: db.prepare<[], LibrarySessionRow>('SELECT * FROM librarySessions ORDER BY objectId ASC, date ASC'),
  getSession: db.prepare<[string, string], LibrarySessionRow>('SELECT * FROM librarySessions WHERE objectId = ? AND date = ?'),
  addSession: db.prepare('INSERT OR IGNORE INTO librarySessions (objectId, date) VALUES (?, ?)'),
  addSessionStamped: db.prepare(
    `INSERT INTO librarySessions (objectId, date, telescopeId) VALUES (?, ?, ?)
     ON CONFLICT(objectId, date) DO UPDATE SET telescopeId = COALESCE(librarySessions.telescopeId, excluded.telescopeId)`,
  ),
  // Unconditional variant. Only safe where the caller has already verified
  // this exact (objectId, date) genuinely received new files from this
  // telescope THIS run (commitFolderImport's stampedDates gate) — otherwise
  // use addSessionStamped, whose COALESCE protects dates this run never
  // touched from being reattributed (see setObjectPrimaryTelescopeIfNull
  // comment below for the incident that pattern guards against).
  addSessionStampedForce: db.prepare(
    `INSERT INTO librarySessions (objectId, date, telescopeId) VALUES (?, ?, ?)
     ON CONFLICT(objectId, date) DO UPDATE SET telescopeId = excluded.telescopeId`,
  ),
  // Sets the per-object color/attribution telescope, but only if the object
  // hasn't been claimed yet. Re-imports from a different profile must NOT
  // overwrite this — that's what caused the cross-profile clobber where the
  // last-running auto-import rewrote attribution for the entire library.
  setObjectPrimaryTelescopeIfNull: db.prepare(
    'UPDATE libraryObjects SET primaryTelescopeId = ? WHERE objectId = ? AND primaryTelescopeId IS NULL',
  ),
  // Unconditional variant — used only by explicit user-driven reassignment
  // (per-session reassign, bulk move). Imports must not call this directly.
  setObjectPrimaryTelescope: db.prepare(
    'UPDATE libraryObjects SET primaryTelescopeId = ? WHERE objectId = ?',
  ),
  insertSessionImportLog: db.prepare(
    `INSERT INTO sessionImportLog (telescopeId, remotePath, importedAt, objectId, sessionDate, outcome, message, deviceId)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ),
  // weatherLat/weatherLon record where this fetch happened, so a session that
  // later resolves to a different location re-fetches instead of showing another
  // place's conditions. See weatherIsStale in observations.ts.
  setSessionWeather: db.prepare(
    `UPDATE librarySessions SET temperature=?, cloudCover=?, humidity=?, windSpeed=?, dewPoint=?, visibility=?, precipProb=?,
       weatherLat=?, weatherLon=?
     WHERE objectId=? AND date=?`
  ),
  removeSession: db.prepare('DELETE FROM librarySessions WHERE objectId = ? AND date = ?'),
  clearSessions: db.prepare('DELETE FROM librarySessions WHERE objectId = ?'),

  // Deleted session tombstones
  isSessionTombstoned: db.prepare('SELECT 1 FROM libraryDeletedSessions WHERE objectId = ? AND date = ?'),
  // deletedAt is IGNOREd on conflict along with the rest of the row, so
  // reconciliation call sites that re-assert an already-known tombstone from
  // the JSON index (import.ts) never clobber the original delete time with
  // "now" — only a genuinely new tombstone gets today's timestamp.
  addSessionTombstone: db.prepare('INSERT OR IGNORE INTO libraryDeletedSessions (objectId, date, deletedAt) VALUES (?, ?, ?)'),
  removeSessionTombstone: db.prepare('DELETE FROM libraryDeletedSessions WHERE objectId = ? AND date = ?'),
  getDeletedSessions: db.prepare<[string], { date: string }>('SELECT date FROM libraryDeletedSessions WHERE objectId = ?'),
  getAllDeletedSessions: db.prepare<[], { objectId: string; date: string }>('SELECT objectId, date FROM libraryDeletedSessions'),
  // Joined with libraryObjects for display (folder/object name) and filtered to
  // objects that are not themselves fully tombstoned — those already show up
  // whole in the object trash, and listing their individual sessions too would
  // be a confusing duplicate of the same restore action.
  getDeletedSessionRows: db.prepare<[], { objectId: string; date: string; deletedAt: string | null; folderName: string; objectName: string | null }>(
    `SELECT ds.objectId, ds.date, ds.deletedAt, lo.folderName, lo.objectName
     FROM libraryDeletedSessions ds
     JOIN libraryObjects lo ON lo.objectId = ds.objectId
     WHERE lo.deleted = 0
     ORDER BY ds.deletedAt DESC`,
  ),

  // Library metadata
  getMeta: db.prepare<[], LibraryMetaRow>('SELECT * FROM libraryMeta WHERE id = 1'),
  updateMetaLastImport: db.prepare('UPDATE libraryMeta SET lastImport = ? WHERE id = 1'),
  setImportRunning: db.prepare('UPDATE libraryMeta SET importRunning = ?, importStartedAt = ? WHERE id = 1'),
  getImportMeta: db.prepare<[], { importRunning: number; importStartedAt: string | null }>(
    'SELECT importRunning, importStartedAt FROM libraryMeta WHERE id = 1'
  ),

  // Favorites (per-user; userId='' is the open-access sentinel)
  getAllFavorites: db.prepare<[string], { objectId: string }>('SELECT objectId FROM favorites WHERE userId = ?'),
  isFavorite: db.prepare<[string, string], unknown>('SELECT 1 FROM favorites WHERE objectId = ? AND userId = ?'),
  addFavorite: db.prepare('INSERT OR IGNORE INTO favorites (objectId, userId) VALUES (?, ?)'),
  removeFavorite: db.prepare('DELETE FROM favorites WHERE objectId = ? AND userId = ?'),

  // Image favorites (per-user)
  getAllImageFavorites: db.prepare<[string], { imagePath: string }>('SELECT imagePath FROM imageFavorites WHERE userId = ?'),
  addImageFavorite: db.prepare('INSERT OR IGNORE INTO imageFavorites (imagePath, userId) VALUES (?, ?)'),
  removeImageFavorite: db.prepare('DELETE FROM imageFavorites WHERE imagePath = ? AND userId = ?'),
  moveImageFavorites: db.prepare('UPDATE OR IGNORE imageFavorites SET imagePath = ? WHERE imagePath = ?'),
  deleteImageFavoritesAt: db.prepare('DELETE FROM imageFavorites WHERE imagePath = ?'),

  // Gallery image
  getGalleryImage: db.prepare<[string], { galleryImage: string | null; galleryImageUserSet: number; galleryCrop: string | null }>(
    'SELECT galleryImage, galleryImageUserSet, galleryCrop FROM libraryObjects WHERE objectId = ?',
  ),
  setGalleryImage:         db.prepare('UPDATE libraryObjects SET galleryImage = ?, galleryImageUserSet = 0, galleryCrop = NULL WHERE objectId = ?'),
  // For reads that tidy up the cover as a side effect. Neither can overwrite a picture the user chose, or one that was
  // set between the read and this write: the first fills an empty auto cover, the second clears an auto cover only.
  setAutoGalleryImage:     db.prepare("UPDATE libraryObjects SET galleryImage = ?, galleryCrop = NULL WHERE objectId = ? AND galleryImageUserSet = 0 AND (galleryImage IS NULL OR galleryImage = '')"),
  clearAutoGalleryImage:   db.prepare('UPDATE libraryObjects SET galleryImage = NULL, galleryCrop = NULL WHERE objectId = ? AND galleryImageUserSet = 0'),
  setGalleryCrop:          db.prepare('UPDATE libraryObjects SET galleryCrop = ? WHERE objectId = ?'),
  setGalleryImageUserSet:  db.prepare('UPDATE libraryObjects SET galleryImage = ?, galleryImageUserSet = 1, galleryCrop = NULL WHERE objectId = ?'),
  // A deleted file stops being any object's picture, chosen or not, so the object goes back to automatic.
  forgetGalleryImageAt:    db.prepare('UPDATE libraryObjects SET galleryImage = NULL, galleryImageUserSet = 0, galleryCrop = NULL WHERE galleryImage = ?'),

  // Session image (designated raw telescope image per session)
  getSessionImage: db.prepare<[string, string], { sessionImage: string | null }>(
    'SELECT sessionImage FROM librarySessions WHERE objectId = ? AND date = ?',
  ),
  setSessionImage: db.prepare('UPDATE librarySessions SET sessionImage = ? WHERE objectId = ? AND date = ?'),

  // Processed images (user-uploaded post-processing results, plus Dwarf
  // RESTACKED auto-imports — see ProcessedImageSource)
  getProcessedImages: db.prepare<[string, string], ProcessedImageRow>(
    'SELECT * FROM sessionProcessedImages WHERE objectId = ? AND date = ? ORDER BY uploadedAt DESC',
  ),
  getAllProcessedImagesForObject: db.prepare<[string], ProcessedImageRow>(
    'SELECT * FROM sessionProcessedImages WHERE objectId = ? ORDER BY date DESC, uploadedAt DESC',
  ),
  getProcessedImage: db.prepare<[string], ProcessedImageRow>(
    'SELECT * FROM sessionProcessedImages WHERE id = ?',
  ),
  insertProcessedImage: db.prepare(
    `INSERT INTO sessionProcessedImages (id, objectId, date, filename, originalName, title, notes, size, mimeType, uploadedAt, runId, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ),
  deleteProcessedImageRow: db.prepare('DELETE FROM sessionProcessedImages WHERE id = ?'),
  // Which picture a path is, so a delete by path can forget everything kept under its id.
  getProcessedImageIdByPath: db.prepare<[string, string], { id: string }>(
    'SELECT id FROM sessionProcessedImages WHERE objectId = ? AND filename = ?',
  ),
  // Point an existing row at freshly-overwritten file bytes (image editor
  // "Save" in place). Identity columns (objectId, date, title, notes, runId)
  // are deliberately left alone.
  updateProcessedImageNotes: db.prepare<[string, string], void>('UPDATE sessionProcessedImages SET notes = ? WHERE id = ?'),
  getPublication: db.prepare<[string], { astrobinUrl: string | null; astrobinAt: string | null; redditUrl: string | null; redditAt: string | null }>(
    'SELECT astrobinUrl, astrobinAt, redditUrl, redditAt FROM processedImagePublications WHERE processedImageId = ?',
  ),
  putPublication: db.prepare<[string, string | null, string | null, string | null, string | null], void>(
    `INSERT INTO processedImagePublications (processedImageId, astrobinUrl, astrobinAt, redditUrl, redditAt) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(processedImageId) DO UPDATE SET astrobinUrl = excluded.astrobinUrl, astrobinAt = excluded.astrobinAt,
       redditUrl = excluded.redditUrl, redditAt = excluded.redditAt`,
  ),
  deletePublication: db.prepare<[string], void>('DELETE FROM processedImagePublications WHERE processedImageId = ?'),
  updateProcessedImageFile: db.prepare(
    `UPDATE sessionProcessedImages
       SET filename = ?, originalName = ?, size = ?, mimeType = ?, uploadedAt = ?
     WHERE id = ?`,
  ),
  // Dedup guard for a re-synced Dwarf RESTACKED file: same object, same
  // original filename, same auto-import source. Deliberately not keyed on
  // date (there isn't one) or size (a legitimately re-processed MegaStack of
  // the same name should still land once per import run, not accumulate).
  getRestackedImageByName: db.prepare<[string, string], { id: string }>(
    `SELECT id FROM sessionProcessedImages WHERE objectId = ? AND originalName = ? AND source = 'dwarf-restack' LIMIT 1`,
  ),

  // Processing-project archives (Siril/PixInsight project bundles)
  // `uploadedAt` is millisecond-resolution, so two archives added within the
  // same millisecond (never happens for a real human upload, but a fast
  // scripted sequence or a quick test can hit it) would otherwise tie and
  // leave "newest first" to whatever order SQLite happens to return —
  // `rowid DESC` breaks the tie deterministically in true insertion order
  // (rowid is monotonically increasing on this ordinary, non-WITHOUT-ROWID
  // table) without changing anything for the common case of distinct
  // timestamps, where it's never reached.
  getProjectArchivesForObject: db.prepare<[string], ProjectArchiveRow>(
    'SELECT * FROM projectArchives WHERE objectId = ? ORDER BY uploadedAt DESC, rowid DESC',
  ),
  // Batched count for the library grid (one query for every object, mirroring
  // getAllSessions below, rather than one COUNT(*) per object per list load).
  getProjectArchiveCounts: db.prepare<[], { objectId: string; count: number }>(
    'SELECT objectId, COUNT(*) as count FROM projectArchives GROUP BY objectId',
  ),
  getProjectArchive: db.prepare<[string], ProjectArchiveRow>(
    'SELECT * FROM projectArchives WHERE id = ?',
  ),
  insertProjectArchive: db.prepare(
    `INSERT INTO projectArchives (id, objectId, filename, originalName, title, notes, software, size, mimeType, uploadedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ),
  deleteProjectArchiveRow: db.prepare('DELETE FROM projectArchives WHERE id = ?'),

  // Import history
  insertHistory: db.prepare(
    `INSERT INTO importHistory (startedAt, finishedAt, objectsTotal, filesTotal, newFiles, bytesTotal, bytesNew, error, files, telescopeId, telescopeName, transportKind, skipped, manual, cancelled, objectsTouched, sessionsTouched, source, failures)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ),
  // A run is worth surfacing when it actually did something (newFiles > 0),
  // failed (error is always actionable regardless of file count), or the
  // user explicitly asked for it (manual = 1) — the last clause is what lets
  // "I clicked Sync Now and it found nothing new" show up as a real, visible
  // entry instead of vanishing identically to a routine scheduled tick that
  // (correctly, silently) found nothing.
  // `filter` narrows the visible rows further: 'new' keeps runs that brought
  // files in, 'failed' keeps runs that ended in an error or a cancellation.
  // `telescopeId` null means every source.
  getHistory: db.prepare<[HistoryQuery], ImportHistoryRow>(
    `SELECT * FROM importHistory WHERE ${HISTORY_WHERE} ORDER BY finishedAt DESC LIMIT @limit OFFSET @offset`,
  ),
  getHistoryCount: db.prepare<[Omit<HistoryQuery, 'limit' | 'offset'>], { count: number }>(
    `SELECT COUNT(*) as count FROM importHistory WHERE ${HISTORY_WHERE}`,
  ),
  // Per-telescope figures for the Backup page, over every row including the
  // silent scheduled ticks: a tick that found nothing new still proves the
  // library was current at that moment, which is what "Synced" means on a card.
  getHistorySummaryByTelescope: db.prepare<[], {
    telescopeId: string;
    lastSuccessAt: string | null;
    lastNewFilesAt: string | null;
    lastFailureAt: string | null;
  }>(
    `SELECT telescopeId,
       MAX(CASE WHEN error IS NULL THEN finishedAt END) AS lastSuccessAt,
       MAX(CASE WHEN error IS NULL AND newFiles > 0 THEN finishedAt END) AS lastNewFilesAt,
       MAX(CASE WHEN error IS NOT NULL AND COALESCE(cancelled, 0) = 0 THEN finishedAt END) AS lastFailureAt
     FROM importHistory WHERE telescopeId IS NOT NULL GROUP BY telescopeId`,
  ),
  getHistoryWindow: db.prepare<[string], { files: number; bytes: number; failures: number }>(
    `SELECT COALESCE(SUM(newFiles), 0) AS files,
       COALESCE(SUM(bytesNew), 0) AS bytes,
       COALESCE(SUM(CASE WHEN error IS NOT NULL AND COALESCE(cancelled, 0) = 0 THEN 1 ELSE 0 END), 0) AS failures
     FROM importHistory WHERE finishedAt >= ?`,
  ),
  getLastSuccess: db.prepare<[], { finishedAt: string }>(
    'SELECT finishedAt FROM importHistory WHERE error IS NULL ORDER BY finishedAt DESC LIMIT 1',
  ),
  getLatestHistory: db.prepare<[], Pick<ImportHistoryRow, 'finishedAt'>>('SELECT finishedAt FROM importHistory ORDER BY finishedAt DESC LIMIT 1'),
};

/** RA/dec for a library object, checked against both the canonical id and a
 *  pre-canonicalization id (e.g. an object imported under its Caldwell
 *  number before canonicalization was added). Used by the catalog routes'
 *  coordinate-resolution fallback when the DSO catalog itself has no
 *  RA/dec for the object. */
export function getLibraryObjectCoords(id: string, rawId: string): { ra: string | null; dec: string | null } | undefined {
  return stmts.getObjectCoords.get(id, rawId);
}

/** Enriched object info as stored during import — the library DB is checked
 *  before the static catalog in GET /catalog/:id/info. */
export function getObjectInfo(objectId: string) {
  return stmts.getObjectInfo.get(objectId);
}

/**
 * Set an object's processing-pipeline status (see `ProcessingStatus`).
 * Returns false when objectId matched no live (non-tombstoned) row, so the
 * route layer can answer 404 instead of silently succeeding — mirrors
 * `reassignSessionTelescope`'s existence-via-`.changes` pattern.
 */
export function setProcessingStatus(objectId: string, status: ProcessingStatus): boolean {
  return stmts.setProcessingStatus.run(status, objectId).changes > 0;
}

/**
 * Set an object's status from what it holds, after its processed images or processing projects changed: one or
 * more makes it "processed", none makes it "processing" while a project is open and "unprocessed" otherwise. Called by every path that adds, removes or moves one.
 * A stack (`source` `dwarf-restack` or `nebulis-stack`) is not counted.
 */
export function syncProcessingStatus(objectId: string): void {
  const n = stmts.countProcessingContent.get(objectId, objectId)?.n ?? 0;
  const open = stmts.countOpenProjects.get(objectId)?.n ?? 0;
  stmts.setProcessingStatus.run(n > 0 ? 'processed' : open > 0 ? 'processing' : 'unprocessed', objectId);
}

/**
 * Set an object's status after one of its projects was made, reopened or deleted. Starting one takes "unprocessed" to
 * "processing", and deleting the last one takes it back. "Processed" is never touched, whether a picture made it so or
 * the user did.
 */
export function followProjects(objectId: string): void {
  const status = stmts.getObject.get(objectId)?.processingStatus;
  const open = (stmts.countOpenProjects.get(objectId)?.n ?? 0) > 0;
  if ((open && status === 'unprocessed') || (!open && status === 'processing')) syncProcessingStatus(objectId);
}

/** Fallback object info for GET /catalog/:id when there is no static catalog
 *  entry — covers Caldwell/custom objects the user has imported. */
export function getObjectCatalogFallback(objectId: string) {
  return stmts.getObjectCatalogFallback.get(objectId);
}

/** objectId/folderName/objectName for every non-deleted library object, for
 *  mapping disk folder names to display names (server/routes/storage.ts). */
export function getLibraryObjectNames() {
  return stmts.getObjectNames.all();
}

// ─── Catalog metadata helpers ───────────────────────────────────────────────

export { looksLikeComet };

let folderNameStmt: ReturnType<typeof db.prepare<[string], { folderName: string | null }>> | null = null;

/**
 * The name shown for an object the catalog does not know: the folder name as the telescope or the person wrote it
 * ("My Custom Target", "VdB 31"), never the id it is stored under ("MyCustomTarget"), with a comet's designation and a
 * mosaic's ending tidied (`tidyUnknownName`). The Mac, iPhone and Android standalone libraries name it the same way;
 * `spikes/direct-mode/catalog/import-ids.golden.json` pins them.
 */
export function unknownObjectName(objectId: string, folderName?: string | null): string {
  const given = folderName?.trim();
  if (given) return tidyUnknownName(given);
  folderNameStmt ??= db.prepare<[string], { folderName: string | null }>('SELECT folderName FROM libraryObjects WHERE objectId = ?');
  return tidyUnknownName(folderNameStmt.get(objectId)?.folderName?.trim() || objectId);
}

/**
 * Resolve catalog metadata for an object ID and persist it to the DB row. `folderName` names an object the catalog does
 * not know; without it the object's stored folder is used.
 */
export function resolveCatalogMeta(objectId: string, folderName?: string | null): {
  catalogId: string; objectName: string; objectType: string;
  constellation: string; description: string; magnitude: number | null;
  ra: string | null; dec: string | null; distanceLy: number | null;
} {
  const normalized = normalizeCatalogId(objectId);
  const entry = getCatalogEntry(normalized) || getCatalogEntry(objectId);

  // getCatalogEntry walks solar system -> curated layer -> Caldwell alias ->
  // listed rows -> Messier, but historically not the separate description file, which was
  // only read by the /catalog/* routes. An object whose only curated text
  // lives there (e.g. IC 342's description, keyed "C5") would import with a
  // blank description and stay blank on offline hubs where the Wikipedia
  // enrichment never runs. Fall back to that file here so every import call
  // site inherits the fix from one chokepoint. A user override still wins:
  // getCatalogEntry merges catalogOverrides above.
  let description = entry?.description || '';
  if (!description) {
    const curated = getCuratedDescription(normalized) || getCuratedDescription(objectId);
    if (curated) description = curated.extract;
  }

  return {
    catalogId: normalized,
    objectName: entry?.name || unknownObjectName(objectId, folderName),
    objectType: entry?.type || (looksLikeComet(objectId) ? 'Comet' : 'Unknown'),
    constellation: entry?.constellation || 'Unknown',
    description,
    magnitude: entry?.magnitude ?? null,
    ra: entry?.ra ?? null,
    dec: entry?.dec ?? null,
    distanceLy: entry?.distanceLy ?? null,
  };
}

/**
 * Re-resolve an object's catalog columns on `libraryObjects` and write them
 * back. Call after anything that changes what the catalog says about an object,
 * which today means a user editing its details (`catalogOverrides`).
 *
 * The override merges into `getCatalogEntry` at read time, so object detail
 * picked a correction up immediately, but the library grid, the type filter
 * chips and `filterTags` all read the denormalized `libraryObjects` columns and
 * kept showing the old value until the next import happened to re-resolve them.
 * That is why correcting a type looked like it did nothing.
 *
 * `description` is only written when the catalog actually has one: enrichment
 * stores the Wikipedia extract in the same column, and an object whose catalog
 * entry carries no description must not have that blanked. With `keepExisting`
 * a value the catalog lacks keeps what the row holds, except the magnitude: that only ever comes from the catalog, and
 * one the catalog has dropped was wrong.
 *
 * Returns false when the id is not in the library (a pure catalog object).
 */
export function applyCatalogMetaToLibraryObject(objectId: string, opts: { keepExisting?: boolean } = {}): boolean {
  const exists = db
    .prepare<[string], { objectId: string }>('SELECT objectId FROM libraryObjects WHERE objectId = ?')
    .get(objectId);
  if (!exists) return false;

  const meta = resolveCatalogMeta(objectId);
  // A variant ("IC1805_mosaic") resolves through its base object; an edit made on the variant itself still wins.
  const own = getOverride(objectId);
  const keep = (column: string) => (opts.keepExisting ? `COALESCE(?, ${column})` : '?');
  db.prepare(
    `UPDATE libraryObjects SET catalogId=?, objectName=?, objectType=?,
     constellation=${opts.keepExisting ? "COALESCE(NULLIF(?, 'Unknown'), constellation)" : '?'},
     description=COALESCE(?, description), magnitude=?, ra=${keep('ra')}, dec=${keep('dec')},
     distanceLy=${keep('distanceLy')}, sizeArcmin=COALESCE(?, sizeArcmin)
     WHERE objectId=?`,
  ).run(
    meta.catalogId, own?.name ?? meta.objectName, own?.type ?? meta.objectType, own?.constellation ?? meta.constellation,
    own?.description ?? (meta.description || null), own?.magnitude ?? meta.magnitude, own?.ra ?? meta.ra,
    own?.dec ?? meta.dec, own?.distanceLy ?? meta.distanceLy, catalogSizeText(meta.catalogId),
    objectId,
  );
  return true;
}

/** The catalog's size for an object as the size column writes it ("12.3' x 4.5'"), or null when it has none. */
export function catalogSizeText(id: string): string | null {
  const record = recordFor(id) ?? recordFor(resolveCanonicalId(id));
  const major = record?.sizeArcmin;
  if (major == null || major < 0.05) return null;
  const minor = record?.minorArcmin;
  return minor != null && minor >= 0.05 ? `${major.toFixed(1)}' x ${minor.toFixed(1)}'` : `${major.toFixed(1)}'`;
}

/** Bump to run the refresh below again when how it resolves a row changes. */
const CATALOG_REFRESH_VERSION = 1;

/**
 * `libraryObjects` keeps its own copy of the name, type, constellation, magnitude, position, distance and size, taken
 * at import. This brings the copy up to date when the shipped catalog has changed since it was last done, so a
 * corrected record reaches a library that already holds the object. User edits (catalogOverrides) win, a value the
 * catalog lacks is kept (except the magnitude, which always follows the catalog), and anything that is not a catalog
 * object (synthetic folders, comets, custom targets) is left alone. Returns the number of rows resolved.
 */
export function refreshLibraryCatalogColumns(): number {
  const hash = crypto.createHash('sha256').update(`${CATALOG_REFRESH_VERSION}:${JSON.stringify(DSO_RECORDS)}`).digest('hex');
  const stored = db.prepare<[], { catalogHash: string | null }>('SELECT catalogHash FROM libraryMeta WHERE id = 1').get();
  if (stored?.catalogHash === hash) return 0;

  const synthetic = new Set([getStartrailsObjectId(), getVideosObjectId(), ...WIDE_CAPTURES.map(getWideCaptureObjectId)]);
  return db.transaction(() => {
    let refreshed = 0;
    for (const { objectId } of db.prepare<[], { objectId: string }>('SELECT objectId FROM libraryObjects').all()) {
      if (synthetic.has(objectId) || looksLikeComet(objectId)) continue;
      if (!getBaseCatalogEntry(normalizeCatalogId(objectId)) && !getBaseCatalogEntry(objectId)) continue;
      if (applyCatalogMetaToLibraryObject(objectId, { keepExisting: true })) refreshed++;
    }
    db.prepare('UPDATE libraryMeta SET catalogHash = ? WHERE id = 1').run(hash);
    return refreshed;
  })();
}

/**
 * Reclassify a library object to a different catalog identity (Object Detail
 * → "..." → Reclassify). Exists because a telescope folder's designation is
 * sometimes ambiguous — a target with several valid NGC/IC/Sharpless/Caldwell
 * numbers, or a plain wrong pick — and the object gets created under the
 * wrong id with no way to correct it afterward.
 *
 * Reuses `rekeyLibraryObject`, the same primitive the boot-time space-strip
 * and catalog-alias-fold migrations use: it auto-detects rename (destination
 * id has no row yet) vs merge (destination already exists, in which case
 * colliding rows are dropped and fileCount/lastImport fold into it) across
 * every objectId-scoped table. Deliberately DB-only, same as those
 * migrations for the rows. A rename keeps the old folder, which is still
 * correct. A merge keeps the destination's folder, which every list surface
 * walks, so the source's files are then moved into it (libraryConsolidate.ts):
 * never overwriting or deleting, with anything that would collide left in place
 * and counted in `filesLeftBehind`.
 *
 * When `remember` is set, records a redirect so a future import or sub-frame
 * sync of this object's current (wrong) designation routes straight to the
 * new one instead of recreating the mistake — see designationRedirects.ts.
 *
 * Throws if `objectId` has no row, or if `targetCatalogId` already resolves
 * to the same object.
 */
export function reclassifyObject(
  objectId: string,
  targetCatalogId: string,
  opts: { remember: boolean; userId?: string | null },
): { mode: 'rename' | 'merge'; objectId: string; filesMoved: number; filesLeftBehind: number } {
  const exists = db
    .prepare<[string], { objectId: string }>('SELECT objectId FROM libraryObjects WHERE objectId = ?')
    .get(objectId);
  if (!exists) throw new Error(`No library object "${objectId}"`);

  const newId = existingSpelling(resolveCanonicalId(normalizeDesignation(targetCatalogId)));
  if (newId === objectId) throw new Error('Already classified as this object');

  // Checked before the rekey, which moves the rows to the new id. Linked files
  // stay in the user's folder under the old name, so a rescan would undo the
  // move unless the redirect is kept, whatever `remember` says.
  const hasLinkedFiles = !!db
    .prepare('SELECT 1 FROM libraryFiles WHERE objectId = ? AND sourceId IS NOT NULL LIMIT 1')
    .get(objectId);

  // Read before the rekey deletes the source row: a merge leaves the files in this folder.
  const source = db
    .prepare<[string], { folderName: string }>('SELECT folderName FROM libraryObjects WHERE objectId = ?')
    .get(objectId);
  const sourceLayout = getObjectLayout(objectId);

  db.pragma('foreign_keys = OFF');
  let mode: 'rename' | 'merge' | 'noop';
  try {
    mode = db.transaction(() => {
      const result = rekeyLibraryObject(objectId, newId);
      applyCatalogMetaToLibraryObject(newId);
      if (opts.remember || hasLinkedFiles) setDesignationRedirect(objectId, newId, opts.userId ?? undefined);
      return result;
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
  if (mode === 'noop') throw new Error('Already classified as this object');

  // A merge keeps the destination's folder, and every list surface walks only that folder, so the source's files
  // would disappear from the UI while staying on disk. Bring them across; anything that would overwrite stays put.
  let filesMoved = 0;
  let filesLeftBehind = 0;
  if (mode === 'merge' && source) {
    const dest = db
      .prepare<[string], { folderName: string }>('SELECT folderName FROM libraryObjects WHERE objectId = ?')
      .get(newId);
    if (dest) {
      try {
        const moved = consolidateObjectFolder({
          libraryDir: getLibraryDir(),
          fromFolder: source.folderName,
          fromLayout: sourceLayout,
          toFolder: dest.folderName,
          toLayout: getObjectLayout(newId),
          toObjectId: newId,
        });
        filesMoved = moved.moved;
        filesLeftBehind = moved.leftBehind;
        if (moved.moved > 0) writeObjectManifest(newId, dest.folderName);
      } catch (err) {
        // The database merge already committed; say so in the log and leave the files where they are.
        console.warn(`[library] reclassify ${objectId} -> ${newId}: could not consolidate folders:`, err instanceof Error ? err.message : err);
      }
    }
  }

  return { mode, objectId: newId, filesMoved, filesLeftBehind };
}

// The objects that are not catalog targets: neither backfill below may touch them.
const syntheticIds = [getStartrailsObjectId(), getVideosObjectId(), ...WIDE_CAPTURES.map(getWideCaptureObjectId)];
const notSynthetic = syntheticIds.map(() => '?').join(', ');

// Backfill: populate catalog columns for any existing rows that have NULL catalogId or distanceLy
{
  // Excludes the synthetic Star Trails and Videos objects: neither has a
  // catalog entry by design, so catalogId/distanceLy are permanently null for
  // them and they would otherwise match this query on *every* boot forever,
  // and resolveCatalogMeta returns the same generic 'Unknown'/empty
  // placeholders for any id it doesn't recognize -- unconditionally
  // overwriting the curated values patchStartrailsObjectMeta/
  // patchVideosObjectMeta just applied below, undoing the self-heal on every
  // single restart. This bit a real deploy: the boot-time self-heal call ran
  // and its UPDATE visibly took effect when tested standalone, but moments
  // later this block silently clobbered it back to 'Unknown' before the
  // object was ever read, because module top-level code runs in file order
  // and this block used to sit after it.
  const needsBackfill = db
    .prepare<string[], { objectId: string }>(
      `SELECT objectId FROM libraryObjects WHERE (catalogId IS NULL OR distanceLy IS NULL) AND deleted = 0 AND objectId NOT IN (${notSynthetic})`,
    )
    .all(...syntheticIds);

  if (needsBackfill.length > 0) {
    const update = db.prepare(
      `UPDATE libraryObjects SET catalogId=?, objectName=?, objectType=?, constellation=?,
       description=?, magnitude=?, ra=?, dec=?, distanceLy=? WHERE objectId=?`
    );
    const backfill = db.transaction(() => {
      for (const row of needsBackfill) {
        const meta = resolveCatalogMeta(row.objectId);
        update.run(meta.catalogId, meta.objectName, meta.objectType, meta.constellation,
          meta.description, meta.magnitude, meta.ra, meta.dec, meta.distanceLy, row.objectId);
      }
    });
    backfill();
    console.log(`[library] Backfilled catalog metadata for ${needsBackfill.length} objects`);
  }

  // The Sun used to be typed `Star`, which kept it out of the Solar System chip. Move a library's existing Sun to its
  // own type, unless the user chose a type for it by hand (an override), which always stands.
  db.prepare(
    `UPDATE libraryObjects SET objectType = 'Sun'
      WHERE objectId = 'Sun' AND objectType = 'Star'
        AND NOT EXISTS (SELECT 1 FROM catalogOverrides WHERE objectId = 'SUN' AND type IS NOT NULL)`,
  ).run();
}

// Bring the copied catalog columns up to date after a catalog change. Below the backfill, like it, so the synthetic
// objects patched further down are not involved.
{
  const refreshed = refreshLibraryCatalogColumns();
  if (refreshed > 0) console.log(`[library] Refreshed catalog data for ${refreshed} objects after a catalog change`);
}

// Refresh object names for rows whose stored objectName is still just the bare
// catalog id or the folder name. Three ways a row ends up like that: an import
// done before this codebase resolved common names at all, one done before a
// given catalog entry gained one (IC1795 was a bare "IC1795" until it became
// the "Fish Head Nebula"), or one done before comet and mosaic folder names
// were tidied (tidyName.ts). upsertObject's COALESCE never revisits objectName once
// set, so those rows stay stale. getCatalogEntry already merges the better
// name at read time on the object-detail page, but the library grid, the type
// filter chips and the observation lists read this denormalized column.
// A user override still wins: resolveCatalogMeta resolves through
// getCatalogEntry, which merges catalogOverrides.
{
  const bareNameRows = db
    .prepare<string[], { objectId: string; folderName: string | null }>(
      `SELECT objectId, folderName FROM libraryObjects
       WHERE deleted = 0 AND objectId NOT IN (${notSynthetic})
         AND (objectName = objectId
              OR objectName = catalogId
              OR objectName = folderName
              OR REPLACE(objectName, ' ', '') = catalogId)`,
    )
    .all(...syntheticIds);

  if (bareNameRows.length > 0) {
    const update = db.prepare(
      'UPDATE libraryObjects SET objectName = ? WHERE objectId = ? AND objectName != ?',
    );
    let renamed = 0;
    const run = db.transaction(() => {
      for (const row of bareNameRows) {
        // An object the catalog does not know gets its folder name back ("MyCustomTarget" -> "My Custom Target").
        const meta = resolveCatalogMeta(row.objectId, row.folderName);
        renamed += update.run(meta.objectName, row.objectId, meta.objectName).changes;
      }
    });
    run();
    if (renamed > 0) console.log(`[library] Refreshed catalog names for ${renamed} objects`);
  }
}

// Apply the Star Trails and Videos objects' curated name/type/constellation/
// description (see patchStartrailsObjectMeta / patchVideosObjectMeta) once
// per boot, after every other migration above -- in particular after the
// catalog backfill immediately above, which would otherwise overwrite it
// right back (see the comment on that block). This used to only get
// (re)applied when an import run actually touched the object, so a device
// that hasn't synced since the patch was added -- or a row created before it
// existed -- could sit stale indefinitely with objectType 'Unknown', which is
// also what the frontend keys its "hide Plan/Compare/Combine, no
// constellation" behavior on (see src/lib/dwarfStartrails.ts), so a stale row
// silently got the full normal-object UI instead. Harmless no-op when the
// row doesn't exist yet.
patchStartrailsObjectMeta(getStartrailsObjectId());
patchVideosObjectMeta(getVideosObjectId());
for (const capture of WIDE_CAPTURES) patchWideCaptureObjectMeta(getWideCaptureObjectId(capture));

// ─── Enrichment: fetch external data and store in DB ────────────────────────
// Note: enrichStmt is lazily prepared after migrations run.
let _enrichStmt: ReturnType<typeof db.prepare> | null = null;
function getEnrichStmt() {
  if (!_enrichStmt) {
    _enrichStmt = db.prepare(
      `UPDATE libraryObjects SET description = COALESCE(?, description), wikiUrl = COALESCE(?, wikiUrl),
       sizeArcmin = COALESCE(?, sizeArcmin) WHERE objectId = ?`
    );
  }
  return _enrichStmt;
}

interface EnrichQueryRow {
  objectName: string | null;
  catalogId: string | null;
  description: string | null;
  wikiUrl: string | null;
  sizeArcmin: string | null;
  enrichmentAttemptedAt: string | null;
  enrichmentAttempts: number | null;
}

let _enrichAttemptStmt: ReturnType<typeof db.prepare> | null = null;
function getEnrichAttemptStmt() {
  if (!_enrichAttemptStmt) {
    _enrichAttemptStmt = db.prepare(
      `UPDATE libraryObjects SET enrichmentAttemptedAt = ?,
       enrichmentAttempts = COALESCE(enrichmentAttempts, 0) + 1 WHERE objectId = ?`,
    );
  }
  return _enrichAttemptStmt;
}

/** Clear the negative cache for one object so the next enrichment call runs a
 *  fresh lookup. For when the object's identity changed (a corrected name),
 *  which is the one thing that can turn a permanent miss into a hit. */
export function resetEnrichmentCooldown(objectId: string): void {
  db.prepare('UPDATE libraryObjects SET enrichmentAttemptedAt = NULL, enrichmentAttempts = 0 WHERE objectId = ?')
    .run(objectId);
}

// Prevents concurrent enrichment calls for the same objectId from firing
// parallel Wikipedia/SIMBAD requests. One fetch runs; others wait or skip.
const enrichInFlight = new Set<string>();

/**
 * SIMBAD reports an object's angular size. CDS runs it and publishes mirrors for the times its own site is
 * degraded: CfA Harvard (data ingested up to 2026-10-14) and IDIA in South Africa. Tried in that order, CDS first.
 */
const SIMBAD_HOSTS = [
  'https://simbad.cds.unistra.fr',
  'https://simbad.cfa.harvard.edu',
  'https://simbad.idia.ac.za',
] as const;

/**
 * Angular size as `12.3' x 4.5'` (or `12.3'` when SIMBAD only has one axis), or null when no host reports one.
 *
 * Exported for the mirror tests. A VOTable answer with no numbers means the object has no size recorded, which is
 * an answer: the mirrors carry the same data, so there is nothing to gain by asking the next one.
 */
export async function fetchSimbadSize(searchName: string): Promise<string | null> {
  const query = `/simbad/sim-id?output.format=votable&output.params=main_id,otype,dim_majaxis,dim_minaxis&Ident=${encodeURIComponent(searchName)}`;
  for (const host of SIMBAD_HOSTS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(host + query, { signal: controller.signal });
      if (!resp.ok) continue;
      const text = await resp.text();
      const axes = text.match(/<TD[^>]*>([\d.]+)<\/TD>\s*<TD[^>]*>([\d.]+)<\/TD>/);
      if (!axes) return null;
      const major = parseFloat(axes[1]);
      const minor = parseFloat(axes[2]);
      if (!(major > 0)) return null;
      return minor > 0 ? `${major.toFixed(1)}' x ${minor.toFixed(1)}'` : `${major.toFixed(1)}'`;
    } catch {
      // Unreachable: the next mirror may still answer.
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

/**
 * Fetch enrichment data from Wikipedia + SIMBAD and store in the DB.
 * Called once during import — results are persisted so pages never need live fetches.
 *
 * Objects that came back empty recently are skipped (see ENRICHMENT_RETRY_DAYS).
 * Pass `{ force: true }` to look up regardless, which is what a user-triggered
 * retry does.
 */
export async function enrichObjectData(objectId: string, opts: { force?: boolean } = {}): Promise<void> {
  if (enrichInFlight.has(objectId)) {
    log.debug({ objectId }, '[enrich] already in flight, skipping');
    return;
  }

  // Typed prepared statement — SQL trust boundary enforced by libraryObjects schema.
  const obj = db
    .prepare<[string], EnrichQueryRow>(
      `SELECT objectName, catalogId, description, wikiUrl, sizeArcmin,
              enrichmentAttemptedAt, enrichmentAttempts
       FROM libraryObjects WHERE objectId = ?`,
    )
    .get(objectId);
  if (!obj) {
    log.debug({ objectId }, '[enrich] not in DB yet, skipping');
    return;
  }

  if (!opts.force && isEnrichmentCoolingDown(obj.enrichmentAttemptedAt, obj.enrichmentAttempts)) {
    log.debug(
      { objectId, attemptedAt: obj.enrichmentAttemptedAt, attempts: obj.enrichmentAttempts },
      '[enrich] looked up recently with no result, skipping until the cooldown expires',
    );
    return;
  }

  // Skip if already fully enriched.
  // Solar-system objects never get SIMBAD size data (it varies continuously
  // with distance), so only require wikiUrl + description for those.
  const isSolarSystem = SOLAR_SYSTEM_LOOKUP_KEYS.has(objectId.toLowerCase().replace(/[^a-z]/g, ''));
  const needsWiki = !obj.wikiUrl || !obj.description;
  const needsSimbad = !obj.sizeArcmin && !isSolarSystem;
  if (!needsWiki && !needsSimbad) {
    log.debug({ objectId }, '[enrich] already fully enriched, skipping');
    return;
  }

  enrichInFlight.add(objectId);

  const searchName = obj.objectName || objectId;
  let description: string | null = null;
  let wikiUrl: string | null = null;
  let sizeArcmin: string | null = null;

  // Wikipedia: description + wiki link
  if (needsWiki) {
    const namesToTry: string[] = [];

    if (obj.wikiUrl && !obj.description) {
      // We know the correct page — extract its title from the URL so we fetch
      // the extract directly rather than re-resolving through a redirect.
      const titleMatch = obj.wikiUrl.match(/\/wiki\/(.+)$/);
      if (titleMatch) namesToTry.push(decodeURIComponent(titleMatch[1].replace(/_/g, ' ')));
    }

    if (!namesToTry.length) {
      namesToTry.push(searchName);
      const catId = obj.catalogId || normalizeCatalogId(objectId);
      const messierMatch = catId.match(/^M(\d+)$/i);
      if (messierMatch) {
        namesToTry.push(`Messier ${messierMatch[1]}`);
      } else if (catId !== searchName) {
        namesToTry.push(catId);
      }
      // Wikipedia's summary API can't resolve the un-spaced "NGC4274" / "IC342"
      // form (it errors instead of redirecting to "NGC 4274" / "IC 342"), so
      // add the spaced article-title variant. Mirrors prefetchObjectWiki.
      const spacedMatch = catId.match(/^(NGC|IC)(\d+)$/i);
      if (spacedMatch) namesToTry.push(`${spacedMatch[1].toUpperCase()} ${spacedMatch[2]}`);
    }

    // "MilkyWay" redirects to a manga on Wikipedia: use the text that ships with the app, never a lookup.
    if (isMilkyWayName(objectId) || isMilkyWayName(searchName)) {
      namesToTry.length = 0;
      description = MILKY_WAY_DESCRIPTION;
      wikiUrl = MILKY_WAY_WIKI_URL;
    }

    for (const name of namesToTry) {
      try {
        log.debug({ objectId, search: name }, '[enrich] Wikipedia searching');
        // fetchWikipediaSummary uses ?redirect=true so renamed/redirected pages
        // (e.g. "Diphda" → "Beta Ceti") return the target article's extract.
        const summary = await fetchWikipediaSummary(name);
        if (summary) {
          log.debug({ objectId, search: name, chars: summary.extract.length }, '[enrich] Wikipedia hit');
          if (summary.extract.length > (description || obj.description || '').length) {
            description = summary.extract;
          }
          if (!wikiUrl) wikiUrl = summary.wikiUrl;
          if (description && wikiUrl) break;
        } else {
          log.debug({ objectId, search: name }, '[enrich] Wikipedia no result');
        }
      } catch {
        log.debug({ objectId, search: name }, '[enrich] Wikipedia fetch failed');
      }
    }

    // Fall back to the bundled curated description when the live lookup came
    // back empty. Wikipedia is tried first because it is longer and stays
    // current, but an offline hub (or an object Wikipedia's summary API can't
    // resolve) would otherwise show no description even though we ship one.
    if (!description && !obj.description) {
      const curated = getCuratedDescription(obj.catalogId || objectId);
      if (curated) {
        description = curated.extract;
        if (!wikiUrl && !obj.wikiUrl) wikiUrl = curated.wikiUrl;
        log.debug({ objectId }, '[enrich] used curated description fallback');
      }
    }
  }

  // SIMBAD: angular size — skip for solar system objects (their angular size
  // varies continuously with distance; SIMBAD has no useful fixed value for them)
  if (needsSimbad) {
    log.debug({ objectId, searchName }, '[enrich] SIMBAD size lookup');
    const size = await fetchSimbadSize(searchName);
    if (size) {
      sizeArcmin = size;
      log.debug({ objectId, sizeArcmin }, '[enrich] SIMBAD size found');
    } else {
      log.debug({ objectId }, '[enrich] SIMBAD did not give a size');
    }
  }

  try {
    if (description || wikiUrl || sizeArcmin) {
      getEnrichStmt().run([description, wikiUrl, sizeArcmin, objectId]);
    }
    // Stamped whether or not anything came back. A hit stops matching the
    // "missing data" selection on its own, so this only ever matters for a
    // miss, which is precisely the case that used to repeat forever.
    getEnrichAttemptStmt().run([new Date().toISOString(), objectId]);
  } finally {
    enrichInFlight.delete(objectId);
  }
}

// One-time curated-description backfill (no network). resolveCatalogMeta now
// fills a curated description at import time, but rows imported before a given
// batch of descriptions was added to the catalog store still carry a blank
// one. Fill those straight from the store, ignoring the enrichment cooldown
// since there is no lookup to rate-limit. Gated on a version marker so it runs
// once; bump CURATED_DESCRIPTION_BACKFILL_VERSION to re-run it after the
// curated layer grows.
const CURATED_DESCRIPTION_BACKFILL_VERSION = 1;
{
  const marker = db
    .prepare<[], { curatedDescriptionBackfillVersion: number }>(
      'SELECT curatedDescriptionBackfillVersion FROM appSettings WHERE id = 1',
    )
    .get();
  const applied = marker?.curatedDescriptionBackfillVersion ?? 0;

  if (applied < CURATED_DESCRIPTION_BACKFILL_VERSION) {
    const missingDescription = db
      .prepare<[], { objectId: string; catalogId: string | null }>(
        `SELECT objectId, catalogId FROM libraryObjects
         WHERE (description IS NULL OR description = '') AND deleted = 0`,
      )
      .all();

    let filled = 0;
    for (const row of missingDescription) {
      const curated = getCuratedDescription(row.catalogId || row.objectId);
      if (!curated) continue;
      getEnrichStmt().run([curated.extract, curated.wikiUrl, null, row.objectId]);
      filled++;
    }
    db.prepare('UPDATE appSettings SET curatedDescriptionBackfillVersion = ? WHERE id = 1').run(
      CURATED_DESCRIPTION_BACKFILL_VERSION,
    );
    if (filled > 0) {
      console.log(`[library] Backfilled ${filled} curated object description(s)`);
    }
  }
}

// One-off: an object still at "unprocessed" that already holds a processed image or project becomes "processed", so
// existing libraries catch up with `syncProcessingStatus`. A status the user chose ("processing" for a re-edit under
// way, "processed" with nothing uploaded) is left alone; it follows the object's content from its next change. Run
// once only, so a status set by hand later is not changed again on the next start.
{
  const marker = db
    .prepare<[], { processingStatusContentSyncDone: number }>('SELECT processingStatusContentSyncDone FROM appSettings WHERE id = 1')
    .get();
  if (marker && marker.processingStatusContentSyncDone === 0) {
    const changed = db.transaction(() => {
      const holds = `objectId IN (SELECT objectId FROM sessionProcessedImages WHERE source != 'dwarf-restack' UNION SELECT objectId FROM projectArchives)`;
      const n = db.prepare(`UPDATE libraryObjects SET processingStatus = 'processed' WHERE deleted = 0 AND processingStatus = 'unprocessed' AND ${holds}`).run().changes;
      db.prepare('UPDATE appSettings SET processingStatusContentSyncDone = 1 WHERE id = 1').run();
      return n;
    })();
    if (changed > 0) console.log(`[library] Set the processing status of ${changed} object(s) from their processed images and projects`);
  }
}

// One-off: an object still at "unprocessed" that already has an open project becomes "processing", as it would if the
// project were made now (`followProjects`). Once only, for the same reason as above.
{
  const marker = db
    .prepare<[], { processingStatusProjectSyncDone: number }>('SELECT processingStatusProjectSyncDone FROM appSettings WHERE id = 1')
    .get();
  if (marker && marker.processingStatusProjectSyncDone === 0) {
    db.transaction(() => {
      db.prepare(`UPDATE libraryObjects SET processingStatus = 'processing' WHERE deleted = 0 AND processingStatus = 'unprocessed'
        AND objectId IN (SELECT objectId FROM projects WHERE finishedAt IS NULL)`).run();
      db.prepare('UPDATE appSettings SET processingStatusProjectSyncDone = 1 WHERE id = 1').run();
    })();
  }
}

// Async backfill: enrich objects missing Wikipedia/SIMBAD data (runs in background after startup)
{
  // The cooldown is applied here as well as inside enrichObjectData, so the
  // count we log is the number of lookups that will actually happen rather than
  // the number of rows that merely still lack data.
  const needsEnrichment = db
    .prepare<[], { objectId: string; enrichmentAttemptedAt: string | null; enrichmentAttempts: number | null }>(
      `SELECT objectId, enrichmentAttemptedAt, enrichmentAttempts FROM libraryObjects
       WHERE (wikiUrl IS NULL OR sizeArcmin IS NULL OR (description IS NULL AND wikiUrl IS NOT NULL)) AND deleted = 0`,
    )
    .all()
    .filter(row => !isEnrichmentCoolingDown(row.enrichmentAttemptedAt, row.enrichmentAttempts));

  if (needsEnrichment.length > 0) {
    console.log(`[library] Enriching ${needsEnrichment.length} objects with Wikipedia/SIMBAD data...`);
    (async () => {
      for (const row of needsEnrichment) {
        try { await enrichObjectData(row.objectId); } catch { /* best-effort */ }
      }
      console.log(`[library] Enrichment backfill complete`);
    })();
  }
}

// ─── Ensure directories ──────────────────────────────────────────────────────

export function ensureLibraryDir(): void {
  const LIBRARY_DIR = getLibraryDir();
  if (!fs.existsSync(LIBRARY_DIR)) {
    fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  }
}

// ─── Folder-name helpers ──────────────────────────────────────────────────────

/** Return the raw filesystem folder name for an objectId ("M16" → "M 16").
 *  Falls back to objectId itself if the object is not in the DB (new/unknown). */
/**
 * Make an object's session rows match `dates`, keeping every row that stays.
 *
 * A librarySessions row is not just a date: it carries the telescope, the coordinates read from the
 * FITS, the weather location, the tagged site and the optical config. Deleting every row and adding
 * the dates back (`clearSessions` then `addSession`) forgot all of that for every night of the object,
 * not only the night that changed. This removes only the dates that are gone and inserts only the new
 * ones, so a night that survives keeps its row.
 */
export function retainSessions(objectId: string, dates: ReadonlySet<string>): void {
  db.transaction(() => {
    for (const row of stmts.getSessions.all(objectId)) {
      if (!dates.has(row.date)) stmts.removeSession.run(objectId, row.date);
    }
    for (const date of dates) stmts.addSession.run(objectId, date);
  })();
}

/** Whether a night holds something besides files: a note or a processed picture. Such a night keeps its session row
 *  when its last file goes, or nothing on screen would lead to them. */
export function nightHasUserContent(objectId: string, date: string): boolean {
  return db.prepare<[string, string, string, string], { one: number }>(
    `SELECT 1 AS one FROM notes WHERE objectId = ? AND date = ?
     UNION ALL SELECT 1 FROM sessionProcessedImages WHERE objectId = ? AND date = ? LIMIT 1`,
  ).get(objectId, date, objectId, date) !== undefined;
}

export function getFolderName(objectId: string): string {
  const row = stmts.getObject.get(objectId);
  return row?.folderName ?? objectId;
}

/** Public variant for use in route handlers that need the folder name. */
export function getObjectFolderName(objectId: string): string {
  return getFolderName(objectId);
}

/** Resolve `<LIBRARY_DIR>/<folder for objectId>[/...extra]`, or null when the
 *  object has no usable folder name or the result is not a STRICT descendant of
 *  the library root.
 *
 *  getFolderName falls back to the raw objectId on a DB miss, so without the
 *  checks below a crafted objectId reached every caller that joins it onto
 *  LIBRARY_DIR unchecked:
 *
 *   - `'.'` (or `''`) resolved to the library root itself, which callers then
 *     treated as a valid object directory — `DELETE /library/objects/%2e`
 *     recursively deleted the whole library, marker file included.
 *   - `'../../etc'` (Express decodes `%2F` inside a param) escaped the root
 *     entirely, for reads as well as deletes.
 *
 *  A folder name is therefore required to be a single ordinary path segment, and
 *  the resolved directory must be strictly below a normalized root — which also
 *  means a configured library path with a trailing separator can no longer fail
 *  a legitimate lookup. */
export function resolveContainedObjectDir(objectId: string, ...extra: string[]): string | null {
  const root = path.resolve(getLibraryDir());
  const folderName = getFolderName(objectId);
  if (!folderName || folderName === '.' || folderName === '..') return null;
  if (folderName.includes('/') || folderName.includes('\\')) return null;
  // Catches Windows drive-absolute and device-prefixed names on every platform.
  if (path.basename(folderName) !== folderName) return null;

  const dir = path.resolve(root, folderName, ...extra);
  if (dir === root || !dir.startsWith(root + path.sep)) return null;
  return dir;
}

// ─── Settings helper ─────────────────────────────────────────────────────────

export function loadSettings(): Record<string, unknown> {
  return getSettingsData();
}

// ─── Index helpers (bridge between old pattern and SQLite) ───────────────────

/** Load index as the old LibraryIndex shape for compatibility with import functions. */
export function loadIndex(): LibraryIndex {
  const meta = stmts.getMeta.get();
  if (!meta) throw new Error('[library] libraryMeta row missing');
  const allObjs = db.prepare<[], LibraryObjectRow>('SELECT * FROM libraryObjects').all();

  // Batch both session queries — replaces 2N per-object lookups with 2 total queries.
  const sessionsByObj = new Map<string, string[]>();
  for (const row of stmts.getAllSessions.all()) {
    if (row.date === 'unknown') continue;
    const list = sessionsByObj.get(row.objectId) ?? [];
    list.push(row.date);
    sessionsByObj.set(row.objectId, list);
  }
  const deletedByObj = new Map<string, string[]>();
  for (const row of stmts.getAllDeletedSessions.all()) {
    const list = deletedByObj.get(row.objectId) ?? [];
    list.push(row.date);
    deletedByObj.set(row.objectId, list);
  }

  const objects: Record<string, LibraryObjectMeta> = {};
  for (const obj of allObjs) {
    const sessions = sessionsByObj.get(obj.objectId) ?? [];
    const deletedSessions = deletedByObj.get(obj.objectId) ?? [];
    objects[obj.objectId] = {
      folderName: obj.folderName,
      sessions,
      fileCount: obj.fileCount,
      lastImport: obj.lastImport,
      deleted: Boolean(obj.deleted),
      deletedAt: obj.deletedAt || undefined,
      deletedSessions: deletedSessions.length > 0 ? deletedSessions : undefined,
    };
  }

  return { version: meta.version, objects, lastImport: meta.lastImport };
}

// ─── Object queries ─────────────────────────────────────────────────────────

/**
 * Find the best on-disk observation image to use as a gallery fallback
 * when no cached catalog/sky image exists. Scans the object's library
 * folder and returns a `<folder>/<file>` path (relative to LIBRARY_DIR),
 * or null if the folder is empty. Priority: stacked → any → thumbnail
 * (thumbnails are small low-quality previews, used only as last resort).
 * Excludes `sky_` and `gallery_` prefixed files so we don't loop on a
 * previous fallback.
 */
/**
 * A viewable image among a linked source's files for this object, as the
 * `@src/<id>/...` path the file resolver serves. Without it a linked-only
 * object with no catalog image had no thumbnail at all: the managed folder it
 * would be read from does not exist. Prefers a finished stack, then a small
 * preview, then any image.
 */
function findLinkedFallbackImage(objectId: string): string | null {
  const rows = db.prepare<[string], { relPath: string; fileName: string; role: string }>(
    `SELECT relPath, fileName, role FROM libraryFiles
      WHERE objectId = ? AND sourceId IS NOT NULL AND missingSince IS NULL`,
  ).all(objectId).filter(r => /\.(jpe?g|png)$/i.test(r.fileName));
  const rank = (r: { fileName: string; role: string }): number =>
    r.role === 'stacked' && !r.fileName.includes('_thn.') ? 0 : r.fileName.includes('_thn.') ? 1 : 2;
  rows.sort((a, b) => rank(a) - rank(b) || a.relPath.localeCompare(b.relPath));
  return rows[0]?.relPath ?? null;
}

export function findFallbackObservationImage(objectId: string): string | null {
  return findManagedFallbackImage(objectId) ?? findLinkedFallbackImage(objectId);
}

function findManagedFallbackImage(objectId: string): string | null {
  const objDir = resolveContainedObjectDir(objectId);
  if (!objDir || !objectFolderPresent(objectId, objDir)) return null;

  let thumbnail: string | null = null;
  let stacked: string | null = null;
  let any: string | null = null;
  // Second-choice buckets for formats that are viewable but expensive: a Dwarf's
  // `img_stacked_all.tif` is a ~100 MB 32-bit float image, so featuring it means
  // a 100 MB sharp decode every time this object's card misses the thumbnail
  // cache. Used only when there is no JPEG/PNG alternative.
  let costlyStacked: string | null = null;
  let costlyAny: string | null = null;

  // Layout-aware: a nested object keeps its files in per-session directories, so
  // an object-level readdir would find no image at all and every card would fall
  // back to the sky survey.
  for (const entry of listIndexedEntries(objectId, objDir, getObjectLayout(objectId))) {
    const fname = entry.fileName;
    if (!isRealFile(fname)) continue;
    if (fname.startsWith('sky_') || fname.startsWith('gallery_')) continue;
    const parsed = parseFilename(fname);
    const ext = parsed.extension;
    const isViewable = ext === '.jpg' || ext === '.jpeg' || ext === '.png' || ext === '.tif' || ext === '.tiff';
    if (!isViewable) continue;
    const cheap = ext === '.jpg' || ext === '.jpeg';
    if (parsed.isThumbnail) {
      if (!thumbnail) thumbnail = entry.relPath;
    } else if (parsed.type === 'stacked') {
      if (cheap) { if (!stacked) stacked = entry.relPath; }
      else if (!costlyStacked) costlyStacked = entry.relPath;
    } else if (cheap) {
      if (!any) any = entry.relPath;
    } else if (!costlyAny) {
      costlyAny = entry.relPath;
    }
  }

  const best = stacked ?? any ?? thumbnail ?? costlyStacked ?? costlyAny;
  return best ? `${path.basename(objDir)}/${best}` : null;
}

// Negative cache for the fallback-image scan. An object with no resolvable
// on-disk image otherwise `readdirSync`s its folder on every `getLocalObjects`
// call — cheap on a local SSD, but seconds across a whole library on a network
// or external drive. We remember the miss keyed on the object's `lastImport`:
// a fresh import (the only way an auto-resolvable image appears for an object
// that has none) changes `lastImport` and re-triggers the scan. Custom and
// processed images set `galleryImage` directly, so they never reach this path.
// A TTL backstop covers any out-of-band file additions.
const fallbackMissCache = new Map<string, { lastImport: string | null; at: number }>();
const FALLBACK_MISS_TTL_MS = 5 * 60 * 1000;

/** The two columns that decide which variant family an object belongs to: no filesystem work, one query. */
export function listObjectGroupingRows(): { id: string; catalogId: string }[] {
  return db
    .prepare<[], { objectId: string; catalogId: string | null }>('SELECT objectId, catalogId FROM libraryObjects WHERE deleted = 0')
    .all()
    .map(r => ({ id: r.objectId, catalogId: r.catalogId || normalizeCatalogId(r.objectId) }));
}

/** Rows for a known set of ids, in chunks under SQLite's bound-parameter limit. */
function rowsByIds<T>(ids: readonly string[], selectBeforeIn: string, suffix = ''): T[] {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    out.push(...db.prepare<unknown[], T>(
      `${selectBeforeIn} (${chunk.map(() => '?').join(',')})${suffix}`,
    ).all(...chunk));
  }
  return out;
}

let processedStampStmt: Statement<[string, string], { uploadedAt: string | null }> | null = null;

/**
 * The cache-buster for an automatic cover that may have been saved over in place, or null when it never was.
 * A processed image (`<folder>/processed/<name>`) stamps with `uploadedAt`, which every save and restore moves.
 * A library file only changes in place through a save or a restore, both of which leave history, so only a file
 * with history pays a `stat`.
 */
function editedPictureStamp(objectId: string, relPath: string, withHistory: ReadonlySet<string>): number | null {
  const processed = /\/processed\/([^/]+)$/.exec(relPath);
  if (processed) {
    processedStampStmt ??= db.prepare('SELECT uploadedAt FROM sessionProcessedImages WHERE objectId = ? AND filename = ?');
    const at = processedStampStmt.get(objectId, processed[1])?.uploadedAt;
    return at ? Date.parse(at) || null : null;
  }
  if (!withHistory.has(`file:${relPath}`)) return null;
  // The resolver, not a join: a linked folder's cover is an `@src/<id>/...` path outside the library dir.
  const abs = resolveLibraryFile(relPath)?.abs;
  try { return abs ? Math.floor(fs.statSync(abs).mtimeMs) : null; } catch { return null; }
}

export function getLocalObjects(userId = '', search = '', opts: { onlyIds?: ReadonlySet<string> } = {}) {
  const LIBRARY_DIR = getLibraryDir();
  ensureLibraryDir();
  // Which covers were ever saved over in place, so only those pay a stat (see editedPictureStamp).
  const picturesWithHistory = ownerKeysWithVersions();
  // A family lookup passes a handful of ids. Ask for those ids instead of every
  // object and every session in the library, then throwing the rest away: the
  // whole family read went from 893 ms to 29 ms at 100,000 objects (measured,
  // 2026-11 audit), and it no longer scales with the size of the library.
  const onlyIds = opts.onlyIds;
  const objects = search.trim()
    ? (() => {
        // `%` and `_` in what was typed are themselves, not wildcards.
        const terms = expandSearchAliases(search.trim()).map(t => t.replace(/[!%_]/g, '!$&'));
        if (terms.length === 1) {
          const t = `%${terms[0]}%`;
          return stmts.searchObjects.all(t, t, t);
        }
        const conds = terms.map(() => `(objectName LIKE ? ESCAPE '!' OR objectId LIKE ? ESCAPE '!' OR catalogId LIKE ? ESCAPE '!')`).join(' OR ');
        const params = terms.flatMap(t => [`%${t}%`, `%${t}%`, `%${t}%`]);
        return db.prepare<unknown[], LibraryObjectRow>(
          `SELECT * FROM libraryObjects WHERE deleted = 0 AND (${conds})`
        ).all(...params);
      })()
    : onlyIds
      ? rowsByIds<LibraryObjectRow>([...onlyIds], 'SELECT * FROM libraryObjects WHERE deleted = 0 AND objectId IN')
      : stmts.getAllObjects.all();
  const wanted = onlyIds ? objects.filter(o => onlyIds.has(o.objectId)) : objects;

  // A search returns a subset, so its sessions are read for that subset only.
  // A plain full list still needs every object's sessions, which is one query.
  const sessionScope = onlyIds
    ? [...onlyIds]
    : search.trim()
      ? wanted.map(o => o.objectId)
      : null;

  const settings = getSettingsData();
  const preferSkySurvey = typeof settings.galleryImageSource === 'string'
    ? settings.galleryImageSource !== 'telescope'
    : true;
  // `preferSkySurvey` is reserved for future use in this shape — the per-object
  // fallback logic in resolveObjectImagePath already respects the setting.
  void preferSkySurvey;

  // Audit 4.1: batch what was an N+1 pair of `getSessions` + `isFavorite`
  // queries (one per object) into two bulk fetches indexed by objectId.
  // Response shape is identical; only the SQL round-trip count changes.
  const sessionsByObject = new Map<string, LibrarySessionRow[]>();
  const sessionRowResult = sessionScope
    ? rowsByIds<LibrarySessionRow>(
        sessionScope,
        'SELECT * FROM librarySessions WHERE objectId IN',
        ' ORDER BY objectId ASC, date ASC',
      )
    : stmts.getAllSessions.all();
  for (const row of sessionRowResult) {
    const list = sessionsByObject.get(row.objectId);
    if (list) list.push(row);
    else sessionsByObject.set(row.objectId, [row]);
  }
  const favoriteSet = new Set<string>(
    stmts.getAllFavorites.all(userId).map(r => r.objectId),
  );
  // Same batching reasoning as sessionsByObject above: one GROUP BY query for
  // every object's processing-project-archive count, not one per object.
  const projectArchiveCountByObject = new Map<string, number>(
    stmts.getProjectArchiveCounts.all().map(r => [r.objectId, r.count]),
  );

  const nightCounts = picturedNightCounts(wanted.map(o => o.objectId));

  return wanted.map(obj => {
    const sessionRows = sessionsByObject.get(obj.objectId) ?? [];
    const sessions = sessionRows.map(r => r.date);
    // Distinct telescope ids that have ever captured this object, ordered
    // by recency (most recent first) so the UI can render a stable badge stack.
    const telescopeIds: string[] = [];
    const seenTelescopes = new Set<string>();
    for (const row of [...sessionRows].reverse()) {
      if (row.telescopeId && !seenTelescopes.has(row.telescopeId)) {
        telescopeIds.push(row.telescopeId);
        seenTelescopes.add(row.telescopeId);
      }
    }
    const isFavorite = favoriteSet.has(obj.objectId);

    // Lazily resolve a fallback gallery image for objects that don't have one set.
    // Persists to DB so subsequent list calls are fast (no filesystem scan).
    // A negative-result cache (keyed on lastImport) avoids re-scanning the folder
    // on every load for objects that have no resolvable image yet.
    let galleryImage = obj.galleryImage || null;
    if (!galleryImage) {
      const miss = fallbackMissCache.get(obj.objectId);
      const missStillValid =
        miss != null &&
        miss.lastImport === (obj.lastImport ?? null) &&
        Date.now() - miss.at < FALLBACK_MISS_TTL_MS;
      if (!missStillValid) {
        const fallback = findFallbackObservationImage(obj.objectId);
        if (fallback) {
          stmts.setAutoGalleryImage.run(fallback, obj.objectId);
          galleryImage = fallback;
          fallbackMissCache.delete(obj.objectId);
        } else {
          fallbackMissCache.set(obj.objectId, { lastImport: obj.lastImport ?? null, at: Date.now() });
        }
      }
    }

    const exposedGalleryImage = galleryImage;

    // Cache-buster version: combines galleryImage with the source file's mtime
    // when it points at a real on-disk file. Re-uploading a custom gallery
    // image to the same gallery_<id>.jpg path keeps galleryImage identical, so
    // without mtime here the client URL would never change and the browser
    // would keep serving its cached tile for up to 24h.
    //
    // A user-set image gets a per-object `statSync`. An automatic one is
    // overwritten in place too (the image editor's Save and a History restore
    // keep the file's path), but only one that was edited needs a stamp, so
    // the rest skip the stat: N blocking filesystem calls per list load hurt on
    // network/external drives. The thumbnail endpoint keys its own disk cache
    // on the source mtime, so server-side regeneration is unaffected.
    let galleryImageVersion: string | null = exposedGalleryImage;
    const edited = exposedGalleryImage && !obj.galleryImageUserSet
      ? editedPictureStamp(obj.objectId, exposedGalleryImage, picturesWithHistory)
      : null;
    if (edited !== null) {
      galleryImageVersion = `${exposedGalleryImage}@${edited}`;
    } else if (
      exposedGalleryImage &&
      obj.galleryImageUserSet &&
      !exposedGalleryImage.startsWith('catalog-source:') &&
      !exposedGalleryImage.startsWith('builtin:')
    ) {
      try {
        const abs = path.join(LIBRARY_DIR, exposedGalleryImage);
        const mtimeMs = fs.statSync(abs).mtimeMs;
        galleryImageVersion = `${exposedGalleryImage}@${mtimeMs}`;
      } catch { /* file missing — fall back to the bare path */ }
    }

    const objectType = obj.objectType || 'Unknown';

    return {
      id: obj.objectId,
      catalogId: obj.catalogId || normalizeCatalogId(obj.objectId),
      folderName: obj.folderName,
      name: obj.objectName || obj.objectId,
      type: objectType,
      filterTags: getLibraryObjectFilterTags(objectType),
      constellation: obj.constellation || 'Unknown',
      description: obj.description || '',
      magnitude: obj.magnitude ?? null,
      ra: obj.ra || null,
      dec: obj.dec || null,
      distanceLy: obj.distanceLy || null,
      wikiUrl: obj.wikiUrl || null,
      sizeArcmin: obj.sizeArcmin || null,
      hasSubFrames: false,
      thumbnailUrl: `${LIBRARY_API_BASE}/objects/${encodeURIComponent(obj.objectId)}/thumbnail`,
      // A comet or asteroid with no picture of its own has nothing to show: the card draws its placeholder at once
      // instead of asking the thumbnail route for an image that cannot exist.
      // Star Trails is the same: it has no catalog picture, so without a capture image the route can only 404.
      hasThumbnail: Boolean(exposedGalleryImage)
        || (!isMovingObject(obj.objectId, objectType) && obj.objectId !== getStartrailsObjectId() && !WIDE_CAPTURES.some(c => getWideCaptureObjectId(c) === obj.objectId)),
      sessionsUrl: `${LIBRARY_API_BASE}/objects/${encodeURIComponent(obj.objectId)}/sessions`,
      filesUrl: `${LIBRARY_API_BASE}/objects/${encodeURIComponent(obj.objectId)}/files`,
      subFramesUrl: null,
      // The nights with a picture, as on the object page. A night without one is in the calendar only.
      sessionCount: nightCounts.get(obj.objectId) ?? sessions.length,
      projectArchiveCount: projectArchiveCountByObject.get(obj.objectId) ?? 0,
      firstSessionDate: sessions.filter(d => d && d !== 'unknown').sort().at(0) ?? null,
      lastSessionDate: sessions.filter(d => d && d !== 'unknown').sort().at(-1) ?? null,
      lastImport: obj.lastImport,
      source: 'local' as const, // `as const` is a type-preserving literal widening — not a type assertion.
      isFavorite,
      galleryImage: exposedGalleryImage,
      galleryImageUserSet: Boolean(obj.galleryImageUserSet),
      galleryImageVersion: obj.galleryImageUserSet && obj.galleryCrop
        ? `${galleryImageVersion ?? ''}#${obj.galleryCrop}`
        : galleryImageVersion,
      galleryCrop: obj.galleryImageUserSet ? parseGalleryCrop(obj.galleryCrop) : null,
      primaryTelescopeId: obj.primaryTelescopeId ?? null,
      telescopeIds,
      aliases: getAliasesForCanonical(obj.objectId),
      nicknames: parseNicknames(obj.nicknames ?? null),
      processingStatus: isProcessingStatus(obj.processingStatus) ? obj.processingStatus : 'unprocessed',
    };
  });
}

export async function getLocalThumbnail(objectId: string): Promise<Buffer | null> {
  const objDir = resolveContainedObjectDir(objectId);
  if (!objDir || !objectFolderPresent(objectId, objDir)) return null;

  // Layout-aware: a nested object keeps its files inside per-session folders,
  // so a top-level readdir sees none of them and the object gets a null
  // thumbnail even though it has pictures (the same trap observations.ts calls
  // out for the calendar). The index knows both layouts.
  const files = listIndexedEntries(objectId, objDir, getObjectLayout(objectId))
    .filter(e => isRealFile(e.fileName));

  const isViewable = (f: string) => /\.(jpe?g|png|tiff?)$/i.test(f);

  const thn = files.find(f => f.fileName.includes('_thn.') && isViewable(f.fileName));
  if (thn) {
    try { return await fs.promises.readFile(path.join(objDir, thn.relPath)); } catch { /* ignore */ }
  }

  const stacked = files.find(f => f.fileName.startsWith('Stacked_') && isViewable(f.fileName) && !f.fileName.includes('_thn.'));
  if (stacked) {
    try { return await fs.promises.readFile(path.join(objDir, stacked.relPath)); } catch { /* ignore */ }
  }

  const any = files.find(f => isViewable(f.fileName));
  if (any) {
    try { return await fs.promises.readFile(path.join(objDir, any.relPath)); } catch { /* ignore */ }
  }

  return null;
}

/**
 * Resolve a client-supplied library path for serving, without reading it.
 * Containment lives in fileResolver.ts; the caller streams the result (see
 * serveFile.ts) instead of buffering the whole file the way this used to.
 */
export function resolveLocalFileForServe(relativePath: string): { abs: string; name: string } | null {
  const resolved = resolveLibraryFile(relativePath);
  if (!resolved) return null;
  const name = path.basename(resolved.abs);
  if (!isRealFile(name)) return null;
  return { abs: resolved.abs, name };
}

// ─── Tombstone deletes ────────────────────────────────────────────────────────

/**
 * Whether another object keeps its files in this object's folder. Ids that differ only in capitals did, on a disk
 * that ignores case, and deleting the folder would take the other object's files with it.
 */
export function sharesFolder(objectId: string): boolean {
  return db.prepare<[string, number], { one: number }>(
    `SELECT 1 AS one FROM libraryObjects mine JOIN libraryObjects other
       ON other.folderName = mine.folderName COLLATE NOCASE AND other.objectId != mine.objectId
      WHERE mine.objectId = ? AND other.deleted = ? LIMIT 1`,
  ).get(objectId, 0) !== undefined;
}

/**
 * Forget a processed image whose file is gone: its row, its stars, the object's cover when it was this picture, its
 * version history and its edit. Every path that removes a processed image ends here, so none of them leaves a picture
 * the pages list and cannot show. The caller updates the object's status (`syncProcessingStatus`).
 */
export function forgetProcessedImage(row: { id: string; objectId: string; filename: string }): void {
  const recordPath = `${getFolderName(row.objectId)}/processed/${row.filename}`;
  stmts.deleteProcessedImageRow.run(row.id);
  stmts.deletePublication.run(row.id);
  stmts.deleteImageFavoritesAt.run(recordPath);
  // Left behind, the object's picture would point at a file that is gone, and the page would wait for it forever.
  stmts.forgetGalleryImageAt.run(recordPath);
  // Its history serves a picture that no longer exists: drop it with the row, so the
  // versions dir never holds bytes nothing can restore.
  dropImageVersions(`proc:${row.id}`);
  removeEdit(row.id);
}

/**
 * Delete all local files for an object and mark it as deleted in the DB.
 * The tombstone prevents any future re-import from the telescope.
 */
export async function deleteLocalObject(objectId: string): Promise<void> {
  // Update DB FIRST so a crash mid-delete never leaves the DB referencing
  // removed files — and all three statements run in one transaction, so a
  // crash between them can't leave the object tombstoned while its
  // libraryFiles/captureInfo rows still linger, or those rows gone while the
  // object was never actually marked deleted.
  const existing = stmts.getObject.get(objectId);
  const cat = existing ? null : resolveCatalogMeta(objectId);
  // Read before the rows go: they are the only record of which files in a shared folder are this object's.
  const processed = stmts.getAllProcessedImagesForObject.all(objectId);
  const ownFiles = sharesFolder(objectId)
    ? [
      ...getLibraryFilesForObject(objectId).filter(f => !f.sourceId).map(f => f.relPath),
      ...processed.map(p => `${getFolderName(objectId)}/processed/${p.filename}`),
    ]
    : null;
  const tombstoneAndPurgeRows = db.transaction(() => {
    // The finished pictures go with the folder below. Kept rows came back with a restore as pictures that never load.
    // Before the object is marked deleted, because a deleted object's status is not updated.
    for (const picture of processed) forgetProcessedImage(picture);
    if (processed.length > 0) syncProcessingStatus(objectId);
    if (existing) {
      stmts.markObjectDeleted.run(new Date().toISOString(), objectId);
    } else if (cat) {
      stmts.upsertObject.run(objectId, objectId, 0, new Date().toISOString(), 1, new Date().toISOString(),
        cat.catalogId, cat.objectName, cat.objectType, cat.constellation,
        cat.description, cat.magnitude, cat.ra, cat.dec, cat.distanceLy);
    }
    // The per-file rows go with them — the manifest is deleted along with
    // the directory below, so there is nothing left to rebuild this object
    // from.
    deleteLibraryFileRowsForObject(objectId);
    // The session rows go too. Their files are removed below, so a kept row
    // can only come back as an empty session, the next time an import or a
    // restore brings the object back.
    stmts.clearSessions.run(objectId);
    deleteCaptureInfoForObject(objectId);
  });
  tombstoneAndPurgeRows();

  // Now safe to remove files. resolveContainedObjectDir already refuses the
  // library root and anything outside it; the strict-descendant test is asserted
  // again here, at the one call site where getting it wrong recursively deletes
  // every user file plus the library marker.
  const root = path.resolve(getLibraryDir());
  const objDir = resolveContainedObjectDir(objectId);
  if (objDir && objDir !== root && objDir.startsWith(root + path.sep) && fs.existsSync(objDir)) {
    if (ownFiles) {
      await forEachAtOnce(ownFiles.map(relPath => path.join(root, relPath)).filter(abs => abs.startsWith(objDir + path.sep)),
        async abs => { await removeFile(abs); });
      return;
    }
    // The rows are already gone, so a failed removal cannot be reported as a failed delete; but it must
    // not be silent either, because the folder then lingers on disk holding the user's files.
    if (!await removeFolder(objDir)) log.warn({ objectId, objDir }, '[library] deleted object rows but could not remove its folder');
  }
}

/**
 * Un-tombstone a deleted object so it becomes eligible for sync again.
 *
 * This is the one thing a delete's `deletedAt` timestamp was recorded for and
 * had no way to use: the local files removed by `deleteLocalObject` are gone
 * and this does not bring them back, only the next sync from the telescope
 * does that. What it restores is the *decision*, not the data.
 *
 * Returns false when the object does not exist or was not deleted, so the
 * route can tell "already restored" from "nothing happened".
 */
export function restoreLocalObject(objectId: string): boolean {
  const existing = stmts.getObject.get(objectId);
  if (!existing || !existing.deleted) return false;
  stmts.restoreObject.run(objectId);
  return true;
}

export interface DeletedObjectSummary {
  objectId: string;
  folderName: string;
  objectName: string | null;
  deletedAt: string | null;
}

/** Every currently-tombstoned object, most recently deleted first. Backs the
 *  Settings trash view. */
export function listDeletedObjects(): DeletedObjectSummary[] {
  return stmts.getDeletedObjectRows.all().map(row => ({
    objectId: row.objectId,
    folderName: row.folderName,
    objectName: row.objectName ?? null,
    deletedAt: row.deletedAt ?? null,
  }));
}

// ─── FITS header (local file) ─────────────────────────────────────────────────

export function getLocalFitsHeader(relativePath: string) {
  // Resolution + containment lives in fileResolver.ts now — this used to be its
  // own weaker inline check (normalize + a bare '..' substring test, no
  // absolute-path or sibling-directory guard), found during the linked-library
  // call-site audit. Switching it here fixes that latent gap and adds @src/
  // support in the same move.
  const resolved = resolveLibraryFile(relativePath);
  if (!resolved) return null;
  const fullPath = resolved.abs;
  if (!fs.existsSync(fullPath)) return null;
  try {
    const fd = fs.openSync(fullPath, 'r');
    const buf = Buffer.alloc(28800);
    fs.readSync(fd, buf, 0, 28800, 0);
    fs.closeSync(fd);
    return parseFitsHeader(buf);
  } catch {
    return null;
  }
}

// ─── Delete local file ────────────────────────────────────────────────────────

export function deleteLocalFile(relativePath: string): void {
  // This function never deletes a linked-source file: that is a separate, explicit
  // action (`deleteLinkedFilesFromDisk`, reached only through the confirmed
  // DELETE /library/file route). Refuse here so every other caller stays safe,
  // before any of the managed-path logic below, which assumes a
  // '<folderName>/...' shape a '@src/<sourceId>/...' value doesn't have. Only
  // intercepts the linked case; a resolver refusal (null) or a managed file
  // (sourceId null) falls through to the existing logic unchanged.
  const linkedCheck = resolveLibraryFile(relativePath);
  if (linkedCheck && linkedCheck.sourceId !== null) {
    throw new LinkedFileReadOnlyError(relativePath);
  }

  const LIBRARY_DIR = getLibraryDir();
  // Resolve and assert containment inside LIBRARY_DIR. Avoids the
  // `MyWorks/foo/../../etc/passwd` style bypass where normalize collapses the
  // traversal tokens before the substring check.
  const normalized = path.normalize(relativePath);
  if (normalized.includes('..') || path.isAbsolute(normalized) || normalized.startsWith('/') || normalized.startsWith('\\')) {
    throw new Error('Invalid path');
  }
  const fullPath = path.resolve(LIBRARY_DIR, normalized);
  if (fullPath !== LIBRARY_DIR && !fullPath.startsWith(LIBRARY_DIR + path.sep)) {
    throw new Error('Invalid path');
  }

  // A processed image lives at "<folder>/processed/<filename>" and its
  // identity is a sessionProcessedImages row, not a libraryFiles one. That row
  // can outlive the file (deleted by hand outside the app, or orphaned by an
  // earlier delete that only removed the file) — best-effort unlink here, the
  // same way deleteProcessedImage does, so a missing file can't make the row
  // undeletable forever. A raw file staying strict is deliberate: this path
  // has real derived state (session/file-count rebuild below) that a raw
  // libraryFiles row backs, so a genuinely missing raw file still surfaces.
  const relSegments = normalized.split(path.sep);
  const isProcessedPath = relSegments.length === 3 && relSegments[1] === 'processed';

  if (fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
  } else if (!isProcessedPath) {
    throw new Error('File not found');
  }

  // Update DB for the affected object — first segment is the folderName (may have spaces)
  const firstSegment = normalized.split(path.sep)[0];
  const objectId = stmts.getObjectByFolderName.get(firstSegment)?.objectId ?? firstSegment;
  // Captured before the row deletions below: a processed image's version history is
  // keyed to its row id, which is about to stop existing.
  const processedId = isProcessedPath
    ? stmts.getProcessedImageIdByPath.get(objectId, relSegments[2])?.id ?? null
    : null;
  if (isProcessedPath) {
    if (processedId) forgetProcessedImage({ id: processedId, objectId, filename: relSegments[2] });
    syncProcessingStatus(objectId);
  }
  const objDir = path.join(LIBRARY_DIR, firstSegment);
  // The file's night, read while its row still says which one. A processed image belongs to no file night.
  const deletedNight = isProcessedPath ? null : resolverFor(objectId).session(relSegments.slice(1).join('/'));
  deleteLibraryFileRow(normalized.split(path.sep).join('/'));
  // The deleted picture's versions serve an owner that no longer exists; drop them with
  // it, the same way forgetFrameAnalysis clears a deleted frame's measurements.
  dropImageVersions(`file:${normalized.split(path.sep).join('/')}`);
  try {
    // Layout-aware: a nested object's files live one level down in
    // per-session folders, so a top-level readdir would see directory names
    // (not files), derive no session from any of them via identity.session,
    // and the night of the deleted file would look empty when it is not.
    const layout = getObjectLayout(objectId);
    const remaining = fs.existsSync(objDir)
      ? listObjectFiles(objDir, layout).filter(e => isRealFile(e.fileName))
      : [];
    const identity = resolverFor(objectId);
    const sessionSet = new Set<string>();
    for (const entry of remaining) {
      const night = identity.session(entry.relPath);
      if (night) sessionSet.add(night);
    }
    stmts.updateObjectFileCount.run(remaining.length, objectId);
    // Only the deleted file's night can have become empty. Every other night stays, files or not: a night
    // logged by hand has none.
    const nightIsEmpty = deletedNight !== null
      && !sessionSet.has(deletedNight)
      && !getLibraryFilesForObject(objectId).some(row => sessionDateForRow(row) === deletedNight)
      && !nightHasUserContent(objectId, deletedNight);
    for (const row of stmts.getSessions.all(objectId)) {
      if (!nightIsEmpty || row.date !== deletedNight) sessionSet.add(row.date);
    }
    retainSessions(objectId, sessionSet);
    writeObjectManifest(objectId, firstSegment);
  } catch (err) {
    // The file itself is already gone. A stale count or session row is worth a
    // line in the log, not a failed delete, so the delete still reports success.
    log.warn(`[library] Could not refresh counts after deleting ${normalized}: ${err instanceof Error ? err.message : String(err)}`);
  }
}
