/**
 * Tonight's Target Planner API
 *
 * GET /api/v1/planner/tonight
 *   Returns DSO targets visible tonight from the observer's location,
 *   with altitude, visibility windows, and cross-references to the
 *   user's library and wishlist.
 *
 * GET /api/v1/planner/curve/:objectId
 *   Returns altitude curve data for a specific object tonight.
 *
 * POST /api/v1/planner/plan
 *   Runs the "Plan My Night" auto-scheduler server-side and returns a
 *   sequence of scheduled blocks. This is the single canonical
 *   implementation shared by every client (web, iOS, and eventually
 *   Android) so a plan can never disagree across platforms.
 *
 * POST /api/v1/planner/verdict
 *   Batch moon-proximity + sky-visibility verdicts for already-placed or
 *   candidate blocks, used for live feedback while a user drags/resizes a
 *   block on a schedule timeline.
 *
 * GET /api/v1/dso
 *   Browse / search the full DSO catalog.
 */
import { PlannerPreferencesSchema } from '../lib/plannerPreferences.js';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { resolveSite, getActiveSite, type ObservingSite } from '../lib/observingSites.js';
import { planBestNight } from '../lib/best/planRequest.js';
import { rankSiteOf, rankTonight } from '../lib/best/rank.js';
import { bestRuleOn } from '../lib/best/switch.js';
import { windowPrefsKey, windowPrefsOf, type ImagingWindowPrefs } from '../lib/imagingWindow.js';
import { getAll as getWishlistAll } from '../lib/wishlist.js';
import { getLocalObjects } from '../lib/localLibrary.js';
import { getPlannerCatalog, searchFiltered as searchDso, filterCatalog, getById, getByName, plannerSearchFields, type DsoSort } from '../lib/dsoCatalog.js';
import { altAz, getNightWindow, visibilityWindow, altitudeCurve, moonPhaseName } from '../lib/astroCalc.js';
import { observerTimezoneForCoordinates } from '../lib/observerTimezone.js';
import { isPlausibleCalendarDate, observingNightAnchor, observingNightDateKey } from '../lib/telescopeFiles.js';
import { addDaysToDateKey } from '../lib/timezone.js';
import { generateNightPlanDetailed, AUTO_PLAN_FOCUSES } from '../lib/autoPlan.js';
import { indexForecastHours, slotSkyQuality, DEFAULT_MAX_CLOUD_COVER } from '../lib/skyQuality.js';
import {
  buildForecast,
  getForecastCacheEntry,
  isUsableForecast,
  setForecastCacheEntry,
  CACHE_TTL_MS,
  type ForecastHour,
} from '../lib/forecastCache.js';
import { loadScopeImagedIds } from '../lib/seestar/scopeImagedTargets.js';
import { scopeSyncConfigPatchSchema } from '../lib/seestar/scopeSyncConfig.js';
import { focusGuardConfigPatchSchema } from '../lib/seestar/focusGuardConfig.js';
import { dewHeaterConfigPatchSchema } from '../lib/seestar/dewHeaterConfig.js';
import { planetCorrectionBody, planetRecordingBody, planetZoomBody } from '../lib/seestar/planetViewSchemas.js';
import { log } from '../lib/logger.js';
import { requireAdmin } from '../middleware/auth.js';
import { getSettingsData } from '../lib/telescopes.js';
import { mapLimit } from '../lib/deadline.js';
import { EPHEMERIS_DAYS, HorizonsError, ephemerisFor, positionAt } from '../lib/horizons.js';
import { SmallBodyInputError, aboveFloor, addToWatchlist, bodyNights, listSmallBodies, parseSmallBodyInput, removeFromWatchlist } from '../lib/cometPlanner.js';
import { canShootNarrowband } from '../lib/trainRate.js';
import { createBlockBandResolver } from '../lib/blockBand.js';
import { getProfileById } from '../lib/telescopes.js';
import { blockVerdictFor, checkMoonProximity, moonThresholdForIllumination } from '../lib/moonProximity.js';
import { checkBlockVisibility, type VisibleSkyMap } from '../lib/visibilityCheck.js';
import { computeBestTonightScore } from '../lib/bestTonightScore.js';
import { showpieceScore } from '../lib/explore/showpiece.js';
import { tonightRank } from '../lib/explore/rank.js';
import { buildMoonTrack, moonPenaltyFor } from '../lib/tonightMoon.js';
import SunCalc from 'suncalc';
import { WishlistPatchBodySchema } from '../lib/wishlistSchemas.js';
import { parseLocalNoon, plannerMoonIntervals, resolvePlannerDarkWindow, resolvePlannerTimelineWindow } from '../lib/plannerNight.js';
import { SiteBodySchema } from '../lib/observingSiteSchemas.js';
import { PanelPlanBodySchema } from '../lib/seestar/panelPlan.js';
import { logRecordingBody, subsDeleteBody, telescopePlanBody } from '../lib/seestar/controlSchemas.js';
import { StackingExportSchema } from '../lib/stackingExportSchema.js';
import { ProcessingStatusBodySchema } from '../lib/processingStatusSchema.js';
import { RigBodySchema, ReassignBodySchema, TestConnectionBodySchema, TransportBodySchema } from '../lib/telescopeSchemas.js';
import { AlbumCreateSchema, AlbumFromObjectSchema, AlbumPatchSchema, AlbumSmartPreviewSchema, ShareCreateSchema, ShareUpdateSchema } from '../lib/share/schemas.js';
import { BatchBodySchema as ImageEditBatchBodySchema } from '../lib/imageEdit/schemas.js';

const router = Router();

const PlannerTonightQuerySchema = z.object({
  /** The telescope each target's fit, filter and hours are judged for; omitted: the first in use. */
  telescopeId: z.string().max(200).optional(),
  type: z.string().optional(),
  minAlt: z.coerce.number().optional(),
  /** Local calendar date YYYY-MM-DD whose night we are planning. Defaults to
   *  tonight. The night window is the dusk-to-dawn span beginning that
   *  evening. */
  date: z.string().refine(isPlausibleCalendarDate, 'date must be a real calendar date (YYYY-MM-DD)').optional(),
  /** Explicit observing site to plan from. Wins over lat/lon and over the
   *  server's active/default site — see resolveSite in observingSites.ts. */
  siteId: z.string().optional(),
  /** `true` answers with the night's window and Moon only, `targets: []`, without evaluating the catalog. */
  windowOnly: z.enum(['true', 'false']).optional(),
  /** Observer coordinates supplied by the client (e.g. phone GPS when
   *  traveling with the scope). When present, these override the resolved
   *  site's coordinates for this request only — nothing is persisted. Older
   *  clients that omit these params continue to use the saved site. */
  lat: z.coerce.number().min(-90).max(90).optional(),
  lon: z.coerce.number().min(-180).max(180).optional(),
});

const PlannerCurveQuerySchema = z.object({
  siteId: z.string().optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lon: z.coerce.number().min(-180).max(180).optional(),
});

const DsoBrowseQuerySchema = z.object({
  q: z.string().optional(),
  type: z.string().optional(),
  constellation: z.string().optional(),
  maxMag: z.coerce.number().optional(),
  minSize: z.coerce.number().optional(),
  /** Explicit override for both browse and search mode. Omitted: browse mode
   *  keeps catalog order, search mode keeps relevance order. */
  sort: z.enum(['name', 'magnitude']).optional(),
  /** Paired: observer latitude + a minimum-altitude threshold, to drop
   *  objects that can never clear that altitude from this location (e.g.
   *  deep-southern-declination targets for a northern site). `lat` alone
   *  with no `minAlt` defaults the threshold to 0° (ever rises at all). */
  lat: z.coerce.number().min(-90).max(90).optional(),
  minAlt: z.coerce.number().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

function loadWishlist(): string[] {
  return getWishlistAll().map(i => i.objectId);
}

function loadLibraryMap(): Map<string, string> {
  // catalogId → objectId (folder-based primary key)
  const map = new Map<string, string>();
  for (const o of getLocalObjects()) {
    if (o.catalogId) map.set(o.catalogId, o.id);
  }
  return map;
}

interface PlannerCache {
  payload: object;
  expiresAt: number;
}

// Cached for up to 2 minutes per unique (lat, lon, date, minAlt, typeFilter,
// horizonProfile) combination. The night window barely changes within a
// session, so recomputing 50 k+ trig calls on every navigation is wasteful.
const plannerCache = new Map<string, PlannerCache>();

function plannerCacheKey(
  lat: number, lon: number, observerTimezone: string, dateParam: string | undefined,
  minAlt: number, typeFilter: string | undefined, horizonProfile: number[] | undefined,
  window: ImagingWindowPrefs,
): string {
  const hp = horizonProfile ? horizonProfile.join(',') : '';
  return `${lat}:${lon}:${observerTimezone}:${dateParam ?? 'today'}:${minAlt}:${typeFilter ?? ''}:${hp}:${windowPrefsKey(window)}`;
}

interface RankRequest {
  userId: string;
  telescopeId?: string;
  /** False where it does not get dark: nothing is offered. */
  night: boolean;
  site: ObservingSite & { latitude: number; longitude: number };
  minAlt: number;
  start: Date;
  end: Date;
  now?: Date;
}

type RankablePayload = { targets: { id: string; bestTonightScore: number; tonightRank: number }[] };

/**
 * Adds the ranking's answer to each target (lib/best). `tonightRank` and `bestTonightScore` then carry the same score,
 * so an app that only knows those follows the new order.
 */
async function withBest<T extends { id: string; bestTonightScore: number; tonightRank: number }>(
  payload: { targets: T[] }, r: RankRequest,
): Promise<object> {
  if (!bestRuleOn()) return payload;
  if (!r.night) return { ...payload, targets: [], totalVisible: 0, noDark: true };
  const saved = rankSiteOf(r.site)!;
  const ranking = await rankTonight({
    site: { ...saved, minAlt: r.minAlt }, savedSite: saved, start: r.start, end: r.end,
    userId: r.userId, telescopeId: r.telescopeId, now: r.now,
  });
  return {
    ...payload,
    bestTelescope: ranking.telescope.id ? { id: ranking.telescope.id, name: ranking.telescope.name } : null,
    targets: payload.targets.map(t => {
      const best = ranking.byId.get(t.id);
      const score = (best?.score ?? 0) / 100;
      return { ...t, bestTonightScore: score, tonightRank: score, ...(best ? { best } : {}) };
    }),
  };
}

// ─── Comets and bright asteroids (JPL Horizons, opt-in) ─────────────────────

const SmallBodyKindSchema = z.enum(['comet', 'asteroid']);

/**
 * GET /api/v1/planner/comets
 *   The comets and asteroids the planner knows (the ones added, and the library's comets), each with its nights
 *   over the next EPHEMERIS_DAYS and, when it clears the site's floor tonight, a planner target placed where it is at
 *   its best time, with tonight's hourly positions for blocks placed at other times. Same site and date parameters
 *   as /tonight. Asks JPL Horizons only when the setting is on, once per body, day and site.
 */
router.get('/comets', async (req: Request, res: Response) => {
  const parsed = PlannerTonightQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid query parameters');
    return;
  }
  // Each new place is a new round of requests to JPL. The app asks by saved site, so free coordinates are an admin's.
  if ((parsed.data.lat !== undefined || parsed.data.lon !== undefined) && req.userRole !== 'admin') {
    res.apiError(403, 'FORBIDDEN', 'Only an admin can ask for other coordinates. Send siteId instead.');
    return;
  }
  const enabled = getSettingsData().cometEphemerides === true;
  const bodies = listSmallBodies();
  const site = resolveSite({ siteId: parsed.data.siteId, lat: parsed.data.lat, lon: parsed.data.lon });
  if (!enabled || site.latitude === null || site.longitude === null) {
    res.apiSuccess({ enabled, locationSet: site.latitude !== null, bodies: bodies.map(body => ({ body, status: 'idle', message: null, target: null, nights: [], tonight: [] })) });
    return;
  }
  const lat = site.latitude;
  const lon = site.longitude;
  const observerTimezone = await observerTimezoneForCoordinates(lat, lon, site.timezone || null);
  // Each new date is a new round of requests too: a viewer gets last night through the nights already looked ahead to.
  if (parsed.data.date && req.userRole !== 'admin') {
    const today = observingNightDateKey(new Date(), observerTimezone);
    if (parsed.data.date < addDaysToDateKey(today, -1) || parsed.data.date > addDaysToDateKey(today, EPHEMERIS_DAYS)) {
      res.apiError(403, 'FORBIDDEN', `Only an admin can ask for comets more than ${EPHEMERIS_DAYS} days ahead or before last night.`);
      return;
    }
  }
  const anchor = parsed.data.date ? parseLocalNoon(parsed.data.date, observerTimezone) : observingNightAnchor(new Date(), observerTimezone);
  const windowPrefs = windowPrefsOf(site);
  const minAlt = parsed.data.minAlt ?? site.minAlt;
  // One imaging window per night, tonight first; the last ephemeris day is left out so every window is covered.
  const windows: { start: Date; end: Date }[] = [];
  for (let n = 0; n < EPHEMERIS_DAYS - 1; n++) {
    const night = getNightWindow(new Date(anchor.getTime() + n * 86_400_000), lat, lon, windowPrefs);
    const w = resolvePlannerDarkWindow(night) ?? resolvePlannerTimelineWindow(night);
    if (w) windows.push(w);
  }
  const tonightTimeline = resolvePlannerTimelineWindow(getNightWindow(anchor, lat, lon, windowPrefs));
  const wishlistIds = new Set(loadWishlist());

  const results = await mapLimit(bodies, 3, async body => {
    try {
      const rows = await ephemerisFor(body.designation, body.kind, { latitude: lat, longitude: lon }, anchor);
      const nights = bodyNights(rows, windows, { latitude: lat, longitude: lon }, minAlt);
      const tonightNight = nights[0];
      const tonight = tonightTimeline
        ? rows.filter(r => { const t = new Date(r.t).getTime(); return t >= tonightTimeline.start.getTime() - 3_600_000 && t <= tonightTimeline.end.getTime() + 3_600_000; })
        : [];
      let target = null;
      if (tonightNight?.observable && tonightNight.ra !== null && tonightNight.dec !== null && windows[0]) {
        const { risesAt, setsAt } = aboveFloor(rows, windows[0], minAlt);
        const now = positionAt(rows, new Date());
        const nowAltAz = now ? altAz(now.ra, now.dec, lat, lon, new Date()) : null;
        target = {
          id: body.designation,
          ngcName: body.designation,
          name: body.label,
          type: body.kind === 'comet' ? 'Comet' : 'Asteroid',
          typeCode: body.kind === 'comet' ? 'Comet' : 'Asteroid',
          constellation: null,
          magnitude: tonightNight.magnitude,
          majorAxisArcmin: null,
          ra: tonightNight.ra,
          dec: tonightNight.dec,
          commonNames: body.label !== body.designation ? [body.label] : [],
          aliases: [],
          altNow: nowAltAz ? Math.round(nowAltAz.alt * 10) / 10 : 0,
          azNow: nowAltAz ? Math.round(nowAltAz.az * 10) / 10 : 0,
          maxAlt: tonightNight.maxAlt ?? 0,
          maxAltTime: tonightNight.bestTime,
          risesAt,
          setsAt,
          isInWishlist: wishlistIds.has(body.designation),
          isAlreadyImaged: body.libraryObjectId !== null,
          libraryObjectId: body.libraryObjectId,
        };
      }
      return { body, status: 'ok', message: null, target, nights, tonight };
    } catch (err) {
      if (!(err instanceof HorizonsError)) throw err;
      log.warn({ designation: body.designation, err: err.message }, '[planner] comet ephemeris failed');
      return { body, status: err.code, message: err.message, target: null, nights: [], tonight: [] };
    }
  });
  res.apiSuccess({ enabled, locationSet: true, bodies: results });
});

/**
 * POST /api/v1/planner/comets — add a comet or asteroid: `{ input: "C/2023 A3" | "12P" | "4" | "Vesta" }`.
 * Saved only once JPL has answered for it, so a mistyped name never becomes a card.
 */
router.post('/comets', requireAdmin, async (req: Request, res: Response) => {
  const parsed = z.object({ input: z.string().min(1).max(80) }).safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  // Opt-in: with the setting off Nebulis does not talk to JPL, so there is nothing to check a name against.
  if (getSettingsData().cometEphemerides !== true) {
    res.apiError(409, 'COMETS_OFF', 'Turn on Comets and asteroids in Settings → Library first');
    return;
  }
  try {
    const body = parseSmallBodyInput(parsed.data.input);
    // The same ask the list makes next, so its answer is already kept. Without a location any place will do.
    const site = resolveSite({});
    const place = { latitude: site.latitude ?? 0, longitude: site.longitude ?? 0 };
    const timeZone = await observerTimezoneForCoordinates(place.latitude, place.longitude, site.timezone || null);
    await ephemerisFor(body.designation, body.kind, place, observingNightAnchor(new Date(), timeZone));
    res.apiSuccess(addToWatchlist(parsed.data.input));
  } catch (err) {
    if (err instanceof HorizonsError) {
      if (err.code === 'not-found') res.apiError(404, 'NOT_FOUND', err.message);
      else res.apiError(503, 'JPL_UNAVAILABLE', err.message);
      return;
    }
    if (err instanceof SmallBodyInputError) {
      res.apiError(422, 'VALIDATION_ERROR', err.message);
      return;
    }
    throw err;
  }
});

/** DELETE /api/v1/planner/comets/:kind/:designation — remove one the user added (library comets stay). */
router.delete('/comets/:kind/:designation', requireAdmin, (req: Request, res: Response) => {
  const kind = SmallBodyKindSchema.safeParse(req.params.kind);
  if (!kind.success) {
    res.apiError(422, 'VALIDATION_ERROR', 'kind must be comet or asteroid');
    return;
  }
  if (!removeFromWatchlist(kind.data, String(req.params.designation))) {
    res.apiError(404, 'NOT_FOUND', 'Not on the list');
    return;
  }
  res.apiSuccess({ removed: true });
});

// GET /api/v1/planner/tonight
router.get('/tonight', async (req: Request, res: Response) => {
  const queryParsed = PlannerTonightQuerySchema.safeParse(req.query);
  if (!queryParsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', queryParsed.error.issues[0]?.message ?? 'Invalid query parameters');
    return;
  }

  // Resolution order (see resolveSite): explicit siteId > client lat/lon
  // override (e.g. phone GPS while traveling with the scope) > the server's
  // active site > the default site. Both lat and lon must be present to
  // override: a half-supplied pair would otherwise mix a client latitude with
  // a stored longitude and place the observer somewhere that is neither
  // location. Older clients that send neither siteId nor coordinates continue
  // to plan from the active/default site unchanged.
  const site = resolveSite({
    siteId: queryParsed.data.siteId,
    lat: queryParsed.data.lat,
    lon: queryParsed.data.lon,
  });
  const lat = site.latitude;
  const lon = site.longitude;

  if (lat === null || lon === null) {
    res.apiSuccess({
      locationSet: false,
      targets: [],
      nightStart: null,
      nightEnd: null,
      sunset: null,
      sunrise: null,
      timelineStart: null,
      timelineEnd: null,
      moonIllumination: 0,
      moonPhase: 'Unknown',
      moonUpIntervals: [],
      observerTimezone: null,
      siteId: site.isTransient ? null : site.id,
      siteName: site.name,
    });
    return;
  }

  const now = new Date();
  // When the resolved site carries no timezone (a transient client-coordinate
  // override), derive one from the coordinates so displayed times match the
  // scope's actual location.
  const observerTimezone = await observerTimezoneForCoordinates(
    lat,
    lon,
    site.timezone || null,
  );
  // Anchor the night-window calculation at noon of the requested date (or
  // the default "tonight" anchor, if no date supplied). getNightWindow
  // searches forward from the anchor for the next dusk-to-dawn pair, which
  // matches "the night that begins on this calendar date."
  const dateParam = queryParsed.data.date;
  const anchor = dateParam
    ? parseLocalNoon(dateParam, observerTimezone)
    : observingNightAnchor(now, observerTimezone);
  const windowPrefs = windowPrefsOf(site);
  const night = getNightWindow(anchor, lat, lon, windowPrefs);

  const darkWindow = resolvePlannerDarkWindow(night);
  const timelineWindow = resolvePlannerTimelineWindow(night);
  if (!timelineWindow) {
    const moonData = SunCalc.getMoonIllumination(now);
    const payload = {
      locationSet: true,
      targets: [],
      totalVisible: 0,
      nightStart: null,
      nightEnd: null,
      sunset: night.sunset?.toISOString() ?? null,
      sunrise: night.sunrise?.toISOString() ?? null,
      timelineStart: null,
      timelineEnd: null,
      moonIllumination: Math.round(moonData.fraction * 100),
      moonPhase: moonPhaseName(moonData.phase),
      moonUpIntervals: [],
      observerLat: lat,
      observerLon: lon,
      observerTimezone,
      siteId: site.isTransient ? null : site.id,
      siteName: site.name,
    };
    res.apiSuccess(payload);
    return;
  }
  const nightStart = darkWindow?.start ?? null;
  const nightEnd = darkWindow?.end ?? null;
  const planningStart = darkWindow?.start ?? timelineWindow.start;
  const planningEnd = darkWindow?.end ?? timelineWindow.end;

  // Sample moon at the chosen night's midpoint, not "now," so future/past
  // dates get the right illumination + phase.
  const moonSampleAt = new Date((planningStart.getTime() + planningEnd.getTime()) / 2);
  const moonData = SunCalc.getMoonIllumination(moonSampleAt);
  const moonIllumination = Math.round(moonData.fraction * 100);
  const moonPhase = moonPhaseName(moonData.phase);
  // Drawn and labeled as they are, so the Planner shows the forecast's moonrise. Scores use the Moon's position instead.
  const moonUp = plannerMoonIntervals(timelineWindow, lat, lon);

  // altNow/azNow only mean "now" when the user is actually viewing tonight.
  // For any other date, anchor to the night midpoint so the "Up now" filter
  // still makes sense ("at the middle of this night").
  const refTime = dateParam ? moonSampleAt : now;

  // A caller that only wants the night's times is answered before the catalog is evaluated, and before the
  // cache: this payload has no targets and must never be served to a caller that wants them.
  if (queryParsed.data.windowOnly === 'true') {
    res.apiSuccess({
      locationSet: true,
      targets: [],
      totalVisible: 0,
      nightStart: nightStart?.toISOString() ?? null,
      nightEnd: nightEnd?.toISOString() ?? null,
      sunset: night.sunset?.toISOString() ?? null,
      sunrise: night.sunrise?.toISOString() ?? null,
      timelineStart: timelineWindow.start.toISOString(),
      timelineEnd: timelineWindow.end.toISOString(),
      moonIllumination,
      moonPhase,
      moonUpIntervals: moonUp,
      observerLat: lat,
      observerLon: lon,
      observerTimezone,
      siteId: site.isTransient ? null : site.id,
      siteName: site.name,
    });
    return;
  }

  // Parse filters from query (query params override the resolved site)
  const typeFilter = queryParsed.data.type;
  const minAlt = queryParsed.data.minAlt ?? site.minAlt;
  const horizonProfile: number[] | undefined =
    site.horizonProfile.length === 36 ? site.horizonProfile : undefined;
  // No artificial limit — return all visible objects so the frontend never
  // misclassifies cut-off targets as "below threshold".

  // Return cached result if still fresh. "today" queries include altNow/azNow
  // which drift over time, so they use a shorter TTL than date-specific ones.
  // Keyed on the resolved (lat, lon, horizonProfile) tuple, which already
  // fully captures which site was used — a distinct site sharing coordinates
  // with another still differs on horizonProfile/minAlt and so gets its own key.
  const cacheKey = plannerCacheKey(lat, lon, observerTimezone, dateParam, minAlt, typeFilter, horizonProfile, windowPrefs);
  // The answer below is the same for everyone; who is asking, and with which telescope, is added to it afterwards.
  const rank: RankRequest = {
    userId: req.userId ?? 'default', telescopeId: queryParsed.data.telescopeId, night: !!darkWindow,
    site: { ...site, latitude: lat, longitude: lon }, minAlt, start: planningStart, end: planningEnd,
    now: dateParam ? undefined : now,
  };
  const cached = plannerCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    res.apiSuccess(await withBest(cached.payload as RankablePayload, rank));
    return;
  }

  const wishlistIds = new Set(loadWishlist());
  const libraryMap = loadLibraryMap();
  // Shot on the telescope but not synced yet still counts as imaged.
  const scopeImaged = loadScopeImagedIds();

  // Evaluate all catalog objects, yielding the event loop every 50 entries so
  // concurrent requests (e.g. POST /planned-sessions) are not queued behind
  // this CPU-bound loop.
  const catalog = getPlannerCatalog();
  const targets = [];

  for (let i = 0; i < catalog.length; i++) {
    if (i > 0 && i % 50 === 0) await new Promise<void>(r => setImmediate(r));

    const entry = catalog[i];
    if (typeFilter && !entry.type.toLowerCase().includes(typeFilter.toLowerCase()) && entry.typeCode !== typeFilter) {
      continue;
    }

    const window = visibilityWindow(entry.ra, entry.dec, lat, lon, planningStart, planningEnd, minAlt, horizonProfile);
    // Skip if never geometrically above minAlt, or never above the horizon profile
    if (window.maxAlt < minAlt || !window.rises) continue;

    const nowAltAz = altAz(entry.ra, entry.dec, lat, lon, refTime);

    targets.push({
      // id, ngcName, name, constellation, commonNames and aliases: see plannerSearchFields.
      ...plannerSearchFields(entry),
      type: entry.type,
      typeCode: entry.typeCode,
      magnitude: entry.magnitude,
      majorAxisArcmin: entry.majorAxisArcmin,
      minorAxisArcmin: entry.minorAxisArcmin ?? null,
      ra: entry.ra,
      dec: entry.dec,
      altNow: Math.round(nowAltAz.alt * 10) / 10,
      azNow: Math.round(nowAltAz.az * 10) / 10,
      maxAlt: Math.round(window.maxAlt * 10) / 10,
      maxAltTime: window.maxAltTime?.toISOString() ?? null,
      risesAt: window.rises?.toISOString() ?? null,
      setsAt: window.sets?.toISOString() ?? null,
      // How rewarding the object is to shoot at all (see lib/explore/showpiece), so every client can order
      // "Best tonight" by the same blend Explore uses without carrying its own copy of the catalog scores.
      showpiece: showpieceScore(entry),
      isInWishlist: wishlistIds.has(entry.id),
      isAlreadyImaged: libraryMap.has(entry.id) || scopeImaged.has(entry.id),
      libraryObjectId: libraryMap.get(entry.id) ?? null,
    });
  }

  // Sort by max altitude descending (best targets first)
  targets.sort((a, b) => b.maxAlt - a.maxAlt);

  // Composite "Best Tonight" ranking (altitude/duration/magnitude/transit/size),
  // additive to every target so clients can offer a "Best Tonight" sort
  // without a second round trip. nightStart/nightEnd fall back to the wider
  // sunset-sunrise timeline on nights with no true dark window.
  const scoreWindowStart = darkWindow?.start ?? timelineWindow.start;
  const scoreWindowEnd = darkWindow?.end ?? timelineWindow.end;
  // The Moon counts against an object by how close it sits while the object is up, judged for the filter the
  // object is shot through (same thresholds as the per-block check), so a bright Moon no longer ranks the
  // Pleiades beside it above a nebula across the sky.
  const moonTrack = buildMoonTrack(lat, lon, scoreWindowStart, scoreWindowEnd, moonIllumination);
  const targetsWithScore = targets.map(t => {
    const moonPenalty = moonPenaltyFor(
      moonTrack, t, t.risesAt ? new Date(t.risesAt) : null, t.setsAt ? new Date(t.setsAt) : null,
    );
    return { ...t, moonPenalty, bestTonightScore: computeBestTonightScore({ ...t, moonPenalty }, scoreWindowStart, scoreWindowEnd).total };
  }).map(t => ({
    ...t,
    // The shared "Best tonight" order (lib/explore/rank.ts). `bestTonightScore` stays the pure conditions score
    // ("Best conditions").
    tonightRank: tonightRank(t.bestTonightScore, t.showpiece),
  }));

  const payload = {
    locationSet: true,
    targets: targetsWithScore,
    totalVisible: targets.length,
    nightStart: nightStart?.toISOString() ?? null,
    nightEnd: nightEnd?.toISOString() ?? null,
    sunset: night.sunset?.toISOString() ?? null,
    sunrise: night.sunrise?.toISOString() ?? null,
    timelineStart: timelineWindow.start.toISOString(),
    timelineEnd: timelineWindow.end.toISOString(),
    moonIllumination,
    moonPhase,
    moonUpIntervals: moonUp,
    observerLat: lat,
    observerLon: lon,
    observerTimezone,
    siteId: site.isTransient ? null : site.id,
    siteName: site.name,
  };

  // Cache: 2 min for "tonight" (altNow drifts), 10 min for specific dates.
  const ttl = dateParam ? 10 * 60 * 1000 : 2 * 60 * 1000;
  // Sweep expired entries before inserting to prevent unbounded growth.
  if (plannerCache.size > 50) {
    const now = Date.now();
    for (const [k, v] of plannerCache) {
      if (v.expiresAt < now) plannerCache.delete(k);
    }
  }
  plannerCache.set(cacheKey, { payload, expiresAt: Date.now() + ttl });

  res.apiSuccess(await withBest(payload, rank));
});

// GET /api/v1/planner/curve/:objectId
router.get('/curve/:objectId', async (req: Request, res: Response) => {
  const queryParsed = PlannerCurveQuerySchema.safeParse(req.query);
  if (!queryParsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', queryParsed.error.issues[0]?.message ?? 'Invalid query parameters');
    return;
  }
  // Same resolution order as /tonight: siteId > client lat/lon > active/default site.
  const site = resolveSite({
    siteId: queryParsed.data.siteId,
    lat: queryParsed.data.lat,
    lon: queryParsed.data.lon,
  });
  const lat = site.latitude;
  const lon = site.longitude;

  if (lat === null || lon === null) {
    res.apiError(400, 'NO_LOCATION', 'Observer location not set');
    return;
  }
  const observerTimezone = await observerTimezoneForCoordinates(
    lat,
    lon,
    site.timezone || null,
  );

  // A running telescope names its target as the user picked it ("Horsehead Nebula"), so a common name is accepted as well as an id.
  const requested = String(req.params.objectId);
  const entry = getById(requested) ?? getByName(requested);
  if (!entry) {
    res.apiError(404, 'NOT_FOUND', 'Object not found in DSO catalog');
    return;
  }

  const anchor = observingNightAnchor(new Date(), observerTimezone);
  const night = getNightWindow(anchor, lat, lon, windowPrefsOf(site));
  const timelineWindow = resolvePlannerTimelineWindow(night);
  if (!timelineWindow) {
    res.apiError(422, 'NO_PLANNING_WINDOW', 'No sunset-to-sunrise planning window occurs for this location tonight');
    return;
  }
  const nightStart = timelineWindow.start;
  const nightEnd = timelineWindow.end;

  const curve = altitudeCurve(entry.ra, entry.dec, lat, lon, nightStart, nightEnd, 15);
  // The curve runs sunset to sunrise; astronomical dark is sent too so a client can say when the object is up while it is dark.
  const dark = resolvePlannerDarkWindow(night);

  res.apiSuccess({
    entry, curve, nightStart: nightStart.toISOString(), nightEnd: nightEnd.toISOString(),
    darkStart: dark?.start.toISOString() ?? null, darkEnd: dark?.end.toISOString() ?? null,
  });
});

const PlanCandidateSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  ra: z.number(),
  dec: z.number(),
  // .nullable().optional() rather than just .nullable(): Swift's JSONEncoder
  // omits nil optional properties entirely instead of sending an explicit
  // null, so an iOS request with e.g. no magnitude has the key missing, not
  // set to null. Web always sends the key with an explicit null. Both must
  // validate.
  magnitude: z.number().nullable().optional().transform(v => v ?? null),
  majorAxisArcmin: z.number().nullable().optional().transform(v => v ?? null),
  constellation: z.string().nullable().optional().transform(v => v ?? null),
  commonNames: z.array(z.string()),
  isAlreadyImaged: z.boolean(),
  /** Per-filter integration goals, read only with `favorGoals`. */
  goals: z.array(z.object({
    // Optional too: Swift omits a nil filter (the "no filter" goal) instead of sending null.
    filter: z.string().max(100).nullable().optional().transform(v => v ?? null),
    goalSec: z.number().min(0),
    remainingSec: z.number().min(0),
    /** Hours left to the signal-to-noise goal, read only with the `goalsBy: 'snr'` preference. */
    snrHoursLeft: z.number().min(0).nullable().optional(),
  })).max(50).optional(),
  /** How the object fills the shooting telescope's field (client `classifyFit`). Omitted: no effect. */
  frameFit: z.enum(['fits', 'tight', 'tiny', 'mosaic']).nullable().optional(),
});

const AutoPlanBodySchema = z.object({
  targets: z.array(PlanCandidateSchema).min(1),
  observerLat: z.number().min(-90).max(90),
  observerLon: z.number().min(-180).max(180),
  windowStart: z.string().datetime(),
  windowEnd: z.string().datetime(),
  /** The longest a block may be. Omitted: each block is as long as its object needs. */
  // Nullable too: Android writes an absent length as null.
  slotMinutes: z.number().positive().nullable().optional().transform(v => v ?? undefined),
  maxObjects: z.number().int().positive(),
  minAlt: z.number(),
  moonIllumination: z.number().min(0).max(100),
  // Not `.length(SKY_MAP_CELLS)`: a site with no mask configured yet sends an
  // empty array (iOS's `skyMap` computed property returns [] rather than nil
  // in that case), and visibilityCheck.ts's isEmptyMap() already treats any
  // array whose length isn't SKY_MAP_CELLS as "no restriction" downstream —
  // rejecting it here would just be a stricter, redundant gate that fights
  // the client conventions instead of matching what the code actually does.
  visibleSkyMap: z.array(z.boolean()).max(1000).nullable().optional(),
  focus: z.enum(AUTO_PLAN_FOCUSES).optional(),
  unimagedOnly: z.boolean().optional(),
  jitter: z.number().optional(),
  /** Ids a previous take showed; Shuffle passes them so the next take picks different objects. */
  avoidIds: z.array(z.string()).max(2000).optional(),
  /** Use the hourly forecast for the observer's location: skip cloudy slots,
   *  steer small targets to steady seeing. Off when omitted, so existing
   *  clients get exactly the plan they always did. */
  useForecast: z.boolean().optional(),
  /** Cloud cover (%) above which a slot is skipped. */
  maxCloudCover: z.number().min(0).max(100).optional(),
  /** Favor objects with integration time left (candidates' `goals`), drop
   *  those whose goals are reached, and pick each block's filter. Off when
   *  omitted. */
  favorGoals: z.boolean().optional(),
  /** Overrides the gear lookup: can this user shoot narrowband? Absent = ask the Gear inventory. */
  narrowbandCapable: z.boolean().optional(),
  /** The telescope that will shoot (Settings → Telescopes profile id). Its own filters decide narrowband, and
   *  narrowband targets gain on a bright Moon when it has them. Omitted: planned as before. */
  telescopeId: z.string().max(200).nullable().optional(),
  /** What the user prefers (Settings → Planner). Sent by the web only; absent keys keep today's rules. */
  preferences: PlannerPreferencesSchema.optional(),
});

/**
 * Hourly forecast for a location: the cached one when fresh (the Planner and
 * Sky Forecast pages keep it warm for the active site), otherwise a fetch,
 * cached the same way the forecast route does. Null when no forecast can be
 * had, in which case the plan is built without weather.
 */
const FORECAST_WAIT_MS = 8_000;

async function forecastHoursFor(lat: number, lon: number): Promise<{ hours: ForecastHour[]; fetchedAt: number } | null> {
  const cached = getForecastCacheEntry(lat, lon);
  const pick = (data: unknown) => (data as { hourly: ForecastHour[] }).hourly;
  if (cached && isUsableForecast(cached.data) && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return { hours: pick(cached.data), fetchedAt: cached.fetchedAt };
  }
  try {
    // Bounded: a slow weather provider must not hold Plan My Night; it falls through to planning without weather.
    const data = await Promise.race([
      buildForecast(lat, lon),
      new Promise<null>(resolve => setTimeout(() => resolve(null), FORECAST_WAIT_MS).unref?.()),
    ]);
    if (data && isUsableForecast(data)) {
      const now = Date.now();
      setForecastCacheEntry({ data, fetchedAt: now, lat, lon });
      return { hours: pick(data), fetchedAt: now };
    }
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[planner] forecast unavailable, planning without weather');
  }
  // A stale but usable entry still beats planning blind.
  if (cached && isUsableForecast(cached.data)) return { hours: pick(cached.data), fetchedAt: cached.fetchedAt };
  return null;
}

// POST /api/v1/planner/plan — run the canonical auto-scheduler server-side.
// Body mirrors AutoPlanParams; both existing callers (the planner page's
// "Plan My Night" and a single catalog's "Plan Tonight") already hold the
// full candidate list client-side, so this endpoint just executes the
// algorithm rather than re-deriving the pool from the DSO catalog itself.
router.post('/plan', async (req: Request, res: Response) => {
  const parsed = AutoPlanBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const body = parsed.data;
  const windowStart = new Date(body.windowStart);
  const windowEnd = new Date(body.windowEnd);
  if (windowEnd.getTime() <= windowStart.getTime()) {
    res.apiError(422, 'VALIDATION_ERROR', 'windowEnd must be after windowStart');
    return;
  }

  const telescope = body.telescopeId ? getProfileById(body.telescopeId) : null;
  const narrowbandCapable = body.narrowbandCapable ?? canShootNarrowband(telescope?.id);
  const forecast = body.useForecast ? await forecastHoursFor(body.observerLat, body.observerLon) : null;
  const indexedHours = forecast ? indexForecastHours(forecast.hours) : null;
  const maxCloudCover = body.maxCloudCover ?? DEFAULT_MAX_CLOUD_COVER;

  const request = {
    skyQuality: indexedHours
      ? (start: Date, end: Date) => slotSkyQuality(indexedHours, start, end, maxCloudCover)
      : undefined,
    targets: body.targets,
    observerLat: body.observerLat,
    observerLon: body.observerLon,
    windowStart,
    windowEnd,
    slotMinutes: body.slotMinutes,
    maxObjects: body.maxObjects,
    minAlt: body.minAlt,
    moonIllumination: body.moonIllumination,
    visibleSkyMap: body.visibleSkyMap ?? null,
    focus: body.focus,
    unimagedOnly: body.unimagedOnly,
    jitter: body.jitter,
    avoidIds: body.avoidIds,
    favorGoals: body.favorGoals,
    narrowbandCapable,
    preferNarrowbandOnBrightMoon: telescope != null && narrowbandCapable,
    preferences: body.preferences,
  };
  const planned = bestRuleOn()
    ? await planBestNight({ ...request, userId: req.userId ?? 'default', telescopeId: telescope?.id })
    // Today's planner fills equal slots, so it needs a length.
    : { ...generateNightPlanDetailed({ ...request, slotMinutes: body.slotMinutes ?? 90 }), finished: null, notWorthIt: false };
  const { blocks, skippedSlots, goalsComplete } = planned;

  res.apiSuccess(
    blocks.map(b => ({
      target: b.target,
      start: b.start.toISOString(),
      end: b.end.toISOString(),
      meanAlt: Math.round(b.meanAlt * 10) / 10,
      moonSeparation: Number.isFinite(b.moonSeparation) ? Math.round(b.moonSeparation * 10) / 10 : null,
      moonVerdict: b.moonVerdict,
      // Additive, like `sky`: the filter type the Moon check assumed.
      filterBand: b.filterBand,
      // Additive, with favorGoals only: the goal filter picked for the block.
      ...(b.filter !== undefined ? { filter: b.filter, filterRemainingSec: b.filterRemainingSec } : {}),
      // Additive: clients that don't know `sky` ignore it.
      sky: b.sky,
    })),
    {
      weather: {
        requested: body.useForecast === true,
        used: forecast !== null,
        forecastFetchedAt: forecast ? new Date(forecast.fetchedAt).toISOString() : null,
        maxCloudCover,
        skippedSlots: skippedSlots.map(s => ({
          start: s.start.toISOString(),
          end: s.end.toISOString(),
          cloudCover: s.cloudCover,
        })),
      },
      narrowbandCapable,
      telescopeId: telescope?.id ?? null,
      // Additive: what was left out for having its hours, and whether the night is worth setting up for at all.
      ...(planned.finished ? { stepsAside: planned.finished.map(t => ({ id: t.id, name: t.name })), notWorthIt: planned.notWorthIt } : {}),
      goals: {
        requested: body.favorGoals === true,
        complete: goalsComplete.map(t => ({ id: t.id, name: t.name })),
      },
    },
  );
});

const VerdictItemSchema = z.object({
  id: z.string(),
  ra: z.number(),
  dec: z.number(),
  start: z.string().datetime(),
  end: z.string().datetime(),
  /** The block's filter type; absent or null = worked out from `objectId`, or broadband without one. */
  band: z.enum(['broadband', 'narrowband']).nullable().optional(),
  /** What the block images, and with which telescope: decides the filter type when none is set (lib/blockBand.ts). */
  objectId: z.string().max(200).nullable().optional(),
  telescopeId: z.string().max(200).nullable().optional(),
});

const VerdictBodySchema = z.object({
  items: z.array(VerdictItemSchema).min(1).max(200),
  observerLat: z.number().min(-90).max(90),
  observerLon: z.number().min(-180).max(180),
  moonIllumination: z.number().min(0).max(100),
  // Not `.length(SKY_MAP_CELLS)`: a site with no mask configured yet sends an
  // empty array (iOS's `skyMap` computed property returns [] rather than nil
  // in that case), and visibilityCheck.ts's isEmptyMap() already treats any
  // array whose length isn't SKY_MAP_CELLS as "no restriction" downstream —
  // rejecting it here would just be a stricter, redundant gate that fights
  // the client conventions instead of matching what the code actually does.
  visibleSkyMap: z.array(z.boolean()).max(1000).nullable().optional(),
  /** Observer's IANA timezone, for the reason string's time-of-day. */
  timeZone: z.string().optional(),
  /** The person says they shoot narrowband; absent = ask the telescope and Gear, as /plan does. */
  narrowbandCapable: z.boolean().optional(),
});

// POST /api/v1/planner/verdict — batch moon-proximity + sky-visibility check
// for placed blocks. Used for live feedback while a user drags/resizes a
// block on a schedule timeline, so the timeline never disagrees with what
// the auto-scheduler itself would say about the same block.
router.post('/verdict', (req: Request, res: Response) => {
  const parsed = VerdictBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const body = parsed.data;
  const skyMap: VisibleSkyMap | null = body.visibleSkyMap ?? null;

  // Response shapes mirror the client's existing BlockVisibilityResult /
  // MoonProximityResult interfaces field-for-field (dates as ISO strings) so
  // callers can drop these straight into the same UI that used to compute
  // them locally, with no shape changes downstream.
  const bandOf = createBlockBandResolver(body.narrowbandCapable);
  const results = body.items.map(item => {
    const start = new Date(item.start);
    const end = new Date(item.end);
    const band = bandOf(item);
    const moon = checkMoonProximity(item.ra, item.dec, body.observerLat, body.observerLon, start, end, body.moonIllumination, 5, body.timeZone, band);
    // Same closest approach against the narrowband tolerance: lets the client
    // say "narrowband would be fine" on a broadband or unset block.
    const narrowbandVerdict = blockVerdictFor(moon.minSeparation, moonThresholdForIllumination(body.moonIllumination, 'narrowband'), body.moonIllumination);
    const visibility = checkBlockVisibility(item.ra, item.dec, body.observerLat, body.observerLon, start, end, skyMap, 5, body.timeZone);
    return {
      id: item.id,
      moon: {
        verdict: blockVerdictFor(moon.minSeparation, moon.threshold, body.moonIllumination),
        minSeparation: moon.minSeparation,
        threshold: Math.round(moon.threshold * 10) / 10,
        worstAt: moon.worstAt?.toISOString() ?? null,
        moonAltAtWorst: Math.round(moon.moonAltAtWorst * 10) / 10,
        reason: moon.reason,
        band,
        narrowbandVerdict,
      },
      visibility: {
        verdict: visibility.verdict,
        fractionVisible: Math.round(visibility.fractionVisible * 100) / 100,
        firstBlockedAt: visibility.firstBlockedAt?.toISOString() ?? null,
        reason: visibility.reason,
        minAlt: Math.round(visibility.minAlt * 10) / 10,
        maxAlt: Math.round(visibility.maxAlt * 10) / 10,
      },
    };
  });

  res.apiSuccess(results);
});

// GET /api/v1/dso — browse / search the full DSO catalog
router.get('/', (req: Request, res: Response) => {
  const queryParsed = DsoBrowseQuerySchema.safeParse(req.query);
  if (!queryParsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', queryParsed.error.issues[0]?.message ?? 'Invalid query parameters');
    return;
  }
  const { q, type, constellation, maxMag, minSize, sort, lat, minAlt, limit, offset } = queryParsed.data;
  const sortOpt: DsoSort | undefined = sort;

  if (q) {
    const { entries, total } = searchDso(q, {
      type,
      lat,
      minAlt,
      sort: sortOpt,
      limit: Math.min(limit ?? 30, 500),
      offset: offset ?? 0,
    });
    res.apiSuccess({ results: entries, total });
    return;
  }

  const { entries, total } = filterCatalog({
    type,
    constellation,
    maxMag,
    minSize,
    lat,
    minAlt,
    sort: sortOpt,
    limit: Math.min(limit ?? 100, 500),
    offset: offset ?? 0,
  });

  res.apiSuccess({ results: entries, total });
});

// GET /api/v1/dso/:id — single object detail
router.get('/:id', (req: Request, res: Response) => {
  const entry = getById(String(req.params.id));
  if (!entry) {
    res.apiError(404, 'NOT_FOUND', 'Object not found in DSO catalog');
    return;
  }

  // Add current alt/az if location is set
  const site = getActiveSite();
  const lat = site.latitude;
  const lon = site.longitude;
  const position = lat !== null && lon !== null
    ? altAz(entry.ra, entry.dec, lat, lon, new Date())
    : null;

  res.apiSuccess({ ...entry, altNow: position?.alt ?? null, azNow: position?.az ?? null });
});

export { router as plannerRouter };
/** Request bodies the phone apps send. tests/backend/wireContract.test.ts feeds each app's real encoder output through them. */
export const WIRE_REQUEST_SCHEMAS = { AutoPlanBodySchema, VerdictBodySchema, WishlistPatchBodySchema, SiteBodySchema, ScopeSyncBodySchema: scopeSyncConfigPatchSchema,
  FocusGuardSettingsBodySchema: focusGuardConfigPatchSchema, DewHeaterSettingsBodySchema: dewHeaterConfigPatchSchema,
  PlanetCorrectionBodySchema: planetCorrectionBody, PlanetZoomBodySchema: planetZoomBody, PlanetRecordingBodySchema: planetRecordingBody,
  ScopeRecordingBodySchema: logRecordingBody, SubFolderDeleteBodySchema: subsDeleteBody,
  PanelPlanBodySchema, TelescopePlanBodySchema: telescopePlanBody, StackingExportSchema,
  ProcessingStatusBodySchema, RigBodySchema, ReassignBodySchema, TestConnectionBodySchema, TransportBodySchema,
  AlbumCreateBodySchema: AlbumCreateSchema, AlbumPatchBodySchema: AlbumPatchSchema, AlbumFromObjectBodySchema: AlbumFromObjectSchema,
  AlbumSmartPreviewBodySchema: AlbumSmartPreviewSchema,
  ShareCreateBodySchema: ShareCreateSchema, ShareUpdateBodySchema: ShareUpdateSchema, ImageEditBatchBodySchema };
