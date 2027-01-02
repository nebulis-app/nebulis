// Pure env-var set with no DB/fs side effects; must run before any async fs /
// sharp call initializes libuv's threadpool, hence it leads the import list.
import './lib/threadpool.js';
// Must run before paths.ts/db.ts open the database: handles `--reset-password`
// / `--list-users` and exits before the DB is created. No-op on normal boot.
import './lib/recoveryCli.js';
// Must run before db.ts, which would make a new, empty database where one was lost.
import { startupFinished } from './lib/databaseGuardBoot.js';
import './lib/logger.js'; // sets up file logging and crash capture for normal boot
import { log } from './lib/logger.js';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { apiEnvelope } from './middleware/apiEnvelope.js';
import { apiAuth } from './middleware/auth.js';
import { correlationMiddleware } from './middleware/correlation.js';
import { apiRateLimiter, beforeAuthRateLimiter } from './middleware/rateLimit.js';
import { telescopeRouter } from './routes/telescope.js';
import { catalogRouter } from './routes/catalog.js';
import { settingsRouter } from './routes/settings.js';
import { openapiRouter } from './routes/openapi.js';
import { storageRouter } from './routes/storage.js';
import { notesRouter } from './routes/notes.js';
import { objectNotesRouter } from './routes/objectNotes.js';
import { telescopesRouter } from './routes/telescopes.js';
import { telescopeControlRouter } from './routes/telescopeControl.js';
import { telescopeScopeRouter } from './routes/telescopeScope.js';
import { seestarKeyRouter } from './routes/seestarKey.js';
import { legacySeestarAlias } from './routes/seestarLegacy.js';
import { liveStackRouter } from './routes/liveStack.js';
import { planRunRouter } from './routes/planRun.js';
import { sitesRouter } from './routes/sites.js';
import { alertsRouter } from './routes/alerts.js';
import { forecastRouter } from './routes/forecast.js';
import { authRouter } from './routes/auth.js';
import { oidcRouter } from './routes/oidc.js';
import { observationsRouter } from './routes/observations.js';
import { libraryRouter } from './routes/library.js';
import { libraryStacksRouter } from './routes/libraryStacks.js';
import { uploadsRouter } from './routes/uploads.js';
import { annotateRouter } from './routes/annotate.js';
import { restoreSpaceStrippedFolders, repairAliasDirectories, sweepStaleTmpFiles } from './lib/library/objects.js';
import { backfillLibraryFiles, migrateLinkedCaptureDates, rebuildFromManifests } from './lib/library/libraryFiles.js';
import { healLateStackNights } from './lib/library/observations.js';
import { reconcileLayoutFromDisk } from './lib/library/libraryLayout.js';
import { importLegacyOriginalBackups } from './lib/library/replaceFile.js';
import { isLibraryAvailable, reconcilePinnedLibraryConfig } from './lib/libraryPath.js';
import { purgeSampleObject } from './lib/library/sampleLibrary.js';
import { setDistCacheHeaders } from './lib/staticAssets.js';
import { compressResponses } from './lib/compression.js';
import { CSP_DIRECTIVES } from './lib/csp.js';
import { skyPageHeaders } from './lib/skyPage.js';
import { spaFallback } from './middleware/spaFallback.js';
import { plannerRouter } from './routes/planner.js';
import { skyEventsRouter } from './routes/skyEvents.js';
import { gearRouter } from './routes/gear.js';
import { albumsRouter } from './routes/albums.js';
import { sharesRouter } from './routes/shares.js';
import { createShareApp, shareOnlyGate, startShareSweeper } from './lib/share/publicPages.js';
import { journalRouter } from './routes/journal.js';
import { seasonRouter } from './routes/season.js';
import { stopAllAsiairLive } from './lib/asiair/live.js';
import { plannedSessionsRouter } from './routes/plannedSessions.js';
import { wishlistRouter } from './routes/wishlist.js';
import { pluginsRouter } from './routes/plugins.js';
import { booksRouter } from './routes/books.js';
import { projectsRouter } from './routes/projects.js';
import { boardRouter } from './routes/board.js';
import { imageEditsRouter } from './routes/imageEdits.js';
import { clientMetricsRouter } from './routes/clientMetrics.js';
import { reportsRouter } from './routes/reports.js';
import { preferencesRouter } from './routes/preferences.js';
import { pairRouter } from './routes/pair.js';
import { devicesRouter } from './routes/devices.js';
import { metaRouter } from './routes/meta.js';
import { catalogsRouter } from './routes/catalogs.js';
import { exploreRouter } from './routes/explore.js';
import { systemLogRouter } from './routes/systemLog.js';
import { healthDetailsRouter } from './routes/healthDetails.js';
import { pixinsightRepoRouter } from './routes/pixinsightRepo.js';
import { startPackUpdateChecker } from './lib/catalogPack/updater.js';
import { startPlannerNightlyScheduler } from './lib/plannerNightlyPrefetch.js';
import { startArchiveScheduler } from './lib/archive/archiveScheduler.js';
import { runPostImport } from './lib/library/postImport.js';
import { startEventLoopMonitor } from './lib/eventLoopMonitor.js';
import { startForecastRefresh } from './lib/forecastCache.js';
import { startLinkedSourceScheduler } from './lib/library/linkedSourceScheduler.js';
import { removeOrphanedLinkedFiles } from './lib/library/librarySources.js';
import { startAutoSolveScheduler } from './lib/annotate/autoSolve.js';
import { startAutoMeasureScheduler } from './lib/frameAnalysis/autoMeasure.js';
import { startUploadExpiryScheduler } from './lib/library/chunkedUploads.js';
import { startAlerts } from './lib/alerts/index.js';
import { startScopeRecorder } from './lib/seestar/scopeRecorder.js';
import { startScopeAutoSync } from './lib/seestar/scopeAutoSync.js';
import { startScopeAutoCleanup } from './lib/seestar/scopeAutoCleanup.js';
import { startArmCloseWatcher } from './lib/seestar/armCloseWatcher.js';
import { startRunAdoption } from './lib/seestar/native/adoption.js';
import { backfillSessionFocals } from './lib/library/sessionOptics.js';
import { startAppUpdateChecker } from './lib/appUpdate/updater.js';
import { prewarmThumbnails, repairMilkyWayObjects } from './lib/catalogPrefetch.js';
import { DATA_DIR, LOGS_DIR } from './lib/paths.js';
import { satelliteCatalog, startSatelliteCatalogRefresh } from './lib/satelliteCatalog.js';
import { satelliteFileHandler } from './lib/stellariumSatellites.js';
import { skySources } from './lib/stellariumSearch.js';
import { satelliteRouter } from './routes/satellite.js';
import { getInstanceId } from './lib/instanceId.js';
import { getAdvertisedHost, getAdvertisedPort, isRunningInContainer } from './lib/lanAddress.js';
import { getLearnedPublishedPort, learnPublishedPort } from './lib/publishedPort.js';
import { isRecord, parseJsonRecord } from './lib/typeGuards.js';
import { redactUrl } from './lib/logSafe.js';
import { scheduleAutoImport, purgeJunkFiles, purgeStaleImportTmp, scheduleImportTmpCleanup } from './lib/localLibrary.js';
import { isTelescopeOnline } from './lib/smbCache.js';
import { pickDefaultTarget } from './lib/telescopes.js';
import { runMigration } from './lib/migrate.js';
import { createShutdown, createRequestTracker, DEFAULT_GRACE_MS } from './lib/shutdown.js';
import { isLibraryBusy } from './lib/libraryBusy.js';
import { cancelImport } from './lib/library/import.js';
import { isArchiveRunning } from './lib/archive/archiveCopy.js';
import { cancelArchiveRun } from './lib/archive/archivePipeline.js';
import db, { startupBackupOutcome } from './lib/db.js';
import { logEvent } from './lib/systemLog.js';
import { resolveUnder, safeCdnRelPath } from './lib/stellariumCdnPath.js';
import { StellariumCdnCache, cacheLimitFromEnv, isPlausibleTilePath } from './lib/stellariumCdn.js';
import { isStacking, recoverStacksOnBoot, stopStacks } from './lib/stacking/stackJobs.js';
import { tightenDataPermissions } from './lib/dataPermissions.js';
import fs from 'fs';
import dgram from 'dgram';
import { spawn } from 'child_process';
import Bonjour from 'bonjour-service';
import { emptyLibraryTrash } from './lib/library/libraryTrash.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Run one-time migration from JSON files if needed (schema already created by db.ts import)
runMigration();

// If LIBRARY_DIR pins the library location, clear any stale relocation stored in
// the database (e.g. a Windows path from a DB copied off another machine). Runs
// before any route can read the library config.
reconcilePinnedLibraryConfig();

const app = express();

// Compress before anything writes a body: the SPA bundles, the HTML shell and
// every /api JSON response. Why gzip, and why not brotli, is in
// server/lib/compression.ts.
app.use(compressResponses);

const PORT = process.env.PORT || 3002;
// Set by the Import Lab (tests/e2e-real, docker/lab): a throwaway server must not advertise itself
// on the LAN, bind the discovery port, or phone home. Unset in every real deployment.
const TEST_MODE = process.env.NEBULIS_TEST_MODE === '1';

// Trust only the immediately upstream proxy (e.g. a Docker gateway or a
// reverse proxy the operator puts in front of Nebulis) — and only when the
// operator confirms one is actually there via TRUST_PROXY=1. Most default
// deployments (native install, or docker-compose.yml's direct port mapping)
// have no reverse proxy in front, so req.ip is the real client's socket
// address; trusting X-Forwarded-For unconditionally would let a direct LAN
// client spoof any IP and walk straight through the rate limiters and the
// login lockout in middleware/auth.ts. Limiting to 1 hop (when enabled)
// prevents spoofing further upstream of that one legitimate proxy.
if (process.env.TRUST_PROXY === '1') {
  app.set('trust proxy', 1);
}

// Read version from the package.json stub written by the build script (same
// candidate list as meta.ts so the startup log matches what /meta/version returns).
function readAppVersion(): string {
  const candidates = [
    path.resolve(__dirname, '..', '..', 'package.json'),
    path.resolve(__dirname, '..', 'package.json'),
    path.resolve(__dirname, 'package.json'),
    path.resolve(path.dirname(process.execPath), 'package.json'),
  ];
  for (const p of candidates) {
    try {
      // A package.json on disk is untrusted input as far as the compiler is
      // concerned: parse it into a record with a real guard, then read each
      // field behind its own typeof check.
      const pkg = parseJsonRecord(fs.readFileSync(p, 'utf8'));
      if (pkg && typeof pkg.version === 'string') {
        const build = typeof pkg.buildNumber === 'number' ? ` (${pkg.buildNumber})` : '';
        return pkg.version + build;
      }
    } catch { /* try next */ }
  }
  return '?';
}
const APP_VERSION = readAppVersion();

// The signing secret, data key and database must not be readable by other accounts on this machine.
{
  const tightened = tightenDataPermissions(DATA_DIR);
  if (tightened.length > 0) {
    logEvent({
      category: 'system',
      event: 'data_permissions_tightened',
      message: `Restricted ${tightened.length} private file${tightened.length === 1 ? '' : 's'} in the data folder to the owner only.`,
      metadata: { files: tightened.map(f => path.basename(f)) },
    });
  }
}

// Record the pre-upgrade database snapshot taken during db.ts init (before the
// schema migrations ran). Done here, not in dbBackup.ts, because the system log
// needs its table to exist first.
if (startupBackupOutcome.status === 'created') {
  const { backup, previousVersion, pruned } = startupBackupOutcome;
  logEvent({
    category: 'system',
    event: 'db_backup_created',
    message:
      `Saved a database backup before upgrading from ${previousVersion ?? 'an earlier version'} ` +
      `to ${APP_VERSION}: ${backup.name}.`,
    metadata: { backupName: backup.name, sizeBytes: backup.sizeBytes, previousVersion, currentVersion: APP_VERSION, pruned },
  });
} else if (startupBackupOutcome.status === 'failed') {
  logEvent({
    category: 'system',
    event: 'db_backup_failed',
    level: 'error',
    message:
      `Could not save a database backup before applying version ${APP_VERSION}: ` +
      `${startupBackupOutcome.error}. Check free disk space. The server started normally.`,
    metadata: {
      error: startupBackupOutcome.error,
      previousVersion: startupBackupOutcome.previousVersion,
      currentVersion: APP_VERSION,
    },
  });
}

// --- Global middleware ---

// Correlation ID: must run before timing so the request log line carries
// requestId and before downstream handlers that may emit their own logs.
app.use(correlationMiddleware);
const IN_CONTAINER = isRunningInContainer();

// Counts open requests so a shutdown can wait for them (lib/shutdown.ts).
const requestTracker = createRequestTracker();
app.use(requestTracker.middleware);

// Shared album pages. The gate comes first, so a request to the public share
// name reaches nothing else; both sit ahead of the request log, which would
// otherwise record each link's secret.
app.use(shareOnlyGate);
app.use('/s', createShareApp());

// Request timing logger
app.use((req, res, next) => {
  const start = Date.now();
  // Captured now, not read inside the finish handler below: Express mutates
  // req.url/req.path as it descends into app.use('/api/v1', v1) (stripping the
  // mount prefix so the sub-router matches relative paths), and only restores it
  // when next() unwinds back up through that layer. A terminal route handler
  // (e.g. res.json(...)) never calls next(), so req.path stays permanently
  // stripped to something like "/health" for the rest of the request — by the
  // time 'finish' fires, .startsWith('/api') is always false. That silently
  // dropped every fast request from this log, leaving only the >500ms fallback
  // to catch anything at all.
  const requestPath = req.path;
  res.on('finish', () => {
    const ms = Date.now() - start;
    // Fast successful reads are polling noise (status, update and location
    // checks every 15-30s per open tab) and bury the lines that matter. Keep
    // errors, slow requests and anything that changes state.
    const isRead = req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS';
    const notable = ms > 500 || res.statusCode >= 400 || !isRead;
    if (notable && (ms > 500 || requestPath.startsWith('/api'))) {
      log.info(
        { method: req.method, path: requestPath, status: res.statusCode, ms },
        `${req.method} ${requestPath} ${res.statusCode} (${ms}ms)`,
      );
    }
  });
  next();
});

// CORS allowlist: localhost (any port), LAN IPs (RFC1918), and *.local mDNS
// hostnames. Reflecting an arbitrary Origin while sending credentials lets any
// malicious page in the user's browser make authenticated calls to this server.
function isAllowedOrigin(origin: string): boolean {
  try {
    const u = new URL(origin);
    const h = u.hostname;
    if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]') return true;
    if (h.endsWith('.local')) return true;
    // RFC1918 private ranges
    const ipMatch = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
    if (ipMatch) {
      const a = Number(ipMatch[1]);
      const b = Number(ipMatch[2]);
      if (a === 10) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
    }
    return false;
  } catch {
    return false;
  }
}

app.use(cors((req, cb) => {
  const origin = req.header('Origin');
  const corsOptions = {
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-API-Key', 'X-Client-Platform'],
    exposedHeaders: ['X-Request-Id', 'X-API-Version'],
    credentials: true,
  };
  // No Origin header → non-browser client (curl, native app). Allow.
  if (!origin) return cb(null, { ...corsOptions, origin: true });
  // Same-origin: vite emits module scripts which send Origin even on
  // same-origin loads. Without this, hosting on any public IP/hostname (not
  // covered by the RFC1918/.local allowlist) makes the SPA bundle requests
  // 500 from the CORS error.
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const reqHost = (req.headers.host ?? '').toLowerCase();
    if (originHost && originHost === reqHost) {
      return cb(null, { ...corsOptions, origin: true });
    }
  } catch { /* fall through */ }
  if (isAllowedOrigin(origin)) return cb(null, { ...corsOptions, origin: true });
  // Reject without throwing: returning `origin: false` omits CORS headers
  // (browser will block the response, but the server doesn't 500). Throwing
  // here would surface as a 500 HTML error page for every blocked asset.
  return cb(null, { ...corsOptions, origin: false });
}));

// Bumped from default 100 KB so bulk-upload requests carrying a parallel
// `relativePaths` JSON array (up to 500 files × deep paths) aren't silently
// truncated. Anything legitimately larger should use multipart upload.
app.use(express.json({ limit: '5mb' }));

// Security headers — CSP is tuned to what the SPA actually loads:
//   - Google Fonts (style + font sources)
//   - Esri ArcGIS basemap tiles via Leaflet (img-src) — the observation
//     location map and the observations world map. Replaced CARTO, whose free
//     tile CDN (*.basemaps.cartocdn.com) now needs a paid API key. Keep this in
//     sync with the tile URLs in src/components/ObservationMap.tsx and
//     ObservationsWorldMap.tsx.
//   - data: and blob: URLs for local file-upload previews and the image editor's preview (img-src)
// HSTS is intentionally omitted — this app runs over HTTP on local networks.
app.use(helmet({
  strictTransportSecurity: false,
  contentSecurityPolicy: { directives: CSP_DIRECTIVES },
}));

app.use((_req, res, next) => {
  res.set('X-API-Version', '1.0.0');
  next();
});

// --- Versioned API (v1) ---

const v1 = express.Router();

v1.use(apiEnvelope);
v1.use(beforeAuthRateLimiter);
v1.use(apiAuth);
v1.use(apiRateLimiter);
// In a container, the port the web app is opened on is the host's published port, which
// discovery has to hand out (server/lib/publishedPort.ts). Outside one, PORT is already right.
if (IN_CONTAINER) v1.use(learnPublishedPort);

// Health
v1.get('/health', (_req, res) => {
  const checks: Record<string, boolean> = {};

  // SQLite probe
  try {
    db.prepare('SELECT 1').get();
    checks.database = true;
  } catch {
    checks.database = false;
  }

  // DATA_DIR writable probe
  try {
    const probe = `${DATA_DIR}/.health-probe`;
    fs.writeFileSync(probe, '1');
    fs.unlinkSync(probe);
    checks.dataDir = true;
  } catch {
    checks.dataDir = false;
  }

  const allHealthy = Object.values(checks).every(Boolean);
  if (!allHealthy) {
    // Body includes `ok` explicitly so apiEnvelope's wrappedJson passes it
    // through unmodified (its wrapping branch only fires when `ok` is absent).
    // Without this, the 503 status made the wrapper treat the whole body as
    // an error, discarding `checks` and stringifying `error: null` into the
    // literal message "null" — the one time this endpoint is actually useful
    // for diagnosis, it said nothing.
    res.status(503).json({
      ok: false,
      data: { status: 'degraded', checks, uptime: process.uptime(), timestamp: new Date().toISOString() },
      error: { code: 'SERVICE_UNAVAILABLE', message: 'One or more health checks failed.' },
    });
    return;
  }

  res.apiSuccess({
    status: 'healthy',
    checks,
    // The build that actually answered (same string the startup log prints), not a fixed placeholder:
    // support reads this to match a running install to a release and its build number.
    version: APP_VERSION,
    instanceId: getInstanceId(),
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    telescopeOnline: isTelescopeOnline(pickDefaultTarget()),
  });
});

// Discovery
v1.get('/', (_req, res) => {
  res.apiSuccess({
    name: 'Nebulis API',
    version: '1.0.0',
    description: 'REST API for browsing and managing astronomical images from ZWO SeeStar smart telescopes.',
    features: [
      'Object gallery with catalog enrichment',
      'Session browsing (date-grouped from filenames)',
      'FITS file viewing and header inspection',
      'ZIP download/export',
      'Storage dashboard',
      'Observation notes/log',
      'Multi-telescope profiles',
      'Side-by-side comparison support',
      'Share-ready image export',
    ],
  });
});

// OpenAPI spec
v1.use('/openapi.json', openapiRouter);

// Auth (before apiAuth middleware, handled internally)
v1.use('/auth/oidc', oidcRouter);
v1.use('/auth', authRouter);

// Core routes
// Deprecated `/seestar/*` aliases, before the `/telescope` mount they rewrite to.
// Three paths that shipped iOS and Android builds call are no longer routes of their
// own; see server/routes/seestarLegacy.ts and tests/backend/clientContract.test.ts.
v1.use(legacySeestarAlias);
v1.use('/telescope', telescopeRouter);
v1.use('/catalog', catalogRouter);
v1.use('/settings', settingsRouter);

// Feature routes
v1.use('/storage', storageRouter);
v1.use('/notes', notesRouter);
v1.use('/object-notes', objectNotesRouter);
v1.use('/telescopes/:id/control', telescopeControlRouter);
v1.use('/telescopes/:id/scope', telescopeScopeRouter);
v1.use('/satellite', satelliteRouter);
v1.use('/seestar/connection-key', seestarKeyRouter);
v1.use('/telescopes/:id/live-stack', liveStackRouter);
v1.use('/plan-runs', planRunRouter);
v1.use('/telescopes', telescopesRouter);
v1.use('/sites', sitesRouter);
v1.use('/forecast', forecastRouter);
v1.use('/observations', observationsRouter);
// Before the library's own router, whose write guard would also refuse to cancel a stack while the drive is away.
v1.use('/library', libraryStacksRouter);
v1.use('/library', libraryRouter);
v1.use('/uploads', uploadsRouter);
v1.use('/annotate', annotateRouter);
v1.use('/planner', plannerRouter);
v1.use('/sky-events', skyEventsRouter);
v1.use('/gear', gearRouter);
v1.use('/albums', albumsRouter);
v1.use('/shares', sharesRouter);
v1.use('/journal', journalRouter);
v1.use('/season', seasonRouter);
v1.use('/dso', plannerRouter);   // alias: /api/v1/dso for catalog browsing
v1.use('/wishlist', wishlistRouter);
v1.use('/plugins', pluginsRouter);
v1.use('/books', booksRouter);
v1.use('/projects', projectsRouter);
v1.use('/board', boardRouter);
v1.use('/image-edits', imageEditsRouter);
v1.use('/planned-sessions', plannedSessionsRouter);
v1.use('/reports', reportsRouter);
v1.use('/preferences', preferencesRouter);
v1.use('/pair', pairRouter);
v1.use('/devices', devicesRouter);
v1.use('/meta', metaRouter);
// Web performance reports from the browser (src/lib/webVitals.ts). Authenticated
// like everything else here, so a signed-out page view is not recorded.
v1.use('/client-metrics', clientMetricsRouter);
v1.use('/catalogs', catalogsRouter);
v1.use('/explore', exploreRouter);
v1.use('/system-log', systemLogRouter);
// Admin-only numbers behind the public /health: event-loop delay and memory (see lib/eventLoopMonitor.ts).
v1.use('/health/details', healthDetailsRouter);
v1.use('/alerts', alertsRouter);

// Last, so it answers only what no router did. Without it an unknown address falls through to Express's own HTML page.
v1.use((req, res) => {
  res.apiError(404, 'NOT_FOUND', `There is no ${req.method} ${req.baseUrl}${req.path}.`);
});

// Mount the one route table at both prefixes. The web app calls /api and the
// Android and Apple clients call /api/v1, so both are first-class and neither
// is deprecated. A second, hand-copied router used to live here for /api and
// could silently drift from this one; a single router cannot. Everything the
// router applies (envelope, rate limiter, auth) is shared, so a client that
// alternates prefixes still counts against one rate limit.
// tests/backend/apiPrefixes.test.ts checks both prefixes against a real server.
app.use(['/api/v1', '/api'], v1);

// --- PixInsight update repository (Settings → Integrations → PixInsight integration) ---
// Public, read-only, and 404 unless the admin enabled it. PixInsight builds the manifest URL as
// repoUrl + 'updates.xri' and resolves the package relative to it, so a repo added without the
// trailing slash lands on the two fall-through paths below.
app.use('/plugins/pixinsight', pixinsightRepoRouter);
const pixinsightAlias = (target: string) => (req: express.Request, res: express.Response, next: express.NextFunction): void => {
  req.url = target;
  pixinsightRepoRouter(req, res, next);
};
app.get('/plugins/pixinsightupdates.xri', pixinsightAlias('/updates.xri'));
app.get('/plugins/NebulisConnector.tar.gz', pixinsightAlias('/NebulisConnector.tar.gz'));
app.get('/plugins/NebulisConnector.zip', pixinsightAlias('/NebulisConnector.zip'));

// --- Serve static frontend in production ---
// When running as a pkg-bundled exe, the frontend dist/ lives beside the exe
// on disk rather than embedded in the snapshot. Fall back to the standard
// relative path for Docker / direct `node` invocations.
// `pkg` is injected on `process` by the @yao-pkg/pkg runtime. The `in` check
// narrows without a cast or a global type augmentation, matching how
// server/lib/pkg-disk-paths.ts detects the same thing.
const distPath = 'pkg' in process
  ? path.resolve(path.dirname(process.execPath), 'dist')
  : path.resolve(__dirname, '..', 'dist');
// The mirrored Stellarium page keeps its CDN URLs under /stellarium/cdn/<host>/<path>. The mirror only has
// the base set in scripts/stellarium-files.json; zooming asks for more. Fetch a missing file from the original CDN, cache it,
// and serve it from our origin so the survey imagery appears. Only /surveys/ works: the CDN answers 403 to a plain request for
// anything under /stellarium-web/ (the extended star packs), and those 403s are remembered rather than asked again.
const STELLARIUM_CDN_HOSTS = new Set([
  'stellarium.sfo2.cdn.digitaloceanspaces.com',
  'stellarium.sfo2.digitaloceanspaces.com',
]);
const stellariumCache = path.join(DATA_DIR, 'stellarium-cdn');
// Size-capped (STELLARIUM_CACHE_MB, default 512), refuses tile orders that do not exist, shares one fetch between identical requests.
const stellariumCdn = new StellariumCdnCache({ dir: stellariumCache, maxBytes: cacheLimitFromEnv(process.env.STELLARIUM_CACHE_MB) });

// The sky page is framed with `sandbox="allow-scripts"` (no allow-same-origin); these headers let its opaque-origin document load
// its own assets without letting it read the app's storage.
app.use('/stellarium', (req: express.Request, res: express.Response, next: express.NextFunction) => {
  for (const [name, value] of Object.entries(skyPageHeaders(req))) res.setHeader(name, value);
  next();
});
// The sky view's search box. Outside /api and with no login, like the rest of /stellarium: it reads the shipped catalog only.
// The path carries the view's time and place, since the engine only appends ?q= to the address it is given.
app.get('/stellarium/api/v2{/at/:ms/:lat/:lng}/skysources', apiRateLimiter, (req: express.Request, res: express.Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 50);
  const ms = Number(req.params.ms);
  const latitude = Number(req.params.lat);
  const longitude = Number(req.params.lng);
  const time = Number.isFinite(ms) && Math.abs(ms) < 8.6e15 ? new Date(ms) : new Date();
  const site = Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
  res.json(skySources(q, limit, { time, site }));
});
// The satellites file carries orbits, which age in days. Serve the shipped one with the newer ones from the CelesTrak catalog.
// The built-in seed is older than the shipped file, so it is not used. The public/ path is for `npm run dev`, which proxies here.
const SATELLITES_FILE = 'stellarium/cdn/stellarium.sfo2.digitaloceanspaces.com/skysources/v4/tle_satellite.jsonl.gz';
app.get(`/${SATELLITES_FILE}`, satelliteFileHandler({
  files: [path.join(distPath, SATELLITES_FILE), path.resolve(__dirname, '..', 'public', SATELLITES_FILE)],
  records: () => (satelliteCatalog.isUsingSeed() ? null : satelliteCatalog.getCatalog()),
}));
app.use('/stellarium/cdn', (req: express.Request, res: express.Response, next: express.NextFunction) => {
  const original = req.originalUrl ?? req.url;
  const match = original.match(/^\/stellarium\/cdn\/([^/]+)\/(.+)$/);
  if (!match || !STELLARIUM_CDN_HOSTS.has(decodeURIComponent(match[1]))) return next();
  const host = decodeURIComponent(match[1]);
  const tail = match[2];
  // The tail is attacker controlled and this route is outside /api: refuse anything that is not a plain
  // relative path, then prove the result stays inside the host folder (see stellariumCdnPath.ts).
  const rel = safeCdnRelPath(tail);
  const hostCache = path.join(stellariumCache, host);
  const cached = rel ? resolveUnder(hostCache, rel) : null;
  const mirrored = rel ? resolveUnder(path.join(distPath, 'stellarium', 'cdn', host), rel) : null;
  if (!rel || !cached || !mirrored) { res.status(400).end(); return; }
  if (fs.existsSync(mirrored)) return next();
  if (fs.existsSync(cached)) return res.sendFile(rel, { root: hostCache, dotfiles: 'deny' });
  if (!isPlausibleTilePath(rel)) { res.status(400).end(); return; }
  void stellariumCdn.fetchThrough(host, rel, cached).then(answer => {
    if (answer.kind === 'status') { res.status(answer.status).end(); return; }
    res.setHeader('Content-Type', answer.contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.end(answer.body);
  });
});

app.use(express.static(distPath, {
  // Cache policy (immutable hashed assets, revalidated index.html) lives in
  // staticAssets.ts so it can be unit tested alongside the SPA fallback.
  setHeaders: setDistCacheHeaders,
}));

// Serve pre-generated catalog thumbnail cache as static files — same access as
// /api/catalog/:id/image (in the auth bypass list) but with no routing overhead
// and a 30-day cache so repeat visits are instant.
app.use('/sky-cache/resized', express.static(path.join(DATA_DIR, 'sky-cache', 'resized'), {
  maxAge: '30d',
  index: false,
  dotfiles: 'deny',
}));

// SPA fallback: any non-API route serves index.html (production only; in dev, Vite handles the frontend)
if (process.env.NODE_ENV === 'production') {
  app.get('/{*splat}', spaFallback(distPath));
}

/**
 * Pull an HTTP status off a thrown value. Express, http-errors, and several
 * libraries in the dependency tree each hang the code off a different property
 * (`status` vs `statusCode`), and none of that is described by `unknown`, so
 * every read goes through isRecord + a `typeof`/range check. Returns null when
 * the thrown value carries no usable status, letting the caller default to 500.
 */
function readErrorStatus(err: unknown): number | null {
  if (!isRecord(err)) return null;
  for (const key of ['status', 'statusCode'] as const) {
    const value = err[key];
    if (typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599) {
      return value;
    }
  }
  return null;
}

/**
 * True when `value` is the bonjour-service constructor. `bonjour-service`
 * ships both CJS and ESM entry points, so depending on how the module is
 * resolved the imported binding is either the class itself or a namespace
 * object holding it on `.default`. The check is structural on the prototype
 * (the methods the class actually declares) rather than an assertion that the
 * `.default` property is whatever we hope it is.
 */
function isBonjourConstructor(value: unknown): value is typeof Bonjour {
  if (typeof value !== 'function') return false;
  // Reflect.get keeps this an `unknown` read; `Function['prototype']` is typed
  // `any`, which would silently disable the checks below.
  const proto: unknown = Reflect.get(value, 'prototype');
  return isRecord(proto)
    && typeof proto.publish === 'function'
    && typeof proto.destroy === 'function';
}

/** The bonjour-service class, whichever of the two interop shapes we got. */
function resolveBonjourConstructor(): typeof Bonjour {
  if ('default' in Bonjour && isBonjourConstructor(Bonjour.default)) return Bonjour.default;
  return Bonjour;
}

/**
 * Turn `key=value` mDNS TXT strings into the record bonjour-service wants.
 * Splitting on the first `=` only (rather than `split('=')` plus a tuple
 * assertion) also keeps values that themselves contain `=` intact, and drops
 * malformed entries instead of publishing an `undefined` value.
 */
function parseTxtRecords(records: readonly string[]): Record<string, string> {
  const txt: Record<string, string> = {};
  for (const record of records) {
    const separator = record.indexOf('=');
    if (separator <= 0) continue;
    txt[record.slice(0, separator)] = record.slice(separator + 1);
  }
  return txt;
}

/** What the body parser refuses, by its error's `type`, in words for whoever wrote the request. */
const BODY_ERRORS: Record<string, { code: string; message: string } | undefined> = {
  'entity.parse.failed': { code: 'INVALID_JSON', message: 'The request body is not valid JSON.' },
  'entity.too.large': { code: 'BODY_TOO_LARGE', message: 'The request body is larger than 5 MB.' },
};

// Global error handler — must be registered after all routes and have exactly
// four parameters so Express recognizes it as an error handler, not middleware.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  // Multer errors are client mistakes (oversized file, too many files, etc.) — not server errors.
  if (err instanceof Error && err.name === 'MulterError') {
    // Multer hangs a string `code` off its Error subclass, which the Error type
    // does not describe. Read it through an `in` + typeof check so a MulterError
    // shape change degrades to the generic code instead of typing `undefined`
    // as string and looking it up in `messages` below.
    const code = 'code' in err && typeof err.code === 'string' ? err.code : 'UPLOAD_ERROR';
    const status = code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    const messages: Record<string, string> = {
      LIMIT_FILE_SIZE:   'File is too large for this upload endpoint.',
      LIMIT_FIELD_VALUE: 'A form field value exceeded the allowed size.',
      LIMIT_FILE_COUNT:  'Too many files in a single upload.',
      LIMIT_FIELD_COUNT: 'Too many form fields in a single upload.',
      LIMIT_UNEXPECTED_FILE: 'Unexpected file field name.',
    };
    log.warn({ err, method: req.method, url: redactUrl(req.url), status }, 'multer_limit_exceeded');
    if (!res.headersSent) res.apiError(status, code, messages[code] ?? err.message);
    return;
  }
  // `err` is `unknown`: Express hands the error middleware whatever was
  // thrown. Read `status`/`statusCode` through a real runtime check so a
  // thrown string, or an object whose `status` is `"404"`, can't smuggle a
  // non-number into the response code.
  const status = readErrorStatus(err) ?? 500;
  log.error({
    err,
    method: req.method,
    url: redactUrl(req.url),
    status,
    // Upload-route diagnostics (undefined for every other route — harmless).
    // bytesReceived vs contentLength distinguishes real truncation (client
    // sent fewer bytes than declared) from a boundary/Content-Type mismatch
    // (all declared bytes arrived, busboy still never found the terminator).
    contentLength: req.headers['content-length'],
    contentType: req.headers['content-type'],
    bytesReceived: req.__bytesReceived,
    elapsedMs: req.__uploadStart ? Date.now() - req.__uploadStart : undefined,
    requestComplete: req.complete,
    socketDestroyed: req.socket?.destroyed,
  }, 'unhandled_route_error');
  res.locals.errorLogged = true;
  if (!res.headersSent) {
    // Return a generic message for 5xx to avoid leaking internal paths, SQL
    // fragments, or library internals. 4xx errors from upstream (e.g. archiver)
    // may surface a curated message if the status indicates a client mistake.
    const message = status < 500 && err instanceof Error ? err.message : 'An unexpected error occurred.';
    // The envelope middleware is mounted on the API only; a static-file 404 reaches here without `apiError`. So does an API request
    // whose body could not be read, since the body parser runs before the API: it gets the same shape written out.
    const badBody = isRecord(err) && typeof err.type === 'string' ? BODY_ERRORS[err.type] : undefined;
    if (typeof res.apiError === 'function') res.apiError(status, 'INTERNAL_ERROR', message);
    else if (/^\/api(\/|$)/.test(req.path)) res.status(status).json({ ok: false, data: null, error: badBody ?? { code: status < 500 ? 'BAD_REQUEST' : 'INTERNAL_ERROR', message } });
    else res.status(status).type('text/plain').send(message);
  }
});

// --- UDP Discovery Beacon ---

const DISCOVERY_PORT = 47890;

// The client derives the server's IP from the source address of the UDP response:
// Docker's NAT rewrites the source to the host's LAN IP. The payload `url` is only a
// hint, and in a container without ADVERTISED_HOST it is null rather than the bridge
// address (getAdvertisedHost). A broadcast ping never reaches a bridge-mode container,
// so the Apple apps also do a unicast sweep of their own /24 from the connect screens.

/**
 * Returns a friendly hostname suitable for display in clients (e.g. "Brent-MacBook"),
 * or null when the OS hostname looks like a Docker container ID (12 lowercase hex
 * chars) and the operator has not set SERVER_HOSTNAME explicitly. Strips a trailing
 * ".local" so the value is concise for UI display.
 */
function getFriendlyHostname(): string | null {
  const override = process.env.SERVER_HOSTNAME;
  if (override && override.trim().length > 0) {
    return override.replace(/\.local$/i, '');
  }
  const raw = os.hostname();
  if (!raw) return null;
  // Default Docker container hostname is the 12-char short container ID.
  if (/^[0-9a-f]{12}$/.test(raw)) return null;
  return raw.replace(/\.local$/i, '');
}

// Responds to UDP discovery pings with the server's HTTP URL and identity.
function startUDPResponder(httpPort: number): void {
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  socket.on('error', (err) => console.warn(`  UDP discovery: error — ${err.message}`));

  socket.on('message', (msg, rinfo) => {
    try {
      // Anything on the LAN can send this socket arbitrary bytes, so the
      // payload is narrowed with a real guard before a field is read.
      const req = parseJsonRecord(msg.toString());
      if (!req || req.service !== 'nebulis') return;

      const ip = getAdvertisedHost();
      const port = getAdvertisedPort(httpPort, process.env, IN_CONTAINER ? getLearnedPublishedPort() : null);
      const url = ip ? `http://${ip}:${port}` : null;
      const friendlyHostname = getFriendlyHostname();
      const response = Buffer.from(JSON.stringify({
        service: 'nebulis',
        port,
        url,
        instanceId: getInstanceId(),
        ...(friendlyHostname ? { hostname: friendlyHostname } : {}),
        version: '1.0.0',
      }));
      socket.send(response, rinfo.port, rinfo.address, (err) => {
        if (err) console.warn(`  UDP discovery: send failed — ${err.message}`);
      });
    } catch {
      // ignore malformed packets
    }
  });

  socket.bind(DISCOVERY_PORT, () => {
    console.log(`  UDP discovery: listening on :${DISCOVERY_PORT}`);
    if (IN_CONTAINER && !process.env.ADVERTISED_HOST?.trim()) {
      console.log('  UDP discovery: in a container; apps find the server from the reply address. Publish 47890/udp. The host port is learned when an admin uses the web app (PUBLISHED_PORT overrides).');
    }
  });

  process.on('SIGTERM', () => socket.close());
}

// --- Start ---

function onListening(): void {
  startupFinished();
  console.log(`Nebulis v${APP_VERSION} running on port ${PORT}`);
  console.log(`  UI:            http://localhost:${PORT}`);
  console.log(`  API (v1):      http://localhost:${PORT}/api/v1`);
  console.log(`  Health check:  http://localhost:${PORT}/api/v1/health`);
  console.log(`  Data dir:      ${DATA_DIR}`);
  console.log(`  Logs dir:      ${LOGS_DIR}`);
  console.log(`  Hostname:      ${getFriendlyHostname() ?? '(none — UDP replies will omit hostname field)'}`);

  // Linked-folder rows now store the RAW capture date like every other import path (see
  // migrateLinkedCaptureDates). Database-only, so it runs before the availability gate below: a read
  // must never see a half-converted library. Idempotent; a no-op after the first boot.
  try {
    const migrated = migrateLinkedCaptureDates();
    if (migrated.rows > 0) console.log(`[library] Converted ${migrated.rows} linked file record(s) to raw capture dates`);
  } catch (err) {
    console.warn('[library] linked capture-date migration failed:', err instanceof Error ? err.message : err);
  }

  // A stack saved just after 07:00 used to sit on the next night. Idempotent; works from the index.
  try {
    healLateStackNights();
  } catch (err) {
    console.warn('[library] moving morning stacks to their night failed:', err instanceof Error ? err.message : err);
  }

  // Deferred by one tick and gated on isLibraryAvailable(), same reasoning as
  // the mDNS advertising below: these walk the whole library with synchronous
  // fs calls (readdirSync/statSync throughout objects.ts and libraryFiles.ts),
  // which would otherwise block the listen callback — and block it worst of
  // all against a stale/disconnected network-mounted library, which is
  // exactly the case isLibraryAvailable() exists to detect before touching
  // getLibraryDir().
  void (async () => {
    if (!(await isLibraryAvailable())) {
      console.log('[library] Skipping boot-time repair/backfill: library unavailable');
      return;
    }
    // Puts back folders an older startup repair renamed ("C 5/" → "C5/") while
    // leaving their file records behind. Nothing renames folders any more.
    restoreSpaceStrippedFolders();
    repairAliasDirectories();
    // Leftover .tmp files from a crashed import. Walks the whole library, so it runs in the background, never before listening.
    void sweepStaleTmpFiles();
    // Folders a delete moved aside and a restart kept it from removing.
    void emptyLibraryTrash();
    // Fix objects whose stored layout fell out of sync with the disk (a boot
    // migration that rekeyed an objectId used to drop the `layout` column,
    // leaving a nested object marked flat so every session read as empty).
    try {
      const relayered = await reconcileLayoutFromDisk();
      if (relayered > 0) console.log(`[library] Reconciled layout for ${relayered} object(s) from on-disk structure`);
    } catch (err) {
      console.warn('[library] layout reconcile failed:', err instanceof Error ? err.message : err);
    }
    // One-time import: the original-backups folders the pre-version store wrote become
    // the pictures' Original versions. Idempotent (a consumed folder is gone), safe to
    // retry next boot when a crash left one behind.
    try {
      const imported = importLegacyOriginalBackups();
      if (imported.imported > 0) console.log(`[library] Imported ${imported.imported} original backup(s) into image version history`);
    } catch (err) {
      console.warn('[library] original-backups import failed:', err instanceof Error ? err.message : err);
    }
    // Populate libraryFiles for anything imported before the table existed. Both
    // calls are idempotent and skip objects that already have rows, so this is a
    // no-op on every boot after the first. Manifests are tried first: they carry
    // originalName and any pinned dates, which a disk walk cannot recover.
    try {
      const restored = rebuildFromManifests();
      if (restored > 0) console.log(`[library] Restored ${restored} file record(s) from manifests`);
      const { objects, files } = backfillLibraryFiles();
      if (files > 0) console.log(`[library] Recorded ${files} file(s) across ${objects} object(s)`);
    } catch (err) {
      // A failed backfill leaves the read paths on their filename fallback,
      // which is exactly the pre-table behavior. Never fatal at boot.
      console.warn('[library] libraryFiles backfill failed:', err instanceof Error ? err.message : err);
    }
  })();
  if (!TEST_MODE) {
    startPackUpdateChecker(prewarmThumbnails);
    // An object named "MilkyWay" once got the manga article Wikipedia redirects that title to.
    repairMilkyWayObjects()
      .then(n => { if (n > 0) console.log(`[library] Replaced the Wikipedia text on ${n} Milky Way object(s)`); })
      .catch(err => console.warn('[library] Milky Way repair failed:', err instanceof Error ? err.message : err));
    // Before the update checker, so its first result is announced.
    startAlerts();
    startAppUpdateChecker();
    startEventLoopMonitor();
    startPlannerNightlyScheduler();
    startForecastRefresh();
    try {
      const orphaned = removeOrphanedLinkedFiles();
      if (orphaned > 0) console.log(`[library] Removed ${orphaned} file entries of linked folders that were unlinked`);
    } catch (err) {
      console.warn('[library] Clearing unlinked folder entries failed:', err instanceof Error ? err.message : err);
    }
    startLinkedSourceScheduler();
    // Read the FITS focal length of nights not looked at yet, so the
    // observations list can group the whole library by optical train.
    backfillSessionFocals();
    startAutoSolveScheduler();
    startAutoMeasureScheduler();
    startScopeRecorder();
    startScopeAutoSync();
    startScopeAutoCleanup();
    startArmCloseWatcher();
    startRunAdoption();
    // Drop chunked uploads left unfinished past their expiry.
    startUploadExpiryScheduler();
  }

  // Library-wide sweep of the post-import pipeline (session thumbnails and
  // sub-frame headers), deferred so it never competes with the rest of startup.
  // Idempotent: a restart only does what is genuinely missing.
  setTimeout(() => { void runPostImport({ reason: 'boot' }).done; }, 120_000).unref();

  // Advertise via mDNS. Deferred by one tick (via the async IIFE) so it never
  // blocks the listen callback above.
  void (async () => {
  if (TEST_MODE) return;
  // Advertise via mDNS so iOS/tvOS/Android clients can auto-discover this server.
  // Wraps in try/catch so a firewall block (common on Windows) never crashes the server.
  try {
    // SERVER_HOSTNAME overrides os.hostname() for Docker deployments where the
    // container hostname is a random ID that clients can't resolve. Set it to
    // the host machine's mDNS name (e.g. "my-mac.local") or its LAN IP.
    const rawHostname = process.env.SERVER_HOSTNAME ?? os.hostname();
    // Append .local only if the value looks like a bare hostname (no dots, not an IP)
    const hostname = rawHostname.includes('.') ? rawHostname : `${rawHostname}.local`;
    const friendlyHostname = getFriendlyHostname();
    const advertisedPort = getAdvertisedPort(Number(PORT), process.env, IN_CONTAINER ? getLearnedPublishedPort() : null);
    const txtRecords = [
      `url=http://${hostname}:${advertisedPort}`,
      `version=1.0.0`,
      `instanceId=${getInstanceId()}`,
      ...(friendlyHostname ? [`hostname=${friendlyHostname}`] : []),
    ];

    if (process.platform === 'darwin') {
      // On macOS, use the system dns-sd command so all mDNS traffic routes
      // through the native mDNSResponder. Running a separate mDNS stack via
      // the bonjour-service npm package (which uses multicast-dns) causes
      // mDNSResponder to see two responders on the same machine and triggers
      // a hostname conflict dialog on every launch.
      const child = spawn('dns-sd', [
        '-R', 'Nebulis', '_nebulis._tcp', 'local.', String(advertisedPort),
        ...txtRecords,
      ], { stdio: 'ignore' });
      child.on('error', (err) => {
        console.warn(`  mDNS:          dns-sd failed — ${err.message}`);
      });
      const killDnsSd = () => child.kill();
      process.once('exit', killDnsSd);
      process.once('SIGTERM', killDnsSd);
      process.once('SIGINT', killDnsSd);
      console.log(`  mDNS:          _nebulis._tcp → http://${hostname}:${advertisedPort}`);
    } else {
      // Non-macOS (Windows, Linux, Docker): use the pure-JS bonjour-service package.
      const BonjourClass = resolveBonjourConstructor();
      const bonjour = new BonjourClass();
      bonjour.publish({
        name: 'Nebulis',
        type: 'nebulis',
        port: advertisedPort,
        txt: parseTxtRecords(txtRecords),
      });
      console.log(`  mDNS:          _nebulis._tcp → http://${hostname}:${advertisedPort}`);
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`  mDNS:          unavailable — ${msg}`);
  }

  startUDPResponder(Number(PORT));
  })(); // end async mDNS+UDP init
}

// Bind '::' for dual-stack IPv4+IPv6 (a bare 'localhost' resolves to ::1 first
// on many systems, and some clients don't fall back to 127.0.0.1). Docker's
// default bridge network has no IPv6 stack, so binding to '::' there throws
// EAFNOSUPPORT/EADDRNOTAVAIL — fall back to the IPv4-only '0.0.0.0' bind that
// worked before this change rather than crashing the server on startup.
// Node's default keepAliveTimeout (5s) is shorter than most reverse proxies
// (including Vite's dev proxy in front of this server at :3002) will hold a
// pooled connection idle for. When the proxy reuses a connection Node has
// already started tearing down, the new request's body lands on a dying
// socket — Express/busboy see the stream end mid-parse and throw "Unexpected
// end of form". This bit a large multi-batch folder-upload (14 sequential
// ~400 MB batches on the same keep-alive connection) in dev: the first 13
// batches succeeded back-to-back, then the 14th arrived truncated. Raising
// keepAliveTimeout above any proxy's own idle timeout keeps Node from ever
// closing first. headersTimeout must exceed keepAliveTimeout (Node
// requirement) or the server logs a startup warning and silently uses
// headersTimeout unmodified.
// Node's server.requestTimeout defaults to 300_000ms (5 minutes) and covers
// receiving the *entire* request body, not just headers — a slowloris guard
// that quietly 408s any request still uploading past that mark, headers or
// not. Nebulis routinely accepts large single-request uploads (a processed
// image up to 2 GB, a processing-project .zip up to 20 GB) where 5 minutes is
// nowhere near enough time on a typical home upload link (20 GB at 20 Mbps
// upload is well over an hour) — every one of those was silently at risk of
// this cutoff before it was ever exercised by a file big enough to notice.
// Disabled outright (0) rather than just raised: this is a private,
// self-hosted, admin-gated-for-writes app, not a multi-tenant service where
// slowloris protection matters as much, and there is no per-route way to
// override a server-level timeout once a request is already being parsed.
function configureServerTimeouts(srv: import('http').Server): void {
  srv.keepAliveTimeout = 65_000;
  srv.headersTimeout = 66_000;
  srv.requestTimeout = 0;
}

/** NEBULIS_SHUTDOWN_GRACE_MS as a non-negative number, or the default for anything else. */
function parseGraceMs(raw: string | undefined): number {
  const n = Number(raw);
  return raw !== undefined && raw.trim() !== '' && Number.isFinite(n) && n >= 0 ? n : DEFAULT_GRACE_MS;
}

const activeServers: import('http').Server[] = [];

// Clear the tour's demo object before the port opens, then start listening.
//
// The sample object exists only while the product tour is running: the tour
// plants it on start and purges it on exit. A tour abandoned by closing the
// browser never fires that exit, so the object would be left sitting in the
// user's library — which is exactly what it must never do. A boot is proof no
// tour is in flight, so this is where that gets cleaned up. It only ever
// removes an object this app planted and recorded in appSettings, and it is a
// no-op (one indexed read) when there is nothing planted.
//
// Wrapped in an async function rather than a top-level await so the CommonJS
// bundle produced for the native installer builds stays valid.
async function startListening(): Promise<void> {
  purgeSampleObject();
  startShareSweeper();

  const server = app.listen(Number(PORT), '::', onListening);
  configureServerTimeouts(server);
  activeServers.push(server);
  server.once('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EAFNOSUPPORT' || err.code === 'EADDRNOTAVAIL' || err.code === 'ENOTSUP') {
      console.warn(`  IPv6 dual-stack bind failed (${err.code}) — falling back to IPv4-only 0.0.0.0`);
      const fallback = app.listen(Number(PORT), '0.0.0.0', onListening);
      configureServerTimeouts(fallback);
      activeServers.push(fallback);
    } else {
      throw err;
    }
  });
}

void startListening();

// --- Graceful shutdown ---
// launchd (macOS) and NSSM (Windows) stop the service with a signal and only
// wait a few seconds before SIGKILL (launchd's exit timeout is 5s), and having
// any SIGTERM/SIGINT handler disables Node's default terminate-on-signal, so
// the process must exit on its own. lib/shutdown.ts stops accepting work, asks
// a running import or archive run to stop at its next safe point, waits a
// bounded time (3s by default, kept under launchd's 5s), checkpoints SQLite and
// exits. With nothing running it still exits in about 300ms.
// NEBULIS_SHUTDOWN_GRACE_MS overrides the wait; keep it under the supervisor's
// timeout (Docker waits 10s by default).
const shutdown = createShutdown({
  servers: activeServers,
  isBusy: () => requestTracker.active() > 0 || isLibraryBusy(),
  requestStop: () => {
    cancelImport();
    if (isArchiveRunning()) cancelArchiveRun();
    stopAllAsiairLive();
  },
  onStart: () => {
    requestTracker.markClosing();
    // Marked while the database is still open; the page then offers to stack again.
    if (isStacking()) stopStacks();
  },
  closeDatabase: () => {
    db.pragma('wal_checkpoint(TRUNCATE)');
    db.close();
  },
  exit: code => process.exit(code),
  log: message => console.log(message),
  graceMs: parseGraceMs(process.env.NEBULIS_SHUTDOWN_GRACE_MS),
});
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

// Remove macOS resource forks and other junk files left in the library.
// Fire-and-forget: purgeJunkFiles() is async (fs.promises, timeout-bounded)
// so a disconnected/stale network library can't stall server boot.
void purgeJunkFiles().catch(err => console.error('[library] purgeJunkFiles failed:', err));

// Delete abandoned folder-import wizard temp dirs older than 24 hours
purgeStaleImportTmp();
// Stacks the last run of the server did not finish, and their work folders.
recoverStacksOnBoot();
scheduleImportTmpCleanup();

// Start auto-import scheduler (checks settings on each tick)
scheduleAutoImport();

// Start the archive scheduler. Like the auto-import one it re-reads the archive
// configuration on every tick, so changing the schedule in Settings takes effect
// without a restart and nothing has to remember to re-arm it.
startArchiveScheduler();
startSatelliteCatalogRefresh();
