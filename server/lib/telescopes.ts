/**
 * Multi-telescope profile manager + app settings — SQLite backed.
 * Telescope profiles stored in `telescopeProfiles` table (columnar).
 * App settings stored in `appSettings` table (columnar).
 */
import { randomUUID } from 'crypto';
import db from './db.js';
import { SKY_MAP_BANDS, SKY_MAP_CELLS } from './skyMapConfig.js';
import {
  type TelescopeKind,
  isTelescopeKind,
  isAsiairKind,
  isDwarfKind,
  isSeestarKind,
  COLOR_BY_KIND,
  kindFromModel,
} from './types/telescopeKind.js';
import { encrypt, decrypt, looksSealed } from './crypto/secretBox.js';
import {
  addTransport,
  getTransportsForProfile,
  selectActiveTransport,
  updateTransport,
  isTransportKind,
  type TransportKind,
} from './telescopeTransports.js';
import { isUpdateChannel } from './appUpdate/manifest.js';
import { isPreferredCatalog, isObjectPageLayout } from './types/appSettings.js';
import { detachGearFromTelescope } from './gear.js';
import { forgetAsiairLogs } from './asiair/forget.js';

export type { TelescopeKind, TransportKind };

export interface TelescopeProfile {
  id: string;
  name: string;
  model: string;       // e.g. "SeeStar S50", "SeeStar S30"
  hostname: string;
  shareName: string;
  username: string;
  password: string;
  createdAt: string;
  kind: TelescopeKind;
  color: string;
  autoImportEnabled: boolean;
  autoImportInterval: number;
  archivedAt: number | null;
  /** SMB = LAN share (SeeStar). Local = direct filesystem path (USB mount).
   *  FTP = anonymous FTP over Wi-Fi (Dwarf's only network interface).
   *  Defaults to 'smb' so existing rows keep working without migration. */
  connectionType: TransportKind;
  /** Absolute filesystem path to the device's storage root when
   *  connectionType === 'local'. Empty string for SMB and FTP profiles. */
  localPath: string;
  /** UUID identifying the physical device, read from `.nebulis.dat` on the
   *  device's storage root. Null until the first successful connection
   *  stamps it. Used to merge profiles that point at the same hardware
   *  reached over different transports (e.g. SMB + USB). */
  deviceId: string | null;
  /** Per-telescope file-type filters. Drive what the import pipeline pulls
   *  off the device. Replaces the old global `appSettings.import*` fields so
   *  a Seestar with a big eMMC can import everything while a Dwarf on a
   *  smaller disk skips subframes. */
  importJpg: boolean;
  importFits: boolean;
  importThumbnails: boolean;
  importSubFrames: boolean;
  importVideos: boolean;
  /** Keep files Nebulis has no use for, so this telescope's library folder can
   *  be a complete copy of the device. See classifyImportFile. */
  archiveAllFiles: boolean;
  /** Copy this device's calibration frames (SeeStar `darklibrary`, Dwarf
   *  CALI_FRAME/DWARF_DARK, ASIAIR Dark/Flat/Bias) into the archive on every
   *  sync. On by default; see syncCalibrationFrames in import.ts. */
  syncCalibrationFrames: boolean;
  /** When true (default), the import pipeline reads/writes `.nebulis.dat`
   *  on this device's storage root so the same physical telescope reached
   *  over SMB and USB resolves to one logical device. Disable for firmware
   *  that rejects unknown files at the share root, or when the user simply
   *  prefers we not write to the device. */
  trackDeviceIdentity: boolean;
  /** telescopeTransports.id to force, overriding selectActiveTransport's
   *  local > ftp > smb heuristic. Null (default) means "Auto". */
  pinnedTransportId: string | null;
  /** telescopeOpticalConfigs.id of whichever optical setup ("Native", "0.8x
   *  Reducer", ...) is currently mounted, for kinds with no known fixed field
   *  of view (`other`, `asiair`) — see resolveFov in src/lib/telescopeFov.ts.
   *  Null means "use the oldest config" (or a generic fallback with none).
   *  Ignored for kinds with a known FOV_PROFILES entry. Unlike
   *  pinnedTransportId, there's no automatic heuristic this overrides — it's
   *  a plain user choice, since nothing can detect which optical train is
   *  physically attached. */
  activeOpticalConfigId: string | null;
}

interface FullSettings {
  telescopes: TelescopeProfile[];
  apiKey: string;
}

// Raw DB row for a telescope profile. `isActive` is stored as INTEGER 0/1
// and transformed into a boolean by rowToProfile below.
interface TelescopeProfileRow {
  id: string;
  name: string;
  model: string;
  hostname: string;
  shareName: string;
  username: string;
  password: string;
  isActive: number;
  createdAt: string;
  kind: string;
  color: string;
  autoImportEnabled: number;
  autoImportInterval: number;
  archivedAt: number | null;
  connectionType: string;
  localPath: string;
  deviceId: string | null;
  importJpg: number;
  importFits: number;
  importThumbnails: number;
  importSubFrames: number;
  importVideos: number;
  archiveAllFiles: number;
  syncCalibrationFrames: number;
  trackDeviceIdentity: number;
  pinnedTransportId: string | null;
  activeOpticalConfigId: string | null;
}

function asKind(value: string | undefined | null): TelescopeKind {
  return value != null && isTelescopeKind(value) ? value : 'other';
}

// Typed prepared statements — row shapes enforced by telescopeProfiles schema
// (SQL trust boundary).
const profileStmts = {
  getAll: db.prepare<[], TelescopeProfileRow>('SELECT * FROM telescopeProfiles ORDER BY createdAt ASC'),
  getById: db.prepare<[string], TelescopeProfileRow>('SELECT * FROM telescopeProfiles WHERE id = ?'),
  insert: db.prepare(
    `INSERT INTO telescopeProfiles (id, name, model, hostname, shareName, username, password, isActive, createdAt, kind, color, autoImportEnabled, autoImportInterval, connectionType, localPath, importJpg, importFits, importThumbnails, importSubFrames, importVideos, archiveAllFiles, syncCalibrationFrames, trackDeviceIdentity, activeOpticalConfigId)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ),
  update: db.prepare(
    `UPDATE telescopeProfiles SET name = ?, model = ?, hostname = ?, shareName = ?, username = ?, password = ?, kind = ?, color = ?, autoImportEnabled = ?, autoImportInterval = ?, connectionType = ?, localPath = ?, importJpg = ?, importFits = ?, importThumbnails = ?, importSubFrames = ?, importVideos = ?, archiveAllFiles = ?, syncCalibrationFrames = ?, trackDeviceIdentity = ?, pinnedTransportId = ?, activeOpticalConfigId = ? WHERE id = ?`
  ),
  delete: db.prepare('DELETE FROM telescopeProfiles WHERE id = ?'),
  count: db.prepare<[], { c: number }>('SELECT COUNT(*) as c FROM telescopeProfiles'),
  countActive: db.prepare<[], { c: number }>(
    'SELECT COUNT(*) as c FROM telescopeProfiles WHERE archivedAt IS NULL'
  ),
  setArchived: db.prepare('UPDATE telescopeProfiles SET archivedAt = ? WHERE id = ?'),
  setDeviceId: db.prepare('UPDATE telescopeProfiles SET deviceId = ? WHERE id = ?'),
  findByDeviceId: db.prepare<[string], TelescopeProfileRow>(
    'SELECT * FROM telescopeProfiles WHERE deviceId = ?',
  ),
};

const appSettingsStmts = {
  get: db.prepare<[], AppSettingsRow>('SELECT * FROM appSettings WHERE id = 1'),
  update: db.prepare(`UPDATE appSettings SET
    apiKey = ?,
    latitude = ?, longitude = ?, locationName = ?, timezone = ?,
    minAlt = ?, horizonProfile = ?,
    syncEnabled = ?, syncJpg = ?, syncFits = ?, syncThumbnails = ?,
    syncSubFrames = ?, syncVideos = ?,
    autoImportInterval = ?,
    importJpg = ?, importFits = ?, importThumbnails = ?,
    importSubFrames = ?, importVideos = ?, archiveAllFiles = ?,
    onboardingCompleted = ?,
    prefetchCatalogAssets = ?,
    planetariumShowInfo = ?,
    galleryImageSource = ?,
    slideshowRotateCCW = ?,
    slideshowStyle = ?,
    galleryProcessedOnlyDefault = ?,
    galleryFavoritesDefault = ?,
    planetariumProcessedOnlyDefault = ?,
    preferredCatalog = ?,
    groupObservingNights = ?,
    temperatureUnit = ?,
    windSpeedUnit = ?,
    visibleSkyMap = ?,
    updateChannel = ?,
    autoUpdateEnabled = ?,
    plannerPrefetchEnabled = ?,
    plannerPrefetchTime = ?,
    plannerPrefetchLastRun = ?,
    nightlyCatalogPackCheckEnabled = ?,
    nightlyHousekeepingEnabled = ?,
    nightlyForecastPrefetchEnabled = ?,
    nightlyHousekeepingLastRun = ?,
    nightlyForecastLastRun = ?,
    nightlyMaintenanceEnabled = ?,
    calibrationExpiryDays = ?,
    groupCatalogCompanions = ?,
    pixinsightEnabled = ?,
    objectPageLayout = ?,
    annotateAutoSolve = ?,
    autoMeasureFrames = ?,
    nightlyFrameAnalysis = ?,
    autofocusAfterGoto = ?,
    scheduleTimeZone = ?,
    annotateSolarSystem = ?,
    cometEphemerides = ?,
    snrGoal = ?,
    libraryNewDays = ?,
    stackingEnabled = ?,
    processingEnabled = ?
    WHERE id = 1`),
  setApiKey: db.prepare('UPDATE appSettings SET apiKey = ? WHERE id = 1'),
};

/** Decrypt a secretBox-sealed value, tolerating a plaintext value stored
 *  before encryption was introduced for this field — used as-is, and
 *  re-sealed the next time this row is saved. Same pattern as
 *  rowToProfile's password handling below and telescopeTransports.ts's;
 *  duplicated rather than shared because each call site's fallback/logging
 *  differs slightly. On a genuine decrypt failure (DATA_KEY mismatch after a
 *  backup restore) this logs and returns '' rather than throwing — for the
 *  admin API key, that means auth via X-API-Key stops matching until the
 *  user regenerates it from Settings, rather than the settings/health routes
 *  500ing on every read. */
function decryptTolerant(sealed: string, context: string): string {
  if (!sealed) return '';
  // A value that is not in the sealed format is a plaintext credential from
  // before encryption was introduced, so it is used as-is.
  if (!looksSealed(sealed)) return sealed;
  try {
    return decrypt(sealed);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[telescopes] Failed to decrypt ${context}: ${msg}`);
    return '';
  }
}

function rowToProfile(row: TelescopeProfileRow): TelescopeProfile {
  const ct: TransportKind = isTransportKind(row.connectionType) ? row.connectionType : 'smb';
  // decrypt() throws on bad ciphertext (e.g. DB restored from a backup with a
  // different DATA_KEY). A single bad row used to take down the whole telescope
  // list with a 500; downgrade to an empty password so the user can fix it
  // from the UI instead.
  let decryptedPassword = '';
  if (row.password) {
    if (!looksSealed(row.password)) {
      // Plaintext password stored before encryption was introduced — use as-is.
      decryptedPassword = row.password;
    } else {
      try {
        decryptedPassword = decrypt(row.password);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[telescopes] Failed to decrypt password for profile ${row.id}: ${msg}`);
      }
    }
  }
  return {
    id: row.id,
    name: row.name,
    model: row.model,
    hostname: row.hostname,
    shareName: row.shareName,
    username: row.username,
    password: decryptedPassword,
    createdAt: row.createdAt,
    kind: asKind(row.kind),
    color: row.color || COLOR_BY_KIND[asKind(row.kind)],
    autoImportEnabled: Boolean(row.autoImportEnabled),
    autoImportInterval: row.autoImportInterval ?? 60,
    archivedAt: row.archivedAt ?? null,
    connectionType: ct,
    localPath: row.localPath ?? '',
    deviceId: row.deviceId ?? null,
    importJpg: Boolean(row.importJpg),
    importFits: Boolean(row.importFits),
    importThumbnails: Boolean(row.importThumbnails),
    importSubFrames: Boolean(row.importSubFrames),
    importVideos: Boolean(row.importVideos),
    archiveAllFiles: Boolean(row.archiveAllFiles),
    syncCalibrationFrames: row.syncCalibrationFrames === null || row.syncCalibrationFrames === undefined
      ? true
      : Boolean(row.syncCalibrationFrames),
    // Legacy rows pre-migration have NULL here; default to true so existing
    // installs keep the tracking they had until the user opts out.
    trackDeviceIdentity: row.trackDeviceIdentity === null || row.trackDeviceIdentity === undefined
      ? true
      : Boolean(row.trackDeviceIdentity),
    pinnedTransportId: row.pinnedTransportId ?? null,
    activeOpticalConfigId: row.activeOpticalConfigId ?? null,
  };
}

interface AppSettingsRow {
  id: number;
  apiKey: string;
  latitude: number | null;
  longitude: number | null;
  locationName: string;
  timezone: string;
  minAlt: number;
  horizonProfile: string; // JSON array stored as TEXT
  syncEnabled: number;
  syncJpg: number;
  syncFits: number;
  syncThumbnails: number;
  syncSubFrames: number;
  syncVideos: number;
  autoImportInterval: number;
  importJpg: number;
  importFits: number;
  importThumbnails: number;
  importSubFrames: number;
  importVideos: number;
  archiveAllFiles: number;
  onboardingCompleted: number;
  prefetchCatalogAssets: number;
  planetariumShowInfo: number;
  galleryImageSource: string;
  slideshowRotateCCW: number;
  slideshowStyle: string;
  galleryProcessedOnlyDefault: number;
  galleryFavoritesDefault: number;
  planetariumProcessedOnlyDefault: number;
  preferredCatalog: string; // 'default' | 'caldwell'
  groupObservingNights: number;
  temperatureUnit: string;
  windSpeedUnit: string;
  visibleSkyMap: string; // JSON array of 288 booleans (36 azimuth slices × 8 elevation bands)
  updateChannel: string; // 'stable' | 'beta'
  autoUpdateEnabled: number;
  plannerPrefetchEnabled: number;
  plannerPrefetchTime: string;
  plannerPrefetchLastRun: number | null;
  nightlyCatalogPackCheckEnabled: number;
  nightlyHousekeepingEnabled: number;
  nightlyForecastPrefetchEnabled: number;
  nightlyHousekeepingLastRun: number | null;
  nightlyForecastLastRun: number | null;
  nightlyMaintenanceEnabled: number;
  calibrationExpiryDays: number;
  groupCatalogCompanions: number;
  pixinsightEnabled: number;
  objectPageLayout: string; // 'nights' (Classic) | 'media' (Combined)
  annotateAutoSolve: number;
  autoMeasureFrames: number;
  nightlyFrameAnalysis: number;
  autofocusAfterGoto: number;
  /** IANA zone every scheduler runs in; empty = not chosen (see scheduleTimeZone.ts). */
  scheduleTimeZone: string;
  annotateSolarSystem: number;
  cometEphemerides: number;
  snrGoal: number;
  libraryNewDays: number;
  stackingEnabled: number;
  processingEnabled: number;
}

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isBoolean = (v: unknown): v is boolean => typeof v === 'boolean';

function rowToSettings(row: AppSettingsRow): Record<string, unknown> {
  const rawHp: unknown = JSON.parse(row.horizonProfile || '[]');
  const horizonProfile =
    Array.isArray(rawHp) && rawHp.length === 36 && rawHp.every(isFiniteNumber)
      ? rawHp
      : Array(36).fill(0);
  // visibleSkyMap: 288-element boolean array, or empty (= no map set, sky
  // treated as fully visible by the visibility check on the client).
  const rawMap: unknown = JSON.parse(row.visibleSkyMap || '[]');
  const visibleSkyMap =
    Array.isArray(rawMap) && rawMap.length === SKY_MAP_CELLS && rawMap.every(isBoolean)
      ? rawMap
      : [];
  return {
    apiKey: decryptTolerant(row.apiKey, 'admin API key'),
    latitude: row.latitude,
    longitude: row.longitude,
    locationName: row.locationName || '',
    timezone: row.timezone,
    minAlt: row.minAlt,
    horizonProfile,
    syncEnabled: Boolean(row.syncEnabled),
    syncJpg: Boolean(row.syncJpg),
    syncFits: Boolean(row.syncFits),
    syncThumbnails: Boolean(row.syncThumbnails),
    syncSubFrames: Boolean(row.syncSubFrames),
    syncVideos: Boolean(row.syncVideos),
    autoImportInterval: row.autoImportInterval,
    importJpg: Boolean(row.importJpg),
    importFits: Boolean(row.importFits),
    importThumbnails: Boolean(row.importThumbnails),
    importSubFrames: Boolean(row.importSubFrames),
    importVideos: Boolean(row.importVideos),
    archiveAllFiles: Boolean(row.archiveAllFiles),
    onboardingCompleted: Boolean(row.onboardingCompleted),
    prefetchCatalogAssets: Boolean(row.prefetchCatalogAssets),
    planetariumShowInfo: Boolean(row.planetariumShowInfo),
    galleryImageSource: row.galleryImageSource || 'sky-survey',
    slideshowRotateCCW: Boolean(row.slideshowRotateCCW),
    slideshowStyle: row.slideshowStyle === 'zoomOut' || row.slideshowStyle === 'mix' ? row.slideshowStyle : 'kenBurns',
    galleryProcessedOnlyDefault: Boolean(row.galleryProcessedOnlyDefault),
    galleryFavoritesDefault: Boolean(row.galleryFavoritesDefault),
    planetariumProcessedOnlyDefault: Boolean(row.planetariumProcessedOnlyDefault),
    preferredCatalog: isPreferredCatalog(row.preferredCatalog) ? row.preferredCatalog : 'default',
    // See server/lib/telescopeFiles.ts for what this gates.
    groupObservingNights: Boolean(row.groupObservingNights ?? 1),
    temperatureUnit: row.temperatureUnit || 'fahrenheit',
    windSpeedUnit: row.windSpeedUnit || 'mph',
    visibleSkyMap,
    // Advertised so native clients can gate the finer-grid editor; clients that
    // ignore it keep working at their built-in resolution.
    skyMapBands: SKY_MAP_BANDS,
    updateChannel: isUpdateChannel(row.updateChannel) ? row.updateChannel : 'stable',
    autoUpdateEnabled: Boolean(row.autoUpdateEnabled),
    plannerPrefetchEnabled: Boolean(row.plannerPrefetchEnabled ?? 1),
    plannerPrefetchTime: row.plannerPrefetchTime || '03:00',
    plannerPrefetchLastRun: row.plannerPrefetchLastRun ?? null,
    nightlyCatalogPackCheckEnabled: Boolean(row.nightlyCatalogPackCheckEnabled ?? 1),
    nightlyHousekeepingEnabled: Boolean(row.nightlyHousekeepingEnabled ?? 1),
    nightlyForecastPrefetchEnabled: Boolean(row.nightlyForecastPrefetchEnabled ?? 1),
    nightlyHousekeepingLastRun: row.nightlyHousekeepingLastRun ?? null,
    nightlyForecastLastRun: row.nightlyForecastLastRun ?? null,
    nightlyMaintenanceEnabled: Boolean(row.nightlyMaintenanceEnabled ?? 1),
    calibrationExpiryDays: typeof row.calibrationExpiryDays === 'number' ? row.calibrationExpiryDays : 180,
    groupCatalogCompanions: Boolean(row.groupCatalogCompanions ?? 1),
    pixinsightEnabled: Boolean(row.pixinsightEnabled ?? 0),
    objectPageLayout: isObjectPageLayout(row.objectPageLayout) ? row.objectPageLayout : 'media',
    annotateAutoSolve: Boolean(row.annotateAutoSolve ?? 1),
    autoMeasureFrames: Boolean(row.autoMeasureFrames ?? 0),
    nightlyFrameAnalysis: Boolean(row.nightlyFrameAnalysis ?? 0),
    autofocusAfterGoto: Boolean(row.autofocusAfterGoto ?? 1),
    scheduleTimeZone: row.scheduleTimeZone ?? '',
    annotateSolarSystem: Boolean(row.annotateSolarSystem ?? 0),
    cometEphemerides: Boolean(row.cometEphemerides ?? 0),
    snrGoal: typeof row.snrGoal === 'number' && row.snrGoal > 0 ? row.snrGoal : 100,
    libraryNewDays: typeof row.libraryNewDays === 'number' && row.libraryNewDays >= 0 ? row.libraryNewDays : 7,
    stackingEnabled: Boolean(row.stackingEnabled ?? 1),
    processingEnabled: Boolean(row.processingEnabled ?? 1),
  };
}

function saveSettingsRow(data: Record<string, unknown>): void {
  // Narrow `unknown` fields via constructor-style coercions instead of casting.
  const boolToInt = (v: unknown, def: number) => v === true ? 1 : v === false ? 0 : def;
  const str = (v: unknown, def: string) => typeof v === 'string' ? v : def;
  const num = (v: unknown, def: number) => typeof v === 'number' ? v : def;
  const numOrNull = (v: unknown) => typeof v === 'number' ? v : null;
  const apiKeyPlain = str(data.apiKey, '');
  appSettingsStmts.update.run(
    apiKeyPlain ? encrypt(apiKeyPlain) : '',
    numOrNull(data.latitude),
    numOrNull(data.longitude),
    str(data.locationName, ''),
    str(data.timezone, ''),
    num(data.minAlt, 20),
    JSON.stringify(data.horizonProfile || []),
    boolToInt(data.syncEnabled, 1), boolToInt(data.syncJpg, 1),
    boolToInt(data.syncFits, 1), boolToInt(data.syncThumbnails, 1),
    boolToInt(data.syncSubFrames, 0), boolToInt(data.syncVideos, 0),
    num(data.autoImportInterval, 60),
    boolToInt(data.importJpg, 1), boolToInt(data.importFits, 1),
    boolToInt(data.importThumbnails, 0), boolToInt(data.importSubFrames, 0),
    boolToInt(data.importVideos, 0), boolToInt(data.archiveAllFiles, 0),
    boolToInt(data.onboardingCompleted, 0),
    boolToInt(data.prefetchCatalogAssets, 0),
    boolToInt(data.planetariumShowInfo, 1),
    str(data.galleryImageSource, 'sky-survey'),
    boolToInt(data.slideshowRotateCCW, 0),
    str(data.slideshowStyle, 'kenBurns'),
    boolToInt(data.galleryProcessedOnlyDefault, 0),
    boolToInt(data.galleryFavoritesDefault, 0),
    boolToInt(data.planetariumProcessedOnlyDefault, 0),
    isPreferredCatalog(data.preferredCatalog) ? data.preferredCatalog : 'default',
    boolToInt(data.groupObservingNights, 1),
    str(data.temperatureUnit, 'fahrenheit'),
    str(data.windSpeedUnit, 'mph'),
    JSON.stringify(
      Array.isArray(data.visibleSkyMap) && data.visibleSkyMap.length === SKY_MAP_CELLS
        ? data.visibleSkyMap.map(v => v === true)
        : [],
    ),
    isUpdateChannel(data.updateChannel) ? data.updateChannel : 'stable',
    boolToInt(data.autoUpdateEnabled, 0),
    boolToInt(data.plannerPrefetchEnabled, 1),
    str(data.plannerPrefetchTime, '03:00'),
    numOrNull(data.plannerPrefetchLastRun),
    boolToInt(data.nightlyCatalogPackCheckEnabled, 1),
    boolToInt(data.nightlyHousekeepingEnabled, 1),
    boolToInt(data.nightlyForecastPrefetchEnabled, 1),
    numOrNull(data.nightlyHousekeepingLastRun),
    numOrNull(data.nightlyForecastLastRun),
    boolToInt(data.nightlyMaintenanceEnabled, 1),
    num(data.calibrationExpiryDays, 180),
    boolToInt(data.groupCatalogCompanions, 1),
    boolToInt(data.pixinsightEnabled, 0),
    isObjectPageLayout(data.objectPageLayout) ? data.objectPageLayout : 'media',
    boolToInt(data.annotateAutoSolve, 1),
    boolToInt(data.autoMeasureFrames, 0),
    boolToInt(data.nightlyFrameAnalysis, 0),
    boolToInt(data.autofocusAfterGoto, 1),
    str(data.scheduleTimeZone, ''),
    boolToInt(data.annotateSolarSystem, 0),
    boolToInt(data.cometEphemerides, 0),
    num(data.snrGoal, 100),
    num(data.libraryNewDays, 7),
    boolToInt(data.stackingEnabled, 1),
    boolToInt(data.processingEnabled, 1),
  );
  settingsCache = null;
}

export function getAllProfiles(): TelescopeProfile[] {
  return profileStmts.getAll.all().map(rowToProfile);
}

export function getProfileById(id: string): TelescopeProfile | null {
  const row = profileStmts.getById.get(id);
  return row ? rowToProfile(row) : null;
}

/** A profile is "addressable" if it has at least one transport with either a
 *  hostname (SMB / FTP) or a localPath (USB) configured. Falls back to the
 *  legacy mirror columns when a profile has no transport rows yet (only
 *  possible during the transition; createProfile seeds a row on every fresh
 *  insert). */
function isAddressable(p: TelescopeProfile): boolean {
  const transports = getTransportsForProfile(p.id);
  if (transports.length > 0) {
    return transports.some(t =>
      t.kind === 'local' ? !!t.localPath : !!t.hostname,
    );
  }
  return p.connectionType === 'local' ? !!p.localPath : !!p.hostname;
}

/** Profiles that the auto-import *scheduler* should poll. Archived profiles
 *  are excluded — retiring a scope should not silently keep polling it. Also
 *  filters out profiles where the user has switched auto-import off, since
 *  that toggle exists precisely to opt out of the scheduler. */
export function getAutoImportProfiles(): TelescopeProfile[] {
  return getAllProfiles().filter(p =>
    p.autoImportEnabled && p.archivedAt === null && isAddressable(p),
  );
}

/** Profiles a *manual* "Import Now" sweep should hit. Same set as the
 *  auto-import pool minus the auto-import toggle, since clicking Import Now
 *  is an explicit user intent to sync everything reachable. Archived
 *  profiles still get skipped — restoring them is a one-click action and we
 *  don't want a hidden archive to silently pull files. */
export function getManualImportProfiles(): TelescopeProfile[] {
  return getAllProfiles().filter(p =>
    p.archivedAt === null && isAddressable(p),
  );
}

/** Profiles that should appear in pickers for "active" operations (creating
 *  new sessions, reassignment targets, etc.). Excludes archived profiles. */
export function getActiveProfiles(): TelescopeProfile[] {
  return getAllProfiles().filter(p => p.archivedAt === null);
}

export function getFullSettings(): FullSettings {
  const profiles = getAllProfiles();
  const row = appSettingsStmts.get.get();
  return {
    telescopes: profiles,
    apiKey: decryptTolerant(row?.apiKey ?? '', 'admin API key'),
  };
}

export function createProfile(data: Partial<TelescopeProfile>): TelescopeProfile {
  const count = profileStmts.count.get()?.c ?? 0;
  const model = data.model || 'SeeStar S50';
  const kind = data.kind ? asKind(data.kind) : kindFromModel(model);
  // Default Dwarf kinds to FTP: it is the only network interface those devices
  // expose (no SMB share at all) and works without a cable. USB mass storage
  // is still available as a second transport the user can add. Everything else
  // stays on SMB.
  const isDwarf = isDwarfKind(kind);
  const defaultConnectionType: TransportKind = isDwarf ? 'ftp' : 'smb';
  // ASIAIR writes no stacked result unless the user ran Live mode, so a
  // device's entire output is light frames, which Nebulis classifies as
  // sub-frames because that is what they are. importSubFrames defaults off
  // everywhere else, and leaving it off here would make a correctly configured
  // ASIAIR import exactly zero files. This is the one kind where the default
  // has to flip for the device to do anything at all.
  const isAsiair = isAsiairKind(kind);
  const profile: TelescopeProfile = {
    id: randomUUID(),
    name: data.name || `SeeStar ${count + 1}`,
    model,
    hostname: data.hostname || '',
    shareName: data.shareName || 'EMMC Images',
    // 'guest' is the SMB default. Dwarf profiles default to FTP, whose
    // documented anonymous login is 'anonymous' (smb.ftp.ts's toTarget()
    // falls back to 'Anonymous' regardless, but firmware accepts any
    // username, so this is filled in explicitly rather than left blank).
    username: data.username || (isDwarf ? 'anonymous' : 'guest'),
    password: data.password || '',
    createdAt: new Date().toISOString(),
    kind,
    color: data.color || COLOR_BY_KIND[kind],
    autoImportEnabled: data.autoImportEnabled ?? true,
    autoImportInterval: data.autoImportInterval ?? 60,
    archivedAt: null,
    connectionType: data.connectionType ?? defaultConnectionType,
    localPath: data.localPath ?? '',
    deviceId: null,
    archiveAllFiles: data.archiveAllFiles ?? false,
    syncCalibrationFrames: data.syncCalibrationFrames ?? true,
    importJpg: data.importJpg ?? true,
    importFits: data.importFits ?? true,
    importThumbnails: data.importThumbnails ?? false,
    importSubFrames: data.importSubFrames ?? isAsiair,
    importVideos: data.importVideos ?? false,
    trackDeviceIdentity: data.trackDeviceIdentity ?? true,
    pinnedTransportId: null,
    // A brand-new profile has no optical configs yet (those are added after
    // creation, once an id exists to attach them to — see AddTelescopeModal).
    activeOpticalConfigId: null,
  };

  profileStmts.insert.run(
    profile.id, profile.name, profile.model, profile.hostname,
    profile.shareName, profile.username,
    profile.password ? encrypt(profile.password) : '',
    0, profile.createdAt,
    profile.kind, profile.color, profile.autoImportEnabled ? 1 : 0,
    profile.autoImportInterval,
    profile.connectionType, profile.localPath,
    profile.importJpg ? 1 : 0,
    profile.importFits ? 1 : 0,
    profile.importThumbnails ? 1 : 0,
    profile.importSubFrames ? 1 : 0,
    profile.importVideos ? 1 : 0,
    profile.archiveAllFiles ? 1 : 0,
    profile.syncCalibrationFrames ? 1 : 0,
    profile.trackDeviceIdentity ? 1 : 0,
    profile.activeOpticalConfigId,
  );

  // Seed a matching transport row so the new model (profile + N transports) is
  // consistent from creation. The legacy columns above stay as a mirror of
  // the active transport; the import pipeline now resolves via the transport
  // table, falling back to the legacy columns only if no transport exists.
  addTransport(profile.id, {
    kind: profile.connectionType,
    hostname: profile.hostname,
    // FTP has no share concept, so the row stays empty rather than carrying
    // the SMB default around where it can only mislead.
    shareName: profile.connectionType === 'ftp' ? '' : profile.shareName,
    username: profile.username,
    password: profile.password,
    localPath: profile.localPath,
  });

  return profile;
}

const NETWORK_FIELDS = ['hostname', 'shareName', 'username', 'password'] as const;

/**
 * Carry a connection changed on the profile (Edit Telescope) over to its transport row, which is what imports read.
 *
 * Only what this save changed is carried. Every save used to copy all of the profile's connection columns onto every
 * transport, so turning auto-import off put back an address the person had since corrected under Manage connections.
 * The other direction, a transport edit reaching these columns, is `updateTransport`'s.
 */
function mirrorConnectionEdits(id: string, before: TelescopeProfile, after: TelescopeProfile): void {
  const transports = getTransportsForProfile(id);
  const switched = before.connectionType !== after.connectionType;
  // A telescope saved before connections had their own rows gets one on its next save, whatever that save changed.
  const mayAdd = (kind: TransportKind, changed: boolean) =>
    after.connectionType === kind && !transports.some(t => t.kind === kind) && (changed || switched || transports.length === 0);

  const edits = Object.fromEntries(NETWORK_FIELDS.filter(f => before[f] !== after[f]).map(f => [f, after[f]]));
  const changed = Object.keys(edits).length > 0;
  for (const kind of ['smb', 'ftp'] as const) {
    const ofKind = transports.filter(t => t.kind === kind);
    // With two of a kind, the one the profile stands for is the one at the address it had.
    const target = ofKind.find(t => t.hostname === before.hostname) ?? ofKind[0];
    // FTP has no shares, so the share name is left off those rows.
    const forKind = kind === 'ftp' ? { ...edits, shareName: '' } : edits;
    if (target && changed) updateTransport(target.id, forKind);
    if (after.hostname && mayAdd(kind, changed)) {
      addTransport(id, {
        kind,
        hostname: after.hostname,
        shareName: kind === 'ftp' ? '' : after.shareName,
        username: after.username,
        password: after.password,
      });
    }
  }

  const pathChanged = before.localPath !== after.localPath;
  if (!after.localPath) return;
  const locals = transports.filter(t => t.kind === 'local');
  const target = locals.find(t => t.localPath === before.localPath) ?? locals[0];
  if (target && pathChanged) updateTransport(target.id, { localPath: after.localPath });
  if (mayAdd('local', pathChanged)) addTransport(id, { kind: 'local', localPath: after.localPath });
}

export function updateProfile(id: string, data: Partial<TelescopeProfile>): TelescopeProfile | null {
  const existing = profileStmts.getById.get(id);
  if (!existing) return null;

  const updated: TelescopeProfile = {
    ...rowToProfile(existing),
    ...data,
    id: existing.id,
    createdAt: existing.createdAt,
  };

  profileStmts.update.run(
    updated.name, updated.model, updated.hostname, updated.shareName,
    updated.username,
    updated.password ? encrypt(updated.password) : '',
    asKind(updated.kind), updated.color || COLOR_BY_KIND[asKind(updated.kind)],
    updated.autoImportEnabled ? 1 : 0,
    updated.autoImportInterval ?? 60,
    isTransportKind(updated.connectionType) ? updated.connectionType : 'smb',
    updated.localPath ?? '',
    updated.importJpg ? 1 : 0,
    updated.importFits ? 1 : 0,
    updated.importThumbnails ? 1 : 0,
    updated.importSubFrames ? 1 : 0,
    updated.importVideos ? 1 : 0,
    updated.archiveAllFiles ? 1 : 0,
    updated.syncCalibrationFrames ? 1 : 0,
    updated.trackDeviceIdentity ? 1 : 0,
    updated.pinnedTransportId ?? null,
    updated.activeOpticalConfigId ?? null,
    id
  );

  mirrorConnectionEdits(id, rowToProfile(existing), updated);

  const refreshed = profileStmts.getById.get(id);
  return refreshed ? rowToProfile(refreshed) : null;
}

export function deleteProfile(id: string): boolean {
  const existing = profileStmts.getById.get(id);
  if (!existing) return false;

  if (getAllProfiles().length <= 1) return false;

  detachGearFromTelescope(id);
  forgetAsiairLogs(id);
  profileStmts.delete.run(id);
  return true;
}

export type ArchiveResult = 'ok' | 'not_found';

/**
 * Mark a profile as archived. Refuses to archive the last unarchived profile
 * — at least one active scope must remain so the import / discovery paths
 * have somewhere to point. Sessions previously attributed to the archived
 * profile keep their `telescopeId` so historical attribution survives.
 */
export function archiveProfile(id: string): ArchiveResult {
  const existing = profileStmts.getById.get(id);
  if (!existing) return 'not_found';
  if (existing.archivedAt !== null) return 'ok'; // already archived — idempotent
  profileStmts.setArchived.run(Date.now(), id);
  return 'ok';
}

/** Restore an archived profile. Idempotent. */
export function unarchiveProfile(id: string): boolean {
  const existing = profileStmts.getById.get(id);
  if (!existing) return false;
  profileStmts.setArchived.run(null, id);
  return true;
}

/** Stamp the deviceId on a profile. Called the first time we successfully
 *  read or write `.nebulis.dat` on any of the profile's transports. */
export function setProfileDeviceId(id: string, deviceId: string): boolean {
  const existing = profileStmts.getById.get(id);
  if (!existing) return false;
  profileStmts.setDeviceId.run(deviceId, id);
  return true;
}

/** Look up the profile (if any) that owns a given deviceId. Used by the
 *  add-telescope flow to surface the merge prompt when a user is about to
 *  create a second profile for hardware we already know. */
export function getProfileByDeviceId(deviceId: string): TelescopeProfile | null {
  const row = profileStmts.findByDeviceId.get(deviceId);
  return row ? rowToProfile(row) : null;
}

/** Pick the telescope that single-target legacy routes should hit when they
 *  don't carry an explicit profile id (e.g. the StorageDashboard's SMB list,
 *  the /telescope/test endpoint). Prefers Seestar-shaped scopes since those
 *  surfaces are labeled "SeeStar Telescope". Returns the profile with its
 *  legacy connection fields overridden by the currently-active transport so
 *  the SMB layer reads the right hostname even if the user added a USB
 *  transport via the new endpoint. */
export function pickDefaultTarget(): TelescopeProfile | null {
  const profiles = getActiveProfiles();
  if (profiles.length === 0) return null;
  const seestar = profiles.find(p => isSeestarKind(p.kind));
  const base = seestar ?? profiles[0];
  const t = selectActiveTransport(base.id);
  if (!t) return base;
  return {
    ...base,
    connectionType: t.kind,
    hostname: t.hostname,
    shareName: t.shareName,
    username: t.username,
    password: t.password,
    localPath: t.localPath,
  };
}

// ─── App Settings helpers (columnar SQL) ────────────────────────────────────

// rowToSettings does a JSON.parse per JSON column and an AES-GCM decrypt of
// apiKey, so re-running it on every getSettingsData() call is expensive for
// callers that only want one cheap field (groupObservingNights, checked once
// per libraryFiles row by observingNightDate). The row only ever changes
// through saveSettingsRow/setApiKey below, so cache the parsed object and
// invalidate there instead of re-deriving it on every read.
let settingsCache: Record<string, unknown> | null = null;

/** Drop the cached settings. Anything that writes the appSettings row without going through saveSettingsRow or
 *  setApiKey must call this, or GET /settings keeps answering with the old values until the server restarts: a sky map
 *  saved on a site was never seen by the Settings page, which then sent the old empty one back and was refused. */
export function invalidateSettingsCache(): void {
  settingsCache = null;
}

export function getSettingsData(): Record<string, unknown> {
  if (settingsCache) return settingsCache;
  const row = appSettingsStmts.get.get();
  // The appSettings table is seeded with a singleton INSERT OR IGNORE at
  // db.ts load time, so a missing row here signals a schema bug worth crashing on.
  if (!row) throw new Error('[telescopes] appSettings row missing');
  settingsCache = rowToSettings(row);
  return settingsCache;
}

export function updateSettingsData(updates: Record<string, unknown>): void {
  const row = appSettingsStmts.get.get();
  if (!row) throw new Error('[telescopes] appSettings row missing');
  const current = rowToSettings(row);
  saveSettingsRow({ ...current, ...updates });
}

// Same `appSettings.apiKey` column getSettingsData() already reads and
// caches — reuse it instead of a second uncached DB read + AES decrypt.
// This is on the auth middleware's X-API-Key fallback path, so it used to
// pay a decrypt on every request without one.
export function getApiKey(): string {
  const { apiKey } = getSettingsData();
  return typeof apiKey === 'string' ? apiKey : '';
}

export function setApiKey(key: string): void {
  appSettingsStmts.setApiKey.run(key ? encrypt(key) : '');
  settingsCache = null;
}

// Cached query — `librarySessions.telescopeId` was added in Phase 1.
const sessionCountStmt = db.prepare<[], { telescopeId: string; n: number }>(
  `SELECT telescopeId, COUNT(*) as n FROM librarySessions
     WHERE telescopeId IS NOT NULL GROUP BY telescopeId`,
);

/** Session count per telescope, for the telescope list response
 *  (server/routes/telescopes.ts). */
export function sessionCountsByTelescope(): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of sessionCountStmt.all()) counts.set(row.telescopeId, row.n);
  return counts;
}
