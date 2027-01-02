import { Router, Request, Response } from 'express';
import {
  buildForecast,
  getForecastCacheEntry,
  setForecastCacheEntry,
  snapshotNightConditions,
  markForecastRequested,
  isUsableForecast,
  CACHE_TTL_MS,
  REFRESH_MIN_AGE_MS,
  forecastSiteKey,
} from '../lib/forecastCache.js';
import { getNightConditions } from '../lib/nightConditions.js';
import { getActiveSite, getSite, resolveSite, type ObservingSite } from '../lib/observingSites.js';
import { forecastForSite } from '../lib/forecastForSite.js';
import { burstyRateLimiter } from '../middleware/rateLimit.js';
import {
  computeOutlook,
  getEnsemble,
  DEFAULT_OUTLOOK_THRESHOLDS,
  ENSEMBLE_MODELS,
} from '../lib/ensembleOutlook.js';
import { windowPrefsOf } from '../lib/imagingWindow.js';
import { timeZoneOrLocal } from '../lib/timezone.js';
import { getForecastVerification } from '../lib/forecastVerification.js';
import { getSiteClimate } from '../lib/siteClimate.js';
import { SiteClimateQuerySchema } from '../lib/siteClimateSchemas.js';
import { ForecastVerificationQuerySchema } from '../lib/forecastVerificationSchemas.js';
import { hasPosition } from '../lib/frameAnalysis/siteFrames.js';
import { log } from '../lib/logger.js';

const router = Router();

// ─── Combined forecast endpoint ─────────────────────────────────

router.get('/', burstyRateLimiter, async (req: Request, res: Response) => {
  let resolvedLat: number | null = null;
  let resolvedLon: number | null = null;
  let site: ObservingSite | null = null;
  // The web app asks for smoothed hours; the native apps smooth on the device (see lib/forecastForSite.ts).
  const view = { smooth: req.query.smooth === '1' };
  try {
    // siteId wins; otherwise explicit lat/lon (existing clients that read
    // settings.latitude/longitude directly); otherwise the active/default
    // site. See resolveSite in observingSites.ts for the full precedence.
    //
    // Range-checked here rather than left to resolveSite: its ad-hoc-override
    // branch trusts the caller's coordinates outright (by design, so a
    // same-process caller that already validated doesn't get clamped twice),
    // so an out-of-range lat/lon from an HTTP query string must be rejected
    // before it reaches that path.
    const siteId = typeof req.query.siteId === 'string' ? req.query.siteId : undefined;
    const rawLat = req.query.lat !== undefined ? parseFloat(String(req.query.lat)) : undefined;
    const rawLon = req.query.lon !== undefined ? parseFloat(String(req.query.lon)) : undefined;
    const hasRawCoords = req.query.lat !== undefined || req.query.lon !== undefined;
    const validLat = rawLat !== undefined && Number.isFinite(rawLat) && rawLat >= -90 && rawLat <= 90;
    const validLon = rawLon !== undefined && Number.isFinite(rawLon) && rawLon >= -180 && rawLon <= 180;
    if (hasRawCoords && !(validLat && validLon)) {
      res.apiError(400, 'INVALID_COORDS', 'Valid latitude (-90 to 90) and longitude (-180 to 180) required');
      return;
    }

    site = resolveSite({
      siteId,
      lat: validLat ? rawLat : undefined,
      lon: validLon ? rawLon : undefined,
    });
    resolvedLat = site.latitude;
    resolvedLon = site.longitude;

    if (resolvedLat === null || resolvedLon === null) {
      res.apiError(400, 'INVALID_COORDS', 'Valid latitude (-90 to 90) and longitude (-180 to 180) required');
      return;
    }

    const cached = getForecastCacheEntry(resolvedLat, resolvedLon);
    const cacheAge = cached ? Date.now() - cached.fetchedAt : Infinity;
    const cachedUsable = cached ? isUsableForecast(cached.data) : false;
    // Honor ?refresh=1 only once the cached entry is past REFRESH_MIN_AGE_MS,
    // so a client looping refresh can't drive unbounded upstream fetches. The
    // exception: an entry with no usable hourly data (a transient Open-Meteo
    // outage that got cached) is refreshed immediately, so the user's Retry
    // actually recovers instead of re-serving the empty forecast.
    const forceRefresh =
      req.query.refresh === '1' && (cacheAge >= REFRESH_MIN_AGE_MS || !cachedUsable);

    markForecastRequested(resolvedLat, resolvedLon);

    // Serve from cache only when the entry is fresh AND actually has data. A
    // cached empty forecast is never served: re-fetch instead so a bad entry
    // recovers on the next request rather than sticking for the full TTL.
    if (!forceRefresh && cached && cacheAge < CACHE_TTL_MS && cachedUsable) {
      res.apiSuccess(forecastForSite(cached.data, site, view));
      return;
    }

    const data = await buildForecast(resolvedLat, resolvedLon);
    const now = Date.now();
    if (isUsableForecast(data)) {
      setForecastCacheEntry({ data, fetchedAt: now, lat: resolvedLat, lon: resolvedLon, lastRequestedAt: now });
      snapshotNightConditions(data, resolvedLat, resolvedLon);
      res.apiSuccess(forecastForSite(data, site, view));
      return;
    }

    // buildForecast came back with no hourly data (Open-Meteo unreachable).
    // Don't cache it. Serve the last good entry if we still have one, even
    // stale; otherwise hand the empty payload back for the client to show its
    // own retryable "forecast unavailable" state.
    if (cached && cachedUsable) {
      res.apiSuccess(forecastForSite(cached.data, site, view));
      return;
    }
    res.apiSuccess(data);
  } catch (err: unknown) {
    // On error, serve a stale entry for this site if we have one.
    const stale = resolvedLat !== null && resolvedLon !== null
      ? getForecastCacheEntry(resolvedLat, resolvedLon)
      : null;
    if (stale) {
      res.apiSuccess(site ? forecastForSite(stale.data, site, view) : stale.data);
      return;
    }
    const message = err instanceof Error ? err.message : 'Forecast fetch failed';
    res.apiError(500, 'FORECAST_FAILED', message);
  }
});

// ─── A past night's weather, as it was recorded ─────────────────
// GET /api/v1/forecast/recorded?night=2026-10-06&lat=&lon=
// The hourly conditions kept for that night at that forecast grid cell (see lib/nightConditions.ts): the forecast snapshot,
// which alone has seeing, else an archive row. `conditions` is null when nothing was kept; clients then fall back to their
// own archive lookup.
router.get('/recorded', (req: Request, res: Response) => {
  const night = String(req.query.night ?? '');
  const lat = Number(req.query.lat), lon = Number(req.query.lon);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(night)) {
    res.apiError(400, 'VALIDATION_ERROR', 'Nights look like 2026-10-08');
    return;
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    res.apiError(400, 'INVALID_COORDS', 'Valid latitude (-90 to 90) and longitude (-180 to 180) required');
    return;
  }
  const key = forecastSiteKey(lat, lon);
  res.apiSuccess({ conditions: getNightConditions(key, night, 'forecast') ?? getNightConditions(key, night, 'archive') });
});

// ─── 15-night outlook from weather-model ensembles ─────────────
/**
 * GET /forecast/outlook: 15-night outlook from weather-model ensembles
 * (see lib/ensembleOutlook.ts): for each night, the share of model runs
 * giving at least `minClearHours` hours of the site's imaging window at or under
 * `maxCloudCover`.
 * Site resolution as for GET /forecast (siteId, lat/lon, else active site).
 */
router.get('/outlook', burstyRateLimiter, async (req: Request, res: Response) => {
  const siteId = typeof req.query.siteId === 'string' ? req.query.siteId : undefined;
  const lat = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
  const lon = req.query.lon !== undefined ? Number(req.query.lon) : undefined;
  if ((lat !== undefined || lon !== undefined)
    && !(Number.isFinite(lat) && Number.isFinite(lon) && lat! >= -90 && lat! <= 90 && lon! >= -180 && lon! <= 180)) {
    res.apiError(400, 'INVALID_COORDS', 'Valid latitude (-90 to 90) and longitude (-180 to 180) required');
    return;
  }
  const num = (v: unknown, min: number, max: number, fallback: number) => {
    const n = Number(v);
    return v !== undefined && Number.isFinite(n) && n >= min && n <= max ? n : fallback;
  };
  const thresholds = {
    maxCloudCover: num(req.query.maxCloudCover, 0, 100, DEFAULT_OUTLOOK_THRESHOLDS.maxCloudCover),
    minClearHours: num(req.query.minClearHours, 0.5, 12, DEFAULT_OUTLOOK_THRESHOLDS.minClearHours),
  };

  const site = resolveSite({ siteId, lat, lon });
  if (site.latitude === null || site.longitude === null) {
    res.apiError(400, 'INVALID_COORDS', 'Valid latitude (-90 to 90) and longitude (-180 to 180) required');
    return;
  }
  try {
    const { data, fetchedAt } = await getEnsemble(site.latitude, site.longitude);
    const timeZone = timeZoneOrLocal(site.timezone);
    res.apiSuccess({
      nights: computeOutlook(data, { lat: site.latitude, lon: site.longitude, timeZone, window: windowPrefsOf(site) }, new Date(), thresholds),
      thresholds,
      timeZone,
      models: ENSEMBLE_MODELS.map(m => ({
        model: m.id,
        label: m.label,
        members: new Set(data.members.filter(x => x.model === m.id).map(x => x.member)).size,
      })),
      source: 'open-meteo-ensemble',
      fetchedAt: new Date(fetchedAt).toISOString(),
    });
  } catch (err: unknown) {
    res.apiError(502, 'OUTLOOK_UNAVAILABLE', err instanceof Error ? err.message : 'Ensemble forecast unavailable');
  }
});

/**
 * GET /forecast/verification: each weather model's day-ahead cloud cover set against the frames shot at a site, hour by
 * hour, and scored (lib/forecastVerification.ts). The first call for a site starts fetching the past forecasts in the
 * background: `loading` says how far it got. The answer carries no coordinates.
 */
router.get('/verification', burstyRateLimiter, async (req: Request, res: Response) => {
  const query = ForecastVerificationQuerySchema.safeParse(req.query);
  if (!query.success) {
    res.apiError(400, 'INVALID_QUERY', 'maxCloudCover must be between 0 and 100, and night a date such as 2026-09-05');
    return;
  }
  const { siteId, maxCloudCover = DEFAULT_OUTLOOK_THRESHOLDS.maxCloudCover, night } = query.data;
  const site = siteId === undefined ? getActiveSite() : getSite(siteId);
  if (!site) {
    res.apiError(404, 'SITE_NOT_FOUND', 'Observing site not found');
    return;
  }
  if (!hasPosition(site)) {
    res.apiError(409, 'NO_SITE', 'This observing site has no position. Add one in Settings.');
    return;
  }
  try {
    res.apiSuccess(await getForecastVerification(site, { maxCloudCover, night }));
  } catch (err) {
    log.error({ err }, 'Checking the forecasts against the frames failed');
    res.apiError(500, 'VERIFICATION_FAILED', 'Could not check the forecasts against your frames');
  }
});

/**
 * GET /forecast/climate: how often the sky was clear at a saved site over the last ten complete years
 * (lib/siteClimate.ts), with the outlook's definition of a clear night. With `ra` (hours) and `dec` (degrees), also the
 * clear hours an object spent above the site's minimum altitude, and its best weeks. The first call for a site starts
 * fetching the archive in the background: `loading` says how far it got. A position is not taken: every place asked for
 * costs ten years of weather, which is fetched and kept for the user's own sites only.
 */
router.get('/climate', burstyRateLimiter, async (req: Request, res: Response) => {
  const query = SiteClimateQuerySchema.safeParse(req.query);
  if (!query.success) {
    res.apiError(400, 'INVALID_QUERY', 'maxCloudCover must be between 0 and 100, and ra (0 to 24 hours) and dec (-90 to 90 degrees) go together');
    return;
  }
  const { siteId, maxCloudCover = DEFAULT_OUTLOOK_THRESHOLDS.maxCloudCover, ra, dec } = query.data;
  const site = siteId === undefined ? getActiveSite() : getSite(siteId);
  if (!site) {
    res.apiError(404, 'SITE_NOT_FOUND', 'Observing site not found');
    return;
  }
  if (!hasPosition(site)) {
    res.apiError(409, 'NO_SITE', 'This observing site has no position. Add one in Settings.');
    return;
  }
  try {
    const object = ra !== undefined && dec !== undefined ? { ra, dec } : null;
    res.apiSuccess(await getSiteClimate(site, { ...DEFAULT_OUTLOOK_THRESHOLDS, maxCloudCover }, object));
  } catch (err) {
    log.error({ err }, 'Working out the site climate failed');
    res.apiError(500, 'CLIMATE_FAILED', 'Could not work out the clear nights at this site');
  }
});

export { router as forecastRouter };
