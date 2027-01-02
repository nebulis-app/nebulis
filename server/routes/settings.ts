import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { requireAdmin } from '../middleware/auth.js';
import { strictRateLimiter } from '../middleware/rateLimit.js';
import { restartPlannerNightlyScheduler, triggerNightlyMaintenance } from '../lib/plannerNightlyPrefetch.js';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { getSettingsData, updateSettingsData, setApiKey, getAllProfiles } from '../lib/telescopes.js';
import { getDefaultSite, updateSite, type ObservingSite } from '../lib/observingSites.js';
import {
  createApiKeyForUser, getUserApiKeys, getAllApiKeys, revokeApiKey, MAX_API_KEYS_PER_USER,
} from '../lib/auth.js';
import { SKY_MAP_BANDS, SKY_MAP_CELLS } from '../lib/skyMapConfig.js';
import { UPDATE_CHANNELS } from '../lib/appUpdate/manifest.js';
import {
  GALLERY_IMAGE_SOURCES,
  PREFERRED_CATALOGS,
  OBJECT_PAGE_LAYOUTS,
  TEMPERATURE_UNITS,
  WIND_SPEED_UNITS,
} from '../lib/types/appSettings.js';
import { resetLibraryData, getLibraryDbStats, createManualDatabaseBackup } from '../lib/db.js';
import { DATA_DIR } from '../lib/paths.js';
import { isRecord } from '../lib/typeGuards.js';
import { getLibraryDir, isDefaultLocation, getLibraryId, writeMarker, isLibraryAvailable, isNetworkLocation, canRemoveLibraryTree, getLastLibraryAvailability, getLibraryAvailabilityHistory } from '../lib/libraryPath.js';
import { startPrefetch, cancelPrefetch } from '../lib/catalogPrefetch.js';
import { clearPackState } from '../lib/catalogPack/state.js';
import { runUpdateCheck, stopAppUpdateChecker } from '../lib/appUpdate/updater.js';
import {
  enableDebugLogging,
  disableDebugLogging,
  getDebugLogStatus,
  getDebugLogPath,
  type DebugContext,
} from '../lib/debugLogger.js';
import { getCurrentVersion } from '../lib/appUpdate/platform.js';
import { logEvent } from '../lib/systemLog.js';
import { healAllSessions } from '../lib/library/observations.js';
import { SettingsApiKeyCreateBodySchema, SettingsResetDatabaseBodySchema } from '../lib/settingsSchemas.js';
import { SiteBodySchema } from '../lib/observingSiteSchemas.js';
import { isValidTimeZone, scheduleTimeZoneInfo, serverTimeZone } from '../lib/scheduleTimeZone.js';

const router = Router();

// The enum-valued settings above are imported from lib/types/appSettings.ts
// (and UPDATE_CHANNELS from appUpdate/manifest.ts, which also signs the
// manifests published under each channel) so the Zod schemas below and the
// DB read/write coercion in lib/telescopes.ts share one definition instead of
// drifting across hand-copied unions.

const SLIDESHOW_STYLES = ['kenBurns', 'zoomOut', 'mix'] as const;

const SettingsUpdateBodySchema = z.object({
  apiKey: z.string().optional(),
  // The same limits as a site's. Without them an impossible value was stored as "no location" on the default site.
  latitude: SiteBodySchema.shape.latitude,
  longitude: SiteBodySchema.shape.longitude,
  locationName: z.string().optional(),
  timezone: z.string().optional(),
  minAlt: z.number().optional(),
  horizonProfile: z.array(z.number()).length(36).optional(),
  // A wrong-length map would be stored as [] ("whole sky visible"), so reject it
  // here instead of answering 200 and silently erasing the user's mask.
  // [] is the one other legal value: "no mask set", which GET returns for a site
  // without one and the Settings page echoes back on every save. It means "no mask" by
  // design everywhere in the app, so a client that sends it clears a drawn mask on purpose.
  // The browser cannot do that by accident: it saves the whole loaded form and shows no Save
  // button until settings have loaded.
  visibleSkyMap: z.union([z.array(z.boolean()).length(SKY_MAP_CELLS), z.array(z.boolean()).length(0)]).optional(),
  syncEnabled: z.boolean().optional(),
  syncJpg: z.boolean().optional(),
  syncFits: z.boolean().optional(),
  syncThumbnails: z.boolean().optional(),
  syncSubFrames: z.boolean().optional(),
  syncVideos: z.boolean().optional(),
  archiveAllFiles: z.boolean().optional(),
  autoImportInterval: z.number().int().min(0).optional(),
  importJpg: z.boolean().optional(),
  importFits: z.boolean().optional(),
  importThumbnails: z.boolean().optional(),
  importSubFrames: z.boolean().optional(),
  importVideos: z.boolean().optional(),
  onboardingCompleted: z.boolean().optional(),
  prefetchCatalogAssets: z.boolean().optional(),
  planetariumShowInfo: z.boolean().optional(),
  galleryImageSource: z.enum(GALLERY_IMAGE_SOURCES).optional(),
  slideshowRotateCCW: z.boolean().optional(),
  slideshowStyle: z.enum(SLIDESHOW_STYLES).optional(),
  galleryProcessedOnlyDefault: z.boolean().optional(),
  galleryFavoritesDefault: z.boolean().optional(),
  planetariumProcessedOnlyDefault: z.boolean().optional(),
  preferredCatalog: z.enum(PREFERRED_CATALOGS).optional(),
  groupObservingNights: z.boolean().optional(),
  temperatureUnit: z.enum(TEMPERATURE_UNITS).optional(),
  windSpeedUnit: z.enum(WIND_SPEED_UNITS).optional(),
  updateChannel: z.enum(UPDATE_CHANNELS).optional(),
  autoUpdateEnabled: z.boolean().optional(),
  plannerPrefetchEnabled: z.boolean().optional(),
  plannerPrefetchTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  nightlyCatalogPackCheckEnabled: z.boolean().optional(),
  nightlyHousekeepingEnabled: z.boolean().optional(),
  nightlyForecastPrefetchEnabled: z.boolean().optional(),
  nightlyMaintenanceEnabled: z.boolean().optional(),
  // Settings → Telescopes → "Dark/bias validity". Days an archived bias/dark
  // bundle stays valid before the Calibrations page flags it isExpired.
  calibrationExpiryDays: z.number().int().min(1).optional(),
  // Settings → Library → "Signal-to-noise goal": the stacked signal-to-noise that counts as clean, for the hours
  // left per filter on the object page and in Plan My Night.
  snrGoal: z.number().int().min(5).max(1000).optional(),
  // Settings → Library → "Mark new objects": days an object stays New after its first night; 0 = no badge.
  libraryNewDays: z.number().int().min(0).max(365).optional(),
  // Settings → Library → "Credit objects in the same frame". Whether the catalog
  // boards count an object as imaged when it sat inside another object's frame.
  groupCatalogCompanions: z.boolean().optional(),
  // Settings → Integrations → "PixInsight integration". Serves the PixInsight update
  // repository at /plugins/pixinsight/ while on.
  pixinsightEnabled: z.boolean().optional(),
  // Settings → Library → "Stacking and processing". Both on by default; off hides the built-in tool in the web app.
  stackingEnabled: z.boolean().optional(),
  processingEnabled: z.boolean().optional(),
  // Settings → Library → "Object pages". 'media' shows every picture of an object
  // on one page instead of a grid of observations.
  objectPageLayout: z.enum(OBJECT_PAGE_LAYOUTS).optional(),
  annotateAutoSolve: z.boolean().optional(),
  autoMeasureFrames: z.boolean().optional(),
  // Settings → Maintenance → "Analyze unmeasured frames overnight": the nightly pass measures every
  // frame the library still has unmeasured, not only what the import tick reached.
  nightlyFrameAnalysis: z.boolean().optional(),
  // Settings → Telescopes → "Autofocus after going to a target". Optional, so a client that does not know it (an older
  // app, or one whose encoder omits it) leaves the stored value alone.
  autofocusAfterGoto: z.boolean().optional(),
  // Settings → General → "Time zone". The IANA zone every scheduler runs in; empty
  // means not chosen (the site's saved zone, else the server's, applies).
  scheduleTimeZone: z.string().max(64)
    .refine(v => v === '' || isValidTimeZone(v), 'Unknown time zone: use an IANA name such as Europe/Paris')
    .optional(),
  annotateSolarSystem: z.boolean().optional(),
  cometEphemerides: z.boolean().optional(),
});

// The full Settings shape, as returned by GET/PUT. Derived (not hand-copied)
// so the enum fields can never drift from the arrays above: adding a value to
// e.g. TEMPERATURE_UNITS updates the type here and the write-side validation
// in one place. `loadSettings()` parses through this schema, so a value that
// slips past DB-layer coercion (rowToSettings) is caught here instead of
// silently mistyped through the rest of the route.
const SettingsSchema = z.object({
  apiKey: z.string(),
  // Observer location
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  locationName: z.string(),
  timezone: z.string(),
  // Planner visibility
  minAlt: z.number(),
  horizonProfile: z.array(z.number()).length(36), // one per 10° azimuth bucket (0°–350°)
  visibleSkyMap: z.array(z.boolean()), // 288 values (36 az × 8 elevation bands); [] = not set
  skyMapBands: z.number(), // elevation-band count the server supports (8); clients gate the finer grid on this
  syncEnabled: z.boolean(),
  syncJpg: z.boolean(),
  syncFits: z.boolean(),
  syncThumbnails: z.boolean(),
  syncSubFrames: z.boolean(),
  syncVideos: z.boolean(),
  // Global default for "keep files Nebulis has no use for" (see
  // TelescopeProfile.archiveAllFiles for the per-telescope override this
  // seeds). Was accepted by SettingsUpdateBodySchema and persisted, but
  // missing here, so it was silently stripped on every read.
  archiveAllFiles: z.boolean(),
  // Local library import
  autoImportInterval: z.number(), // minutes
  importJpg: z.boolean(),
  importFits: z.boolean(),
  importThumbnails: z.boolean(),
  importSubFrames: z.boolean(),
  importVideos: z.boolean(),
  // Onboarding
  onboardingCompleted: z.boolean(),
  // Offline catalog imagery + Wikipedia descriptions — toggles the bulk
  // prefetch job on the backend so everything renders instantly from cache.
  prefetchCatalogAssets: z.boolean(),
  // Gallery
  planetariumShowInfo: z.boolean(),
  galleryImageSource: z.enum(GALLERY_IMAGE_SOURCES),
  slideshowRotateCCW: z.boolean(),
  slideshowStyle: z.enum(SLIDESHOW_STYLES),
  // Initial state of the "Processed only" filter/toggle on the Image Gallery
  // page and in Slideshow. Both stay user-adjustable per session once
  // opened; this only seeds where they start.
  galleryProcessedOnlyDefault: z.boolean(),
  galleryFavoritesDefault: z.boolean(),
  planetariumProcessedOnlyDefault: z.boolean(),
  // Which catalog nomenclature to prefer for new object folder names when an
  // object has both an NGC/IC and a Caldwell designation. See
  // server/data/catalogAliases.ts for the resolution priority this overrides.
  preferredCatalog: z.enum(PREFERRED_CATALOGS),
  // Whether a session crossing local midnight groups as one observing night
  // or splits into two calendar-date sessions the old way. See
  // server/lib/telescopeFiles.ts (observingNightDate/sessionNightFor/
  // clampToNightSafeTime) — every session-grouping call site in the app
  // inherits this through those three functions.
  groupObservingNights: z.boolean(),
  temperatureUnit: z.enum(TEMPERATURE_UNITS),
  windSpeedUnit: z.enum(WIND_SPEED_UNITS),
  // Desktop auto-update channel.
  updateChannel: z.enum(UPDATE_CHANNELS),
  // Whether the updater checks + pre-downloads automatically. Off by default.
  autoUpdateEnabled: z.boolean(),
  // Nightly maintenance
  plannerPrefetchEnabled: z.boolean(),
  plannerPrefetchTime: z.string(), // HH:MM in observer's local timezone
  plannerPrefetchLastRun: z.number().nullable(), // Unix ms, read-only
  nightlyCatalogPackCheckEnabled: z.boolean(),
  nightlyHousekeepingEnabled: z.boolean(),
  nightlyForecastPrefetchEnabled: z.boolean(),
  nightlyMaintenanceEnabled: z.boolean(),
  nightlyHousekeepingLastRun: z.number().nullable(), // Unix ms, read-only
  nightlyForecastLastRun: z.number().nullable(), // Unix ms, read-only
  calibrationExpiryDays: z.number(),
  snrGoal: z.number(),
  libraryNewDays: z.number(),
  groupCatalogCompanions: z.boolean(),
  pixinsightEnabled: z.boolean(),
  stackingEnabled: z.boolean(),
  processingEnabled: z.boolean(),
  objectPageLayout: z.enum(OBJECT_PAGE_LAYOUTS),
  annotateAutoSolve: z.boolean(),
  autoMeasureFrames: z.boolean(),
  nightlyFrameAnalysis: z.boolean(),
  autofocusAfterGoto: z.boolean(),
  scheduleTimeZone: z.string(),
  annotateSolarSystem: z.boolean(),
  cometEphemerides: z.boolean(),
});

type Settings = z.infer<typeof SettingsSchema>;

const defaultSettings: Settings = {
  apiKey: '',
  latitude: null,
  longitude: null,
  locationName: '',
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  minAlt: 20,
  horizonProfile: Array(36).fill(0),
  visibleSkyMap: [],
  skyMapBands: SKY_MAP_BANDS,
  syncEnabled: true,
  syncJpg: true,
  syncFits: true,
  syncThumbnails: false,
  syncSubFrames: false,
  syncVideos: false,
  archiveAllFiles: false,
  autoImportInterval: 60,
  importJpg: true,
  importFits: false,
  importThumbnails: false,
  importSubFrames: false,
  importVideos: false,
  onboardingCompleted: false,
  prefetchCatalogAssets: true,
  planetariumShowInfo: true,
  galleryImageSource: 'sky-survey',
  slideshowRotateCCW: false,
  slideshowStyle: 'kenBurns',
  galleryProcessedOnlyDefault: false,
  galleryFavoritesDefault: false,
  planetariumProcessedOnlyDefault: false,
  preferredCatalog: 'default',
  groupObservingNights: true,
  temperatureUnit: 'fahrenheit',
  windSpeedUnit: 'mph',
  updateChannel: 'stable',
  autoUpdateEnabled: false,
  plannerPrefetchEnabled: true,
  plannerPrefetchTime: '03:00',
  plannerPrefetchLastRun: null,
  nightlyCatalogPackCheckEnabled: true,
  nightlyHousekeepingEnabled: true,
  nightlyForecastPrefetchEnabled: true,
  nightlyMaintenanceEnabled: true,
  nightlyHousekeepingLastRun: null,
  nightlyForecastLastRun: null,
  calibrationExpiryDays: 180,
  snrGoal: 100,
  libraryNewDays: 7,
  groupCatalogCompanions: true,
  pixinsightEnabled: false,
  stackingEnabled: true,
  processingEnabled: true,
  objectPageLayout: 'media',
  annotateAutoSolve: true,
  autoMeasureFrames: false,
  nightlyFrameAnalysis: false,
  autofocusAfterGoto: true,
  scheduleTimeZone: '',
  annotateSolarSystem: false,
  cometEphemerides: false,
};

// The persistable field list is the request schema's own key set, read off the
// schema instead of hand-copied beside it. The previous literal array had to be
// edited in lockstep with SettingsUpdateBodySchema, and a field added to the
// schema but forgotten here would validate fine and then be silently dropped
// on write. One definition, so that can't happen.
const appFields: readonly string[] = Object.keys(SettingsUpdateBodySchema.shape);

function loadSettings(): Settings {
  const appData = getSettingsData();
  const merged = { ...defaultSettings, ...appData };
  return SettingsSchema.parse(merged);
}

/** True when a submitted settings value matches what's already stored.
 *  horizonProfile and visibleSkyMap are the only non-scalar fields, both plain
 *  arrays where element order is meaningful, so a stringify compare is exact. */
function settingsValueEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return JSON.stringify(a) === JSON.stringify(b);
  return false;
}

/** What GET and PUT answer: the settings with the API key masked, plus two read-only
 *  facts about time zones the General page needs (which zone schedules use now and
 *  why, and the server's own zone, which an unset zone falls back to). */
function settingsResponse(settings: Settings) {
  return {
    ...settings,
    apiKey: settings.apiKey ? `${settings.apiKey.slice(0, 8)}...` : '',
    hasApiKey: !!settings.apiKey,
    scheduleTimeZoneInUse: scheduleTimeZoneInfo(),
    serverTimeZone: serverTimeZone(),
  };
}

router.get('/', (_req: Request, res: Response) => {
  res.apiSuccess(settingsResponse(loadSettings()));
});

// Update settings
router.put('/', requireAdmin, async (req: Request, res: Response) => {
  const parsed = SettingsUpdateBodySchema.safeParse(req.body);
  if (!parsed.success) {
    console.error('[settings PUT] Validation failed:', JSON.stringify(parsed.error.issues));
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const current = loadSettings();
  const updates = parsed.data;

  // Don't overwrite apiKey with masked value
  const masked = current.apiKey ? `${current.apiKey.slice(0, 8)}...` : null;
  if (updates.apiKey && updates.apiKey === masked) delete updates.apiKey;

  // Only allow known fields. Spreading the parsed body into a Record gives a
  // string-indexable view without a cast (an inferred object type carries an
  // implicit index signature), so the loop can walk the schema-derived key
  // list directly.
  const submitted: Record<string, unknown> = { ...updates };
  const currentRecord: Record<string, unknown> = { ...current };
  const filtered: Record<string, unknown> = {};
  for (const key of appFields) {
    if (!(key in submitted)) continue;
    // The web client PUTs the whole settings object on every save, so an
    // untouched field arrives identical to what's already stored. Keep only
    // the fields whose value actually changed, so the write, the audit-log
    // entry, and the flip detection below all reflect the real change set
    // instead of listing all ~40 fields every time.
    if (settingsValueEqual(submitted[key], currentRecord[key])) continue;
    filtered[key] = submitted[key];
  }

  // Only a changed zone is checked: the web client sends every setting on each save, so a bad one stored by an
  // earlier version must not block the rest.
  if (typeof filtered.timezone === 'string' && filtered.timezone !== '' && !isValidTimeZone(filtered.timezone)) {
    res.apiError(422, 'VALIDATION_ERROR', 'Unknown time zone: use an IANA name such as Europe/Paris');
    return;
  }

  // Reverse geolocation: if latitude/longitude are being set without an explicit
  // locationName, look up city/state. The place-search picker supplies its own
  // label (and timezone), so we skip the lookup then to avoid clobbering it with
  // a less specific reverse-geocode and to save the extra network round-trip.
  const hasExplicitName = typeof filtered.locationName === 'string' && filtered.locationName.trim() !== '';
  const lat = filtered.latitude;
  const lon = filtered.longitude;
  if (
    ('latitude' in filtered || 'longitude' in filtered) &&
    typeof lat === 'number' && typeof lon === 'number' &&
    !hasExplicitName
  ) {
    try {
      // Bounded so a slow/unreachable Nominatim can't hang the settings save
      // itself — the reverse lookup is a nicety, not the point of the request.
      // (catalog.ts has a fuller cached copy of this; TODO: share one helper.)
      // User-Agent per Nominatim's usage policy: identifiable app + contact.
      const response = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&zoom=10`, {
        signal: AbortSignal.timeout(5000),
        headers: { 'User-Agent': 'Nebulis/1.0 (astronomy observation app)' },
      });
      if (response.ok) {
        // Nominatim is a third party: narrow its payload instead of asserting
        // it. `str()` also drops non-string field values, so a numeric
        // "state" can't be interpolated into the label as [object Object].
        const data: unknown = await response.json();
        const address = isRecord(data) && isRecord(data.address) ? data.address : {};
        const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : '');
        const city = str(address.city) || str(address.town) || str(address.county) || 'Unknown';
        const state = str(address.state);
        filtered.locationName = state ? `${city}, ${state}` : city;
      }
    } catch (err) {
      console.error('[settings] Reverse geolocation failed:', err);
      // Fall through — locationName stays unchanged
    }
  }

  // Detect prefetch toggle transition BEFORE the write so we can compare
  // the old value to the new one and act only on actual flips.
  const prefetchFlippedOn =
    'prefetchCatalogAssets' in filtered
    && filtered.prefetchCatalogAssets === true
    && current.prefetchCatalogAssets !== true;
  const prefetchFlippedOff =
    'prefetchCatalogAssets' in filtered
    && filtered.prefetchCatalogAssets === false
    && current.prefetchCatalogAssets === true;

  // When onboarding transitions to completed with prefetch enabled, kick off
  // the download. Without this, the DB default of prefetchCatalogAssets=true
  // means the onboarding save is never detected as a "flip on".
  const onboardingJustFinishedWithPrefetch =
    'onboardingCompleted' in filtered
    && filtered.onboardingCompleted === true
    && current.onboardingCompleted !== true
    && (filtered.prefetchCatalogAssets === true
        || (!('prefetchCatalogAssets' in filtered) && current.prefetchCatalogAssets === true));

  if (Object.keys(filtered).length > 0) {
    updateSettingsData(filtered);
    // Where a night starts moved, so session rows written under the other setting are re-bucketed now. A read no
    // longer does this for an indexed library (it would list every folder); it works from the index and the rows.
    if ('groupObservingNights' in filtered && filtered.groupObservingNights !== current.groupObservingNights) {
      try { healAllSessions(); } catch (err) { console.warn('[settings] re-bucketing sessions failed:', err instanceof Error ? err.message : err); }
    }
    // Field names only, never values — several of these (apiKey, network
    // credentials) are secrets and don't belong in an audit trail.
    logEvent({
      category: 'settings',
      event: 'updated',
      message: `Updated settings: ${Object.keys(filtered).join(', ')}.`,
      userId: req.userId,
      username: req.username,
      ip: req.ip ?? req.socket.remoteAddress,
      metadata: { changedFields: Object.keys(filtered) },
    });
  }

  // Legacy clients (native builds that predate observing sites) PUT the seven
  // location/sky fields directly here instead of through /sites. Route
  // whichever of them were sent into the default site so it stays the source
  // of truth; updateSite's own syncDefaultSiteToAppSettings call re-mirrors
  // them back onto appSettings immediately after, so the two never diverge.
  // Without this, the write above would stick only until the next site edit,
  // when the mirror would silently revert it.
  const siteUpdate: Partial<ObservingSite> = {};
  // locationName (appSettings) renames to `name` on ObservingSite.
  if ('locationName' in filtered && typeof filtered.locationName === 'string') {
    siteUpdate.name = filtered.locationName;
  }
  // Gate on `filtered` (the changed set) so an unrelated settings save doesn't
  // rewrite the default site every time, but read the value off the parsed
  // body: `updates` is already Zod-validated, so each field arrives with the
  // exact type ObservingSite wants and needs no assertion.
  if ('latitude' in filtered && updates.latitude !== undefined) siteUpdate.latitude = updates.latitude;
  if ('longitude' in filtered && updates.longitude !== undefined) siteUpdate.longitude = updates.longitude;
  if ('timezone' in filtered && updates.timezone !== undefined) siteUpdate.timezone = updates.timezone;
  if ('minAlt' in filtered && updates.minAlt !== undefined) siteUpdate.minAlt = updates.minAlt;
  if ('horizonProfile' in filtered && updates.horizonProfile !== undefined) siteUpdate.horizonProfile = updates.horizonProfile;
  if ('visibleSkyMap' in filtered && updates.visibleSkyMap !== undefined) siteUpdate.visibleSkyMap = updates.visibleSkyMap;
  if (Object.keys(siteUpdate).length > 0) {
    updateSite(getDefaultSite().id, siteUpdate);
  }

  if (prefetchFlippedOn || onboardingJustFinishedWithPrefetch) {
    startPrefetch({ packsOnly: true });
  } else if (prefetchFlippedOff) {
    cancelPrefetch();
  }

  // Turning auto-update on kicks an immediate check (which also re-arms the
  // periodic poll); turning it off stops the poll. Manual checks are unaffected.
  if ('autoUpdateEnabled' in filtered && filtered.autoUpdateEnabled !== current.autoUpdateEnabled) {
    if (filtered.autoUpdateEnabled) void runUpdateCheck();
    else stopAppUpdateChecker();
  } else if (
    // Switching channels while auto-update is on re-polls the new channel's
    // manifest right away so the banner reflects the choice.
    'updateChannel' in filtered
    && filtered.updateChannel !== current.updateChannel
    && current.autoUpdateEnabled
  ) {
    void runUpdateCheck();
  }

  // Restart nightly scheduler when its config changes
  if ('plannerPrefetchEnabled' in filtered || 'plannerPrefetchTime' in filtered ||
      'nightlyCatalogPackCheckEnabled' in filtered ||
      'nightlyHousekeepingEnabled' in filtered || 'nightlyForecastPrefetchEnabled' in filtered ||
      'nightlyMaintenanceEnabled' in filtered) {
    restartPlannerNightlyScheduler();
  }

  res.apiSuccess(settingsResponse(loadSettings()));
});

// Run the nightly maintenance batch now, on demand. Respects the master
// toggle: maintenance off means nothing runs, even manually (matches the UI,
// which hides "Run now" while the switch is off). The work runs in the
// background; the client refetches settings to see updated last-run times.
router.post('/nightly/run', requireAdmin, (_req: Request, res: Response) => {
  if (!loadSettings().nightlyMaintenanceEnabled) {
    res.apiError(409, 'MAINTENANCE_DISABLED', 'Nightly maintenance is turned off. Turn it on to run it now.');
    return;
  }
  const started = triggerNightlyMaintenance();
  if (!started) {
    res.apiError(409, 'ALREADY_RUNNING', 'Nightly maintenance is already running.');
    return;
  }
  res.apiSuccess({ started: true });
});

// ─── Personal API keys ───────────────────────────────────────────────────────
// A key acts as its owner with the owner's role (a viewer's key is read-only).
// Any signed-in user manages their own keys; admins can also list and revoke
// everyone's. Keys cannot mint or revoke keys themselves: a leaked key must not
// be able to plant a longer-lived replacement, so these need a sign-in session.

/** The signed-in user's id, or null after sending the 401/403 response. */
function requireSignedInSession(req: Request, res: Response): string | null {
  if (!req.userId) {
    res.apiError(401, 'UNAUTHORIZED', 'Sign in to manage API keys');
    return null;
  }
  if (req.viaApiKey) {
    res.apiError(403, 'API_KEY_NOT_ALLOWED', 'API keys cannot manage API keys. Sign in to the web app instead.');
    return null;
  }
  // A paired device (a borrowed TV or phone) must not be able to plant a key that outlives "Disconnect device".
  if (req.viaDeviceToken) {
    res.apiError(403, 'DEVICE_TOKEN_NOT_ALLOWED', 'A paired device cannot manage API keys. Sign in to the web app instead.');
    return null;
  }
  return req.userId;
}

router.get('/api-keys', (req: Request, res: Response) => {
  const userId = requireSignedInSession(req, res);
  if (userId === null) return;
  if (req.query.scope === 'all') {
    if (req.userRole !== 'admin') {
      res.apiError(403, 'FORBIDDEN', 'Only admins can list every key');
      return;
    }
    res.apiSuccess({ keys: getAllApiKeys(), max: MAX_API_KEYS_PER_USER });
    return;
  }
  res.apiSuccess({ keys: getUserApiKeys(userId), max: MAX_API_KEYS_PER_USER });
});

router.post('/api-keys', strictRateLimiter, (req: Request, res: Response) => {
  const userId = requireSignedInSession(req, res);
  if (userId === null) return;
  const parsed = SettingsApiKeyCreateBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(400, 'INVALID_BODY', 'name must be at most 50 characters');
    return;
  }
  if (getUserApiKeys(userId).length >= MAX_API_KEYS_PER_USER) {
    res.apiError(409, 'LIMIT_REACHED', `You can have up to ${MAX_API_KEYS_PER_USER} API keys. Revoke one first.`);
    return;
  }
  const created = createApiKeyForUser(userId, parsed.data.name ?? '');
  logEvent({
    category: 'auth',
    event: 'api_key_created',
    level: 'info',
    message: `${req.username ?? userId} created API key "${created.name}" (${created.keyPrefix}).`,
    userId: req.userId,
    username: req.username,
    ip: req.ip ?? req.socket.remoteAddress,
  });
  // The full key is returned once; only its hash is stored.
  res.apiSuccess(created);
});

router.delete('/api-keys/:id', (req: Request, res: Response) => {
  const userId = requireSignedInSession(req, res);
  if (userId === null) return;
  const id = String(req.params.id);
  const asAdmin = req.userRole === 'admin';
  if (!revokeApiKey(id, userId, asAdmin)) {
    res.apiError(404, 'NOT_FOUND', 'API key not found');
    return;
  }
  logEvent({
    category: 'auth',
    event: 'api_key_revoked',
    level: 'info',
    message: `${req.username ?? req.userId} revoked API key ${id}.`,
    userId: req.userId,
    username: req.username,
    ip: req.ip ?? req.socket.remoteAddress,
  });
  res.apiSuccess({ revoked: true, id });
});

// Generate a new API key
router.post('/generate-api-key', requireAdmin, (req: Request, res: Response) => {
  const newKey = `shub_${crypto.randomBytes(24).toString('hex')}`;
  setApiKey(newKey);
  logEvent({
    category: 'auth',
    event: 'api_key_generated',
    level: 'warning',
    message: 'Generated a new API key.',
    userId: req.userId,
    username: req.username,
    ip: req.ip ?? req.socket.remoteAddress,
  });

  // Return the full key once — it won't be shown again
  res.apiSuccess({
    apiKey: newKey,
    message: 'Save this key. It will not be shown again. Use it in X-API-Key header or Authorization: Bearer header.',
  });
});

// Revoke API key
router.delete('/api-key', requireAdmin, (req: Request, res: Response) => {
  setApiKey('');
  logEvent({
    category: 'auth',
    event: 'api_key_revoked',
    level: 'warning',
    message: 'Revoked the API key.',
    userId: req.userId,
    username: req.username,
    ip: req.ip ?? req.socket.remoteAddress,
  });
  res.apiSuccess({ revoked: true });
});

// Reset database — purge all data except settings
router.delete('/reset-database', requireAdmin, strictRateLimiter, async (req: Request, res: Response) => {
  const libraryDir = getLibraryDir();
  const parsed = SettingsResetDatabaseBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(400, 'CONFIRMATION_REQUIRED', 'You must send { "confirmation": "delete" } to confirm');
    return;
  }

  // Logged before the purge runs, not after: this is destructive enough that
  // the audit trail should exist even if the process crashes partway through.
  logEvent({
    category: 'storage',
    event: 'database_reset',
    level: 'error',
    message: 'Reset the database: purged all library data, kept settings and users.',
    userId: req.userId,
    username: req.username,
    ip: req.ip ?? req.socket.remoteAddress,
  });

  try {
    // 0. Snapshot the database first so the library records can be recovered
    // (see docs/DOWNGRADE.md). Best effort: a failed snapshot must not make the
    // reset impossible, but it is logged.
    try {
      createManualDatabaseBackup();
    } catch (backupErr) {
      console.warn('[reset-database] pre-reset backup failed:', backupErr instanceof Error ? backupErr.message : backupErr);
    }

    // 1. Purge database tables (keep settings, users, telescope profiles)
    resetLibraryData();

    // 2. Remove local data directories
    // Guard the library dir: only delete it when the marker confirms this
    // directory belongs to this install. If the path is stale (e.g. a
    // relocated external drive that is no longer mounted), skip deletion to
    // avoid recursively removing an unrelated path.
    let libraryRemoved = false;
    // Why the image folder was not removed, so the answer can say so instead of a bare "reset".
    let libraryKept: string | null = null;
    let libraryRemoveError: string | null = null;
    if (await isLibraryAvailable()) {
      const removable = canRemoveLibraryTree(libraryDir);
      if (removable.ok) {
        try {
          // force: a folder that is already gone is fine; any other failure is reported below.
          fs.rmSync(libraryDir, { recursive: true, force: true });
          libraryRemoved = true;
        } catch (rmErr) {
          libraryRemoveError = rmErr instanceof Error ? rmErr.message : String(rmErr);
          console.error(`[reset-database] could not fully remove ${libraryDir}: ${libraryRemoveError}`);
        }
      } else {
        libraryKept = removable.reason;
        console.warn(`[reset-database] left ${libraryDir} in place: ${removable.reason}`);
      }
    } else {
      libraryKept = 'The image folder is not available (a drive may be disconnected).';
    }
    // The dirs below are always under DATA_DIR which the server controls.
    const serverDirsToRemove = [
      path.join(DATA_DIR, 'thumbnails'),
      path.join(DATA_DIR, 'sky-cache'),
      path.join(DATA_DIR, 'tle-archive'),
      path.join(DATA_DIR, 'cache'),
    ];
    for (const dir of serverDirsToRemove) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch { /* directory may not exist */ }
    }

    // sky-cache was just wiped above, so any catalog pack installs recorded
    // in the DB no longer match what's on disk. Without this, the installer
    // sees a matching version in catalogPackState and skips re-downloading
    // forever, leaving the catalog board to limp along on the slow one-by-one
    // CDS live-fetch fallback instead of the real bundled packs.
    clearPackState();

    // 3. Remove the TLE catalog cache file
    try {
      fs.unlinkSync(path.join(DATA_DIR, 'tle-catalog.json'));
    } catch { /* may not exist */ }

    // 4. Recreate the thumbnails cache directory so image generation works
    //    immediately without a server restart. The server initializes
    //    THUMBNAILS_DIR with mkdirSync at startup; rmSync above deletes it,
    //    leaving requests broken until the directory is restored.
    try {
      fs.mkdirSync(path.join(DATA_DIR, 'thumbnails'), { recursive: true });
    } catch { /* best effort */ }

    // 5. If the library lives on a non-default (external) drive, recreate the
    //    directory and marker so the app knows the drive is still connected.
    //    Without this, isLibraryAvailable() returns false and the "reconnect
    //    your drive" banner appears even though the drive was never disconnected.
    if (!isDefaultLocation() && libraryRemoved) {
      try {
        fs.mkdirSync(libraryDir, { recursive: true });
        writeMarker(libraryDir, getLibraryId());
      } catch { /* best effort — drive may have been removed between purge and here */ }
    }

    if (libraryRemoveError !== null) {
      res.apiError(
        500,
        'RESET_PARTIAL',
        `The database was reset, but the image folder could not be fully removed. Some files may remain at ${libraryDir}. ${libraryRemoveError}`,
      );
      return;
    }

    console.log('[settings] Database reset completed — all data purged, settings preserved');
    res.apiSuccess({ reset: true, ...(libraryKept !== null ? { libraryKept } : {}) });
  } catch (err) {
    console.error('[settings] Database reset failed:', err);
    res.apiError(500, 'RESET_FAILED', 'Failed to reset database');
  }
});

// ─── Debug logging ──────────────────────────────────────────────────────────

router.get('/debug-logging/status', requireAdmin, (_req: Request, res: Response) => {
  res.apiSuccess(getDebugLogStatus());
});

router.post('/debug-logging/enable', requireAdmin, (_req: Request, res: Response) => {
  const { version, build } = getCurrentVersion();
  const appVersion = build > 0 ? `${version} (${build})` : version;

  let settings: Record<string, unknown> | undefined;
  try {
    const s = getSettingsData();
    settings = {
      importJpg: s.importJpg,
      importFits: s.importFits,
      importSubFrames: s.importSubFrames,
      importThumbnails: s.importThumbnails,
      importVideos: s.importVideos,
      syncEnabled: s.syncEnabled,
      autoImportInterval: s.autoImportInterval,
    };
  } catch { /* best-effort */ }

  // Configured telescopes, credential-free. SMB username and password are
  // deliberately omitted; host/share/localPath are kept because they are needed
  // to reason about connection problems and are not secrets.
  let telescopes: DebugContext['telescopes'];
  try {
    telescopes = getAllProfiles().map(p => ({
      name: p.name,
      model: p.model,
      kind: p.kind,
      connectionType: p.connectionType,
      ...(p.connectionType === 'local'
        ? { localPath: p.localPath }
        : { hostname: p.hostname, shareName: p.shareName }),
      autoImportEnabled: p.autoImportEnabled,
      autoImportInterval: p.autoImportInterval,
      archived: p.archivedAt !== null,
      importJpg: p.importJpg,
      importFits: p.importFits,
      importThumbnails: p.importThumbnails,
      importSubFrames: p.importSubFrames,
      importVideos: p.importVideos,
    }));
  } catch { /* best-effort */ }

  let dbStats: { objects: number; sessions: number; files: number } | undefined;
  try {
    dbStats = getLibraryDbStats();
  } catch { /* best-effort */ }

  res.apiSuccess(enableDebugLogging({
    appVersion,
    libraryDir: getLibraryDir(),
    dataDir: DATA_DIR,
    libraryLocationType: isNetworkLocation() ? 'network' : 'local',
    libraryState: describeLibraryState(),
    settings,
    telescopes,
    dbStats,
  }));
});

function describeLibraryState(): { current: string; history: readonly { at: string; text: string }[] } {
  const last = getLastLibraryAvailability();
  const current = !last
    ? 'not checked yet'
    : last.available
      ? `available (checked ${new Date(last.checkedAt).toISOString()})`
      : `unavailable: ${last.step}. ${last.detail ?? ''}${last.connectError ? ` Connect: ${last.connectError}` : ''} (checked ${new Date(last.checkedAt).toISOString()})`;
  return { current, history: getLibraryAvailabilityHistory() };
}

router.post('/debug-logging/disable', requireAdmin, (_req: Request, res: Response) => {
  res.apiSuccess(disableDebugLogging());
});

router.get('/debug-logging/download', requireAdmin, (_req: Request, res: Response) => {
  const logPath = getDebugLogPath();
  if (!logPath) {
    res.apiError(404, 'NOT_FOUND', 'No debug log file is available. Enable debug logging and run an import first.');
    return;
  }
  const filename = `${path.basename(logPath)}.gz`;
  res.setHeader('Content-Type', 'application/gzip');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  const readStream = fs.createReadStream(logPath);
  const gzip = zlib.createGzip();
  readStream.on('error', (err) => {
    console.error('[settings] Debug log download error:', err.message);
    if (!res.headersSent) {
      res.apiError(500, 'STREAM_ERROR', 'Failed to read debug log file');
    }
  });
  readStream.pipe(gzip).pipe(res);
});

export { router as settingsRouter };
