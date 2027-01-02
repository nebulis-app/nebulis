/**
 * Explore: a discovery surface over the whole deep-sky catalog.
 *
 *   GET /api/v1/explore/search?q=              typeahead rows (+ a constellation hint)
 *   GET /api/v1/explore/categories             browse tiles with counts for this site
 *   GET /api/v1/explore/browse                 paged, ranked, filtered object rows
 *   GET /api/v1/explore/best/:objectId          one object's place in that ranking, and why
 *   GET /api/v1/explore/best-tonight           the "worth shooting tonight" rail
 *   GET /api/v1/explore/rig-tonight            what one telescope should shoot tonight, and why
 *   GET /api/v1/explore/next-good-nights/:id   ranked upcoming nights for one object
 *
 * Read-only and open to every role; adding to the wishlist still goes through
 * POST /wishlist. Ranking is the static showpiece score (lib/explore/showpiece),
 * location comes from resolveSite, and every number the client shows (visibility,
 * months, tonight score) is computed here so iOS / Android / Mac get it for free.
 */
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { resolveSite } from '../lib/observingSites.js';
import { windowPrefsOf } from '../lib/imagingWindow.js';
import { getAll as getWishlistAll } from '../lib/wishlist.js';
import { getLocalObjects } from '../lib/localLibrary.js';
import { getPlannerCatalog, getById, searchScored, designationsFor, type DsoEntry } from '../lib/dsoCatalog.js';
import { getNightWindow } from '../lib/astroCalc.js';
import { addDaysToDateKey } from '../lib/timezone.js';
import { observerTimezoneForCoordinates } from '../lib/observerTimezone.js';
import { isPlausibleCalendarDate, observingNightAnchor, observingNightDateKey } from '../lib/telescopeFiles.js';
import { parseLocalNoon, resolvePlannerDarkWindow } from '../lib/plannerNight.js';
import { EXPLORE_CATALOG_IDS, catalogsOf } from '../lib/explore/catalogs.js';
import { EXPLORE_CATEGORY_IDS, categoryOf, isExploreCategoryId, type ExploreCategoryId } from '../lib/explore/categories.js';
import { showpieceScore, isShowpiece } from '../lib/explore/showpiece.js';
import { classifyFit, type FitAssessment, type FovDeg } from '../lib/explore/fit.js';
import { bestTonightEntries, inCategory, selectAndSort } from '../lib/explore/browse.js';
import { rankNights } from '../lib/explore/nights.js';
import { rankRigTonight } from '../lib/explore/rigTonight.js';
import { buildNightGrid, goodRates, usesNarrowband } from '../lib/best/goodHours.js';
import { bestTelescope, onePerPatch, rankSiteOf, rankTonight, type BestRanking, type RankSite } from '../lib/best/rank.js';
import { getBestSettings } from '../lib/best/settings.js';
import { bestRuleOn } from '../lib/best/switch.js';
import type { BestResult } from '../lib/best/types.js';
import { yearBestFor } from '../lib/best/yearBest.js';
import { FRAMING_PREFERENCES, IMAGED_PREFERENCES, MOON_TOLERANCES } from '../lib/plannerPreferences.js';
import { libraryStateFor, resolveRig } from '../lib/explore/rigProfile.js';
import SunCalc from 'suncalc';
import {
  everVisible, getTonightIndex, visibilityFor,
  type ExploreSiteContext, type TonightIndex, type Visibility,
} from '../lib/explore/visibility.js';

const router = Router();

// ── Context ──────────────────────────────────────────────────────────────

const SiteQuerySchema = z.object({
  siteId: z.string().optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lon: z.coerce.number().min(-180).max(180).optional(),
  /** The client's resolved telescope field of view, in degrees. Both or
   *  neither: it is what lets rows carry a fit verdict and "Fits my scope"
   *  filter the whole category. */
  fovW: z.coerce.number().positive().max(180).optional(),
  fovH: z.coerce.number().positive().max(180).optional(),
  /** The evening (YYYY-MM-DD) whose dark window "up tonight" means, matching the Planner's `date`. Omitted: tonight. */
  date: z.string().refine(isPlausibleCalendarDate, 'date must be a real calendar date (YYYY-MM-DD)').optional(),
});

// Every endpoint shares the site, field-of-view and night parameters, so a bad one is refused in one place
// rather than being quietly ignored by whichever handler reads it.
router.use((req: Request, res: Response, next) => {
  const parsed = SiteQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid query parameters');
    return;
  }
  next();
});

interface ExploreContext {
  locationSet: boolean;
  siteId: string | null;
  siteName: string;
  timezone: string | null;
  /** Null until the site has coordinates. */
  site: ExploreSiteContext | null;
  tonight: TonightIndex | null;
  /** The night's dark window, sent with the category counts so the client can
   *  read tonight's planned blocks without a second planner request. */
  darkStart: Date | null;
  darkEnd: Date | null;
  wishlist: Set<string>;
  library: Map<string, string>;
  /** Null when the client did not send a field of view. */
  fov: FovDeg | null;
  /** The site as the shared ranking reads it, or null without a location. */
  rankSite: RankSite | null;
  /** Set by `withRanking`; null with the ranking before it. */
  ranking: BestRanking | null;
}

async function buildContext(query: unknown): Promise<ExploreContext> {
  const parsed = SiteQuerySchema.safeParse(query);
  const q = parsed.success ? parsed.data : {};
  const resolved = resolveSite({ siteId: q.siteId, lat: q.lat, lon: q.lon });

  const wishlist = new Set(getWishlistAll().map(i => i.objectId));
  const library = new Map<string, string>();
  for (const o of getLocalObjects()) if (o.catalogId) library.set(o.catalogId, o.id);

  const fov = q.fovW != null && q.fovH != null ? { widthDeg: q.fovW, heightDeg: q.fovH } : null;
  const base = {
    siteId: resolved.isTransient ? null : resolved.id,
    siteName: resolved.name,
    wishlist,
    library,
    fov,
    rankSite: rankSiteOf(resolved),
    ranking: null,
  };
  if (resolved.latitude === null || resolved.longitude === null) {
    return { ...base, locationSet: false, timezone: null, site: null, tonight: null, darkStart: null, darkEnd: null };
  }

  const lat = resolved.latitude;
  const lon = resolved.longitude;
  const timezone = await observerTimezoneForCoordinates(lat, lon, resolved.timezone || null);
  const site: ExploreSiteContext = {
    siteKey: resolved.id,
    lat,
    lon,
    minAlt: resolved.minAlt,
    horizonProfile: resolved.horizonProfile.length === 36 ? resolved.horizonProfile : undefined,
    window: windowPrefsOf(resolved),
  };
  const anchor = q.date ? parseLocalNoon(q.date, timezone) : observingNightAnchor(new Date(), timezone);
  const night = getNightWindow(anchor, lat, lon, site.window);
  const dark = resolvePlannerDarkWindow(night);
  const tonight = dark ? getTonightIndex(site, dark.start, dark.end) : null;
  return {
    ...base, locationSet: true, timezone, site, tonight,
    darkStart: dark?.start ?? null, darkEnd: dark?.end ?? null,
  };
}

/** The context with tonight's shared ranking for this account, when it is on and there is a night to rank. */
async function withRanking(ctx: ExploreContext, req: Request, telescopeId?: string, configId?: string): Promise<ExploreContext> {
  if (!bestRuleOn() || !ctx.rankSite || !ctx.tonight) return ctx;
  const ranking = await rankTonight({
    site: ctx.rankSite, start: ctx.tonight.start, end: ctx.tonight.end, userId: req.userId ?? 'default',
    telescopeId: telescopeId ?? (typeof req.query.telescopeId === 'string' ? req.query.telescopeId : undefined),
    configId, fov: ctx.fov, now: req.query.date ? undefined : new Date(),
  });
  return { ...ctx, ranking };
}

// ── Rows ─────────────────────────────────────────────────────────────────

export interface ExploreRow {
  id: string;
  name: string;
  designation: string;
  aliases: string[];
  /** The object's other common names ("Network Nebula"), without its own `name`, its catalog numbers or a designation spelled out. */
  commonNames: string[];
  type: string;
  typeCode: string;
  category: Exclude<ExploreCategoryId, 'showpieces'> | null;
  constellation: string | null;
  magnitude: number | null;
  majorAxisArcmin: number | null;
  ra: number;
  dec: number;
  /** Relative URL of the cached master; the server picks the field of view. */
  thumbUrl: string;
  showpiece: number;
  isShowpiece: boolean;
  /** Null when no location is set. */
  visibility: Visibility | null;
  /** The 0-1 score for tonight, null when it is not up. */
  tonightScore: number | null;
  /** The shared ranking's answer and why (lib/best); absent when the object is not offered tonight. */
  best?: BestResult;
  /** How the object sits in the client's field of view; null without a field
   *  of view or without a known size. */
  fit: FitAssessment | null;
  isInWishlist: boolean;
  isImaged: boolean;
  libraryObjectId: string | null;
}

/** A name that is only a catalog number ("C37", "NGC6882", "Messier 42"): it is already in `aliases`, and a person reads it as one. */
const DESIGNATION_NAME = /^(?:m|messier|ngc|ic|c|caldwell|sh\s*2?|sharpless|ugc|mel|melotte|b|barnard|cr|collinder)\s*-?\s*\d+[a-z]?$/i;

function otherCommonNames(entry: DsoEntry, aliases: readonly string[]): string[] {
  const taken = new Set([entry.id, entry.name, ...aliases].map(n => n.toLowerCase().replace(/\s+/g, '')));
  const out: string[] = [];
  for (const name of entry.commonNames) {
    const key = name.toLowerCase().replace(/\s+/g, '');
    if (DESIGNATION_NAME.test(name.trim()) || taken.has(key)) continue;
    taken.add(key);
    out.push(name);
  }
  return out.slice(0, 3);
}

function toRow(entry: DsoEntry, ctx: ExploreContext): ExploreRow {
  const aliases = designationsFor(entry);
  const best = ctx.ranking?.byId.get(entry.id);
  return {
    ...(best ? { best } : {}),
    id: entry.id,
    name: entry.name,
    designation: entry.id,
    aliases: aliases.slice(0, 4),
    commonNames: otherCommonNames(entry, aliases),
    type: entry.type,
    typeCode: entry.typeCode,
    category: categoryOf(entry),
    constellation: entry.constellation,
    magnitude: entry.magnitude,
    majorAxisArcmin: entry.majorAxisArcmin,
    ra: entry.ra,
    dec: entry.dec,
    thumbUrl: `/api/catalog/${encodeURIComponent(entry.id)}/image?w=384&h=384`,
    showpiece: showpieceScore(entry),
    isShowpiece: isShowpiece(entry),
    visibility: ctx.site ? visibilityFor(entry, ctx.site, ctx.tonight) : null,
    tonightScore: ctx.ranking ? (best ? best.score / 100 : null) : ctx.tonight?.byId.get(entry.id)?.score ?? null,
    fit: ctx.fov ? classifyFit(ctx.fov, entry.majorAxisArcmin, entry.minorAxisArcmin) : null,
    isInWishlist: ctx.wishlist.has(entry.id),
    isImaged: ctx.library.has(entry.id),
    libraryObjectId: ctx.library.get(entry.id) ?? null,
  };
}

// ── Search ───────────────────────────────────────────────────────────────

const SearchQuerySchema = SiteQuerySchema.extend({
  q: z.string().min(1).max(100),
  limit: z.coerce.number().int().min(1).max(20).default(8),
});

let constellationCounts: Map<string, { name: string; count: number }> | null = null;
function constellationIndex() {
  if (!constellationCounts) {
    constellationCounts = new Map();
    for (const e of getPlannerCatalog()) {
      if (!e.constellation) continue;
      const key = e.constellation.toLowerCase();
      const hit = constellationCounts.get(key);
      if (hit) hit.count++;
      else constellationCounts.set(key, { name: e.constellation, count: 1 });
    }
  }
  return constellationCounts;
}

router.get('/search', async (req: Request, res: Response) => {
  const parsed = SearchQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid query parameters');
    return;
  }
  const { q, limit } = parsed.data;
  const ctx = await withRanking(await buildContext(req.query), req);

  const matches = searchScored(q).sort((a, b) => b.score - a.score || showpieceScore(b.entry) - showpieceScore(a.entry));
  const rows = matches.slice(0, limit).map(m => toRow(m.entry, ctx));
  const constellation = constellationIndex().get(q.trim().toLowerCase()) ?? null;

  res.apiSuccess({ results: rows, total: matches.length, constellation, locationSet: ctx.locationSet });
});

// ── Categories ───────────────────────────────────────────────────────────

router.get('/categories', async (req: Request, res: Response) => {
  const ctx = await buildContext(req.query);
  const stats = new Map<ExploreCategoryId, { total: number; visibleHere: number; goodTonight: number }>(
    EXPLORE_CATEGORY_IDS.map(id => [id, { total: 0, visibleHere: 0, goodTonight: 0 }]),
  );
  // The same three counts per catalog. An object counts toward every catalog it has a designation in.
  const catalogStats = new Map(EXPLORE_CATALOG_IDS.map(id => [id, { total: 0, visibleHere: 0, goodTonight: 0 }]));

  for (const entry of getPlannerCatalog()) {
    const visible = ctx.site ? everVisible(entry, ctx.site) : true;
    const tonight = ctx.tonight?.byId.has(entry.id) ?? false;
    for (const id of catalogsOf(entry)) {
      const c = catalogStats.get(id);
      if (!c) continue;
      c.total++;
      if (visible) c.visibleHere++;
      if (tonight) c.goodTonight++;
    }
    for (const id of EXPLORE_CATEGORY_IDS) {
      if (!inCategory(entry, id)) continue;
      const s = stats.get(id);
      if (!s) continue;
      s.total++;
      if (visible) s.visibleHere++;
      if (tonight) s.goodTonight++;
    }
  }

  res.apiSuccess({
    locationSet: ctx.locationSet,
    siteId: ctx.siteId,
    siteName: ctx.siteName,
    nightStart: ctx.darkStart?.toISOString() ?? null,
    nightEnd: ctx.darkEnd?.toISOString() ?? null,
    observerTimezone: ctx.timezone,
    categories: EXPLORE_CATEGORY_IDS.map(id => ({ id, ...stats.get(id) })),
    catalogs: EXPLORE_CATALOG_IDS.map(id => ({ id, ...catalogStats.get(id) })),
  });
});

// ── Browse ───────────────────────────────────────────────────────────────

const flag = z.union([z.literal('1'), z.literal('true'), z.literal('0'), z.literal('false')]).optional().transform(v => v === '1' || v === 'true');

const BrowseQuerySchema = SiteQuerySchema.extend({
  category: z.string().default('all'),
  /** One designation family: M, NGC, IC, Caldwell or Sharpless. Combines with every other filter. */
  catalog: z.enum(EXPLORE_CATALOG_IDS).optional(),
  q: z.string().max(100).optional(),
  constellation: z.string().max(60).optional(),
  sort: z.enum(['best', 'tonight', 'bright', 'large', 'number', 'name']).default('best'),
  visibility: z.enum(['all', 'here', 'tonight']).default('here'),
  notImaged: flag,
  /** Keep only objects that fit one frame of the client's field of view. */
  fitsScope: flag,
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).default(0),
});

router.get('/browse', async (req: Request, res: Response) => {
  const parsed = BrowseQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid query parameters');
    return;
  }
  const { category, catalog, q, constellation, sort, visibility, notImaged, fitsScope: onlyFits, limit, offset } = parsed.data;
  if (category !== 'all' && !isExploreCategoryId(category)) {
    res.apiError(422, 'VALIDATION_ERROR', `Unknown category "${category}"`);
    return;
  }
  const ctx = await withRanking(await buildContext(req.query), req);
  const query = q?.trim() ?? '';

  // Search keeps its relevance order unless the caller picked another sort, and
  // uses the showpiece score only to break ties between equally good matches.
  const scored = query
    ? searchScored(query).sort((a, b) => b.score - a.score || showpieceScore(b.entry) - showpieceScore(a.entry))
    : getPlannerCatalog().map(entry => ({ entry, score: 0 }));

  const list = selectAndSort(scored.map(s => s.entry), {
    category: category as ExploreCategoryId | 'all', catalog, constellation, notImaged, visibility, fitsOnly: onlyFits, sort, hasQuery: query.length > 0,
  }, {
    site: ctx.site, tonight: ctx.tonight, fov: ctx.fov, isImaged: id => ctx.library.has(id),
    rankOf: ctx.ranking ? id => ctx.ranking?.byId.get(id)?.rank : undefined,
  });

  const page = list.slice(offset, offset + limit).map(e => toRow(e, ctx));
  res.apiSuccess({ results: page, total: list.length, locationSet: ctx.locationSet });
});

// ── Best tonight ─────────────────────────────────────────────────────────

const BestTonightQuerySchema = SiteQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(30).default(10),
});

router.get('/best-tonight', async (req: Request, res: Response) => {
  const parsed = BestTonightQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid query parameters');
    return;
  }
  const ctx = await withRanking(await buildContext(req.query), req);
  if (!ctx.tonight) {
    res.apiSuccess({ results: [], locationSet: ctx.locationSet });
    return;
  }
  const tonight = ctx.tonight;
  const ranked = ctx.ranking
    ? onePerPatch(ctx.ranking.order, parsed.data.limit, e => e)
    : bestTonightEntries(getPlannerCatalog(), tonight, parsed.data.limit);

  res.apiSuccess({ results: ranked.map(e => toRow(e, ctx)), locationSet: true });
});

router.get('/best/:objectId', async (req: Request, res: Response) => {
  const parsed = SiteQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid query parameters');
    return;
  }
  const ctx = await withRanking(await buildContext(req.query), req);
  res.apiSuccess({ best: ctx.ranking?.byId.get(String(req.params.objectId)) ?? null });
});

// ── Tonight for this rig ─────────────────────────────────────────────────

const RigTonightQuerySchema = SiteQuerySchema.extend({
  telescopeId: z.string().min(1).max(100),
  /** An optical configuration of that telescope; omitted: its active one. */
  configId: z.string().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(30).default(12),
  /** The Planner preferences that change a suggestion. Omitted: the planner's defaults. */
  moonTolerance: z.enum(MOON_TOLERANCES).optional(),
  framing: z.enum(FRAMING_PREFERENCES).optional(),
  imaged: z.enum(IMAGED_PREFERENCES).optional(),
  avoidMeridian: z.enum(['true', 'false']).optional(),
});

const RIG_TONIGHT_MEMO_MS = 60_000;
const rigTonightMemo = new Map<string, { at: number; value: unknown }>();

router.get('/rig-tonight', async (req: Request, res: Response) => {
  const parsed = RigTonightQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid query parameters');
    return;
  }
  const rig = resolveRig(parsed.data.telescopeId, parsed.data.configId);
  if (!rig) {
    res.apiError(404, 'NOT_FOUND', 'Telescope not found');
    return;
  }
  const ctx = await buildContext(req.query);
  // Only what the clients show: a profile also carries its share's credentials.
  const telescope = {
    id: rig.telescope.id,
    name: rig.telescope.name,
    kind: rig.telescope.kind,
    configId: rig.config?.id ?? null,
    configName: rig.config?.name ?? null,
    fov: rig.fov,
    narrowbandCapable: rig.narrowbandCapable,
    flipPauseMinutes: rig.flipPauseMinutes,
    filters: rig.filters,
  };
  const configs = rig.configs.map(c => ({ id: c.id, name: c.name, focalLengthMm: c.focalLengthMm }));
  if (!ctx.site || !ctx.tonight) {
    res.apiSuccess({ locationSet: ctx.locationSet, telescope, configs, moonIllumination: null, results: [] });
    return;
  }
  const site = ctx.site;
  const tonight = ctx.tonight;

  const preferences = {
    moonTolerance: parsed.data.moonTolerance,
    framing: parsed.data.framing,
    imaged: parsed.data.imaged,
    avoidMeridian: parsed.data.avoidMeridian === 'true',
  };
  const userId = req.userId ?? 'default';
  const key = [site.siteKey, tonight.start.toISOString(), rig.telescope.id, rig.config?.id ?? '', parsed.data.limit, ...Object.values(preferences),
    userId, bestRuleOn() ? JSON.stringify(getBestSettings(userId)) : ''].join('|');
  const hit = rigTonightMemo.get(key);
  if (hit && Date.now() - hit.at < RIG_TONIGHT_MEMO_MS) {
    res.apiSuccess(hit.value);
    return;
  }

  const catalogIdOf = new Map<string, string>();
  for (const [catalogId, libraryId] of ctx.library) catalogIdOf.set(libraryId, catalogId);
  const { nightsWithRig, goalsLeft } = await libraryStateFor(rig.telescope.id, catalogIdOf);
  // Same sample as the tonight index's Moon term: the dark window's midpoint.
  const moonIllumination = Math.round(
    SunCalc.getMoonIllumination(new Date((tonight.start.getTime() + tonight.end.getTime()) / 2)).fraction * 100,
  );
  // The rig's own field, as the shared ranking and the row's fit both use it.
  const ranked = await withRanking({ ...ctx, fov: rig.fov }, req, rig.telescope.id, rig.config?.id);
  const picks = rankRigTonight({
    order: ranked.ranking ? onePerPatch(ranked.ranking.order, parsed.data.limit, e => e) : undefined,
    entries: getPlannerCatalog(),
    site,
    tonight,
    moonIllumination,
    rig,
    goalsLeft,
    nightsWithRig,
    limit: parsed.data.limit,
    preferences,
  });
  const rowCtx = ranked;
  const value = {
    locationSet: true,
    telescope,
    configs,
    moonIllumination,
    results: picks.map(p => ({ ...toRow(p.entry, rowCtx), rig: p.reason })),
  };
  if (rigTonightMemo.size > 50) rigTonightMemo.clear();
  rigTonightMemo.set(key, { at: Date.now(), value });
  res.apiSuccess(value);
});

// ── Next good nights ─────────────────────────────────────────────────────

const NextNightsQuerySchema = SiteQuerySchema.extend({
  days: z.coerce.number().int().min(1).max(60).default(30),
});

router.get('/next-good-nights/:objectId', async (req: Request, res: Response) => {
  const parsed = NextNightsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid query parameters');
    return;
  }
  const entry = getById(String(req.params.objectId));
  if (!entry) {
    res.apiError(404, 'NOT_FOUND', 'Object not found in DSO catalog');
    return;
  }
  const ctx = await buildContext(req.query);
  if (!ctx.site || !ctx.timezone) {
    res.apiSuccess({ locationSet: false, nights: [] });
    return;
  }
  const { lat, lon, minAlt, horizonProfile, window } = ctx.site;
  const tz = ctx.timezone;

  const firstNight = observingNightDateKey(new Date(), tz);

  const dates: string[] = [];
  for (let i = 0; i < parsed.data.days; i++) {
    const date = addDaysToDateKey(firstNight, i);
    if (isPlausibleCalendarDate(date)) dates.push(date);
  }
  let good: Parameters<typeof rankNights>[4];
  if (bestRuleOn() && ctx.rankSite) {
    const rankSite = ctx.rankSite;
    const narrowbandCapable = bestTelescope(typeof req.query.telescopeId === 'string' ? req.query.telescopeId : undefined).narrowbandCapable;
    const narrowband = usesNarrowband(entry.type, narrowbandCapable);
    good = {
      yearBest: yearBestFor(rankSite, narrowbandCapable)?.get(entry.id) ?? null,
      hoursFor: dark => goodRates(buildNightGrid(rankSite, dark.start, dark.end), entry, { narrowband, minAlt, horizonProfile }).goodHours,
    };
  }
  const nights = rankNights(
    entry,
    { lat, lon, minAlt, horizonProfile, timezone: tz },
    dates,
    date => {
      const dark = resolvePlannerDarkWindow(getNightWindow(parseLocalNoon(date, tz), lat, lon, window));
      return dark ? { start: dark.start, end: dark.end } : null;
    },
    good,
  );

  res.apiSuccess({ locationSet: true, objectId: entry.id, timezone: tz, nights });
});

export { router as exploreRouter };
