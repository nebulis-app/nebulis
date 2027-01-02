/**
 * SQLite database connection and initialization.
 * Single source of truth for the database — import `db` from here everywhere.
 *
 * Schema creation runs inline so that tables exist before any other module
 * tries to prepare statements (ES module imports are hoisted).
 */
import { addBookColumns } from './booksMigration.js';
import Database from 'better-sqlite3';
import path from 'path';
import { randomUUID } from 'crypto';
import { DATA_DIR } from './paths.js';
import { encrypt as encryptSecret, looksSealed } from './crypto/secretBox.js';
import { COLOR_BY_KIND, kindFromModel, isTelescopeKind } from './types/telescopeKind.js';
import { isRecord } from './typeGuards.js';
import {
  maybeBackupBeforeMigrations,
  backupDatabaseNow,
  pruneDatabaseBackups,
  type StartupBackupOutcome,
  type DatabaseBackupInfo,
} from './dbBackup.js';
import { getCurrentVersion } from './appUpdate/platform.js';
import { ensureArchiveColumns } from './archive/archiveColumns.js';
import { ensureUniqueEmailIndex } from './userEmailIndex.js';
import { ensureMatchByEmailColumn } from './oidc/columns.js';
import { initialScheduleTimeZone } from './scheduleTimeZoneSeed.js';

const DB_PATH = path.join(DATA_DIR, 'nebulis.db');

// When running as a pkg-bundled exe, load the prebuilt native binding from
// alongside the exe (better_sqlite3.node is copied there by the build script).
// `pkg` injects a `process.pkg` flag at runtime; the `in` guard narrows
// without a cast.
const isPkgBundled = 'pkg' in process;
const nativeBinding = isPkgBundled
  ? path.join(path.dirname(process.execPath), 'better_sqlite3.node')
  : undefined;

const db = new Database(DB_PATH, nativeBinding ? { nativeBinding } : undefined);

// Performance pragmas
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

// ─── Pre-upgrade snapshot (runs before any migration below) ─────────────────
// If the build version changed since the last boot, copy the database into
// {DATA_DIR}/backups/ while it still holds the OLD schema + data, so a later
// downgrade has something clean to restore. Never throws. server/index.ts
// writes the outcome to the admin system log once logging is available.
export const startupBackupOutcome: StartupBackupOutcome = (() => {
  try {
    return maybeBackupBeforeMigrations(db, getCurrentVersion());
  } catch (err) {
    return {
      status: 'failed',
      error: err instanceof Error ? err.message : String(err),
      previousVersion: null,
    };
  }
})();

// ─── Schema creation (runs on first import) ─────────────────────────────────
// NOTE: db.exec() here is safe — it runs static DDL with no user input.
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id           TEXT PRIMARY KEY,
    username     TEXT NOT NULL UNIQUE COLLATE NOCASE,
    email        TEXT NOT NULL DEFAULT '' COLLATE NOCASE,
    passwordHash TEXT NOT NULL,
    displayName  TEXT NOT NULL,
    createdAt    TEXT NOT NULL,
    role         TEXT NOT NULL DEFAULT 'admin'
  );

  -- Single sign-on (OIDC) provider. One row at most (id = 1); the client secret is sealed with secretBox.
  CREATE TABLE IF NOT EXISTS oidcConfig (
    id              INTEGER PRIMARY KEY CHECK (id = 1),
    enabled         INTEGER NOT NULL DEFAULT 0,
    issuerUrl       TEXT NOT NULL DEFAULT '',
    clientId        TEXT NOT NULL DEFAULT '',
    clientSecretEnc TEXT NOT NULL DEFAULT '',
    publicBaseUrl   TEXT NOT NULL DEFAULT '',
    buttonLabel     TEXT NOT NULL DEFAULT 'Single sign-on',
    scopes          TEXT NOT NULL DEFAULT 'openid profile email',
    autoCreate      INTEGER NOT NULL DEFAULT 0,
    matchByEmail    INTEGER NOT NULL DEFAULT 0,
    updatedAt       INTEGER NOT NULL DEFAULT 0
  );

  -- A provider identity (issuer + subject) linked to a Nebulis user. Matching is by this pair only, never by email.
  CREATE TABLE IF NOT EXISTS userIdentities (
    id          TEXT PRIMARY KEY,
    userId      TEXT NOT NULL,
    issuer      TEXT NOT NULL,
    subject     TEXT NOT NULL,
    email       TEXT NOT NULL DEFAULT '',
    createdAt   INTEGER NOT NULL,
    lastLoginAt INTEGER,
    UNIQUE (issuer, subject)
  );
  CREATE INDEX IF NOT EXISTS idx_userIdentities_user ON userIdentities(userId);

  -- A provider identity someone removed (unlink, password reset, account deleted). Email matching and account creation
  -- leave it alone; only linking it by hand while signed in brings it back.
  CREATE TABLE IF NOT EXISTS userIdentityBlocks (
    issuer    TEXT NOT NULL,
    subject   TEXT NOT NULL,
    userId    TEXT NOT NULL,
    createdAt INTEGER NOT NULL,
    PRIMARY KEY (issuer, subject)
  );

  -- A telescope's own readings (battery, temperature, Wi-Fi, free space, pointing) logged while it images. One session is one
  -- stretch of logging for one telescope; its samples are the readings, one row each.
  CREATE TABLE IF NOT EXISTS scopeLogSessions (
    id          TEXT PRIMARY KEY,
    telescopeId TEXT NOT NULL,
    night       TEXT NOT NULL,
    startedAt   TEXT NOT NULL,
    endedAt     TEXT,
    reason      TEXT NOT NULL,
    target      TEXT
  );
  CREATE INDEX IF NOT EXISTS idxScopeLogSessionsScope ON scopeLogSessions(telescopeId, startedAt);
  -- How long finished logging sessions are kept, in days; 0 keeps them for good. One row for the whole server.
  CREATE TABLE IF NOT EXISTS scopeLogSettings (
    id       INTEGER PRIMARY KEY CHECK (id = 1),
    keepDays INTEGER NOT NULL DEFAULT 365
  );
  INSERT OR IGNORE INTO scopeLogSettings (id, keepDays) VALUES (1, 365);
  CREATE TABLE IF NOT EXISTS scopeLogSamples (
    sessionId      TEXT NOT NULL,
    at             TEXT NOT NULL,
    batteryPercent REAL,
    charging       INTEGER,
    cpuTempC       REAL,
    batteryTempC   REAL,
    signalDbm      REAL,
    freeMb         REAL,
    armClosed      INTEGER,
    tracking       INTEGER,
    raHours        REAL,
    decDeg         REAL,
    altDeg         REAL,
    azDeg          REAL,
    tiltDeg        REAL,
    focuserPos     INTEGER,
    filterPos      INTEGER,
    working        TEXT,
    framesTaken    INTEGER,
    framesStacked  INTEGER,
    heaterOn       INTEGER,
    cloudPercent   REAL,
    humidityPercent REAL,
    dewPointC      REAL,
    windKmh        REAL,
    PRIMARY KEY (sessionId, at)
  );
  -- What the scope reported during a session besides the routine frame heartbeat: autofocus, plate solves, failures. state is '' when
  -- the event carried none, so that the primary key can tell two apart.
  CREATE TABLE IF NOT EXISTS scopeLogEvents (
    sessionId TEXT NOT NULL,
    at        TEXT NOT NULL,
    event     TEXT NOT NULL,
    state     TEXT NOT NULL DEFAULT '',
    detail    TEXT,
    PRIMARY KEY (sessionId, at, event, state)
  );

  -- Telescopes the person pressed Disconnect on. Nebulis sends them nothing until Connect, across restarts.
  CREATE TABLE IF NOT EXISTS scopeDisconnected (
    telescopeId TEXT PRIMARY KEY
  );

  -- The focus guard's settings for each telescope (refocus when the stars soften): one JSON object, checked on read. A row exists once
  -- someone saved a change; until then the defaults apply.
  CREATE TABLE IF NOT EXISTS focusGuardSettings (
    telescopeId TEXT PRIMARY KEY,
    config      TEXT NOT NULL
  );

  -- The automatic dew heater's settings for each telescope, and whether closing the arm switches the heater off: one JSON object, checked
  -- on read. A row exists once someone saved a change; until then the defaults apply.
  CREATE TABLE IF NOT EXISTS dewHeaterSettings (
    telescopeId TEXT PRIMARY KEY,
    config      TEXT NOT NULL
  );

  -- What Nebulis copies from each telescope by itself after imaging (sync after a plan target, after a manual run, and sub-frames):
  -- one JSON object of booleans, checked on read. A row exists once someone saved a change; until then everything is off.
  CREATE TABLE IF NOT EXISTS scopeSyncSettings (
    telescopeId TEXT PRIMARY KEY,
    config      TEXT NOT NULL
  );

  -- Legacy JSON blob table (kept for migration; no longer written to)
  CREATE TABLE IF NOT EXISTS settings (
    id   INTEGER PRIMARY KEY CHECK (id = 1),
    data TEXT NOT NULL DEFAULT '{}'
  );
  INSERT OR IGNORE INTO settings (id, data) VALUES (1, '{}');

  -- ─── App Settings (columnar, singleton) ───────────────────────
  CREATE TABLE IF NOT EXISTS appSettings (
    id                  INTEGER PRIMARY KEY CHECK (id = 1),
    catalogSource       TEXT    NOT NULL DEFAULT 'builtin',
    customCatalogUrl    TEXT    NOT NULL DEFAULT '',
    apiKey              TEXT    NOT NULL DEFAULT '',
    latitude            REAL,
    longitude           REAL,
    locationName        TEXT    NOT NULL DEFAULT '',
    timezone            TEXT    NOT NULL DEFAULT '',
    minAlt              INTEGER NOT NULL DEFAULT 20,
    horizonProfile      TEXT    NOT NULL DEFAULT '[]',
    syncEnabled         INTEGER NOT NULL DEFAULT 1,
    syncJpg             INTEGER NOT NULL DEFAULT 1,
    syncFits            INTEGER NOT NULL DEFAULT 1,
    syncThumbnails      INTEGER NOT NULL DEFAULT 0,
    syncSubFrames       INTEGER NOT NULL DEFAULT 0,
    syncVideos          INTEGER NOT NULL DEFAULT 0,
    includeSubFrames    INTEGER NOT NULL DEFAULT 1,
    autoImport          INTEGER NOT NULL DEFAULT 0,
    autoImportInterval  INTEGER NOT NULL DEFAULT 60,
    importJpg           INTEGER NOT NULL DEFAULT 1,
    importFits          INTEGER NOT NULL DEFAULT 1,
    importThumbnails    INTEGER NOT NULL DEFAULT 0,
    importSubFrames     INTEGER NOT NULL DEFAULT 0,
    importVideos        INTEGER NOT NULL DEFAULT 0,
    -- Keep files Nebulis has no use for, so the library can be a complete copy
    -- of the device. Relaxes the unrecognized-extension, img_ working-file, and
    -- failed-frame rejections only; the five per-type toggles above still apply.
    archiveAllFiles     INTEGER NOT NULL DEFAULT 0,
    onboardingCompleted INTEGER NOT NULL DEFAULT 0,
    prefetchCatalogAssets INTEGER NOT NULL DEFAULT 1,
    planetariumShowInfo INTEGER NOT NULL DEFAULT 1,
    galleryImageSource TEXT NOT NULL DEFAULT 'sky-survey',
    slideshowStyle     TEXT NOT NULL DEFAULT 'kenBurns',
    -- Which catalog nomenclature to prefer for new object folder names when
    -- an object has both an NGC/IC and a Caldwell designation (e.g. "C5" vs
    -- "IC342"). 'default' keeps the existing NGC/IC-wins priority; 'caldwell'
    -- uses the Caldwell number instead. See server/data/catalogAliases.ts.
    preferredCatalog   TEXT    NOT NULL DEFAULT 'default',
    -- Whether a session that runs past local midnight (e.g. 11pm-1am) groups
    -- as one observing night (true, default) or splits into two calendar-date
    -- sessions the old way (false). See server/lib/telescopeFiles.ts —
    -- observingNightDate/sessionNightFor/clampToNightSafeTime are the only
    -- functions gated on this; every caller (import, wizard, calendar,
    -- downloads, reports) inherits the toggle through them automatically.
    groupObservingNights INTEGER NOT NULL DEFAULT 1,
    visibleSkyMap       TEXT    NOT NULL DEFAULT '[]',
    -- Absolute path to the relocated library directory. Empty = use the
    -- built-in default ({DATA_DIR}/library). See server/lib/libraryPath.ts.
    libraryPath         TEXT    NOT NULL DEFAULT '',
    -- Stable UUID written into the marker file at the library root so a
    -- reconnected drive can be matched to this install. Empty = not yet set.
    libraryId           TEXT    NOT NULL DEFAULT '',
    -- Desktop auto-update channel: 'stable' (default) or 'beta'. Selects which
    -- signed manifest the background updater polls. See server/lib/appUpdate/.
    updateChannel       TEXT    NOT NULL DEFAULT 'stable',
    -- Whether the background updater checks + pre-downloads automatically.
    -- OFF by default: the user must opt in. Manual "Check for updates" works
    -- regardless. Install is always an explicit click, never silent.
    autoUpdateEnabled   INTEGER NOT NULL DEFAULT 0,
    -- ─── External archive ──────────────────────────────────────────────────
    -- Destination root for archiving to an external disk. Empty = unconfigured.
    -- The column set is defined once in server/lib/archive/archiveColumns.ts,
    -- which also migrates it into existing databases; these mirror it for fresh
    -- installs, and archiveConfig.test.ts asserts the two stay in step.
    archivePath         TEXT    NOT NULL DEFAULT '',
    -- Master switch for the whole feature. OFF by default, including on an
    -- install that upgrades into the column.
    archiveEnabled      INTEGER NOT NULL DEFAULT 0,
    -- Id from the destination's .nebulisarchive marker. Empty = not adopted.
    archiveId           TEXT    NOT NULL DEFAULT '',
    archiveScope        TEXT    NOT NULL DEFAULT 'all',
    archiveSelectedObjects TEXT NOT NULL DEFAULT '[]',
    archiveIncludeSubframes INTEGER NOT NULL DEFAULT 0,
    archiveCopyMinAgeDays INTEGER NOT NULL DEFAULT 0,
    archiveCopyMinAgeEnabled INTEGER NOT NULL DEFAULT 0,
    archiveScheduleEnabled INTEGER NOT NULL DEFAULT 0,
    -- 'daily' | 'interval' | 'custom', plus the fields each mode reads.
    archiveScheduleMode TEXT    NOT NULL DEFAULT 'daily',
    archiveScheduleMinute INTEGER NOT NULL DEFAULT 0,
    archiveScheduleIntervalHours INTEGER NOT NULL DEFAULT 24,
    archiveScheduleCron TEXT    NOT NULL DEFAULT '',
    -- The hour the 'daily' mode fires at, in the server's local time.
    archiveScheduleHour INTEGER NOT NULL DEFAULT 2,
    archiveRetentionDays INTEGER NOT NULL DEFAULT 0,
    -- Pruning is armed only when this is 1. The migration backfills it from a
    -- period that was already configured.
    archiveRetentionEnabled INTEGER NOT NULL DEFAULT 0,
    archiveRetentionSubframesOnly INTEGER NOT NULL DEFAULT 0,
    archiveRemoveLocalAfter INTEGER NOT NULL DEFAULT 0,
    archiveLastRunAt    TEXT    NOT NULL DEFAULT '',
    archiveLastResult   TEXT    NOT NULL DEFAULT '',
    -- 'local' or 'network'. See archiveConfig.ts: a network destination is a share
    -- Nebulis mounts itself, described by the archiveNetwork* columns below.
    archiveLocationType TEXT    NOT NULL DEFAULT 'local',
    archiveNetworkHost  TEXT    NOT NULL DEFAULT '',
    archiveNetworkShare TEXT    NOT NULL DEFAULT '',
    archiveNetworkDomain TEXT   NOT NULL DEFAULT '',
    archiveNetworkUsername TEXT NOT NULL DEFAULT '',
    archiveNetworkPasswordSealed TEXT NOT NULL DEFAULT '',
    archiveNetworkSubpath TEXT   NOT NULL DEFAULT ''
  );
  INSERT OR IGNORE INTO appSettings (id) VALUES (1);

  -- ─── Catalog asset cache (pre-downloaded Wikipedia data) ───────
  -- Images live on disk in sky-cache/. This table only stores the
  -- lighter textual metadata fetched from Wikipedia.
  CREATE TABLE IF NOT EXISTS catalogCache (
    objectId   TEXT PRIMARY KEY,       -- 'M31', 'NGC7000', etc.
    extract    TEXT NOT NULL DEFAULT '', -- Wikipedia summary (1-3 sentences)
    wikiUrl    TEXT NOT NULL DEFAULT '', -- Canonical Wikipedia page URL
    source     TEXT NOT NULL DEFAULT 'wikipedia',
    fetchedAt  INTEGER NOT NULL,        -- Unix ms
    status     TEXT NOT NULL            -- CATALOG_DESCRIPTION_STATUSES in data/catalogTypes.ts
  );

  -- ─── Catalog prefetch job status (single-row) ─────────────────
  CREATE TABLE IF NOT EXISTS catalogPrefetchStatus (
    id          INTEGER PRIMARY KEY CHECK (id = 1),
    running     INTEGER NOT NULL DEFAULT 0,
    phase       TEXT    NOT NULL DEFAULT 'idle',  -- see PREFETCH_PHASES in catalogPrefetch.ts (the list grows)
    processed   INTEGER NOT NULL DEFAULT 0,
    total       INTEGER NOT NULL DEFAULT 0,
    errors      INTEGER NOT NULL DEFAULT 0,
    startedAt   INTEGER,
    finishedAt  INTEGER,
    lastError   TEXT    NOT NULL DEFAULT ''
  );
  INSERT OR IGNORE INTO catalogPrefetchStatus (id) VALUES (1);

  -- ─── Installed catalog asset packs ────────────────────────────────
  CREATE TABLE IF NOT EXISTS catalogPackState (
    tier         TEXT PRIMARY KEY,    -- 'messier' | 'caldwell' | 'popular' | 'extended'
    version      TEXT    NOT NULL,
    installedAt  INTEGER NOT NULL,    -- Unix ms
    objectCount  INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS telescopeProfiles (
    id        TEXT PRIMARY KEY,
    name      TEXT NOT NULL,
    model     TEXT NOT NULL DEFAULT 'SeeStar S50',
    hostname  TEXT NOT NULL DEFAULT '',
    shareName TEXT NOT NULL DEFAULT 'EMMC Images',
    username  TEXT NOT NULL DEFAULT 'guest',
    password  TEXT NOT NULL DEFAULT '',
    isActive  INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL,
    kind              TEXT    NOT NULL DEFAULT 'other',
    color             TEXT    NOT NULL DEFAULT '#8b5cf6',
    autoImportEnabled INTEGER NOT NULL DEFAULT 1,
    archivedAt        INTEGER                              -- nullable; Unix ms set on archive
  );

  -- Per-import audit trail for debugging "why did I get a duplicate" / "what
  -- changed" cases. Read only by the one-shot attribution migration below and
  -- the trash/rekey helpers. NOT a dedup index: dedup runs off libraryFiles plus
  -- the on-disk manifests. Only imported/failed rows are written (no-op scans
  -- are dropped), and the nightly job prunes past a retention window. No
  -- secondary indexes: they served a dedup query that was never implemented.
  CREATE TABLE IF NOT EXISTS sessionImportLog (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    telescopeId TEXT NOT NULL,
    remotePath  TEXT NOT NULL,
    importedAt  TEXT NOT NULL,
    objectId    TEXT,
    sessionDate TEXT,
    outcome     TEXT NOT NULL,
    message     TEXT
  );

  -- One profile can carry multiple transports (e.g. one Seestar reachable via
  -- both SMB and USB, or a Dwarf reachable via FTP). Active transport is
  -- picked at run time by selectActiveTransport(): local mount present wins,
  -- then FTP, then SMB reachable; tiebreak by priority asc, then lastSeenAt
  -- desc.
  CREATE TABLE IF NOT EXISTS telescopeTransports (
    id          TEXT PRIMARY KEY,
    profileId   TEXT NOT NULL REFERENCES telescopeProfiles(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL,                          -- TRANSPORT_KINDS in lib/telescopeTransports.ts: 'smb' | 'local' | 'ftp'
    priority    INTEGER NOT NULL DEFAULT 100,
    hostname    TEXT NOT NULL DEFAULT '',
    shareName   TEXT NOT NULL DEFAULT 'EMMC Images',
    username    TEXT NOT NULL DEFAULT 'guest',
    password    TEXT NOT NULL DEFAULT '',               -- encrypted via secretBox
    localPath   TEXT NOT NULL DEFAULT '',
    lastSeenAt  INTEGER,
    createdAt   TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_telescopeTransports_profile
    ON telescopeTransports(profileId);

  -- One profile can carry multiple optical configurations — e.g. a bare
  -- camera/OTA reached through an ASIAIR ('other'/'asiair' kind, the two
  -- kinds with no known fixed FOV_PROFILES entry) imaged natively, and again
  -- through a 0.8x reducer/flattener. Each is a distinct focal length (and
  -- possibly sensor/pixel pitch, if the camera changed too), so one flat
  -- optics spec per telescope can't represent both. telescopeProfiles.
  -- activeOpticalConfigId (below) says which one is "currently mounted" for
  -- framing previews; see src/lib/telescopeFov.ts's resolveFov.
  CREATE TABLE IF NOT EXISTS telescopeOpticalConfigs (
    id             TEXT PRIMARY KEY,
    profileId      TEXT NOT NULL REFERENCES telescopeProfiles(id) ON DELETE CASCADE,
    name           TEXT NOT NULL,          -- e.g. "Native", "0.8x Reducer"
    focalLengthMm  REAL NOT NULL,
    sensorWidthMm  REAL NOT NULL,
    sensorHeightMm REAL NOT NULL,
    pixelSizeUm    REAL,                   -- optional; only drives the arcsec/pixel readout
    createdAt      TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_telescopeOpticalConfigs_profile
    ON telescopeOpticalConfigs(profileId);

  -- What a custom rig ('other'/'asiair') shoots with: the camera's sensor and the
  -- filters owned, so a suggested integration plan only names filters that exist.
  -- A smart telescope never has a row: it is a color camera and its filter names
  -- are learned from its own frames. Kept out of telescopeProfiles on purpose so
  -- the profile update path stays untouched.
  CREATE TABLE IF NOT EXISTS telescopeRigSettings (
    profileId   TEXT PRIMARY KEY REFERENCES telescopeProfiles(id) ON DELETE CASCADE,
    sensorType  TEXT CHECK (sensorType IN ('color', 'mono')),
    filtersJson TEXT NOT NULL DEFAULT '[]',
    updatedAt   TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notes (
    id                  TEXT PRIMARY KEY,
    objectId            TEXT NOT NULL,
    date                TEXT NOT NULL,
    bortleClass         INTEGER,
    seeingRating        INTEGER,
    transparencyRating  INTEGER,
    moonPhase           TEXT,
    moonIllumination    INTEGER,
    equipment           TEXT NOT NULL DEFAULT '',
    notes               TEXT NOT NULL DEFAULT '',
    rating              INTEGER,
    location            TEXT NOT NULL DEFAULT '',
    createdAt           TEXT NOT NULL,
    updatedAt           TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_notes_objectId ON notes(objectId);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_notes_objectId_date ON notes(objectId, date);

  -- One free-text note about the object itself (not a night); separate from the per-night notes above.
  CREATE TABLE IF NOT EXISTS objectNotes (
    objectId  TEXT PRIMARY KEY,
    text      TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );

  -- Books of objects (lib/books.ts). objectIds is a JSON array of library ids; libraryRekey.ts follows a renamed object.
  -- Not in RESET_LIBRARY_TABLES: a book is the user's own writing, like the logbook.
  CREATE TABLE IF NOT EXISTS books (
    id             TEXT PRIMARY KEY,
    title          TEXT NOT NULL,
    subtitle       TEXT,
    introduction   TEXT,
    coverObjectId  TEXT,
    coverImageId   TEXT,
    objectIds      TEXT NOT NULL DEFAULT '[]',
    orderBy        TEXT NOT NULL DEFAULT 'manual',
    indexBy        TEXT NOT NULL DEFAULT 'constellation',
    paper          TEXT NOT NULL DEFAULT 'a4',
    tone           TEXT NOT NULL DEFAULT 'light',
    parts          TEXT NOT NULL,
    createdAt      TEXT NOT NULL,
    updatedAt      TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS wishlist (
    id               TEXT PRIMARY KEY,
    objectId         TEXT NOT NULL UNIQUE,
    name             TEXT NOT NULL,
    type             TEXT NOT NULL DEFAULT '',
    constellation    TEXT,
    magnitude        REAL,
    majorAxisArcmin  REAL,
    priority         TEXT NOT NULL DEFAULT 'medium',
    notes            TEXT NOT NULL DEFAULT '',
    addedAt          TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS libraryObjects (
    objectId      TEXT PRIMARY KEY,
    folderName    TEXT NOT NULL,
    fileCount     INTEGER NOT NULL DEFAULT 0,
    lastImport    TEXT NOT NULL,
    deleted       INTEGER NOT NULL DEFAULT 0,
    deletedAt     TEXT,
    galleryImage  TEXT,
    catalogId     TEXT,
    objectName    TEXT,
    objectType    TEXT,
    constellation TEXT,
    description   TEXT,
    magnitude     REAL,
    ra            TEXT,
    dec           TEXT,
    distanceLy    REAL,
    wikiUrl       TEXT,
    sizeArcmin    TEXT,
    primaryTelescopeId TEXT,
    -- 'flat' | 'nested'. See libraryLayout.ts. Defaults to 'flat' so a legacy
    -- database reaching the ALTER below keeps describing itself accurately;
    -- new objects are stamped 'nested' explicitly at creation.
    layout        TEXT NOT NULL DEFAULT 'flat'
  );
  CREATE INDEX IF NOT EXISTS idx_libraryObjects_deleted ON libraryObjects(deleted);

  CREATE TABLE IF NOT EXISTS librarySessions (
    objectId TEXT NOT NULL REFERENCES libraryObjects(objectId) ON DELETE CASCADE,
    date     TEXT NOT NULL,
    telescopeId TEXT,
    PRIMARY KEY (objectId, date)
  );
  -- Note: idx_librarySessions_telescope is created after the column migration
  -- runs, since legacy databases reach this block before telescopeId exists.

  CREATE TABLE IF NOT EXISTS libraryDeletedSessions (
    objectId TEXT NOT NULL REFERENCES libraryObjects(objectId) ON DELETE CASCADE,
    date     TEXT NOT NULL,
    PRIMARY KEY (objectId, date)
  );

  -- The files a deleted night held. The date alone stops matching them when night grouping is switched.
  CREATE TABLE IF NOT EXISTS libraryDeletedFiles (
    objectId TEXT NOT NULL REFERENCES libraryObjects(objectId) ON DELETE CASCADE,
    date     TEXT NOT NULL,
    fileName TEXT NOT NULL,
    bytes    INTEGER NOT NULL,
    PRIMARY KEY (objectId, date, fileName, bytes)
  );

  -- ─── Per-file record (the "filenames stop carrying identity" table) ──
  -- Historically the library had no per-file table: session membership was
  -- recomputed by running parseFilename(name).date through sessionNightFor on
  -- every read, which is why the importer had to rewrite filenames to stamp a
  -- session timestamp into them. This table records what the filename used to
  -- have to encode, so a file can keep the name the telescope gave it.
  --
  -- captureDate/captureTime hold the RAW capture instant, not the observing
  -- night. The night is derived at read time via observingNightDate() because
  -- the groupObservingNights setting can be toggled at any point and every
  -- session boundary in the app has to move with it. Storing a resolved night
  -- would freeze that toggle for imported files. sessionDateOverride is the
  -- escape hatch for a date the user pinned by hand (the folder wizard's
  -- unsorted bucket, or a later reassignment) and wins over the derivation.
  CREATE TABLE IF NOT EXISTS libraryFiles (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    objectId            TEXT NOT NULL,
    -- '<folderName>/<fileName>', matching the relative form used everywhere
    -- else in the library (never an absolute path — see libraryPath.ts).
    relPath             TEXT NOT NULL UNIQUE,
    fileName            TEXT NOT NULL,
    -- The name the source gave the file, kept even when fileName was rewritten
    -- on the way in. Equal to fileName for anything imported without renaming.
    originalName        TEXT NOT NULL,
    role                TEXT NOT NULL,
    captureDate         TEXT,
    captureTime         TEXT,
    sessionDateOverride TEXT,
    telescopeId         TEXT,
    bytes               INTEGER NOT NULL DEFAULT 0,
    -- Path on the telescope / source folder this came from, for provenance.
    sourcePath          TEXT,
    importedAt          TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_libraryFiles_object ON libraryFiles(objectId);
  CREATE INDEX IF NOT EXISTS idx_libraryFiles_session
    ON libraryFiles(objectId, captureDate);
  CREATE INDEX IF NOT EXISTS idx_libraryFiles_role ON libraryFiles(objectId, role);

  -- Plate solutions (WCS) for image files, from ASTAP or a FITS header, so each
  -- image is solved once. Keyed on relPath with the file's mtime: an in-place
  -- overwrite changes the pixels, so the old solution must not be reused.
  -- 'wcsJson' is a server/lib/annotate/wcs.ts Wcs, on the pixel grid it records.
  CREATE TABLE IF NOT EXISTS fileWcs (
    relPath   TEXT PRIMARY KEY,
    mtimeMs   INTEGER NOT NULL,
    source    TEXT NOT NULL,
    wcsJson   TEXT NOT NULL,
    solvedAt  TEXT NOT NULL
  );

  -- Pictures whose frame was cropped, rotated or flipped after they were captured, with the file's mtime at that
  -- moment. Their FITS header position and the telescope's field no longer describe the picture, so Annotate must
  -- not use them. A later change to the file (new mtime, e.g. a restored original) ends the mark.
  CREATE TABLE IF NOT EXISTS fileGeometryEdits (
    relPath  TEXT PRIMARY KEY,
    mtimeMs  REAL NOT NULL
  );

  -- A solve that found nothing, remembered with the file's mtime so the background job does not
  -- retry a frame with too few stars every night. A changed file (new mtime) is tried again.
  CREATE TABLE IF NOT EXISTS fileSolveFailures (
    relPath   TEXT PRIMARY KEY,
    mtimeMs   INTEGER NOT NULL,
    message   TEXT NOT NULL,
    failedAt  TEXT NOT NULL
  );

  -- Frames the sub-frame analyzer could not read, and how many times it has tried. Persistent on purpose:
  -- the attempt count used to live in memory, so a restart retried a frame that crashes the decoder from
  -- zero, forever. The attempts column drives the backoff and the "Could not read" state in the review list.
  CREATE TABLE IF NOT EXISTS frameMeasureFailures (
    relPath   TEXT PRIMARY KEY,
    message   TEXT NOT NULL,
    attempts  INTEGER NOT NULL DEFAULT 1,
    lastAt    TEXT NOT NULL
  );

  -- What the sub-frame analyzer measured in a raw frame (star count, sharpness, roundness, sky level, streak), so
  -- each frame is read once. Keyed on relPath with the file's size and mtime: a replaced file is measured again.
  -- 'version' is FRAME_METRICS_VERSION; a row from an older measurement is ignored and overwritten.
  CREATE TABLE IF NOT EXISTS frameMetrics (
    relPath     TEXT PRIMARY KEY,
    size        INTEGER NOT NULL,
    mtimeMs     INTEGER NOT NULL,
    version     INTEGER NOT NULL,
    metricsJson TEXT NOT NULL,
    measuredAt  TEXT NOT NULL
  );

  -- What was measured in raw frames the user deleted, so the frames left in that night are still judged against the
  -- same set: without them, deleting the flagged frames raised the night's yardsticks and flagged new ones
  -- (nebulis-app/nebulis#186). Never listed or graded. 'night' is the frame's night when it was deleted. Dropped
  -- with its night or its object, and when a file with the same path is measured again.
  CREATE TABLE IF NOT EXISTS frameMetricsDeleted (
    relPath     TEXT PRIMARY KEY,
    objectId    TEXT NOT NULL,
    night       TEXT NOT NULL,
    telescopeId TEXT,
    version     INTEGER NOT NULL,
    metricsJson TEXT NOT NULL,
    deletedAt   TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_frameMetricsDeleted_night ON frameMetricsDeleted(objectId, night);

  -- The user's own keep / reject call on a raw frame, which wins over the grade the analyzer computed. Keyed on
  -- relPath like frameMetrics. keep = 1 forces the frame in, 0 forces it out; no row = follow the grade.
  CREATE TABLE IF NOT EXISTS frameReview (
    relPath   TEXT PRIMARY KEY,
    keep      INTEGER NOT NULL,
    decidedAt TEXT NOT NULL
  );

  -- ─── Linked library sources (folders indexed in place, never copied) ─────
  -- A folder the user already has on their own disk, indexed in place: rows in
  -- libraryFiles can point at a source's files (sourceId set, relPath in the
  -- reserved '@src/<id>/<relPath-in-source>' form — see fileResolver.ts) instead
  -- of a file physically copied under the managed library. Nothing here is ever
  -- copied, moved, or deleted by Nebulis; only indexed and re-scanned on demand.
  CREATE TABLE IF NOT EXISTS librarySources (
    id            TEXT PRIMARY KEY,
    label         TEXT NOT NULL,
    rootPath      TEXT NOT NULL,
    -- Reserved for a later release's "drive letter changed, relink?" recovery
    -- flow (a content fingerprint of a small stable file sample). Unused and
    -- always NULL in this release; written so that release needs no migration.
    fingerprint   TEXT,
    enabled       INTEGER NOT NULL DEFAULT 1,
    lastScanAt    TEXT,
    lastScanStats TEXT,
    createdAt     TEXT NOT NULL
  );

  -- ─── Capture info parsed from device sidecars (shotsInfo.json) ───────
  -- The authoritative per-run record the device itself wrote: exposure, gain,
  -- filter, target coordinates, and how many frames were kept out of how many
  -- taken out of how many planned. Nebulis used to discard this entirely and
  -- re-derive a weaker version by parsing filenames and FITS headers.
  --
  -- Keyed on (objectId, sessionFolder), NOT on the observing night. Two capture
  -- runs can share one night with different settings — a real library has C 5
  -- shot at 60s/gain 60 and again at 120s/gain 40 on the same evening — so a
  -- night-keyed row would have to discard one of them. sessionDate is stored
  -- alongside for querying but is not the identity.
  -- A telescope stack that was moved to another object with its night. The telescope's later re-stack of several nights
  -- still holds those frames, so the object left behind must not count them again (lib/library/nightRecord.ts).
  CREATE TABLE IF NOT EXISTS departedStacks (
    objectId    TEXT NOT NULL,
    night       TEXT NOT NULL,
    fileName    TEXT NOT NULL,
    telescopeId TEXT,
    PRIMARY KEY (objectId, night, fileName)
  );

  CREATE TABLE IF NOT EXISTS captureInfo (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    objectId      TEXT NOT NULL,
    -- Session directory the sidecar was found in; '' for a flat object.
    sessionFolder TEXT NOT NULL DEFAULT '',
    sessionDate   TEXT,
    exposureSec   REAL,
    gain          INTEGER,
    filter        TEXT,
    binning       TEXT,
    framesStacked INTEGER,
    framesTaken   INTEGER,
    framesPlanned INTEGER,
    minTempC      REAL,
    maxTempC      REAL,
    -- RA in HOURS, Dec in DEGREES, exactly as the device writes them.
    raHours       REAL,
    decDeg        REAL,
    target        TEXT,
    sourceRelPath TEXT,
    updatedAt     TEXT NOT NULL,
    UNIQUE (objectId, sessionFolder)
  );
  CREATE INDEX IF NOT EXISTS idx_captureInfo_session
    ON captureInfo(objectId, sessionDate);

  CREATE TABLE IF NOT EXISTS libraryMeta (
    id        INTEGER PRIMARY KEY CHECK (id = 1),
    version   INTEGER NOT NULL DEFAULT 1,
    lastImport TEXT
  );
  INSERT OR IGNORE INTO libraryMeta (id, version) VALUES (1, 1);

  CREATE TABLE IF NOT EXISTS favorites (
    objectId TEXT NOT NULL,
    userId   TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (objectId, userId)
  );

  CREATE TABLE IF NOT EXISTS imageFavorites (
    imagePath TEXT NOT NULL,
    userId    TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (imagePath, userId)
  );

  -- ─── TV / device pairing (RFC 8628 device-grant style) ────────
  -- Short-lived. Rows expire after 10 minutes; lazily ignored once
  -- past expiresAt and swept on each /pair/start call.
  CREATE TABLE IF NOT EXISTS devicePairings (
    userCode    TEXT PRIMARY KEY,        -- 8-char unambiguous, displayed on TV
    deviceCode  TEXT NOT NULL UNIQUE,    -- 32-char secret, polled by TV
    tvName      TEXT NOT NULL DEFAULT 'TV',
    status      TEXT NOT NULL DEFAULT 'pending',  -- pending|approved|rejected|consumed
    userId      TEXT,                    -- set once a user approves the code
    createdAt   INTEGER NOT NULL,        -- Unix ms
    expiresAt   INTEGER NOT NULL,        -- Unix ms
    pkceChallenge TEXT                   -- single sign-on for an app: redeemable only with the matching verifier
  );

  -- ─── Long-lived connected devices (paired TVs etc.) ──────────
  -- One row per active device. JWT issued at pair time carries jti=id;
  -- auth middleware rejects tokens whose row is missing or revokedAt is set.
  CREATE TABLE IF NOT EXISTS connectedDevices (
    id          TEXT PRIMARY KEY,         -- uuid; also the JWT jti
    userId      TEXT NOT NULL,
    name        TEXT NOT NULL,
    createdAt   INTEGER NOT NULL,
    lastSeenAt  INTEGER NOT NULL,
    revokedAt   INTEGER                   -- nullable; set on user revoke
  );
  CREATE INDEX IF NOT EXISTS idx_connectedDevices_user ON connectedDevices(userId);

  -- Sign-ins that were signed out before their token ran out. A row is only needed until then.
  CREATE TABLE IF NOT EXISTS endedSessions (
    id        TEXT PRIMARY KEY,           -- the token's sid, or its SHA-256 for one issued before tokens had one
    expiresAt INTEGER NOT NULL
  );

  -- ─── Personal API keys ──────────────────────────────────────
  -- One row per key a user created for an external tool (PixInsight, scripts).
  -- Only the SHA-256 of the key is stored; the key itself is shown once. A key
  -- acts as its owner, with the owner's *current* role.
  -- Plugins (lib/plugins/store.ts). Their keys are kept apart from users' keys and carry no user or role.
  CREATE TABLE IF NOT EXISTS plugins (
    id                TEXT PRIMARY KEY,
    name              TEXT NOT NULL,
    version           TEXT NOT NULL,
    manifestUrl       TEXT NOT NULL,
    manifest          TEXT NOT NULL,
    scopes            TEXT NOT NULL DEFAULT '[]',
    allowLocalNetwork INTEGER NOT NULL DEFAULT 0,
    status            TEXT NOT NULL DEFAULT 'active',
    pendingManifest   TEXT,
    createdAt         TEXT NOT NULL,
    updatedAt         TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS plugin_keys (
    id         TEXT PRIMARY KEY,
    pluginId   TEXT NOT NULL,
    keyHash    TEXT NOT NULL UNIQUE,
    keyPrefix  TEXT NOT NULL,
    createdAt  INTEGER NOT NULL,
    lastUsedAt INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_plugin_keys_plugin ON plugin_keys(pluginId);
  CREATE TABLE IF NOT EXISTS plugin_activity (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    pluginId TEXT NOT NULL,
    at       INTEGER NOT NULL,
    method   TEXT NOT NULL,
    path     TEXT NOT NULL,
    status   INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_plugin_activity_plugin ON plugin_activity(pluginId, at);

  CREATE TABLE IF NOT EXISTS userApiKeys (
    id         TEXT PRIMARY KEY,
    userId     TEXT NOT NULL,
    keyHash    TEXT NOT NULL UNIQUE,
    keyPrefix  TEXT NOT NULL,
    name       TEXT NOT NULL DEFAULT '',
    createdAt  INTEGER NOT NULL,
    lastUsedAt INTEGER,
    revokedAt  INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_userApiKeys_user ON userApiKeys(userId);

  -- ─── System log (admin audit trail) ───────────────────────────
  -- Security and administrative events: logins (success/failure), user and
  -- telescope management, device pairing, sync summaries, storage and
  -- settings changes. Append-only; see server/lib/systemLog.ts for the
  -- writer/reader and the nightly prune that enforces retention.
  -- username is a snapshot at write time so a later rename or deletion of
  -- the account doesn't rewrite history.
  CREATE TABLE IF NOT EXISTS systemLog (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    createdAt INTEGER NOT NULL,               -- Unix ms
    category  TEXT    NOT NULL,               -- 'auth' | 'user' | 'device' | 'telescope' | 'sync' | 'storage' | 'settings' | 'system'
    event     TEXT    NOT NULL,               -- machine-readable id, e.g. 'login_failed'
    level     TEXT    NOT NULL DEFAULT 'info', -- 'info' | 'warning' | 'error'
    message   TEXT    NOT NULL,               -- human-readable summary
    userId    TEXT,                           -- actor id; NULL for unauthenticated events
    username  TEXT,                           -- actor username snapshot; NULL if unknown
    ip        TEXT,
    metadata  TEXT                            -- JSON blob of structured extras (counts, ids)
  );
  CREATE INDEX IF NOT EXISTS idx_systemLog_createdAt ON systemLog(createdAt DESC);
  CREATE INDEX IF NOT EXISTS idx_systemLog_category ON systemLog(category);

  -- ─── User overrides for catalog metadata ─────────────────────
  -- Per-field override layered on top of the static catalog + library DB.
  -- NULL on a column means "no override for this field" — falls through to
  -- the normal source. Non-NULL wins. objectId is the normalized key
  -- (uppercased, whitespace stripped) matching getCatalogEntry's lookup key.
  CREATE TABLE IF NOT EXISTS catalogOverrides (
    objectId      TEXT PRIMARY KEY,
    name          TEXT,
    type          TEXT,
    constellation TEXT,
    magnitude     REAL,
    description   TEXT,
    ra            TEXT,
    dec           TEXT,
    distanceLy    REAL,
    updatedAt     INTEGER NOT NULL,
    updatedBy     TEXT
  );

  -- ─── Reclassify redirects ─────────────────────────────────────
  -- When a user reclassifies an object (Object Detail → "..." → Reclassify),
  -- this records that a parsed designation should route to a different
  -- objectId than resolveCanonicalId's own catalog/alias logic would produce,
  -- so a future import or sub-frame sync of the same wrong designation lands
  -- on the corrected object instead of recreating the original mistake.
  -- designation is normalizeDesignation()'s form (see catalogAliases.ts).
  CREATE TABLE IF NOT EXISTS objectDesignationRedirects (
    designation    TEXT PRIMARY KEY,
    targetObjectId TEXT NOT NULL,
    createdAt      TEXT NOT NULL,
    createdBy      TEXT
  );

  CREATE TABLE IF NOT EXISTS userPreferences (
    userId             TEXT PRIMARY KEY,
    watermarkPresets   TEXT NOT NULL DEFAULT '[]',
    updatedAt          TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- ─── Gear ────────────────────────────────────────────────────
  -- What the user brings to a night, beyond the telescopes (those stay in telescopeProfiles, with their optical trains in
  -- telescopeOpticalConfigs). specsJson holds the per-kind figures, validated in lib/gear.ts. A kit is a packing list: gear ids
  -- (and telescope ids) plus free-text lines. gearKitChecks is the tick state for one kit on one night and is pruned after 30 days.
  CREATE TABLE IF NOT EXISTS gearItems (
    id          TEXT PRIMARY KEY,
    kind        TEXT NOT NULL,
    name        TEXT NOT NULL,
    brand       TEXT NOT NULL DEFAULT '',
    model       TEXT NOT NULL DEFAULT '',
    specsJson   TEXT NOT NULL DEFAULT '{}',
    telescopeId TEXT,
    notes       TEXT NOT NULL DEFAULT '',
    archivedAt  TEXT,
    createdAt   TEXT NOT NULL,
    updatedAt   TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS gearKits (
    id             TEXT PRIMARY KEY,
    name           TEXT NOT NULL,
    itemIdsJson    TEXT NOT NULL DEFAULT '[]',
    extraItemsJson TEXT NOT NULL DEFAULT '[]',
    siteId         TEXT,
    createdAt      TEXT NOT NULL,
    updatedAt      TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS gearKitChecks (
    kitId     TEXT NOT NULL,
    night     TEXT NOT NULL,
    itemKey   TEXT NOT NULL,
    checkedAt TEXT NOT NULL,
    PRIMARY KEY (kitId, night, itemKey)
  );

  -- ─── Journal ─────────────────────────────────────────────────
  -- What the user writes about a night: notes, packing lists, comments on one picture, and files they attach. Every entry
  -- belongs to a night; objectId narrows it to one object imaged that night and filePath (a library-relative path) to one
  -- file of it. Attachments are stored under {DATA_DIR}/journal/<entryId>/<storedName>; see lib/journal.ts.
  CREATE TABLE IF NOT EXISTS journalEntries (
    id            TEXT PRIMARY KEY,
    night         TEXT NOT NULL,
    objectId      TEXT,
    filePath      TEXT,
    title         TEXT NOT NULL DEFAULT '',
    body          TEXT NOT NULL DEFAULT '',
    checklistJson TEXT NOT NULL DEFAULT '[]',
    createdAt     TEXT NOT NULL,
    updatedAt     TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_journalEntries_night ON journalEntries(night);
  CREATE TABLE IF NOT EXISTS journalAttachments (
    id         TEXT PRIMARY KEY,
    entryId    TEXT NOT NULL,
    fileName   TEXT NOT NULL,
    mimeType   TEXT NOT NULL,
    size       INTEGER NOT NULL,
    storedName TEXT NOT NULL,
    createdAt  TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_journalAttachments_entry ON journalAttachments(entryId);

  -- ─── ASIAIR capture log ──────────────────────────────────────
  -- What an ASIAIR's own logs say about a night (see lib/asiair/captureLog.ts). Every row comes from one log file and is
  -- rewritten when that file is read again, so a log still growing during the night is simply read once more.
  CREATE TABLE IF NOT EXISTS asiairLogFiles (
    telescopeId   TEXT NOT NULL,
    name          TEXT NOT NULL,
    size          INTEGER NOT NULL,
    parserVersion INTEGER NOT NULL,
    readAt        TEXT NOT NULL,
    -- The zone the file's wall-clock times were first read in, kept so a later re-read after a change of site agrees.
    timeZone      TEXT NOT NULL,
    PRIMARY KEY (telescopeId, name)
  );
  CREATE TABLE IF NOT EXISTS asiairEvents (
    telescopeId TEXT NOT NULL,
    file        TEXT NOT NULL,
    seq         INTEGER NOT NULL,
    night       TEXT NOT NULL,
    at          TEXT NOT NULL,
    type        TEXT NOT NULL,
    target      TEXT,
    objectId    TEXT,
    message     TEXT NOT NULL,
    dataJson    TEXT NOT NULL DEFAULT '{}',
    PRIMARY KEY (telescopeId, file, seq)
  );
  CREATE INDEX IF NOT EXISTS idx_asiairEvents_night ON asiairEvents(night);
  CREATE TABLE IF NOT EXISTS asiairGuideRuns (
    telescopeId TEXT NOT NULL,
    file        TEXT NOT NULL,
    seq         INTEGER NOT NULL,
    night       TEXT NOT NULL,
    startAt     TEXT NOT NULL,
    endAt       TEXT,
    pixelScale  REAL,
    exposureMs  INTEGER,
    pierSide    TEXT,
    frames      INTEGER NOT NULL,
    dropped     INTEGER NOT NULL,
    counted     INTEGER NOT NULL,
    rmsRa       REAL,
    rmsDec      REAL,
    rmsTotal    REAL,
    peakRa      REAL,
    peakDec     REAL,
    samplesJson TEXT NOT NULL DEFAULT '[]',
    PRIMARY KEY (telescopeId, file, seq)
  );
  CREATE INDEX IF NOT EXISTS idx_asiairGuideRuns_night ON asiairGuideRuns(night);
  -- One stack of an object's sub-frames: what was asked for, how far it got and what came out (lib/stacking/stackStore.ts).
  -- nights, error and report are JSON.
  CREATE TABLE IF NOT EXISTS stackRuns (
    id          TEXT PRIMARY KEY,
    objectId    TEXT NOT NULL,
    specId      TEXT NOT NULL,
    nights      TEXT NOT NULL,
    filter      TEXT,
    panel       TEXT,
    rigLabel    TEXT,
    rejection   TEXT NOT NULL,
    combineGains INTEGER NOT NULL DEFAULT 0,
    state       TEXT NOT NULL,
    error       TEXT,
    report      TEXT,
    processedId TEXT,
    createdAt   TEXT NOT NULL,
    startedAt   TEXT,
    finishedAt  TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_stackRuns_object ON stackRuns(objectId, createdAt);
  -- A project is a named set of nights of one object (lib/projects.ts). It holds no files: deleting one deletes these
  -- rows only. A night with a projectNights row follows it, a night without one follows includeNewNights.
  CREATE TABLE IF NOT EXISTS projects (
    id               TEXT PRIMARY KEY,
    objectId         TEXT NOT NULL,
    name             TEXT NOT NULL,
    notes            TEXT NOT NULL DEFAULT '',
    includeNewNights INTEGER NOT NULL DEFAULT 1,
    finalImageId     TEXT,
    finishedAt       TEXT,
    createdAt        TEXT NOT NULL,
    updatedAt        TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_projects_object ON projects(objectId);
  CREATE TABLE IF NOT EXISTS projectNights (
    projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    date      TEXT NOT NULL,
    included  INTEGER NOT NULL,
    PRIMARY KEY (projectId, date)
  );
  -- How the owner processed one FITS picture (lib/imageEdit). recipe is JSON; the picture itself is never changed.
  CREATE TABLE IF NOT EXISTS imageEdits (
    imageId   TEXT PRIMARY KEY,
    objectId  TEXT NOT NULL,
    recipe    TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );
  -- FITS pictures processed where they are, among a night's own files, so they need no row in sessionProcessedImages
  -- (lib/imageEdit/sources.ts). relPath is where the file was when it was opened.
  CREATE TABLE IF NOT EXISTS imageEditSources (
    id       TEXT PRIMARY KEY,
    objectId TEXT NOT NULL,
    relPath  TEXT NOT NULL UNIQUE
  );
  -- Named copies of a recipe the owner kept while processing one picture (lib/imageEdit/snapshots.ts).
  CREATE TABLE IF NOT EXISTS imageEditSnapshots (
    id        TEXT PRIMARY KEY,
    imageId   TEXT NOT NULL,
    objectId  TEXT NOT NULL,
    name      TEXT NOT NULL,
    recipe    TEXT NOT NULL,
    createdAt TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_imageEditSnapshots_image ON imageEditSnapshots(imageId);
  -- Where an outside processing program is, when Settings was told (lib/imageEdit/tools.ts). About this computer, not the library.
  CREATE TABLE IF NOT EXISTS processingTools (
    tool TEXT PRIMARY KEY,
    path TEXT NOT NULL
  );
  -- Switches for processing that are about this computer (lib/imageEdit/gaia.ts: whether to look up star colors online).
  CREATE TABLE IF NOT EXISTS imageEditSettings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  -- The problems already written to the logbook, so an entry the user deleted is not written again.
  CREATE TABLE IF NOT EXISTS asiairLogbookPosted (
    telescopeId TEXT NOT NULL,
    key         TEXT NOT NULL,
    entryId     TEXT,
    count       INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (telescopeId, key)
  );

  -- What was done to a rig and when (cleaning, collimation, a new filter...), drawn on its trends (lib/rigTrends.ts) so
  -- the effect of an intervention shows. The night is set when the entry was written from a night's page.
  CREATE TABLE IF NOT EXISTS telescopeMaintenance (
    id        TEXT PRIMARY KEY,
    profileId TEXT NOT NULL REFERENCES telescopeProfiles(id) ON DELETE CASCADE,
    date      TEXT NOT NULL,
    kind      TEXT NOT NULL,
    note      TEXT NOT NULL DEFAULT '',
    night     TEXT,
    createdAt TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_telescopeMaintenance_profile ON telescopeMaintenance(profileId, date);

  -- ─── Weather on the night (logbook) ──────────────────────────
  -- One row per forecast grid cell and observing night: the hourly weather from
  -- sunset to sunrise as it was predicted, kept so the logbook can set a past
  -- night's results against its conditions. 7Timer seeing is forecast-only (it
  -- has no history), so a night nobody snapshotted has no seeing, ever.
  -- siteKey is forecastSiteKey(lat, lon): the forecast is grid-cell resolution,
  -- so two sites in one cell share a row. hourlyJson is ForecastHour[] merged
  -- hour by hour across fetches. The summary columns are derived from it once
  -- so queries never parse the JSON.
  CREATE TABLE IF NOT EXISTS nightConditions (
    siteKey       TEXT NOT NULL,
    night         TEXT NOT NULL,
    source        TEXT NOT NULL,
    hourlyJson    TEXT NOT NULL,
    avgCloud      REAL NOT NULL,
    maxWind       REAL NOT NULL,
    minDewGap     REAL NOT NULL,
    avgHumidity   REAL NOT NULL,
    medianSeeing  REAL,
    moonIllum     INTEGER NOT NULL,
    darkHours     REAL NOT NULL,
    nightScore    INTEGER NOT NULL,
    fetchedAt     TEXT NOT NULL,
    PRIMARY KEY (siteKey, night, source)
  );

  -- ─── Planned imaging sessions (planner v2) ───────────────────
  -- One row per scheduled block on the planner timeline. ra/dec are
  -- denormalized so a catalog rename does not orphan a plan. start_time
  -- and end_time are ISO 8601 UTC.
  CREATE TABLE IF NOT EXISTS plannedSessions (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    objectId      TEXT NOT NULL,
    objectName    TEXT NOT NULL,
    ra            REAL NOT NULL,
    dec           REAL NOT NULL,
    startTime     TEXT NOT NULL,
    endTime       TEXT NOT NULL,
    notes         TEXT NOT NULL DEFAULT '',
    framingSetup  TEXT,
    createdAt     TEXT NOT NULL DEFAULT (datetime('now')),
    updatedAt     TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_plannedSessions_start ON plannedSessions(startTime);

  -- ─── Observing sites ─────────────────────────────────────────
  -- One row per place-and-sky the user observes from. An entry bundles the
  -- coordinates with the sky settings that apply there (minAlt, horizon
  -- profile, visible-sky mask), so "same garden, looking north" and "same
  -- garden, looking south" are two entries sharing coordinates.
  --
  -- The matching columns on appSettings (latitude/longitude/locationName/
  -- timezone/minAlt/horizonProfile/visibleSkyMap) are kept as a projection of
  -- whichever row has isDefault = 1. Shipped iOS/Android clients read those
  -- fields off GET /settings, so they must never stop reflecting a real site.
  -- See server/lib/observingSites.ts.
  CREATE TABLE IF NOT EXISTS observingSites (
    id             TEXT PRIMARY KEY,
    name           TEXT    NOT NULL,
    latitude       REAL,
    longitude      REAL,
    timezone       TEXT    NOT NULL DEFAULT '',
    minAlt         INTEGER NOT NULL DEFAULT 20,
    horizonProfile TEXT    NOT NULL DEFAULT '[]',
    visibleSkyMap  TEXT    NOT NULL DEFAULT '[]',
    bortleClass    INTEGER,
    isDefault      INTEGER NOT NULL DEFAULT 0,
    sortOrder      INTEGER NOT NULL DEFAULT 0,
    createdAt      TEXT    NOT NULL
  );
  -- Exactly one default, enforced here rather than by application discipline.
  -- Partial index: only isDefault = 1 rows participate, so the many 0s don't
  -- collide with each other.
  CREATE UNIQUE INDEX IF NOT EXISTS idx_observingSites_default
    ON observingSites(isDefault) WHERE isDefault = 1;
  CREATE INDEX IF NOT EXISTS idx_observingSites_sort ON observingSites(sortOrder, createdAt);

  -- Pictures of an observing site (the garden, the horizon, the mount's spot). The files live under
  -- {DATA_DIR}/site-photos/<siteId>/<storedName>; see lib/sitePhotos.ts. No foreign key: the folder is
  -- removed together with the site by deleteSite.
  CREATE TABLE IF NOT EXISTS siteImages (
    id         TEXT PRIMARY KEY,
    siteId     TEXT NOT NULL,
    fileName   TEXT NOT NULL,
    mimeType   TEXT NOT NULL,
    size       INTEGER NOT NULL,
    storedName TEXT NOT NULL,
    caption    TEXT NOT NULL DEFAULT '',
    createdAt  TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_siteImages_site ON siteImages(siteId, createdAt);

  -- Links a flat/flat-dark calibration bundle (server/lib/library/
  -- calibrationScan.ts) to the object/session it was captured for. Unlike
  -- bias/darks — stable across sessions on a cooled camera, safely reused
  -- indefinitely — flats (and their matching flat-darks) are typically shot
  -- fresh at the end of a session and correct for that session's specific
  -- optical-train state (dust motes, focus position, camera rotation), so
  -- they are NOT safely reusable across sessions the way bias/darks are.
  -- This table is a pointer, not a copy: the calibration bytes stay in
  -- _archive/ exactly where calibrationScan.ts already finds them — this
  -- only remembers "this bundle belongs to this object/session".
  --
  -- date = '' is the "whole object" sentinel (applies to every session of
  -- the object that has no more specific attachment of its own) rather than
  -- NULL, so the unique index below enforces "a given bundle is attached at
  -- most once per (object, date, type) slot" — SQLite treats every NULL in a
  -- unique index as distinct from every other NULL, which would silently
  -- defeat that constraint. A slot can hold several *different* bundles (an
  -- H-alpha flat set and an SII flat set for the same object), so the bundle's
  -- own identity (scope, folderName, settingsKey) is part of the key; scope is
  -- nullable, hence COALESCE for the same NULL-is-distinct reason.
  CREATE TABLE IF NOT EXISTS calibrationAttachments (
    id              TEXT PRIMARY KEY,
    objectId        TEXT NOT NULL REFERENCES libraryObjects(objectId) ON DELETE CASCADE,
    date            TEXT NOT NULL DEFAULT '',
    calibrationType TEXT NOT NULL,
    scope           TEXT,
    folderName      TEXT NOT NULL,
    settingsKey     TEXT NOT NULL,
    createdAt       TEXT NOT NULL
  );
  -- The original index was (objectId, date, calibrationType), which allowed
  -- one flat bundle per slot and silently replaced it on a second attach.
  -- Superseded by the bundle-aware index below; every row the old index
  -- accepted satisfies the new one, so the swap can't fail on existing data.
  DROP INDEX IF EXISTS idx_calibrationAttachments_slot;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_calibrationAttachments_bundleSlot
    ON calibrationAttachments(objectId, date, calibrationType, COALESCE(scope, ''), folderName, settingsKey);
  CREATE INDEX IF NOT EXISTS idx_calibrationAttachments_bundle
    ON calibrationAttachments(scope, folderName, settingsKey);

  -- ─── Alerts ────────────────────────────────────────────────────
  -- Where alerts go (see server/lib/alerts). The URL and the signing secret
  -- are stored encrypted (secretBox): webhook URLs commonly embed a token
  -- (Discord, Slack, a private ntfy topic).
  CREATE TABLE IF NOT EXISTS alertChannels (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    kind        TEXT NOT NULL,
    url         TEXT NOT NULL,
    secret      TEXT,
    events      TEXT NOT NULL DEFAULT '[]',
    details     TEXT NOT NULL DEFAULT '{}',
    enabled     INTEGER NOT NULL DEFAULT 1,
    createdAt   TEXT NOT NULL,
    lastSentAt  TEXT,
    lastStatus  TEXT,
    lastError   TEXT
  );
  -- Alert options and bookkeeping (the night a clear-night alert last went
  -- out, the last update version announced), as JSON values by key.
  CREATE TABLE IF NOT EXISTS alertState (
    key    TEXT PRIMARY KEY,
    value  TEXT NOT NULL
  );
  -- Phones (iPhone or Android) that asked to get alerts as push notifications (see server/lib/alerts/delivery.ts, sendToDevice).
  -- The device token and relay credential are stored encrypted (secretBox): either one lets someone push to the phone.
  CREATE TABLE IF NOT EXISTS alertDevices (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    platform    TEXT NOT NULL DEFAULT 'ios',
    apnsEnv     TEXT NOT NULL,
    token       TEXT NOT NULL,
    credential  TEXT NOT NULL,
    language    TEXT,
    events      TEXT NOT NULL DEFAULT '[]',
    details     TEXT NOT NULL DEFAULT '{}',
    enabled     INTEGER NOT NULL DEFAULT 1,
    createdAt   TEXT NOT NULL,
    lastSentAt  TEXT,
    lastStatus  TEXT,
    lastError   TEXT
  );

  -- ─── Integration per filter (see server/lib/library/integration.ts) ──────
  -- How much integration the user wants on an object, per filter. filter is
  -- the canonical (alias-normalized) name; '' is the "no filter" bucket
  -- (one-shot color cameras without a wheel, or frames with no FILTER key).
  CREATE TABLE IF NOT EXISTS objectIntegrationGoals (
    objectId  TEXT NOT NULL,
    filter    TEXT NOT NULL DEFAULT '',
    goalSec   INTEGER NOT NULL,
    updatedAt TEXT NOT NULL,
    PRIMARY KEY (objectId, filter)
  );

  -- User-defined filter name aliases ("H-alpha 7nm" → "Ha"), applied before
  -- the built-in ones. Case-insensitive on the alias side.
  CREATE TABLE IF NOT EXISTS filterAliases (
    alias     TEXT PRIMARY KEY COLLATE NOCASE,
    canonical TEXT NOT NULL
  );

  -- Per-file cache of the two header values the integration breakdown needs,
  -- so opening an object does not re-read every sub-frame. Keyed by the
  -- libraryFiles relPath and invalidated by size/mtime. rawFilter is stored
  -- before alias normalization so editing aliases never needs a re-read.
  CREATE TABLE IF NOT EXISTS subFrameHeaderCache (
    relPath     TEXT PRIMARY KEY,
    bytes       INTEGER NOT NULL,
    mtimeMs     INTEGER NOT NULL,
    rawFilter   TEXT,
    exposureSec REAL,
    cachedAt    TEXT NOT NULL
  );
  -- The filter without the rest of the row, for seenGear.ts, which names this index in its query.
  CREATE INDEX IF NOT EXISTS idx_subFrameHeaderCache_filter ON subFrameHeaderCache(relPath, rawFilter);
`);

// An object's integration totals, kept with a fingerprint of everything they were added up from (integration.ts):
// kind 'nights' for GET /objects/:id/integration, 'record' for the night record (storedTotals.ts lists them). Reads compare
// the fingerprint, taken from the database, and add up again only when it differs, so no code that changes files
// has to remember to clear this. A cache: an earlier shape of it is dropped rather than migrated.
{
  const totalsCols = db.prepare<[], { name: string }>('PRAGMA table_info(objectIntegrationTotals)').all();
  if (totalsCols.length > 0 && !totalsCols.some(c => c.name === 'kind')) db.exec('DROP TABLE objectIntegrationTotals');
  db.exec(`
    CREATE TABLE IF NOT EXISTS objectIntegrationTotals (
      objectId    TEXT NOT NULL,
      kind        TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      totals      TEXT NOT NULL,
      computedAt  TEXT NOT NULL,
      PRIMARY KEY (objectId, kind)
    )
  `);
}

// ─── Column migrations for existing databases ────────────────────────────────
{
  // Whether a run combined frames of different gains. Older runs were one gain only.
  const stackCols = db.prepare<[], { name: string }>('PRAGMA table_info(stackRuns)').all();
  if (!stackCols.some(c => c.name === 'combineGains')) db.prepare('ALTER TABLE stackRuns ADD COLUMN combineGains INTEGER NOT NULL DEFAULT 0').run();

  // Where a logging session took place, written once from its first reading.
  const logCols = db.prepare<[], { name: string }>('PRAGMA table_info(scopeLogSessions)').all();
  for (const [name, type] of [
    ['latitude', 'REAL'], ['longitude', 'REAL'], ['siteName', 'TEXT'],
    // The scope's last polar alignment as it stood at the session's first reading, and when that alignment was made.
    ['polarTotalDeg', 'REAL'], ['polarAzimuthDeg', 'REAL'], ['polarAltitudeDeg', 'REAL'], ['polarAt', 'TEXT'],
    // What a finished session leaves behind for the control page: the run's own figures, the star health measured while a page was
    // watching (JSON), and the file name of its last stacked picture in DATA_DIR/scope-sessions. Older sessions stay null.
    ['exposureS', 'REAL'], ['framesStacked', 'INTEGER'], ['framesDropped', 'INTEGER'],
    // The filter the wheel was on when the session began ("LP", "IRCUT"), written from its first reading. Older sessions stay null.
    ['filterName', 'TEXT'],
    ['healthSummary', 'TEXT'], ['healthFrames', 'TEXT'], ['picture', 'TEXT'],
    // What the library holds for a finished session that has no figures of its own (a telescope plan), worked out when the session ends
    // and again after each import, so a page only reads it. Null until then.
    ['libraryFrames', 'INTEGER'], ['libraryExposureS', 'REAL'],
  ] as const) {
    if (!logCols.some(c => c.name === name)) db.prepare(`ALTER TABLE scopeLogSessions ADD COLUMN ${name} ${type}`).run();
  }
  // Whether the dew heater was on at each reading. Older readings stay null: it was not kept then.
  const sampleCols = db.prepare<[], { name: string }>('PRAGMA table_info(scopeLogSamples)').all();
  if (!sampleCols.some(c => c.name === 'heaterOn')) db.prepare('ALTER TABLE scopeLogSamples ADD COLUMN heaterOn INTEGER').run();
  // The weather the forecast gave for the site in that hour. A forecast, not a measurement, and null when none was cached.
  for (const name of ['cloudPercent', 'humidityPercent', 'dewPointC', 'windKmh']) {
    if (!sampleCols.some(c => c.name === name)) db.prepare(`ALTER TABLE scopeLogSamples ADD COLUMN ${name} REAL`).run();
  }

  // Add role column to users — existing users default to 'admin' so they retain
  // full access after the migration.
  const userColsStmt = db.prepare<[], { name: string }>('PRAGMA table_info(users)');
  const userCols = userColsStmt.all();
  if (!userCols.some(c => c.name === 'role')) {
    db.prepare("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'admin'").run();
  }
  // tokenVersion is embedded in login JWTs and bumped on password change so that
  // old tokens are immediately rejected without waiting for their 30-day expiry.
  if (!userCols.some(c => c.name === 'tokenVersion')) {
    db.prepare('ALTER TABLE users ADD COLUMN tokenVersion INTEGER NOT NULL DEFAULT 0').run();
  }
  // An app's single sign-on hands it a pre-approved pairing code; the PKCE challenge on the row keeps that code from being
  // redeemed without the verifier the app holds, through any path and across restarts.
  // Single sign-on can match a verified email to an account; added after the table first shipped (off for settings saved before).
  ensureMatchByEmailColumn(db);
  // One email per account. Old data with duplicates must not stop the server starting; see userEmailIndex.ts.
  const emailIndex = ensureUniqueEmailIndex(db);
  if (!emailIndex.created) {
    console.warn(`[auth] ${emailIndex.duplicates} email address(es) are used by more than one account. Give each account its own in Settings -> Account -> Users; single sign-on will not match those addresses until then.`);
  }
  const pairingCols = db.prepare<[], { name: string }>('PRAGMA table_info(devicePairings)').all();
  if (!pairingCols.some(c => c.name === 'pkceChallenge')) {
    db.prepare('ALTER TABLE devicePairings ADD COLUMN pkceChallenge TEXT').run();
  }
}
{
  // Journal entries as a night's logbook: what kind of event an entry records and when it happened, both optional so the
  // notes written before keep reading as they did (see lib/journal.ts).
  const journalCols = db.prepare<[], { name: string }>('PRAGMA table_info(journalEntries)').all();
  if (!journalCols.some(c => c.name === 'kind')) db.prepare('ALTER TABLE journalEntries ADD COLUMN kind TEXT').run();
  if (!journalCols.some(c => c.name === 'at')) db.prepare('ALTER TABLE journalEntries ADD COLUMN at TEXT').run();
  // Who wrote an entry when it was not the user: 'asiair' for a problem read from the ASIAIR's logs (lib/asiair/captureLog.ts).
  if (!journalCols.some(c => c.name === 'source')) db.prepare('ALTER TABLE journalEntries ADD COLUMN source TEXT').run();
}
addBookColumns(db);
{
  // A database that ran an earlier build of the ASIAIR log reader has the table without its zone column. Rows from it
  // have no zone, and are read in the site's zone as before.
  const logCols = db.prepare<[], { name: string }>('PRAGMA table_info(asiairLogFiles)').all();
  if (!logCols.some(c => c.name === 'timeZone')) db.prepare('ALTER TABLE asiairLogFiles ADD COLUMN timeZone TEXT').run();
}
{
  // A site's imaging window (see lib/imagingWindow.ts): the twilight it starts from and how many minutes either end
  // is moved. The defaults are the window every site had before: astronomical dusk to dawn.
  const siteCols = db.prepare<[], { name: string }>('PRAGMA table_info(observingSites)').all();
  if (!siteCols.some(c => c.name === 'darkness')) {
    db.prepare("ALTER TABLE observingSites ADD COLUMN darkness TEXT NOT NULL DEFAULT 'astronomical'").run();
  }
  if (!siteCols.some(c => c.name === 'windowStartOffsetMin')) {
    db.prepare('ALTER TABLE observingSites ADD COLUMN windowStartOffsetMin INTEGER NOT NULL DEFAULT 0').run();
  }
  if (!siteCols.some(c => c.name === 'windowEndOffsetMin')) {
    db.prepare('ALTER TABLE observingSites ADD COLUMN windowEndOffsetMin INTEGER NOT NULL DEFAULT 0').run();
  }
  // 1 when a person chose the Bortle class. 0 for the ones already stored: until now only the satellite lookup filled it in.
  if (!siteCols.some(c => c.name === 'bortleManual')) {
    db.prepare('ALTER TABLE observingSites ADD COLUMN bortleManual INTEGER NOT NULL DEFAULT 0').run();
  }
}
{
  // Linked library sources (see librarySources above). sourceId NULL on every
  // existing row is exactly right: it means "the managed library", which is
  // every row that existed before this column did. mtimeMs/missingSince are
  // read only by a linked source's rescan, so a pre-existing managed row never
  // needing them is fine left NULL.
  const fileCols = db.prepare<[], { name: string }>('PRAGMA table_info(libraryFiles)').all();
  if (!fileCols.some(c => c.name === 'sourceId')) {
    db.prepare('ALTER TABLE libraryFiles ADD COLUMN sourceId TEXT').run();
  }
  if (!fileCols.some(c => c.name === 'mtimeMs')) {
    db.prepare('ALTER TABLE libraryFiles ADD COLUMN mtimeMs INTEGER').run();
  }
  if (!fileCols.some(c => c.name === 'missingSince')) {
    db.prepare('ALTER TABLE libraryFiles ADD COLUMN missingSince TEXT').run();
  }
  // What a read used to re-derive from the file name on every request (type, extension, capture stamp, thumbnail
  // flag), stored once so a 40,000-file library does not parse 40,000 names per page. parserVersion NULL means
  // "not derived yet": a new row, a renamed file, or a parser change (libraryIndex.ts PARSER_VERSION). Readers
  // fall back to parsing for such a row, so a stale value is never served.
  for (const [col, ddl] of [
    ['parsedType', 'TEXT'], ['parsedExt', 'TEXT'], ['parsedStamp', 'TEXT'], ['parsedThumb', 'INTEGER'], ['parserVersion', 'INTEGER'],
  ] as const) {
    if (!fileCols.some(c => c.name === col)) db.prepare(`ALTER TABLE libraryFiles ADD COLUMN ${col} ${ddl}`).run();
  }
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS libraryFiles_name_changed
    AFTER UPDATE OF fileName ON libraryFiles
    WHEN OLD.fileName IS NOT NEW.fileName
    BEGIN
      UPDATE libraryFiles SET parserVersion = NULL WHERE id = NEW.id;
    END;
  `);
  // Unconditional and idempotent: by this point sourceId exists either way (a
  // fresh install's CREATE TABLE, or the ALTER just above), so this is always
  // safe, unlike putting it inside the `if` above — which would skip a fresh
  // install entirely, since its column already existed and the branch never ran.
  db.prepare('CREATE INDEX IF NOT EXISTS idx_libraryFiles_source ON libraryFiles(sourceId)').run();
  // Holds only the missing files, so listing them does not read every row (38 seconds on a cold disk). Queries reach
  // it through MISSING_MANAGED_FILES in libraryIndex.ts.
  db.prepare('CREATE INDEX IF NOT EXISTS idx_libraryFiles_missing ON libraryFiles(objectId, relPath) WHERE missingSince IS NOT NULL').run();
  // Numbers every change to a file row, for the library (scope '') and for its object (scope 'object:<id>'), so a reader
  // can tell in one lookup whether what it worked out before still holds (storedTotals.ts). Kept by triggers because
  // about twenty places write these rows. An object's number is taken from the library's, which only goes up, so it
  // never comes back to an earlier value. The parsed* columns are left out: they follow from the name.
  {
    const watched = ['objectId', 'relPath', 'fileName', 'role', 'captureDate', 'captureTime', 'sessionDateOverride',
      'telescopeId', 'bytes', 'mtimeMs', 'sourceId', 'missingSince'];
    const next = `INSERT INTO libraryFileChanges (scope, number) VALUES ('', 1)
          ON CONFLICT(scope) DO UPDATE SET number = number + 1;`;
    const mark = (row: 'OLD' | 'NEW'): string => `INSERT INTO libraryFileChanges (scope, number)
          VALUES ('object:' || ${row}.objectId, (SELECT number FROM libraryFileChanges WHERE scope = ''))
          ON CONFLICT(scope) DO UPDATE SET number = excluded.number;`;
    db.exec(`
      CREATE TABLE IF NOT EXISTS libraryFileChanges (scope TEXT PRIMARY KEY, number INTEGER NOT NULL);
      DROP TRIGGER IF EXISTS libraryFiles_change_insert;
      DROP TRIGGER IF EXISTS libraryFiles_change_delete;
      DROP TRIGGER IF EXISTS libraryFiles_change_update;
      CREATE TRIGGER libraryFiles_change_insert AFTER INSERT ON libraryFiles BEGIN ${next} ${mark('NEW')} END;
      CREATE TRIGGER libraryFiles_change_delete AFTER DELETE ON libraryFiles BEGIN ${next} ${mark('OLD')} END;
      CREATE TRIGGER libraryFiles_change_update AFTER UPDATE OF ${watched.join(', ')} ON libraryFiles
        WHEN ${watched.map(c => `OLD.${c} IS NOT NEW.${c}`).join(' OR ')}
        BEGIN ${next} ${mark('OLD')} ${mark('NEW')} END;
    `);
  }
  // The same for what belongs to a file but lives in its own table: the exposure in its header, and whether it was kept.
  // trainRate.ts reads both. Writers must not use INSERT OR REPLACE: the row it overwrites is
  // removed without the delete trigger, so the object that row belonged to is not counted. storedTotalsGuard.test.ts checks it.
  for (const [table, scope, columns] of [['subFrameHeaderCache', 'headers', ['exposureSec']], ['frameReview', 'reviews', ['keep']]] as const) {
    const mark = (row: 'OLD' | 'NEW'): string => `BEGIN INSERT INTO libraryFileChanges (scope, number)
          SELECT '${scope}:' || objectId, 1 FROM libraryFiles WHERE relPath = ${row}.relPath
          ON CONFLICT(scope) DO UPDATE SET number = number + 1; END;`;
    db.exec(`
      DROP TRIGGER IF EXISTS ${table}_change_insert;
      DROP TRIGGER IF EXISTS ${table}_change_delete;
      DROP TRIGGER IF EXISTS ${table}_change_update;
      CREATE TRIGGER ${table}_change_insert AFTER INSERT ON ${table} ${mark('NEW')}
      CREATE TRIGGER ${table}_change_delete AFTER DELETE ON ${table} ${mark('OLD')}
      CREATE TRIGGER ${table}_change_update AFTER UPDATE OF ${columns.join(', ')} ON ${table}
        WHEN ${columns.map(c => `OLD.${c} IS NOT NEW.${c}`).join(' OR ')} ${mark('NEW')}
    `);
  }
  // Finding a telescope's file by its name (copiedSourceFileNames). Few files have another name than the source gave them.
  db.prepare('CREATE INDEX IF NOT EXISTS idx_libraryFiles_fileName ON libraryFiles(fileName)').run();
  db.prepare('CREATE INDEX IF NOT EXISTS idx_libraryFiles_originalName ON libraryFiles(originalName) WHERE originalName <> fileName').run();
  // What was measured since the poor-night alert last looked.
  db.prepare('CREATE INDEX IF NOT EXISTS idx_frameMetrics_measuredAt ON frameMetrics(measuredAt)').run();
  // Whether an object has linked or copied files, without reading them all (analyze.ts, libraryRenest.ts).
  db.prepare('CREATE INDEX IF NOT EXISTS idx_libraryFiles_objectSource ON libraryFiles(objectId, sourceId)').run();
  // The linked pictures the Gallery shows, without the linked sub-frames beside them (gallery.ts).
  db.prepare(`CREATE INDEX IF NOT EXISTS idx_libraryFiles_linkedPictures ON libraryFiles(sourceId, objectId)
    WHERE sourceId IS NOT NULL AND role NOT IN ('sub', 'thumbnail', 'preview')`).run();
  // One telescope's files in path order, for seenGear.ts, which names this index in its query.
  db.prepare('CREATE INDEX IF NOT EXISTS idx_libraryFiles_telescope ON libraryFiles(telescopeId, relPath)').run();

  // The import options a source was linked with (JSON: importSubFrames,
  // importFits). A rescan must read the tree with the same options the link
  // used, or files the wizard included read as "missing" the next time.
  const sourceCols = db.prepare<[], { name: string }>('PRAGMA table_info(librarySources)').all();
  if (!sourceCols.some(c => c.name === 'importOptions')) {
    db.prepare('ALTER TABLE librarySources ADD COLUMN importOptions TEXT').run();
  }
  // The review screen's per-directory decisions (JSON array of { dirPath, action, objectId? }). A rescan
  // applies them again; without them it would undo every folder the user assigned or ignored by hand.
  if (!sourceCols.some(c => c.name === 'overrides')) {
    db.prepare('ALTER TABLE librarySources ADD COLUMN overrides TEXT').run();
  }
  // How often the server rescans this source on its own, in minutes. NULL is a one-time link: the folder
  // is indexed once and only re-read when someone presses Rescan. Every source that existed before this
  // column keeps behaving exactly that way.
  if (!sourceCols.some(c => c.name === 'refreshIntervalMin')) {
    db.prepare('ALTER TABLE librarySources ADD COLUMN refreshIntervalMin INTEGER').run();
  }
  // The telescope the folder was shot with ("Captured with"), applied to its nights on every scan.
  // NULL is "not sure / mixed sources".
  if (!sourceCols.some(c => c.name === 'telescopeId')) {
    db.prepare('ALTER TABLE librarySources ADD COLUMN telescopeId TEXT').run();
    db.prepare('ALTER TABLE librarySources ADD COLUMN opticalConfigId TEXT').run();
  }
}
{
  // PRAGMA table_info returns rows with at least { name: string }. SQL trust
  // boundary: SQLite's PRAGMA shape is documented and stable.
  const colsStmt = db.prepare<[], { name: string }>('PRAGMA table_info(appSettings)');
  const cols = colsStmt.all();
  if (!cols.some(c => c.name === 'onboardingCompleted')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN onboardingCompleted INTEGER NOT NULL DEFAULT 0').run();
  }
  if (!cols.some(c => c.name === 'prefetchCatalogAssets')) {
    // Existing installs default to 0 (off) so nothing suddenly starts a large
    // background download. Fresh installs use the CREATE TABLE default of 1.
    db.prepare('ALTER TABLE appSettings ADD COLUMN prefetchCatalogAssets INTEGER NOT NULL DEFAULT 0').run();
  }
  if (!cols.some(c => c.name === 'planetariumShowInfo')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN planetariumShowInfo INTEGER NOT NULL DEFAULT 1').run();
  }
  if (!cols.some(c => c.name === 'galleryImageSource')) {
    db.prepare("ALTER TABLE appSettings ADD COLUMN galleryImageSource TEXT NOT NULL DEFAULT 'sky-survey'").run();
  }
  if (!cols.some(c => c.name === 'slideshowRotateCCW')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN slideshowRotateCCW INTEGER NOT NULL DEFAULT 0').run();
  }
  if (!cols.some(c => c.name === 'slideshowStyle')) {
    db.prepare("ALTER TABLE appSettings ADD COLUMN slideshowStyle TEXT NOT NULL DEFAULT 'kenBurns'").run();
  }
  if (!cols.some(c => c.name === 'galleryProcessedOnlyDefault')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN galleryProcessedOnlyDefault INTEGER NOT NULL DEFAULT 0').run();
  }
  if (!cols.some(c => c.name === 'galleryFavoritesDefault')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN galleryFavoritesDefault INTEGER NOT NULL DEFAULT 0').run();
  }
  if (!cols.some(c => c.name === 'planetariumProcessedOnlyDefault')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN planetariumProcessedOnlyDefault INTEGER NOT NULL DEFAULT 0').run();
  }
  if (!cols.some(c => c.name === 'temperatureUnit')) {
    db.prepare("ALTER TABLE appSettings ADD COLUMN temperatureUnit TEXT NOT NULL DEFAULT 'fahrenheit'").run();
  }
  if (!cols.some(c => c.name === 'locationName')) {
    db.prepare("ALTER TABLE appSettings ADD COLUMN locationName TEXT NOT NULL DEFAULT ''").run();
  }
  if (!cols.some(c => c.name === 'visibleSkyMap')) {
    // 288-element boolean array (36 azimuth slices × 8 elevation bands),
    // serialized as JSON. Default '[]' means "no map set yet — treat whole
    // sky as visible." The planner UI flips that into a length-288 array
    // when the user opens the Set Visible Sky editor.
    db.prepare("ALTER TABLE appSettings ADD COLUMN visibleSkyMap TEXT NOT NULL DEFAULT '[]'").run();
  }
  if (!cols.some(c => c.name === 'activeSiteId')) {
    // Which observing site the planner/forecast currently compute for. Empty
    // means "use the default site" — that is also the value every existing
    // install starts on, so the switcher is opt-in and nothing moves on upgrade.
    db.prepare("ALTER TABLE appSettings ADD COLUMN activeSiteId TEXT NOT NULL DEFAULT ''").run();
  }
  if (!cols.some(c => c.name === 'libraryPath')) {
    db.prepare("ALTER TABLE appSettings ADD COLUMN libraryPath TEXT NOT NULL DEFAULT ''").run();
  }
  if (!cols.some(c => c.name === 'libraryId')) {
    db.prepare("ALTER TABLE appSettings ADD COLUMN libraryId TEXT NOT NULL DEFAULT ''").run();
  }
  if (!cols.some(c => c.name === 'updateChannel')) {
    // Existing installs join the stable channel; opt into beta from Settings.
    db.prepare("ALTER TABLE appSettings ADD COLUMN updateChannel TEXT NOT NULL DEFAULT 'stable'").run();
  }
  if (!cols.some(c => c.name === 'autoUpdateEnabled')) {
    // OFF by default for new and existing installs — the user opts in.
    db.prepare('ALTER TABLE appSettings ADD COLUMN autoUpdateEnabled INTEGER NOT NULL DEFAULT 0').run();
  }
  if (!cols.some(c => c.name === 'plannerPrefetchEnabled')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN plannerPrefetchEnabled INTEGER NOT NULL DEFAULT 1').run();
  }
  if (!cols.some(c => c.name === 'plannerPrefetchTime')) {
    db.prepare("ALTER TABLE appSettings ADD COLUMN plannerPrefetchTime TEXT NOT NULL DEFAULT '03:00'").run();
  }
  if (!cols.some(c => c.name === 'plannerPrefetchLastRun')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN plannerPrefetchLastRun INTEGER').run();
  }
  if (!cols.some(c => c.name === 'nightlyCatalogPackCheckEnabled')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN nightlyCatalogPackCheckEnabled INTEGER NOT NULL DEFAULT 1').run();
  }
  if (!cols.some(c => c.name === 'nightlyHousekeepingEnabled')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN nightlyHousekeepingEnabled INTEGER NOT NULL DEFAULT 1').run();
  }
  if (!cols.some(c => c.name === 'nightlyForecastPrefetchEnabled')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN nightlyForecastPrefetchEnabled INTEGER NOT NULL DEFAULT 1').run();
  }
  if (!cols.some(c => c.name === 'nightlyHousekeepingLastRun')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN nightlyHousekeepingLastRun INTEGER').run();
  }
  if (!cols.some(c => c.name === 'nightlyForecastLastRun')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN nightlyForecastLastRun INTEGER').run();
  }
  if (!cols.some(c => c.name === 'nightlyMaintenanceEnabled')) {
    // Master switch for the whole nightly maintenance batch. The per-task
    // columns above are kept for backward compatibility but are no longer
    // read by the scheduler — this one flag gates everything.
    db.prepare('ALTER TABLE appSettings ADD COLUMN nightlyMaintenanceEnabled INTEGER NOT NULL DEFAULT 1').run();
    // Preserve prior intent on upgrade: an install that had deliberately
    // disabled ALL four per-task toggles keeps maintenance off rather than
    // silently turning it back on. A partial state (some on, some off)
    // collapses to "on" — the individual off-switches no longer exist, so
    // the previously-disabled task runs again, which is the point of a single
    // master switch.
    db.prepare(
      `UPDATE appSettings SET nightlyMaintenanceEnabled = 0
       WHERE plannerPrefetchEnabled = 0
         AND nightlyCatalogPackCheckEnabled = 0
         AND nightlyHousekeepingEnabled = 0
         AND nightlyForecastPrefetchEnabled = 0`
    ).run();
  }
  if (!cols.some(c => c.name === 'windSpeedUnit')) {
    db.prepare("ALTER TABLE appSettings ADD COLUMN windSpeedUnit TEXT NOT NULL DEFAULT 'mph'").run();
  }
  // Network share (UNC/SMB) as a library location, alongside the existing
  // local-path relocation (libraryPath/libraryId above). See
  // server/lib/libraryNetwork.ts and server/lib/libraryPath.ts.
  if (!cols.some(c => c.name === 'libraryLocationType')) {
    db.prepare("ALTER TABLE appSettings ADD COLUMN libraryLocationType TEXT NOT NULL DEFAULT 'local'").run();
  }
  if (!cols.some(c => c.name === 'libraryNetworkHost')) {
    db.prepare("ALTER TABLE appSettings ADD COLUMN libraryNetworkHost TEXT NOT NULL DEFAULT ''").run();
  }
  if (!cols.some(c => c.name === 'libraryNetworkShare')) {
    db.prepare("ALTER TABLE appSettings ADD COLUMN libraryNetworkShare TEXT NOT NULL DEFAULT ''").run();
  }
  if (!cols.some(c => c.name === 'libraryNetworkDomain')) {
    db.prepare("ALTER TABLE appSettings ADD COLUMN libraryNetworkDomain TEXT NOT NULL DEFAULT ''").run();
  }
  if (!cols.some(c => c.name === 'libraryNetworkUsername')) {
    db.prepare("ALTER TABLE appSettings ADD COLUMN libraryNetworkUsername TEXT NOT NULL DEFAULT ''").run();
  }
  if (!cols.some(c => c.name === 'libraryNetworkPasswordSealed')) {
    // encrypted via secretBox, same convention as telescopeTransports.password
    db.prepare("ALTER TABLE appSettings ADD COLUMN libraryNetworkPasswordSealed TEXT NOT NULL DEFAULT ''").run();
  }
  if (!cols.some(c => c.name === 'libraryNetworkSubpath')) {
    db.prepare("ALTER TABLE appSettings ADD COLUMN libraryNetworkSubpath TEXT NOT NULL DEFAULT ''").run();
  }
  if (!cols.some(c => c.name === 'preferredCatalog')) {
    db.prepare("ALTER TABLE appSettings ADD COLUMN preferredCatalog TEXT NOT NULL DEFAULT 'default'").run();
  }
  if (!cols.some(c => c.name === 'groupObservingNights')) {
    // Default 1 (on) — existing installs get the merged-session fix
    // automatically; the Settings toggle lets them opt back into the old
    // split-by-calendar-date behavior.
    db.prepare('ALTER TABLE appSettings ADD COLUMN groupObservingNights INTEGER NOT NULL DEFAULT 1').run();
  }
  if (!cols.some(c => c.name === 'sampleLibrarySeeded')) {
    // Marks the one-time bootstrap of the M31 sample object. The DEFAULT is 1
    // ("already seeded, leave it alone") so an established install upgrading
    // into this feature never has a sample object appear in its library. The
    // repair below immediately re-derives the value, because ADD COLUMN cannot
    // tell a brand-new database from an upgrade — it stamps the same default
    // onto both.
    db.prepare('ALTER TABLE appSettings ADD COLUMN sampleLibrarySeeded INTEGER NOT NULL DEFAULT 1').run();
  }
  if (!cols.some(c => c.name === 'sampleSeedFlagRepaired')) {
    // One-time repair of the flag above.
    //
    // The ADD COLUMN default stamped `sampleLibrarySeeded = 1` onto EVERY
    // database, brand-new ones included, so the "have we seeded yet?" flag
    // read as "yes" on an install that had never seeded anything. The only
    // honest signal for "this library is established, keep the sample out" is
    // whether the library actually holds objects, so re-derive it from that
    // once. An empty library has nothing to protect.
    //
    // Gated on its own marker column rather than run every boot: a real user
    // who deletes every object must not have the sample reappear afterwards.
    db.prepare('ALTER TABLE appSettings ADD COLUMN sampleSeedFlagRepaired INTEGER NOT NULL DEFAULT 0').run();
    const objectRow = db.prepare<[], { n: number }>(
      'SELECT COUNT(*) AS n FROM libraryObjects',
    ).get();
    const hasLibraryData = (objectRow?.n ?? 0) > 0;
    db.prepare('UPDATE appSettings SET sampleLibrarySeeded = ?, sampleSeedFlagRepaired = 1 WHERE id = 1')
      .run(hasLibraryData ? 1 : 0);
  }
  if (!cols.some(c => c.name === 'sampleObjectId')) {
    // The objectId of the demo object currently planted for the product tour,
    // or '' when none is planted. The sample is a tour prop: it exists only
    // while the tour is running and is purged when the tour ends (or at the
    // next boot, if the tour was abandoned by closing the browser). This is
    // the record of "we put that there", so the purge only ever removes an
    // object this app planted and never touches a real one.
    db.prepare("ALTER TABLE appSettings ADD COLUMN sampleObjectId TEXT NOT NULL DEFAULT ''").run();
  }
  if (!cols.some(c => c.name === 'sampleLocationSiteId')) {
    // The tour also needs coordinates, because the Planner computes nothing
    // without them and a brand-new install has none. These two record the
    // observing site whose coordinates were filled in for the tour, and the
    // name it had beforehand, so the purge can put it back exactly as it was.
    // Empty means no demo location is planted.
    db.prepare("ALTER TABLE appSettings ADD COLUMN sampleLocationSiteId TEXT NOT NULL DEFAULT ''").run();
    db.prepare("ALTER TABLE appSettings ADD COLUMN sampleLocationPrevName TEXT NOT NULL DEFAULT ''").run();
  }
  // External archive settings. Defined and migrated by archiveColumns.ts rather
  // than inline here, purely so the migration is exercisable by a test: the
  // statements above run once at import and cannot be re-run against a database
  // that lacks the columns, which is the only case that matters for an upgrade.
  ensureArchiveColumns(db);
}

// ─── Multi-telescope columns (added in Phase 1 of multi-telescope-support) ──
// telescopeProfiles: kind / color / autoImportEnabled
// librarySessions:   telescopeId (which scope captured this session)
// libraryObjects:    primaryTelescopeId (computed from session counts at backfill)
{
  const tpCols = db.prepare<[], { name: string }>('PRAGMA table_info(telescopeProfiles)').all();
  if (!tpCols.some(c => c.name === 'kind')) {
    db.prepare("ALTER TABLE telescopeProfiles ADD COLUMN kind TEXT NOT NULL DEFAULT 'other'").run();
  }
  if (!tpCols.some(c => c.name === 'color')) {
    db.prepare("ALTER TABLE telescopeProfiles ADD COLUMN color TEXT NOT NULL DEFAULT '#8b5cf6'").run();
  }
  if (!tpCols.some(c => c.name === 'autoImportEnabled')) {
    db.prepare('ALTER TABLE telescopeProfiles ADD COLUMN autoImportEnabled INTEGER NOT NULL DEFAULT 1').run();
  }
  if (!tpCols.some(c => c.name === 'archivedAt')) {
    // Unix ms timestamp, NULL = active. Lets users retire a scope without
    // breaking historical session attribution. Active pickers (auto-import,
    // discovery defaults) filter on `archivedAt IS NULL`; the per-session
    // reassign target picker also filters it out so users don't accidentally
    // move sessions to a retired scope.
    db.prepare('ALTER TABLE telescopeProfiles ADD COLUMN archivedAt INTEGER').run();
  }
  if (!tpCols.some(c => c.name === 'autoImportInterval')) {
    db.prepare('ALTER TABLE telescopeProfiles ADD COLUMN autoImportInterval INTEGER NOT NULL DEFAULT 60').run();
  }
  if (!tpCols.some(c => c.name === 'connectionType')) {
    // 'smb' (default, SeeStar) or 'local' (Dwarf USB mount). Decides which
    // I/O path smb.ts dispatches to for this profile. Existing rows stay on
    // SMB without intervention.
    db.prepare("ALTER TABLE telescopeProfiles ADD COLUMN connectionType TEXT NOT NULL DEFAULT 'smb'").run();
  }
  if (!tpCols.some(c => c.name === 'localPath')) {
    // Absolute filesystem path to the device's storage root (e.g.
    // /Volumes/DWARF_3 on macOS, D:\ on Windows). Only meaningful when
    // connectionType = 'local'. Empty string for SMB profiles.
    db.prepare("ALTER TABLE telescopeProfiles ADD COLUMN localPath TEXT NOT NULL DEFAULT ''").run();
  }

  // Per-telescope file-type filters. Each profile carries its own preferences
  // about what to pull — a Seestar with a big eMMC might import everything;
  // a Dwarf on a small disk might skip subframes. Defaults match the previous
  // global `appSettings` shape so new rows behave like the legacy global setup.
  if (!tpCols.some(c => c.name === 'importJpg')) {
    db.prepare('ALTER TABLE telescopeProfiles ADD COLUMN importJpg INTEGER NOT NULL DEFAULT 1').run();
  }
  if (!tpCols.some(c => c.name === 'importFits')) {
    db.prepare('ALTER TABLE telescopeProfiles ADD COLUMN importFits INTEGER NOT NULL DEFAULT 1').run();
  }
  if (!tpCols.some(c => c.name === 'importThumbnails')) {
    db.prepare('ALTER TABLE telescopeProfiles ADD COLUMN importThumbnails INTEGER NOT NULL DEFAULT 1').run();
  }
  if (!tpCols.some(c => c.name === 'importSubFrames')) {
    db.prepare('ALTER TABLE telescopeProfiles ADD COLUMN importSubFrames INTEGER NOT NULL DEFAULT 0').run();
  }
  if (!tpCols.some(c => c.name === 'importVideos')) {
    db.prepare('ALTER TABLE telescopeProfiles ADD COLUMN importVideos INTEGER NOT NULL DEFAULT 0').run();
  }
  if (!tpCols.some(c => c.name === 'trackDeviceIdentity')) {
    // When 1 (default), the import pipeline reads/writes `.nebulis.dat` on
    // the device's storage root so we can recognize the same physical
    // telescope reached over both SMB and USB. Power users can opt out — e.g.
    // firmware that rejects unknown files at the share root, or simply not
    // wanting us to write to the device.
    db.prepare('ALTER TABLE telescopeProfiles ADD COLUMN trackDeviceIdentity INTEGER NOT NULL DEFAULT 1').run();
  }
  if (!tpCols.some(c => c.name === 'pinnedTransportId')) {
    // NULL (default) means "Auto" — selectActiveTransport keeps ranking
    // local > ftp > smb. Set to a telescopeTransports.id to force that
    // transport regardless of reachability, so a manual pick fails loudly
    // (a clear "not reachable" error) instead of silently falling back to a
    // transport the user didn't choose.
    db.prepare('ALTER TABLE telescopeProfiles ADD COLUMN pinnedTransportId TEXT').run();
  }

  // Stacked FITS import shipped defaulting to off, so telescopes added before
  // this changed silently skipped the file quality scoring needs. Force every
  // existing profile on, exactly once — gated on a marker column so a user who
  // deliberately disables it afterward isn't overridden on the next restart.
  const asColsForFits = db.prepare<[], { name: string }>('PRAGMA table_info(appSettings)').all();
  if (!asColsForFits.some(c => c.name === 'stackedFitsDefaultForced')) {
    // One transaction: the marker column existing is what stops this block running again, so a crash between adding it
    // and applying the fix must not be able to leave the fix undone for good.
    db.transaction(() => {
      db.prepare('ALTER TABLE appSettings ADD COLUMN stackedFitsDefaultForced INTEGER NOT NULL DEFAULT 0').run();
      db.prepare('UPDATE telescopeProfiles SET importFits = 1').run();
      db.prepare('UPDATE appSettings SET stackedFitsDefaultForced = 1 WHERE id = 1').run();
    })();
  }

  // Per-user release-notes dismissal. NULL means "never acknowledged" —
  // first login shows the popup with whatever is current in /meta/version.
  // Updated to the current app version whenever the user clicks "Got it".
  const upCols = db.prepare<[], { name: string }>('PRAGMA table_info(userPreferences)').all();
  if (!upCols.some(c => c.name === 'lastSeenVersion')) {
    db.prepare('ALTER TABLE userPreferences ADD COLUMN lastSeenVersion TEXT').run();
  }
  // When this user dismissed the one-time "Enjoying Nebulis?" ask (ISO instant, UTC). NULL means not yet.
  // Kept here rather than only in the browser so the ask does not come back on every other browser they sign in from.
  if (!upCols.some(c => c.name === 'supportAskSeenAt')) {
    db.prepare('ALTER TABLE userPreferences ADD COLUMN supportAskSeenAt TEXT').run();
  }
  // When this user dismissed the "About Control" popup (ISO instant, UTC). NULL means not yet.
  if (!upCols.some(c => c.name === 'controlIntroSeenAt')) {
    db.prepare('ALTER TABLE userPreferences ADD COLUMN controlIntroSeenAt TEXT').run();
  }
  // The web client's UI settings (theme, sort orders, view modes, …) as a JSON object of string values keyed by the
  // browser storage key. The browser keeps its own copy for a flicker-free first paint; this one survives clearing
  // site data and follows the user to other browsers. See src/lib/uiSettings.ts.
  if (!upCols.some(c => c.name === 'uiSettings')) {
    db.prepare("ALTER TABLE userPreferences ADD COLUMN uiSettings TEXT NOT NULL DEFAULT '{}'").run();
  }
  // What this account wants "best" to lean toward, as JSON (server/lib/best/settings.ts). NULL: not chosen yet.
  if (!upCols.some(c => c.name === 'bestSettings')) {
    db.prepare('ALTER TABLE userPreferences ADD COLUMN bestSettings TEXT').run();
  }

  // Version of the curated-description backfill that has been applied to
  // libraryObjects. curated-descriptions.json was merged into the one catalog
  // store, so rows imported before a given batch of descriptions was added
  // still carry a blank description. server/lib/library/objects.ts runs the
  // one-time backfill when this is behind CURATED_DESCRIPTION_BACKFILL_VERSION
  // and bumps it, so a future curated-data expansion re-runs it once by
  // incrementing that constant.
  const asColsForCurated = db.prepare<[], { name: string }>('PRAGMA table_info(appSettings)').all();
  if (!asColsForCurated.some(c => c.name === 'curatedDescriptionBackfillVersion')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN curatedDescriptionBackfillVersion INTEGER NOT NULL DEFAULT 0').run();
  }

  // Set by the 2.3.1 one-off that moved objects with a processing project to 'processing'. No longer read: the
  // content sync below replaced it. Kept so the column's existence does not depend on the version that created it.
  if (!asColsForCurated.some(c => c.name === 'projectStatusBackfillDone')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN projectStatusBackfillDone INTEGER NOT NULL DEFAULT 0').run();
  }

  // Whether every object's status has been set once from what it holds (objects.ts, `syncProcessingStatus`).
  if (!asColsForCurated.some(c => c.name === 'processingStatusContentSyncDone')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN processingStatusContentSyncDone INTEGER NOT NULL DEFAULT 0').run();
  }

  // Whether objects that already had a project (projects.ts) have been set to "processing" once.
  if (!asColsForCurated.some(c => c.name === 'processingStatusProjectSyncDone')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN processingStatusProjectSyncDone INTEGER NOT NULL DEFAULT 0').run();
  }

  const lsCols = db.prepare<[], { name: string }>('PRAGMA table_info(librarySessions)').all();
  if (!lsCols.some(c => c.name === 'telescopeId')) {
    db.prepare('ALTER TABLE librarySessions ADD COLUMN telescopeId TEXT').run();
  }
  db.prepare('CREATE INDEX IF NOT EXISTS idx_librarySessions_telescope ON librarySessions(telescopeId)').run();

  // Cached observation-site coordinates (from FITS SITELAT/SITELONG). `lat`/`lon`
  // hold the FITS-derived location; `coordsResolved = 1` means we already read
  // the FITS header for this session (lat/lon may still be NULL when the file
  // carries no location), so the map endpoint never re-reads a coordless file.
  if (!lsCols.some(c => c.name === 'lat')) {
    db.prepare('ALTER TABLE librarySessions ADD COLUMN lat REAL').run();
  }
  if (!lsCols.some(c => c.name === 'lon')) {
    db.prepare('ALTER TABLE librarySessions ADD COLUMN lon REAL').run();
  }
  if (!lsCols.some(c => c.name === 'coordsResolved')) {
    db.prepare('ALTER TABLE librarySessions ADD COLUMN coordsResolved INTEGER NOT NULL DEFAULT 0').run();
  }
  // Which file the cached lat/lon came from: 'fits' (SITELAT/SITELONG) or
  // 'exif' (a DWARF stacked.jpg's GPS block). NULL with coordinates means
  // 'fits', which is all a cache written before this column could hold.
  // `elevationM` is the altitude the file recorded, when it recorded one.
  if (!lsCols.some(c => c.name === 'coordsSource')) {
    db.prepare('ALTER TABLE librarySessions ADD COLUMN coordsSource TEXT').run();
  }
  if (!lsCols.some(c => c.name === 'elevationM')) {
    db.prepare('ALTER TABLE librarySessions ADD COLUMN elevationM REAL').run();
  }

  // The coordinates the cached weather was actually fetched at.
  //
  // Weather is historical fact about a place, so it goes stale the moment the
  // session resolves to a different location: retagging it to another site,
  // editing that site's coordinates, or (the case that motivated this) fixing
  // the resolver so a session finally reads the location out of its own files.
  // Recording where each fetch happened lets the backfill notice the mismatch
  // and re-fetch, instead of every such change needing a hand-written cache
  // invalidation. NULL on pre-existing rows means "unknown": the backfill
  // re-fetches those only when the session now resolves from its own files,
  // since every pre-existing fetch used a site's coordinates and so is wrong by
  // construction for exactly those sessions. Anything still resolving to a site
  // is left alone, so upgrading doesn't re-fetch the whole library.
  if (!lsCols.some(c => c.name === 'weatherLat')) {
    db.prepare('ALTER TABLE librarySessions ADD COLUMN weatherLat REAL').run();
  }
  if (!lsCols.some(c => c.name === 'weatherLon')) {
    db.prepare('ALTER TABLE librarySessions ADD COLUMN weatherLon REAL').run();
  }

  // Which observing site this session was captured from. NULL means "the
  // default site", which is what every pre-existing session resolves to, so
  // adding the column changes nothing until the user retags something.
  //
  // Deliberately no foreign key: deleting a site must degrade its sessions to
  // the default, never cascade away observation history.
  if (!lsCols.some(c => c.name === 'siteId')) {
    db.prepare('ALTER TABLE librarySessions ADD COLUMN siteId TEXT').run();
  }
  db.prepare('CREATE INDEX IF NOT EXISTS idx_librarySessions_site ON librarySessions(siteId)').run();

  // Which optical train shot the session (see library/sessionOptics.ts).
  // `opticalConfigId` is the user's explicit choice, NULL meaning "let the
  // files decide"; `fileFocalMm` caches the FOCALLEN the session's FITS
  // recorded (an immutable fact about bytes on disk), `focalResolved` saying
  // the lookup was done even when it found nothing. No foreign key, like
  // siteId: deleting a config must degrade its sessions to "not set", never
  // touch observation history.
  // The filter a night was shot through, set by hand when its files do not say (an OSC camera with a clip-in
  // filter: no FILTER card, or the same generic one for two filters). NULL = the files decide. See
  // library/nightFilter.ts.
  if (!lsCols.some(c => c.name === 'filterOverride')) {
    db.prepare('ALTER TABLE librarySessions ADD COLUMN filterOverride TEXT').run();
  }
  if (!lsCols.some(c => c.name === 'opticalConfigId')) {
    db.prepare('ALTER TABLE librarySessions ADD COLUMN opticalConfigId TEXT').run();
  }
  if (!lsCols.some(c => c.name === 'fileFocalMm')) {
    db.prepare('ALTER TABLE librarySessions ADD COLUMN fileFocalMm REAL').run();
  }
  if (!lsCols.some(c => c.name === 'focalResolved')) {
    db.prepare('ALTER TABLE librarySessions ADD COLUMN focalResolved INTEGER NOT NULL DEFAULT 0').run();
  }
  // The camera the night's FITS named (INSTRUME), read with FOCALLEN. Nights read before the column existed are read
  // again once (one header each, by the background fill), so their camera is known too.
  if (!lsCols.some(c => c.name === 'fileCamera')) {
    db.prepare('ALTER TABLE librarySessions ADD COLUMN fileCamera TEXT').run();
    db.prepare('UPDATE librarySessions SET focalResolved = 0 WHERE focalResolved = 1').run();
  }

  // The reducer an optical configuration puts in, as gear (lib/gear.ts); null for the native train. The rest of the rig
  // is gear attached to the telescope (gearItems.telescopeId).
  const ocCols = db.prepare<[], { name: string }>('PRAGMA table_info(telescopeOpticalConfigs)').all();
  if (!ocCols.some(c => c.name === 'reducerGearId')) db.prepare('ALTER TABLE telescopeOpticalConfigs ADD COLUMN reducerGearId TEXT').run();

  const loCols = db.prepare<[], { name: string }>('PRAGMA table_info(libraryObjects)').all();
  if (!loCols.some(c => c.name === 'primaryTelescopeId')) {
    db.prepare('ALTER TABLE libraryObjects ADD COLUMN primaryTelescopeId TEXT').run();
  }
  // On-disk shape of this object's folder: 'flat' (every night's files mixed in
  // one directory, which is why the importer renames) or 'nested' (one
  // directory per session). Per object, not global, so the re-nesting migration
  // can convert one object at a time and a failure can never leave the reader
  // disagreeing with the disk. Existing rows default to 'flat' — that is what
  // every library created before this column looked like.
  const tpArchiveCols = db.prepare<[], { name: string }>('PRAGMA table_info(telescopeProfiles)').all();
  if (!tpArchiveCols.some(c => c.name === 'archiveAllFiles')) {
    db.prepare('ALTER TABLE telescopeProfiles ADD COLUMN archiveAllFiles INTEGER NOT NULL DEFAULT 0').run();
  }
  // Per-telescope switch for copying the device's calibration frames (dark
  // libraries, CALI_FRAME, ASIAIR Dark/Flat/Bias) into the archive. Defaults on:
  // Dwarf and ASIAIR already did this unconditionally, so existing rows keep
  // the behavior they had.
  if (!tpArchiveCols.some(c => c.name === 'syncCalibrationFrames')) {
    db.prepare('ALTER TABLE telescopeProfiles ADD COLUMN syncCalibrationFrames INTEGER NOT NULL DEFAULT 1').run();
  }
  const asArchiveCols = db.prepare<[], { name: string }>('PRAGMA table_info(appSettings)').all();
  if (!asArchiveCols.some(c => c.name === 'archiveAllFiles')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN archiveAllFiles INTEGER NOT NULL DEFAULT 0').run();
  }

  if (!loCols.some(c => c.name === 'layout')) {
    db.prepare("ALTER TABLE libraryObjects ADD COLUMN layout TEXT NOT NULL DEFAULT 'flat'").run();
  }
  // When the library index last finished walking this object's folder. NULL means "read this object from the disk"
  // (see libraryIndex.ts), which is every object on an upgraded database until its first reconcile.
  if (!loCols.some(c => c.name === 'indexedAt')) {
    db.prepare('ALTER TABLE libraryObjects ADD COLUMN indexedAt TEXT').run();
  }
}

// ─── Library index bookkeeping ───────────────────────────────────────────────
// libraryDirScan remembers each folder's modification time as of the last pass that listed it, so a quick pass can skip
// folders that have not changed. libraryIndexState is one row: when the passes last ran and how the last one ended.
db.exec(`
  CREATE TABLE IF NOT EXISTS libraryDirScan (
    objectId  TEXT NOT NULL,
    -- Folder path relative to the object folder; '' is the object folder itself.
    dirRel    TEXT NOT NULL,
    parentRel TEXT,
    mtimeMs   REAL NOT NULL,
    scannedAt TEXT NOT NULL,
    PRIMARY KEY (objectId, dirRel)
  );
  CREATE TABLE IF NOT EXISTS libraryIndexState (
    id            INTEGER PRIMARY KEY CHECK (id = 1),
    lastQuickAt   TEXT,
    lastFullAt    TEXT,
    lastResult    TEXT,
    lastError     TEXT,
    rootReachable INTEGER NOT NULL DEFAULT 1
  );
  INSERT OR IGNORE INTO libraryIndexState (id) VALUES (1);
`);

// ─── Calibration expiry (Settings → Library) ─────────────────────────────────
// Bias/darks are trusted across sessions on a cooled camera, but not
// indefinitely — a sensor's dark current and read noise drift as it ages
// (dust settling, gradual degradation). User-configurable in days (finer
// grained than the months-based unit this started as); existing and fresh
// installs alike default to 180 days — about 6 months, this feature's
// original default (server/lib/library/calibrationScan.ts's
// CALIBRATION_EXPIRY_DAYS_DEFAULT mirrors this same default for the rare
// case the settings row itself is unreadable).
{
  const asExpiryCols = db.prepare<[], { name: string }>('PRAGMA table_info(appSettings)').all();
  if (!asExpiryCols.some(c => c.name === 'calibrationExpiryDays')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN calibrationExpiryDays INTEGER NOT NULL DEFAULT 180').run();
  }
}

// Settings → Library → "Credit objects in the same frame". On by default for
// existing and fresh installs alike: it only changes what the catalog boards
// count as imaged, and never touches a file or a library object.
{
  const companionCols = db.prepare<[], { name: string }>('PRAGMA table_info(appSettings)').all();
  if (!companionCols.some(c => c.name === 'groupCatalogCompanions')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN groupCatalogCompanions INTEGER NOT NULL DEFAULT 1').run();
  }
}

// Settings → Integrations → "PixInsight integration". Off by default: it exposes the
// /plugins/pixinsight update feed and the connector script, so an admin opts in.
{
  const pixinsightCols = db.prepare<[], { name: string }>('PRAGMA table_info(appSettings)').all();
  if (!pixinsightCols.some(c => c.name === 'pixinsightEnabled')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN pixinsightEnabled INTEGER NOT NULL DEFAULT 0').run();
  }
}

// Settings → Library → "Stacking and processing". Off hides the built-in tool for people who do that work elsewhere.
{
  const toolCols = db.prepare<[], { name: string }>('PRAGMA table_info(appSettings)').all();
  for (const column of ['stackingEnabled', 'processingEnabled']) {
    if (!toolCols.some(c => c.name === column)) {
      db.prepare(`ALTER TABLE appSettings ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 1`).run();
    }
  }
}

// Settings → Library → "Object pages". 'nights' is the long-standing page (a grid
// of observations); 'media' shows every picture of an object on one page. Defaults
// to 'nights' so nothing changes for anyone who has not opted in.
{
  const layoutCols = db.prepare<[], { name: string }>('PRAGMA table_info(appSettings)').all();
  if (!layoutCols.some(c => c.name === 'objectPageLayout')) {
    db.prepare("ALTER TABLE appSettings ADD COLUMN objectPageLayout TEXT NOT NULL DEFAULT 'media'").run();
  }
}

// Settings → Library → Analysis → "Solve new pictures automatically". On by default: a plate solution is what makes
// Annotate exact and instant, and the background job only ever works while the library is otherwise idle.
{
  const solveCols = db.prepare<[], { name: string }>('PRAGMA table_info(appSettings)').all();
  if (!solveCols.some(c => c.name === 'annotateAutoSolve')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN annotateAutoSolve INTEGER NOT NULL DEFAULT 1').run();
  }
  // Settings → Library → Analysis → "Label asteroids and comets in pictures". Off by default: it asks a third-party service (IMCCE SkyBoT) about
  // the sky in a picture, which nothing else in Annotate does.
  if (!solveCols.some(c => c.name === 'annotateSolarSystem')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN annotateSolarSystem INTEGER NOT NULL DEFAULT 0').run();
  }
}

// Settings → Telescopes → "Autofocus after going to a target". On by default: a slew leaves the focus a little off, and the
// telescope's own images are only as sharp as the last focus. Read by the telescope imaging start and the plan send.
{
  const focusCols = db.prepare<[], { name: string }>('PRAGMA table_info(appSettings)').all();
  if (!focusCols.some(c => c.name === 'autofocusAfterGoto')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN autofocusAfterGoto INTEGER NOT NULL DEFAULT 1').run();
  }
}

// Settings → Telescopes → a custom rig's mount, for the planner's meridian flip. Null mount reads as the kind's
// default (an ASIAIR drives an equatorial mount, another rig is not assumed to); null pause reads as 10 minutes.
{
  const rigCols = db.prepare<[], { name: string }>('PRAGMA table_info(telescopeRigSettings)').all();
  if (!rigCols.some(c => c.name === 'mount')) {
    db.prepare("ALTER TABLE telescopeRigSettings ADD COLUMN mount TEXT CHECK (mount IN ('equatorial', 'altaz'))").run();
  }
  if (!rigCols.some(c => c.name === 'flipPauseMinutes')) {
    db.prepare('ALTER TABLE telescopeRigSettings ADD COLUMN flipPauseMinutes INTEGER').run();
  }
}

// Settings → Planner → "Suggest comets and asteroids". Off by default: it asks a third-party service
// (JPL Horizons) for their positions from the site.
{
  const cometCols = db.prepare<[], { name: string }>('PRAGMA table_info(appSettings)').all();
  if (!cometCols.some(c => c.name === 'cometEphemerides')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN cometEphemerides INTEGER NOT NULL DEFAULT 0').run();
  }
  // Hours known only from stacked files count toward "finished" (Settings, Best targets). Off: only sub-frames count.
  if (!cometCols.some(c => c.name === 'countStackedHours')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN countStackedHours INTEGER NOT NULL DEFAULT 0').run();
  }
  // Good hours on each object's best night of the year at one place (server/lib/best/yearBest.ts), worked out in the background.
  db.exec(`CREATE TABLE IF NOT EXISTS bestYear (
    siteKey    TEXT NOT NULL,
    narrowband INTEGER NOT NULL,
    good       TEXT NOT NULL,
    computedAt TEXT NOT NULL,
    PRIMARY KEY (siteKey, narrowband)
  )`);
}

// Settings → Library → "Signal-to-noise goal". The stacked signal-to-noise of an object's brighter part that counts
// as a clean result, for the hours left per filter (server/lib/library/signalToNoise.ts).
{
  const snrCols = db.prepare<[], { name: string }>('PRAGMA table_info(appSettings)').all();
  if (!snrCols.some(c => c.name === 'snrGoal')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN snrGoal INTEGER NOT NULL DEFAULT 100').run();
  }
}

// Settings → Library → "Mark new objects". An object whose first night is less than this many days old shows a
// New badge in the library; 0 turns the badge off.
{
  const newCols = db.prepare<[], { name: string }>('PRAGMA table_info(appSettings)').all();
  if (!newCols.some(c => c.name === 'libraryNewDays')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN libraryNewDays INTEGER NOT NULL DEFAULT 7').run();
  }
}

// Settings → Library → "Analyze frames after import". Off by default: measuring reads every FITS frame, so it is
// opt-in. Opening a night's frame list still measures that night on demand.
{
  const measureCols = db.prepare<[], { name: string }>('PRAGMA table_info(appSettings)').all();
  if (!measureCols.some(c => c.name === 'autoMeasureFrames')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN autoMeasureFrames INTEGER NOT NULL DEFAULT 0').run();
  }
}

// Settings → Maintenance → "Analyze unmeasured frames overnight". Off by default: it reads every
// remaining FITS frame on the server overnight. The nightly pass then measures whatever is still
// unmeasured across the whole managed library, not only the newest 300 frames the import tick sees.
{
  const nightlyCols = db.prepare<[], { name: string }>('PRAGMA table_info(appSettings)').all();
  if (!nightlyCols.some(c => c.name === 'nightlyFrameAnalysis')) {
    db.prepare('ALTER TABLE appSettings ADD COLUMN nightlyFrameAnalysis INTEGER NOT NULL DEFAULT 0').run();
  }
}

// FITS header keywords the stacking export plan reads, saved so a network library is read once (fitsHeaderCache.ts).
db.exec(`
  CREATE TABLE IF NOT EXISTS fitsHeaderCache (
    path     TEXT PRIMARY KEY,
    bytes    INTEGER NOT NULL,
    mtimeMs  INTEGER NOT NULL,
    version  INTEGER NOT NULL,
    keywords TEXT NOT NULL
  )
`);

// Core Web Vitals reported by the browser, one row per metric per page view (clientMetrics.ts).
// No identifier, no user agent, no query string: the route path and the number.
db.exec(`
  CREATE TABLE IF NOT EXISTS clientMetrics (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    receivedAt TEXT NOT NULL,
    path       TEXT NOT NULL,
    name       TEXT NOT NULL,
    value      REAL NOT NULL,
    rating     TEXT NOT NULL
  )
`);
db.exec('CREATE INDEX IF NOT EXISTS idx_clientMetrics_name_received ON clientMetrics (name, receivedAt)');

// The local date the nightly batch last finished, so a restart does not repeat it (nightlyState.ts).
{
  const metaCols = db.prepare<[], { name: string }>('PRAGMA table_info(libraryMeta)').all();
  if (!metaCols.some(c => c.name === 'nightlyBatchRanDate')) {
    db.prepare('ALTER TABLE libraryMeta ADD COLUMN nightlyBatchRanDate TEXT').run();
  }
  // Library folders the user told Library health to stop listing: a JSON array of names (unknownFolders.ts).
  if (!metaCols.some(c => c.name === 'ignoredFolders')) {
    db.prepare('ALTER TABLE libraryMeta ADD COLUMN ignoredFolders TEXT').run();
  }
}

// Settings → General → "Time zone". The zone every scheduler runs in (disk archive,
// nightly maintenance); see scheduleTimeZone.ts. Before it, the
// schedulers read the default site's saved zone, empty for a site made from typed-in
// coordinates, so a Docker server ran every schedule in UTC. An existing install
// starts from that zone when it had one, else the one its coordinates give, else TZ.
{
  const zoneCols = db.prepare<[], { name: string }>('PRAGMA table_info(appSettings)').all();
  if (!zoneCols.some(c => c.name === 'scheduleTimeZone')) {
    db.prepare("ALTER TABLE appSettings ADD COLUMN scheduleTimeZone TEXT NOT NULL DEFAULT ''").run();
    const row = db.prepare<[], { timezone: string | null; latitude: number | null; longitude: number | null }>(
      'SELECT timezone, latitude, longitude FROM appSettings WHERE id = 1',
    ).get();
    if (row) {
      const initial = initialScheduleTimeZone({
        siteTimeZone: row.timezone,
        latitude: row.latitude,
        longitude: row.longitude,
        envTimeZone: process.env.TZ,
      });
      if (initial !== '') db.prepare('UPDATE appSettings SET scheduleTimeZone = ? WHERE id = 1').run(initial);
    }
  }
}

// ─── Sub-frame role correction ──────────────────────────────────────────────
// A sub-frame is a raw exposure and is always FITS. Rows recorded before
// parseFilename enforced that could hold a device's per-frame preview under
// role 'sub' — Dwarf writes `Thumbnail/<same stem>.jpg` beside every RAW_TELE
// frame, and the filename alone cannot tell the two apart. Those previews were
// counted as sub-frames everywhere: the session tray, the tab badge, the
// integration stats.
//
// No version flag guards this. The WHERE clause is self-limiting: once the
// rows are corrected it matches nothing, so re-running it each boot costs one
// indexed scan and cannot double-apply.
{
  db.prepare(`
    UPDATE libraryFiles
       SET role = 'thumbnail'
     WHERE role = 'sub'
       AND lower(fileName) NOT LIKE '%.fit'
       AND lower(fileName) NOT LIKE '%.fits'
       AND lower(fileName) NOT LIKE '%.fts'
  `).run();
}

// ─── Device identity + transport unification ────────────────────────────────
// telescopeProfiles.deviceId: UUID generated on first connection, stored in
// the device's `.nebulis.dat` file. Lets us recognize the same physical
// telescope reached via different transports (SMB + USB) and merge them.
// sessionImportLog.deviceId: stamped on import so a future dedup pass could key
// on the physical device rather than the transport. No index — nothing queries
// this table by device yet (the one-time cleanup migration below drops the
// index this used to carry).
{
  const tpCols2 = db.prepare<[], { name: string }>('PRAGMA table_info(telescopeProfiles)').all();
  if (!tpCols2.some(c => c.name === 'deviceId')) {
    db.prepare('ALTER TABLE telescopeProfiles ADD COLUMN deviceId TEXT').run();
  }
  // Unique only when non-null. NULL profiles (never connected yet) don't collide.
  db.prepare(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_telescopeProfiles_deviceId
       ON telescopeProfiles(deviceId) WHERE deviceId IS NOT NULL`,
  ).run();

  const silCols = db.prepare<[], { name: string }>('PRAGMA table_info(sessionImportLog)').all();
  if (!silCols.some(c => c.name === 'deviceId')) {
    db.prepare('ALTER TABLE sessionImportLog ADD COLUMN deviceId TEXT').run();
  }
}

// ─── Extra lines per alert destination ──────────────────────────────────────
// alertChannels.details / alertDevices.details: JSON switches for the optional lines of the clear-night alert (dew risk, tonight's plan),
// chosen separately for each channel and each phone. '{}' means none, which is how every existing destination keeps reading as it did.
for (const table of ['alertChannels', 'alertDevices']) {
  const cols = db.prepare<[], { name: string }>(`PRAGMA table_info(${table})`).all();
  if (!cols.some(c => c.name === 'details')) {
    db.prepare(`ALTER TABLE ${table} ADD COLUMN details TEXT NOT NULL DEFAULT '{}'`).run();
  }
}

// ─── Phone platform ─────────────────────────────────────────────────────────
// alertDevices.platform: 'ios' (APNs, the existing rows) or 'android' (FCM). Existing phones keep reading as iPhones.
{
  const cols = db.prepare<[], { name: string }>('PRAGMA table_info(alertDevices)').all();
  if (!cols.some(c => c.name === 'platform')) {
    db.prepare("ALTER TABLE alertDevices ADD COLUMN platform TEXT NOT NULL DEFAULT 'ios'").run();
  }
}

// ─── Custom optics for the Framing & Mosaic FOV preview ─────────────────────
// telescopeProfiles.activeOpticalConfigId: which row in telescopeOpticalConfigs
// (see CREATE TABLE above) is "currently mounted" on this telescope, for kinds
// with no known fixed field of view (`other`, `asiair`). Unlike
// pinnedTransportId (an override of an automatic reachability heuristic),
// there is no way to auto-detect which optical train is physically attached —
// this is purely a user choice. NULL means "use whichever config was added
// first" (rowToProfile's default) or, with zero configs, a generic fallback.
// See src/lib/telescopeFov.ts's `resolveFov` on the client.
{
  const tpOpticsCols = db.prepare<[], { name: string }>('PRAGMA table_info(telescopeProfiles)').all();
  if (!tpOpticsCols.some(c => c.name === 'activeOpticalConfigId')) {
    db.prepare('ALTER TABLE telescopeProfiles ADD COLUMN activeOpticalConfigId TEXT').run();
  }
}

// ─── Backfill per-telescope import file-type toggles from global appSettings ─
// Existing profiles inherit whatever the user had set as their global file-type
// preferences so the auto-import scheduler keeps importing the same files.
// New profiles fall back to the CREATE TABLE defaults (JPG+thumbnails on,
// everything else off). Idempotent: gated by a one-shot column on libraryMeta
// so reboots don't clobber later per-profile edits.
{
  const lmCols = db.prepare<[], { name: string }>('PRAGMA table_info(libraryMeta)').all();
  if (!lmCols.some(c => c.name === 'perTelescopeImportBackfilled')) {
    db.prepare('ALTER TABLE libraryMeta ADD COLUMN perTelescopeImportBackfilled INTEGER NOT NULL DEFAULT 0').run();
    const settings = db
      .prepare<[], {
        importJpg: number;
        importFits: number;
        importThumbnails: number;
        importSubFrames: number;
        importVideos: number;
      }>(
        'SELECT importJpg, importFits, importThumbnails, importSubFrames, importVideos FROM appSettings WHERE id = 1',
      )
      .get();
    if (settings) {
      db.prepare(
        `UPDATE telescopeProfiles SET
           importJpg = ?, importFits = ?, importThumbnails = ?,
           importSubFrames = ?, importVideos = ?`,
      ).run(
        settings.importJpg, settings.importFits, settings.importThumbnails,
        settings.importSubFrames, settings.importVideos,
      );
    }
    db.prepare('UPDATE libraryMeta SET perTelescopeImportBackfilled = 1 WHERE id = 1').run();
  }
}

// ─── Invalidate false-negative FITS coordinate caches ───────────────────────
// The map's resolver used to list an object folder with a flat readdir, so a
// nested object's files (one level down, inside a session folder) were never
// found and the session cached as "resolved, no coordinates" — pinning it to
// the default site even though its headers carried a real SITELAT/SITELONG.
// Clear those entries so they re-resolve against the fixed walk. Only rows with
// no cached coordinates are touched; a session that did resolve keeps its value.
// One-shot, gated by a column, so genuinely coordless sessions are not re-read
// from disk on every boot.
{
  const lmCols = db.prepare<[], { name: string }>('PRAGMA table_info(libraryMeta)').all();
  if (!lmCols.some(c => c.name === 'nestedFitsCoordsRechecked')) {
    db.prepare('ALTER TABLE libraryMeta ADD COLUMN nestedFitsCoordsRechecked INTEGER NOT NULL DEFAULT 0').run();
    const cleared = db
      .prepare('UPDATE librarySessions SET coordsResolved = 0 WHERE coordsResolved = 1 AND lat IS NULL')
      .run();
    if (cleared.changes > 0) {
      console.log(`[library] Cleared ${cleared.changes} stale FITS-coordinate cache entr(ies) for re-resolution`);
    }
    db.prepare('UPDATE libraryMeta SET nestedFitsCoordsRechecked = 1 WHERE id = 1').run();
  }
}

// ─── Re-read DWARF sessions for EXIF GPS (stacked.jpg) ───────────────────────
// A DWARF writes no observer position into its FITS, but from firmware 1.5.x it
// geotags the `stacked.jpg` of every DWARF_RAW_ session folder. The resolver
// used to look only at managed FITS, so every DWARF session (copied in or
// linked) cached as "resolved, no coordinates". Clear exactly those entries so
// the boot sweep gives them one fresh look. DWARF only, and never a session
// that already has coordinates. One-shot, like the recheck above.
{
  const lmCols = db.prepare<[], { name: string }>('PRAGMA table_info(libraryMeta)').all();
  if (!lmCols.some(c => c.name === 'dwarfExifCoordsRechecked')) {
    db.prepare('ALTER TABLE libraryMeta ADD COLUMN dwarfExifCoordsRechecked INTEGER NOT NULL DEFAULT 0').run();
    const cleared = db
      .prepare(
        `UPDATE librarySessions SET coordsResolved = 0
          WHERE coordsResolved = 1 AND lat IS NULL
            AND objectId IN (SELECT DISTINCT objectId FROM libraryFiles
                              WHERE fileName = 'stacked.jpg' COLLATE NOCASE
                                AND (relPath LIKE '%DWARF!_RAW!_%' ESCAPE '!' OR relPath LIKE '%DWARF3!_RAW!_%' ESCAPE '!'))`,
      )
      .run();
    if (cleared.changes > 0) {
      console.log(`[library] Cleared ${cleared.changes} DWARF session coordinate cache entr(ies) for GPS re-resolution`);
    }
    db.prepare('UPDATE libraryMeta SET dwarfExifCoordsRechecked = 1 WHERE id = 1').run();
  }
}

// ─── Once more, for linked DWARF folders scanned with JPG import off ─────────
// Their `stacked.jpg` is not indexed, so the recheck above skipped them and
// their nights stayed cached as "no coordinates". The resolver now reads the file
// from the session folder itself. Linked DWARF sessions only. One-shot.
{
  const lmCols = db.prepare<[], { name: string }>('PRAGMA table_info(libraryMeta)').all();
  if (!lmCols.some(c => c.name === 'linkedDwarfCoordsRechecked')) {
    db.prepare('ALTER TABLE libraryMeta ADD COLUMN linkedDwarfCoordsRechecked INTEGER NOT NULL DEFAULT 0').run();
    const cleared = db
      .prepare(
        `UPDATE librarySessions SET coordsResolved = 0
          WHERE coordsResolved = 1 AND lat IS NULL
            AND objectId IN (SELECT DISTINCT objectId FROM libraryFiles
                              WHERE sourceId IS NOT NULL
                                AND (relPath LIKE '%DWARF!_RAW!_%' ESCAPE '!' OR relPath LIKE '%DWARF3!_RAW!_%' ESCAPE '!'))`,
      )
      .run();
    if (cleared.changes > 0) {
      console.log(`[library] Cleared ${cleared.changes} linked DWARF session coordinate cache entr(ies) for GPS re-resolution`);
    }
    db.prepare('UPDATE libraryMeta SET linkedDwarfCoordsRechecked = 1 WHERE id = 1').run();
  }
}

// ─── DWARF 3 filter renamed "Duo-Band" → "HO" ────────────────────────────────
// Newer DWARF 3 firmware names its Hα + OIII filter "HO" where older firmware
// wrote "Duo-Band"; frames from a DWARF are now read under the current name
// (see dwarfFilters.ts). What was saved under the old name moves over once:
// - the header cache forgets "Duo-Band" entries, so they are read again, and
//   the re-read decides (a ZWO "Duo-Band" filter keeps its name);
// - DWARF sidecar rows (shotsInfo.json; not a user's meta.json) take "HO";
// - an integration goal on "Duo-Band" for an object holding DWARF sessions
//   moves to "HO", unless that object already has an "HO" goal.
{
  const lmCols = db.prepare<[], { name: string }>('PRAGMA table_info(libraryMeta)').all();
  if (!lmCols.some(c => c.name === 'dwarfHoFilterRenamed')) {
    db.prepare('ALTER TABLE libraryMeta ADD COLUMN dwarfHoFilterRenamed INTEGER NOT NULL DEFAULT 0').run();
    const old = "('duo-band', 'duo-band filter')";
    const dwarfObjects = `SELECT DISTINCT objectId FROM libraryFiles
                           WHERE relPath LIKE '%DWARF!_RAW!_%' ESCAPE '!' OR relPath LIKE '%DWARF3!_RAW!_%' ESCAPE '!'`;
    db.transaction(() => {
      db.prepare(`DELETE FROM subFrameHeaderCache WHERE lower(trim(rawFilter)) IN ${old}`).run();
      db.prepare(
        `UPDATE captureInfo SET filter = 'HO'
          WHERE lower(trim(filter)) IN ${old}
            AND (sourceRelPath IS NULL OR lower(sourceRelPath) NOT LIKE '%meta.json')`,
      ).run();
      db.prepare(
        `UPDATE OR IGNORE objectIntegrationGoals SET filter = 'HO'
          WHERE lower(trim(filter)) IN ${old} AND objectId IN (${dwarfObjects})`,
      ).run();
      db.prepare('UPDATE libraryMeta SET dwarfHoFilterRenamed = 1 WHERE id = 1').run();
    })();
  }
}

// ─── Backfill telescopeTransports from legacy single-transport columns ──────
// Each existing telescopeProfile gets one transport row mirroring its current
// connectionType / hostname / shareName / username / password / localPath.
// Idempotent: profiles that already have a transport row are skipped.
// Passwords are encrypted via secretBox before insertion so rowToTransport can
// decrypt them. The raw SQL copy that preceded this code skipped encryption,
// which caused decrypt() to throw and fall back to '' on existing databases.
{
  const profilesWithoutTransport = db
    .prepare<[], { id: string; connectionType: string; hostname: string; shareName: string; username: string; password: string; localPath: string; createdAt: string }>(
      `SELECT id, connectionType, hostname, shareName, username, password, localPath, createdAt
         FROM telescopeProfiles
        WHERE NOT EXISTS (
          SELECT 1 FROM telescopeTransports t WHERE t.profileId = telescopeProfiles.id
        )`,
    )
    .all();

  const insertTransport = db.prepare(
    `INSERT INTO telescopeTransports
       (id, profileId, kind, priority, hostname, shareName, username, password,
        localPath, createdAt)
     VALUES (lower(hex(randomblob(16))), ?, ?, 100, ?, ?, ?, ?, ?, ?)`,
  );

  for (const row of profilesWithoutTransport) {
    // Encrypt only if not already an encrypted blob (3-part secretBox format).
    // Profiles written before encryption was introduced store plaintext here.
    const encryptedPw = looksSealed(row.password)
      ? row.password
      : row.password ? encryptSecret(row.password) : '';

    insertTransport.run(
      row.id, row.connectionType, row.hostname, row.shareName,
      row.username, encryptedPw, row.localPath, row.createdAt,
    );
  }
}

// ─── Re-encrypt any plaintext passwords already in telescopeTransports ──────
// Profiles that ran the old raw-SQL backfill have plaintext passwords in the
// transport table. Detect them (not matching the 3-part secretBox format) and
// re-encrypt in place so rowToTransport can decrypt them correctly.
{
  const rows = db
    .prepare<[], { id: string; password: string }>(
      `SELECT id, password FROM telescopeTransports WHERE password != ''`,
    )
    .all();

  const update = db.prepare(`UPDATE telescopeTransports SET password = ? WHERE id = ?`);

  for (const row of rows) {
    if (!looksSealed(row.password)) {
      // Plaintext — encrypt it now.
      update.run(encryptSecret(row.password), row.id);
    }
  }
}

// ─── Re-encrypt any plaintext passwords in telescopeProfiles ────────────────
// Profiles created before per-profile encryption was added have raw plaintext
// in the password column. Encrypt them so future reads round-trip correctly.
{
  const rows = db
    .prepare<[], { id: string; password: string }>(
      `SELECT id, password FROM telescopeProfiles WHERE password != ''`,
    )
    .all();

  const update = db.prepare(`UPDATE telescopeProfiles SET password = ? WHERE id = ?`);

  for (const row of rows) {
    if (!looksSealed(row.password)) {
      update.run(encryptSecret(row.password), row.id);
    }
  }
}

// ─── Re-encrypt a plaintext admin API key in appSettings ────────────────────
// The key was stored raw until sealing was added for it. Same detection as
// the transport/profile password migrations above: not the 3-part secretBox
// format means it's plaintext (or empty), so seal it in place. Also catches
// the one-time JSON-blob migration above, which still writes this column raw.
{
  const row = db.prepare<[], { apiKey: string }>('SELECT apiKey FROM appSettings WHERE id = 1').get();
  if (row?.apiKey && !looksSealed(row.apiKey)) {
    db.prepare('UPDATE appSettings SET apiKey = ? WHERE id = 1').run(encryptSecret(row.apiKey));
  }
}

// ─── One-shot backfill for multi-telescope columns ──────────────────────────
// Runs once when the schema is upgraded. Stamps existing sessions / objects
// with the active telescope's id, infers `kind` from `model`, picks a default
// color per kind. Idempotent — only writes to NULL/default cells.
{
  // Backfill `kind` from `model` for any row still at the default 'other'
  // where the model identifies a known device.
  const profileRows = db
    .prepare<[], { id: string; model: string; kind: string; color: string }>(
      'SELECT id, model, kind, color FROM telescopeProfiles',
    )
    .all();
  const updateProfileMeta = db.prepare(
    'UPDATE telescopeProfiles SET kind = ?, color = ? WHERE id = ?',
  );
  for (const row of profileRows) {
    const inferredKind = kindFromModel(row.model);
    const wantsKind = row.kind === 'other' && inferredKind !== 'other' ? inferredKind : row.kind;
    // Only overwrite the default violet if we actually inferred a kind.
    // `wantsKind` may come straight from the DB's TEXT column, so it is
    // narrowed with isTelescopeKind rather than asserted: a row written by a
    // newer build with a kind this version doesn't know used to index
    // COLOR_BY_KIND with it anyway and write the resulting `undefined` into
    // the color column.
    const wantsColor = row.color === '#8b5cf6' && wantsKind !== 'other' && isTelescopeKind(wantsKind)
      ? COLOR_BY_KIND[wantsKind]
      : row.color;
    if (wantsKind !== row.kind || wantsColor !== row.color) {
      updateProfileMeta.run(wantsKind, wantsColor, row.id);
    }
  }

  // Stamp librarySessions.telescopeId for any session that's still NULL.
  //
  // ONE-SHOT, gated by a libraryMeta column. This block used to run on every
  // boot and, whenever no profile was marked active, fell back to the
  // oldest-created profile — so a session row that was briefly NULL (a
  // reconcile re-bucket, a merge/split, a note-only entry) got permanently
  // claimed by whatever happened to be profile #1 on the next restart, and
  // addSessionStamped's COALESCE then made that stick forever. That is how a
  // SeeStar-only object ended up with Dwarf-attributed nights.
  //
  // Now: only the initial schema upgrade stamps, only from a genuinely active
  // profile, and never by guessing. A session whose files carry no id stays
  // NULL — the read path derives attribution from the per-file table instead
  // (see dominantTelescopeByDate).
  const lmCols = db.prepare<[], { name: string }>('PRAGMA table_info(libraryMeta)').all();
  if (!lmCols.some(c => c.name === 'sessionTelescopeBackfilled')) {
    // One transaction, so the marker column never exists without the backfill having been applied.
    db.transaction(() => {
      db.prepare('ALTER TABLE libraryMeta ADD COLUMN sessionTelescopeBackfilled INTEGER NOT NULL DEFAULT 0').run();
      const activeRow = db
        .prepare<[], { id: string }>('SELECT id FROM telescopeProfiles WHERE isActive = 1 LIMIT 1')
        .get();
      const stampId = activeRow?.id ?? null;
      if (stampId) {
        const stamped = db
          .prepare('UPDATE librarySessions SET telescopeId = ? WHERE telescopeId IS NULL')
          .run(stampId);
        if (stamped.changes > 0) {
          console.log(`[telescopes] Backfilled telescopeId on ${stamped.changes} session(s) → ${stampId}`);
        }

        // Compute primaryTelescopeId per object as the telescope with the most
        // sessions for that object. Only writes rows that are still NULL.
        const objectsNeedingPrimary = db
          .prepare<[], { objectId: string }>(
            'SELECT objectId FROM libraryObjects WHERE primaryTelescopeId IS NULL',
          )
          .all();
        if (objectsNeedingPrimary.length > 0) {
          const pickPrimary = db.prepare<[string], { telescopeId: string | null; n: number }>(
            `SELECT telescopeId, COUNT(*) as n FROM librarySessions
               WHERE objectId = ? AND telescopeId IS NOT NULL
               GROUP BY telescopeId ORDER BY n DESC LIMIT 1`,
          );
          const setPrimary = db.prepare(
            'UPDATE libraryObjects SET primaryTelescopeId = ? WHERE objectId = ?',
          );
          const tx = db.transaction(() => {
            for (const { objectId } of objectsNeedingPrimary) {
              const top = pickPrimary.get(objectId);
              if (top?.telescopeId) setPrimary.run(top.telescopeId, objectId);
              else setPrimary.run(stampId, objectId); // no sessions yet → fall back to active
            }
          });
          tx();
          console.log(`[telescopes] Computed primaryTelescopeId for ${objectsNeedingPrimary.length} object(s)`);
        }
      }
      db.prepare('UPDATE libraryMeta SET sessionTelescopeBackfilled = 1 WHERE id = 1').run();
    })();
  }
}

// ─── Fix session attribution: reassign backfill-stamped sessions ────────────
// If exactly one telescope profile has entries in sessionImportLog it means
// every real import came from that scope. Any sessions attributed to a
// different profile (e.g. the wrong "active" profile during the Phase-1
// backfill) are corrected here.  When multiple profiles have import log
// entries the migration is skipped — those attributions are legitimately split.
//
// ONE-SHOT via a libraryMeta flag, like every other data migration in this
// file. This block used to run on every boot: it is a bulk reattribution of
// telescopeId across the whole library, and `sessionImportLog` is a growing
// audit table with no retention. Pruning that table (or a profile simply
// aging out of it) could drop the distinct-telescope count to 1 at any later
// point, at which case the next restart would silently rewrite the entire
// library's attribution to one scope. The flag pins the migration to the one
// upgrade where it is meant to run.
{
  const lmCols = db.prepare<[], { name: string }>('PRAGMA table_info(libraryMeta)').all();
  if (!lmCols.some(c => c.name === 'importLogAttributionFixed')) {
    db.prepare('ALTER TABLE libraryMeta ADD COLUMN importLogAttributionFixed INTEGER NOT NULL DEFAULT 0').run();

    const importerCount = db
      .prepare<[], { n: number }>('SELECT COUNT(DISTINCT telescopeId) as n FROM sessionImportLog')
      .get();
    if (importerCount && importerCount.n === 1) {
      const topImporter = db
        .prepare<[], { telescopeId: string }>('SELECT telescopeId FROM sessionImportLog LIMIT 1')
        .get();
      if (topImporter) {
        const sessionsFixed = db
          .prepare('UPDATE librarySessions SET telescopeId = ? WHERE telescopeId IS NOT NULL AND telescopeId != ?')
          .run(topImporter.telescopeId, topImporter.telescopeId);
        const objectsFixed = db
          .prepare('UPDATE libraryObjects SET primaryTelescopeId = ? WHERE primaryTelescopeId IS NOT NULL AND primaryTelescopeId != ?')
          .run(topImporter.telescopeId, topImporter.telescopeId);
        if (sessionsFixed.changes > 0) {
          console.log(`[telescopes] Reattributed ${sessionsFixed.changes} session(s) and ${objectsFixed.changes} object(s) → ${topImporter.telescopeId}`);
        }
      }
    }

    db.prepare('UPDATE libraryMeta SET importLogAttributionFixed = 1 WHERE id = 1').run();
  }
}

// ─── One-time sessionImportLog cleanup ──────────────────────────────────────
// This table recorded one row per object per import run *including no-op scans*
// ("skipped / no new files"), which the auto-import scheduler generates on
// every tick. Nothing reads it except the (now one-shot) attribution migration
// above and the trash/rekey helpers. Left unbounded it reached hundreds of
// thousands of rows carried on two large redundant indexes, dwarfing the rest
// of the database and slowing every pre-upgrade VACUUM INTO backup.
//
// Conservative on purpose: this deletes ONLY the no-op-scan rows (`skipped`).
// Every real `imported` / `failed` row is kept — those are the useful history
// and they are few. The nightly job (pruneImportLog) enforces the long-term
// window going forward.
//
// Runs AFTER the attribution block above (top-to-bottom migration order) so it
// can never feed that block a distinct-telescope count of 1: `skipped` rows are
// spread across the same telescopes as the `imported` ones, so removing them
// does not change which telescopes appear in the table.
{
  const lmCols = db.prepare<[], { name: string }>('PRAGMA table_info(libraryMeta)').all();
  if (!lmCols.some(c => c.name === 'importLogTrimmed')) {
    // One transaction, so the marker column never exists without the trim having been applied. VACUUM cannot run
    // inside one, so it follows below.
    let removed = 0;
    db.transaction(() => {
      db.prepare('ALTER TABLE libraryMeta ADD COLUMN importLogTrimmed INTEGER NOT NULL DEFAULT 0').run();

      // Both indexes lead with remotePath and served a dedup query that no longer
      // exists (dedup runs off libraryFiles + manifests) — pure write amplification.
      db.exec('DROP INDEX IF EXISTS idx_sessionImportLog_telescope_path');
      db.exec('DROP INDEX IF EXISTS idx_sessionImportLog_device_path');

      removed = db
        .prepare(`DELETE FROM sessionImportLog WHERE outcome = 'skipped'`)
        .run().changes;

      db.prepare('UPDATE libraryMeta SET importLogTrimmed = 1 WHERE id = 1').run();
    })();

    // Only compact the file when the delete actually freed a meaningful amount
    // (the bloated installs this exists for shed 100k+ rows). A handful of rows
    // isn't worth a full-file rewrite before the port opens.
    if (removed > 1000) {
      console.log(`[db] Removed ${removed} no-op sessionImportLog row(s); compacting database`);
      // VACUUM can't run inside a transaction; db.ts init is not wrapped in one.
      try { db.exec('VACUUM'); } catch (err) {
        console.warn('[db] VACUUM after sessionImportLog trim failed (non-fatal):', err instanceof Error ? err.message : err);
      }
    } else if (removed > 0) {
      console.log(`[db] Removed ${removed} no-op sessionImportLog row(s)`);
    }
  }
}

// ─── Favorites: add userId for per-user isolation ───────────────────────────
// SQLite can't ALTER a PRIMARY KEY, so rebuild both tables if the userId
// column is absent. Existing rows (open-access installs) are preserved under
// userId = '' — the sentinel for anonymous/open-access sessions.
{
  const favColsStmt = db.prepare<[], { name: string }>('PRAGMA table_info(favorites)');
  if (!favColsStmt.all().some(c => c.name === 'userId')) {
    db.prepare(`CREATE TABLE favorites_new (
      objectId TEXT NOT NULL,
      userId   TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (objectId, userId)
    )`).run();
    db.prepare(`INSERT OR IGNORE INTO favorites_new (objectId, userId)
      SELECT objectId, '' FROM favorites`).run();
    db.prepare('DROP TABLE favorites').run();
    db.prepare('ALTER TABLE favorites_new RENAME TO favorites').run();
  }
}
{
  const imgFavColsStmt = db.prepare<[], { name: string }>('PRAGMA table_info(imageFavorites)');
  if (!imgFavColsStmt.all().some(c => c.name === 'userId')) {
    db.prepare(`CREATE TABLE imageFavorites_new (
      imagePath TEXT NOT NULL,
      userId    TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (imagePath, userId)
    )`).run();
    db.prepare(`INSERT OR IGNORE INTO imageFavorites_new (imagePath, userId)
      SELECT imagePath, '' FROM imageFavorites`).run();
    db.prepare('DROP TABLE imageFavorites').run();
    db.prepare('ALTER TABLE imageFavorites_new RENAME TO imageFavorites').run();
  }
}

// Audit 4 (indexes): `getAllFavorites` filters by userId; the table's primary
// key is (objectId, userId) which doesn't help. Same shape for
// `getAllImageFavorites`. Both queries fire on every /library/objects load.
// Created here, after the rebuilds above, because a database that predates the
// userId column has no such column to index until the rebuild has run.
db.prepare('CREATE INDEX IF NOT EXISTS idx_favorites_user ON favorites(userId)').run();
db.prepare('CREATE INDEX IF NOT EXISTS idx_imageFavorites_user ON imageFavorites(userId)').run();

// ─── Migrate JSON blob → columnar appSettings (runs once) ──────────────────
{
  // Typed prepared statements — SQL trust boundary enforced by settings/appSettings schema.
  const getLegacySettingsStmt = db.prepare<[], { data: string }>('SELECT data FROM settings WHERE id = 1');
  const getCurrentCatalogSourceStmt = db.prepare<[], { catalogSource: string }>(
    'SELECT catalogSource FROM appSettings WHERE id = 1',
  );
  const row = getLegacySettingsStmt.get();
  if (row && row.data !== '{}') {
    try {
      // Constructor coercions narrow `unknown` field-by-field — never trust a
      // JSON blob's claimed type by assertion alone.
      const parsed: unknown = JSON.parse(row.data);
      // `isRecord` is a real runtime guard, so `data` is narrowed by the
      // compiler rather than asserted. Field types are then narrowed one at a
      // time via the coercion helpers below before any DB write.
      if (!isRecord(parsed)) {
        throw new Error('non-object'); // caught below — defaults remain
      }
      const data = parsed;
      // Only migrate if appSettings is still at defaults (hasn't been migrated yet)
      const current = getCurrentCatalogSourceStmt.get();
      if (current && current.catalogSource === 'builtin' && !data._migrated) {
        const boolToInt = (v: unknown, def: number) => v === true ? 1 : v === false ? 0 : def;
        const str = (v: unknown, def: string) => typeof v === 'string' ? v : def;
        const num = (v: unknown, def: number) => typeof v === 'number' ? v : def;
        const numOrNull = (v: unknown) => typeof v === 'number' ? v : null;
        db.prepare(`UPDATE appSettings SET
          catalogSource = ?, customCatalogUrl = ?, apiKey = ?,
          latitude = ?, longitude = ?, timezone = ?,
          minAlt = ?, horizonProfile = ?,
          syncEnabled = ?, syncJpg = ?, syncFits = ?, syncThumbnails = ?,
          syncSubFrames = ?, syncVideos = ?,
          autoImportInterval = ?,
          importJpg = ?, importFits = ?, importThumbnails = ?,
          importSubFrames = ?, importVideos = ?
          WHERE id = 1`).run(
          str(data.catalogSource, 'builtin'),
          str(data.customCatalogUrl, ''),
          str(data.apiKey, ''),
          numOrNull(data.latitude),
          numOrNull(data.longitude),
          str(data.timezone, ''),
          num(data.minAlt, 20),
          JSON.stringify(data.horizonProfile || []),
          boolToInt(data.syncEnabled, 1), boolToInt(data.syncJpg, 1),
          boolToInt(data.syncFits, 1), boolToInt(data.syncThumbnails, 1),
          boolToInt(data.syncSubFrames, 0), boolToInt(data.syncVideos, 0),
          num(data.autoImportInterval, 60),
          boolToInt(data.importJpg, 1), boolToInt(data.importFits, 0),
          boolToInt(data.importThumbnails, 1), boolToInt(data.importSubFrames, 0),
          boolToInt(data.importVideos, 0),
        );
        // Mark the blob as migrated so we don't re-run
        data._migrated = true;
        db.prepare('UPDATE settings SET data = ? WHERE id = 1').run(JSON.stringify(data));
        console.log('Migrated settings JSON blob → appSettings table');
      }
    } catch {
      // JSON parse failed — blob is empty or corrupt, defaults are fine
    }
  }
}

// ─── catalogCache: add distanceLy for pack-sourced distance data ─────────────
{
  const cols = db.prepare<[], { name: string }>('PRAGMA table_info(catalogCache)').all();
  if (!cols.some(c => c.name === 'distanceLy')) {
    db.prepare('ALTER TABLE catalogCache ADD COLUMN distanceLy REAL').run();
  }
}

// ─── connectedDevices: which app and version a paired device runs ───────────
{
  const cols = db.prepare<[], { name: string }>('PRAGMA table_info(connectedDevices)').all();
  if (!cols.some(c => c.name === 'clientPlatform')) {
    db.prepare('ALTER TABLE connectedDevices ADD COLUMN clientPlatform TEXT').run();
  }
  if (!cols.some(c => c.name === 'clientVersion')) {
    db.prepare('ALTER TABLE connectedDevices ADD COLUMN clientVersion TEXT').run();
  }
}

// ─── plannedSessions: add framingSetup for a per-session saved mosaic ───────
{
  const cols = db.prepare<[], { name: string }>('PRAGMA table_info(plannedSessions)').all();
  if (!cols.some(c => c.name === 'framingSetup')) {
    db.prepare('ALTER TABLE plannedSessions ADD COLUMN framingSetup TEXT').run();
  }
}

// ─── plannedSessions: filterBand ('broadband' | 'narrowband' | NULL) ────────
// What the block will be shot through, so its Moon check uses the right
// tolerance (server/lib/moonProximity.ts). NULL = not set, checked as
// broadband like before.
{
  const cols = db.prepare<[], { name: string }>('PRAGMA table_info(plannedSessions)').all();
  if (!cols.some(c => c.name === 'filterBand')) {
    db.prepare('ALTER TABLE plannedSessions ADD COLUMN filterBand TEXT').run();
  }
  // The filter itself ("D2", "Ha"), when one was picked for the block.
  if (!cols.some(c => c.name === 'filter')) {
    db.prepare('ALTER TABLE plannedSessions ADD COLUMN filter TEXT').run();
  }
}

// ─── plannedSessions: user's "skipped" mark for plan vs actual ──────────────
// Everything else about a block's outcome is computed on read (planOutcome.ts);
// only the user's own decision that a block was deliberately skipped is stored.
{
  const cols = db.prepare<[], { name: string }>('PRAGMA table_info(plannedSessions)').all();
  if (!cols.some(c => c.name === 'skipped')) {
    db.prepare('ALTER TABLE plannedSessions ADD COLUMN skipped INTEGER NOT NULL DEFAULT 0').run();
  }
}

// ─── frameMetrics: measure very uneven frames again ─────────────────────────
// The blocked-view check needs `roughness`, which results stored before it lack. It only ever matters on a frame whose
// sky varies by a fifth (BLOCKED_GRADIENT in ranking.ts), a handful in a library, so only those are measured again
// instead of every frame. A result measured since has the field, so this finds nothing on the next start.
db.prepare(`
  UPDATE frameMetrics SET version = 0
  WHERE version = 10 AND json_valid(metricsJson)
    AND json_extract(metricsJson, '$.gradient') >= 0.2
    AND json_type(metricsJson, '$.roughness') IS NULL
`).run();

// ─── plannedSessions: capture settings and DWARF schedule export ────────────
// What a telescope needs to shoot the block on its own (server/lib/
// dwarfSchedule/): which profile, sub exposure and gain.
// The dwarf* columns record the on-device shooting schedule the block was last
// sent in and a hash of the task as sent, so an edit since then reads as unsent.
// No foreign key on telescopeId, like librarySessions: deleting a profile must
// never delete a plan.
{
  const cols = db.prepare<[], { name: string }>('PRAGMA table_info(plannedSessions)').all();
  const add = (name: string, type: string) => {
    if (!cols.some(c => c.name === name)) db.prepare(`ALTER TABLE plannedSessions ADD COLUMN ${name} ${type}`).run();
  };
  add('telescopeId', 'TEXT');
  add('exposureSec', 'REAL');
  add('gain', 'INTEGER');
  add('dwarfScheduleId', 'TEXT');
  add('dwarfExportedAt', 'TEXT');
  add('dwarfExportHash', 'TEXT');
}

/**
 * Seed the first observing site from the legacy `appSettings` location columns.
 *
 * Only acts when `observingSites` is empty, which makes it idempotent across
 * reboots and means a user who later deletes down to a single different site
 * never gets their old location resurrected.
 *
 * Every pre-existing session keeps `siteId = NULL` and therefore resolves to
 * this row (see sessionLocation.ts), so upgrading an install
 * changes nothing observable.
 *
 * Exported so tests can drive it directly. It lives here rather than in
 * observingSites.ts because that module imports `db` — putting the seed there
 * would make the cycle db → observingSites → db, and the seed has to run before
 * any module queries the table.
 *
 * @returns true when a row was inserted, false when the table already had one.
 */
export function seedDefaultObservingSite(): boolean {
  const count = db.prepare<[], { c: number }>('SELECT COUNT(*) AS c FROM observingSites').get();
  if ((count?.c ?? 0) > 0) return false;

  const row = db.prepare<[], {
    latitude: number | null; longitude: number | null; locationName: string;
    timezone: string; minAlt: number; horizonProfile: string; visibleSkyMap: string;
  }>(`SELECT latitude, longitude, locationName, timezone, minAlt, horizonProfile, visibleSkyMap
        FROM appSettings WHERE id = 1`).get();
  if (!row) return false;

  db.prepare(
    `INSERT INTO observingSites
       (id, name, latitude, longitude, timezone, minAlt, horizonProfile,
        visibleSkyMap, bortleClass, isDefault, sortOrder, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, 0, ?)`,
  ).run(
    randomUUID(),
    // An install with no location configured yet gets a placeholder name for
    // display. syncDefaultSiteToAppSettings deliberately does not project that
    // placeholder back into `locationName`, so "no location set" stays
    // detectable by the UI.
    row.locationName.trim() || 'My Location',
    row.latitude,
    row.longitude,
    row.timezone,
    row.minAlt,
    row.horizonProfile,
    row.visibleSkyMap,
    new Date().toISOString(),
  );
  return true;
}

// Runs after the JSON-blob → appSettings migration above, so it copies the
// final values rather than the pre-migration defaults.
if (seedDefaultObservingSite()) {
  console.log('Seeded default observing site from appSettings');
}

/**
 * Everything the library owns, children before parents. A reset deletes the library folder, so any row that still
 * describes a file or an object in it would show as a ghost card, and a re-import would duplicate everything.
 * Kept on purpose: settings, users, telescope profiles, observing sites, gear, linked-folder sources (configuration,
 * not library data), the journal's own text, and the user's catalog corrections and "Remember" redirects.
 * Tables created later by other modules are skipped when absent; tests/backend/dbResetCoverage.test.ts fails when a
 * table with an `objectId` column is in neither this list nor the kept set.
 */
export const RESET_LIBRARY_TABLES = [
  'processingRunSessions',
  'processingRuns',
  'stackRuns',
  'imageEdits',
  'imageEditSources',
  'imageEditSnapshots',
  'projectNights',
  'projects',
  'projectArchives',
  'sessionProcessedImages',
  'calibrationAttachments',
  'subFrameHeaderCache',
  'objectIntegrationTotals',
  'frameReview',
  'frameMetrics',
  'frameMetricsDeleted',
  'frameMeasureFailures',
  'fileSolveFailures',
  'fileGeometryEdits',
  'fileWcs',
  'libraryFiles',
  'libraryDirScan',
  'captureInfo',
  'sessionImportLog',
  'importHistory',
  'plannedSessions',
  'objectIntegrationGoals',
  'imageFavorites',
  'libraryDeletedSessions',
  'libraryDeletedFiles',
  'librarySessions',
  'notes',
  'objectNotes',
  'wishlist',
  'favorites',
  'catalogCache',
  'libraryObjects',
  'libraryMeta',
  // Read again from the ASIAIR on the next sync. asiairLogbookPosted stays, so the logbook does not get its problems twice.
  'asiairLogFiles',
  'asiairEvents',
  'asiairGuideRuns',
  'departedStacks',
] as const;

/** Purges every library-data table (keeps settings, users, telescope
 *  profiles), used by DELETE /settings/reset-database. Wrapped in a
 *  transaction so a crash mid-purge can't leave the database with some
 *  tables cleared and others not — the route only ever deletes the
 *  filesystem library and cache directories once this has fully committed. */
export function resetLibraryData(): void {
  const present = new Set(
    db.prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(r => r.name),
  );
  const reset = db.transaction(() => {
    for (const table of RESET_LIBRARY_TABLES) {
      if (present.has(table)) db.exec(`DELETE FROM ${table}`);
    }
    // The logbook keeps what the user wrote, but its links to deleted objects and files would dangle.
    if (present.has('journalEntries')) db.exec('UPDATE journalEntries SET objectId = NULL, filePath = NULL');
    // Re-insert the singleton libraryMeta row.
    db.exec(`INSERT OR IGNORE INTO libraryMeta (id, version) VALUES (1, 1)`);
  });
  reset();
}

/** Take a database snapshot on demand (Settings > Storage > Backups) and prune
 *  to the retained set. The routes layer can't touch the `db` handle directly,
 *  so the call is wrapped here where it legitimately lives. */
export function createManualDatabaseBackup(): { backup: DatabaseBackupInfo; pruned: number } {
  const backup = backupDatabaseNow(db, { version: getCurrentVersion().version, kind: 'manual' });
  const pruned = pruneDatabaseBackups();
  return { backup, pruned };
}

/** Row counts across the core library tables, for the debug-logging bundle's
 *  diagnostic snapshot (server/routes/settings.ts). Not exhaustive — just the
 *  three tables that answer "how much data is in this install". */
export function getLibraryDbStats(): { objects: number; sessions: number; files: number } {
  // The statement is typed at prepare() time, so `.get()` returns the row shape
  // without an assertion. `?? 0` covers the (impossible for COUNT(*), but
  // type-visible) no-row case instead of a non-null assertion.
  const n = (sql: string) => db.prepare<[], { n: number }>(sql).get()?.n ?? 0;
  return {
    objects: n('SELECT COUNT(*) AS n FROM libraryObjects'),
    sessions: n('SELECT COUNT(*) AS n FROM librarySessions'),
    files: n('SELECT COUNT(*) AS n FROM libraryFiles'),
  };
}

export default db;
