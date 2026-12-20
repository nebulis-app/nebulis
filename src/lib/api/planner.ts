import { fetchJSON, fetchJSONWithMeta } from './client';
import type { plannerPreferencesForRequest } from '../plannerPreferences';
import type { AutoPlanFocus, PlanBlock, PlanCandidate, PlanGoalsSummary, PlanWeatherSummary } from '../planTypes';
import type { VisibleSkyMap } from '../visibilityCheck';
import type { BlockVisibilityResult } from '../visibilityCheck';
import type { MoonProximityResult } from '../moonProximity';

// Forecast
export interface ForecastHour {
  time: string;
  cloudCover: number;
  cloudCoverLow: number;
  cloudCoverMid: number;
  cloudCoverHigh: number;
  seeing: number | null;
  transparency: number | null;
  humidity: number;
  temperature: number;
  dewPoint: number;
  wind: number;
  visibility: number | null;
  precipProb: number;
  jetStream: number | null;
  cape: number | null;
}

export interface NightRating {
  date: string;
  score: number;
  rating: string;
  avgCloudCover: number;
  avgHumidity: number;
  avgWind: number;
  precipChance: number;
  /** `'low'` for the furthest-out night (~72-96 h): render it as a dimmer,
   *  clearly-less-certain card. Older cached forecasts omit it. */
  confidence?: 'normal' | 'low';
}

interface ForecastData {
  location: { lat: number; lon: number };
  timezone: string | null;
  hourly: ForecastHour[];
  tonight: {
    moonIllumination: number;
    moonPhase: string;
    moonRise: string | null;
    moonSet: string | null;
    sunset: string;
    sunrise: string;
    astronomicalTwilightEnd: string;
    astronomicalTwilightStart: string;
    nauticalTwilightEnd: string;
    nauticalTwilightStart: string;
    darkHours: number;
    nauticalDarkHours: number;
    /** Tonight's imaging window as the requested site's settings make it (twilight level and offsets). Null when
     *  those settings leave no window tonight. Absent from an older server, which means the astronomical night. */
    imagingWindow?: ImagingWindowInfo | null;
  };
  nightRatings: NightRating[];
  sources: { weather: string | null; seeing: string | null };
}

export interface ImagingWindowInfo {
  start: string;
  end: string;
  /** The twilight the window starts from (astronomical falls back to nautical where it never gets that dark). */
  darkness: 'astronomical' | 'nautical';
  /** Minutes after dusk the window opens, and before dawn it closes, as set on the site. */
  startOffsetMin: number;
  endOffsetMin: number;
}

/** Forecast for an explicit observing site rather than raw coordinates. */
export const getForecastForSite = (siteId: string, refresh = false) =>
  fetchJSON<ForecastData>(`/forecast?siteId=${encodeURIComponent(siteId)}${refresh ? '&refresh=1' : ''}`);

/** One night of the ensemble outlook (server/lib/ensembleOutlook.ts). */
export interface OutlookNight {
  date: string;
  darkStart: string;
  darkEnd: string;
  darkHours: number;
  members: number;
  clearMembers: number;
  /** 0–1: share of model runs giving a usable night; null when none covers it. */
  clearProbability: number | null;
  cloudMedian: number | null;
  cloudP25: number | null;
  cloudP75: number | null;
  moonIllumination: number;
  moonUpAtMidnight: boolean;
  models: { model: string; label: string; members: number; clearMembers: number; clearProbability: number | null }[];
}

export interface ForecastOutlook {
  nights: OutlookNight[];
  thresholds: { maxCloudCover: number; minClearHours: number };
  timeZone: string;
  models: { model: string; label: string; members: number }[];
  source: string;
  fetchedAt: string;
}

/** 15-night outlook from weather-model ensembles for a site. */
export const getForecastOutlook = (siteId: string) =>
  fetchJSON<ForecastOutlook>(`/forecast/outlook?siteId=${encodeURIComponent(siteId)}`);

/** One week of the year in GET /forecast/climate. */
export interface ClimateWeek {
  week: number;
  /** First day of the week, `MM-DD`. */
  start: string;
  nights: number;
  clearProbability: number | null;
  clearHoursMean: number | null;
  darkHoursMean: number | null;
  humidityMean: number | null;
  /** Share of clear nights per year of `SiteClimate.years`. */
  byYear: (number | null)[];
  objectHoursMean?: number | null;
  objectHoursByYear?: (number | null)[];
}

/** One calendar month in GET /forecast/climate: clear nights in a mean month, and the worst and best year. */
export interface ClimateMonth {
  /** 1-12. */
  month: number;
  clearNightsMean: number | null;
  clearNightsMin: number | null;
  clearNightsMax: number | null;
  minYear: number | null;
  maxYear: number | null;
  byYear: (number | null)[];
}

/** One day of the year: the share of clear nights from three days before to three days after, over every year. */
export interface ClimateDay {
  /** "MM-DD" in a non-leap year. */
  day: string;
  nights: number;
  clearProbability: number | null;
}

/** Ten years of clear nights at a site (GET /forecast/climate), and an object's best weeks when one is asked. */
export interface SiteClimate {
  years: number[];
  thresholds: { maxCloudCover: number; minClearHours: number };
  minAlt: number;
  weeks: ClimateWeek[];
  /** Missing from a server older than the month view. */
  months?: ClimateMonth[];
  /** The 365 days of a non-leap year, 1 January first. Absent from a server older than the day view. */
  days?: ClimateDay[];
  clearNightsPerYear: number | null;
  object: { hoursPerYear: number; bestStartWeek: number | null; bestEndWeek: number | null; bestHours: number; peakWeek: number | null } | null;
  yearsWithData: number;
  loading: { done: number; total: number } | null;
  source: 'open-meteo-archive';
}

export const getSiteClimate = (
  siteId: string,
  opts: { maxCloudCover?: number; ra?: number; dec?: number } = {},
) => {
  const params = new URLSearchParams({ siteId });
  if (opts.maxCloudCover !== undefined) params.set('maxCloudCover', String(opts.maxCloudCover));
  if (opts.ra !== undefined && opts.dec !== undefined) {
    params.set('ra', String(opts.ra));
    params.set('dec', String(opts.dec));
  }
  return fetchJSON<SiteClimate>(`/forecast/climate?${params.toString()}`);
};

// Planner
export interface PlannerTarget {
  id: string;
  ngcName: string;
  name: string;
  type: string;
  typeCode: string;
  constellation: string | null;
  magnitude: number | null;
  majorAxisArcmin: number | null;
  ra: number;
  dec: number;
  commonNames: string[];
  /** Other catalog designations (C39, M42...). */
  aliases?: string[];
  altNow: number;
  azNow: number;
  maxAlt: number;
  maxAltTime: string | null;
  risesAt: string | null;
  setsAt: string | null;
  isInWishlist: boolean;
  isAlreadyImaged: boolean;
  libraryObjectId: string | null;
  /** Composite "Best Tonight" ranking (0-1: altitude/duration/magnitude/
   *  transit/size), computed server-side so every client ranks the same way.
   *  Absent on older servers. */
  bestTonightScore?: number;
  /** How rewarding the object is to shoot at all (the showpiece score). Absent on older servers. */
  showpiece?: number;
  /** The shared "Best tonight" order: the blend of `bestTonightScore` and `showpiece` (server/lib/explore/rank.ts).
   *  Absent on older servers, which fall back to `bestTonightScore`. */
  tonightRank?: number;
}

interface PlannerResponse {
  locationSet: boolean;
  targets: PlannerTarget[];
  totalVisible: number;
  nightStart: string | null;
  nightEnd: string | null;
  sunset: string | null;
  sunrise: string | null;
  timelineStart?: string | null;
  timelineEnd?: string | null;
  moonIllumination: number;
  moonPhase: string;
  observerLat?: number;
  observerLon?: number;
  observerTimezone?: string | null;
  /** Which observing site the server actually resolved this response from.
   *  Null when resolved from an ad-hoc lat/lon override rather than a named
   *  site. Absent on older servers. */
  siteId?: string | null;
  siteName?: string;
}

export interface DsoEntry {
  id: string;
  ngcName: string;
  name: string;
  type: string;
  typeCode: string;
  constellation: string | null;
  ra: number;
  dec: number;
  magnitude: number | null;
  majorAxisArcmin: number | null;
  commonNames: string[];
  messier: number | null;
  /** Other catalog designations (M/NGC/IC/Caldwell/Sharpless); search results only. */
  aliases?: string[];
}

export const getPlannerTargets = (opts?: {
  type?: string; minAlt?: number; limit?: number; date?: string;
  /** Explicit observing site to plan from. Omit to use the server's active/default site. */
  siteId?: string;
}) => {
  const params = new URLSearchParams();
  if (opts?.type) params.set('type', opts.type);
  if (opts?.minAlt != null) params.set('minAlt', String(opts.minAlt));
  if (opts?.limit) params.set('limit', String(opts.limit));
  if (opts?.date) params.set('date', opts.date);
  if (opts?.siteId) params.set('siteId', opts.siteId);
  const qs = params.toString();
  return fetchJSON<PlannerResponse>(`/planner/tonight${qs ? `?${qs}` : ''}`);
};

/** A catalog object's height through tonight, at the active site. */
export const getPlannerCurve = (objectId: string) =>
  fetchJSON<{ entry?: DsoEntry; curve: Array<{ time: string; alt: number; az: number }>; nightStart: string; nightEnd: string }>(`/planner/curve/${encodeURIComponent(objectId)}`);

export const searchDsoCatalog = (q: string, limit = 20) =>
  fetchJSON<{ results: DsoEntry[]; total: number }>(`/dso?q=${encodeURIComponent(q)}&limit=${limit}`);

export type DsoSort = 'name' | 'magnitude';

// Auto-plan ("Plan My Night") — the scheduling algorithm runs server-side so
// every client (web, iOS, and eventually Android) produces the same plan for
// ── Comets and bright asteroids (JPL Horizons) ──
// Mirrors server/lib/horizons.ts and server/lib/cometPlanner.ts.

export type SmallBodyKind = 'comet' | 'asteroid';

export interface SmallBody {
  designation: string;
  kind: SmallBodyKind;
  label: string;
  source: 'watchlist' | 'library';
  libraryObjectId: string | null;
}

export interface EphemerisRow {
  t: string;
  /** Hours, J2000. */
  ra: number;
  dec: number;
  az: number;
  alt: number;
  mag: number | null;
}

export interface BodyNight {
  start: string;
  end: string;
  maxAlt: number | null;
  bestTime: string | null;
  magnitude: number | null;
  ra: number | null;
  dec: number | null;
  moonIllumination: number;
  moonVerdict: 'ok' | 'caution' | 'warning' | null;
  observable: boolean;
}

export interface CometEntry {
  body: SmallBody;
  /** idle: the setting is off; not-found: Horizons knows no such body; unavailable: Horizons failed (see message). */
  status: 'idle' | 'ok' | 'not-found' | 'unavailable';
  message: string | null;
  /** Tonight's planner target, when the body clears the floor tonight. */
  target: PlannerTarget | null;
  nights: BodyNight[];
  /** Hourly positions over tonight, for a block placed away from the best time. */
  tonight: EphemerisRow[];
}

export interface CometsResponse {
  enabled: boolean;
  locationSet: boolean;
  bodies: CometEntry[];
}

export const getPlannerComets = (opts?: { date?: string; siteId?: string }) => {
  const params = new URLSearchParams();
  if (opts?.date) params.set('date', opts.date);
  if (opts?.siteId) params.set('siteId', opts.siteId);
  const qs = params.toString();
  return fetchJSON<CometsResponse>(`/planner/comets${qs ? `?${qs}` : ''}`);
};

export const addPlannerComet = (input: string) =>
  fetchJSON<SmallBody>('/planner/comets', { method: 'POST', body: JSON.stringify({ input }) });

export const removePlannerComet = (kind: SmallBodyKind, designation: string) =>
  fetchJSON<{ removed: boolean }>(`/planner/comets/${kind}/${encodeURIComponent(designation)}`, { method: 'DELETE' });

// the same inputs. See server/lib/autoPlan.ts for the canonical algorithm.

export interface AutoPlanRequest {
  targets: PlanCandidate[];
  observerLat: number;
  observerLon: number;
  windowStart: Date;
  windowEnd: Date;
  slotMinutes: number;
  maxObjects: number;
  minAlt: number;
  moonIllumination: number;
  visibleSkyMap: VisibleSkyMap | null;
  focus?: AutoPlanFocus;
  unimagedOnly?: boolean;
  jitter?: number;
  /** Objects an earlier take showed, so a shuffle picks others (see server autoPlan avoidIds). */
  avoidIds?: string[];
  /** Skip cloudy slots and favor steady seeing for small targets. */
  useForecast?: boolean;
  /** Cloud cover (%) above which a slot is skipped (server default 60). */
  maxCloudCover?: number;
  /** Favor objects with time left toward their goals (candidates' `goals`)
   *  and leave out finished ones. */
  favorGoals?: boolean;
  /** Judge emission nebulas against the narrowband Moon limit. Omit to let a narrowband filter in Gear decide. */
  narrowbandCapable?: boolean;
  /** The telescope that will shoot: its own filters decide narrowband, and narrowband targets gain on a bright Moon
   *  when it has them. Omit to plan as before. */
  telescopeId?: string;
  /** Settings → Planner, only the choices that differ from the default (`plannerPreferencesForRequest`). */
  preferences?: ReturnType<typeof plannerPreferencesForRequest>;
}

interface WirePlanBlock {
  target: PlanCandidate;
  start: string;
  end: string;
  meanAlt: number;
  moonSeparation: number | null;
  moonVerdict: PlanBlock['moonVerdict'];
  filterBand?: PlanBlock['filterBand'];
  filter?: PlanBlock['filter'];
  filterRemainingSec?: PlanBlock['filterRemainingSec'];
  sky?: PlanBlock['sky'];
}

interface WireWeatherSummary {
  requested: boolean;
  used: boolean;
  forecastFetchedAt: string | null;
  maxCloudCover: number;
  skippedSlots: { start: string; end: string; cloudCover: number }[];
}

function isWireWeather(v: unknown): v is WireWeatherSummary {
  return typeof v === 'object' && v !== null && 'used' in v && Array.isArray((v as { skippedSlots?: unknown }).skippedSlots);
}

function isWireGoals(v: unknown): v is PlanGoalsSummary {
  return typeof v === 'object' && v !== null && Array.isArray((v as { complete?: unknown }).complete);
}

export async function generateNightPlan(req: AutoPlanRequest): Promise<PlanBlock[]> {
  return (await generateNightPlanWithWeather(req)).blocks;
}

/** The plan plus the server's weather and goals summaries (null when it sent
 *  none). */
export async function generateNightPlanWithWeather(
  req: AutoPlanRequest,
): Promise<{ blocks: PlanBlock[]; weather: PlanWeatherSummary | null; goals: PlanGoalsSummary | null }> {
  const { data: wire, meta } = await fetchJSONWithMeta<WirePlanBlock[]>('/planner/plan', {
    method: 'POST',
    body: JSON.stringify({
      ...req,
      windowStart: req.windowStart.toISOString(),
      windowEnd: req.windowEnd.toISOString(),
    }),
  });
  const rawWeather = typeof meta === 'object' && meta !== null ? (meta as { weather?: unknown }).weather : undefined;
  const rawGoals = typeof meta === 'object' && meta !== null ? (meta as { goals?: unknown }).goals : undefined;
  const weather: PlanWeatherSummary | null = isWireWeather(rawWeather)
    ? {
      ...rawWeather,
      skippedSlots: rawWeather.skippedSlots.map(s => ({ start: new Date(s.start), end: new Date(s.end), cloudCover: s.cloudCover })),
    }
    : null;
  const blocks = wire.map(b => ({
    ...b,
    start: new Date(b.start),
    end: new Date(b.end),
    // JSON has no Infinity; the server sends null for "moon down the whole
    // block", which is exactly what Infinity has always meant here.
    moonSeparation: b.moonSeparation ?? Infinity,
  }));
  return { blocks, weather, goals: isWireGoals(rawGoals) ? rawGoals : null };
}

// Batch moon-proximity + sky-visibility verdicts for placed blocks. Used for
// live feedback while a user drags/resizes a block on the schedule timeline.

export interface VerdictRequestItem {
  id: string;
  ra: number;
  dec: number;
  start: Date;
  end: Date;
  /** The block's filter type; omitted or null = broadband. */
  band?: 'broadband' | 'narrowband' | null;
}

interface WireBlockVerdict {
  id: string;
  moon: {
    verdict: MoonProximityResult['verdict'];
    minSeparation: number | null;
    threshold: number;
    worstAt: string | null;
    moonAltAtWorst: number;
    reason: string;
    band?: 'broadband' | 'narrowband';
    narrowbandVerdict?: MoonProximityResult['verdict'];
  };
  visibility: {
    verdict: BlockVisibilityResult['verdict'];
    fractionVisible: number;
    firstBlockedAt: string | null;
    reason: string;
    minAlt: number;
    maxAlt: number;
  };
}

export interface BlockVerdict {
  id: string;
  moon: MoonProximityResult;
  visibility: BlockVisibilityResult;
}

export async function getBlockVerdicts(
  items: VerdictRequestItem[],
  observerLat: number,
  observerLon: number,
  moonIllumination: number,
  visibleSkyMap: VisibleSkyMap | null,
  timeZone?: string,
): Promise<BlockVerdict[]> {
  const wire = await fetchJSON<WireBlockVerdict[]>('/planner/verdict', {
    method: 'POST',
    body: JSON.stringify({
      items: items.map(i => ({ id: i.id, ra: i.ra, dec: i.dec, start: i.start.toISOString(), end: i.end.toISOString(), band: i.band ?? null })),
      observerLat,
      observerLon,
      moonIllumination,
      visibleSkyMap,
      timeZone,
    }),
  });
  return wire.map(v => ({
    id: v.id,
    moon: {
      verdict: v.moon.verdict,
      minSeparation: v.moon.minSeparation ?? Infinity,
      threshold: v.moon.threshold,
      worstAt: v.moon.worstAt ? new Date(v.moon.worstAt) : null,
      moonAltAtWorst: v.moon.moonAltAtWorst,
      reason: v.moon.reason,
      band: v.moon.band,
      narrowbandVerdict: v.moon.narrowbandVerdict,
    },
    visibility: {
      verdict: v.visibility.verdict,
      fractionVisible: v.visibility.fractionVisible,
      firstBlockedAt: v.visibility.firstBlockedAt ? new Date(v.visibility.firstBlockedAt) : null,
      reason: v.visibility.reason,
      minAlt: v.visibility.minAlt,
      maxAlt: v.visibility.maxAlt,
    },
  }));
}

// Sky background over the nights (jjmartres/nebulis#103)
export interface SkyTrendNight {
  night: string;
  value: number;
  frames: number;
  moonlessFrames: number;
  moonless: boolean;
  moonUp: number;
  moonIllumination: number | null;
  targetAltitude: number | null;
  magnitudesBrighter: number | null;
}

export interface SkyTrendSetup {
  key: string;
  camera: string | null;
  focal: number | null;
  filter: string | null;
  gain: number | null;
  binning: number;
  unit: 'e/s/arcsec2' | 'adu/s';
  nights: SkyTrendNight[];
  darkest: { night: string; value: number } | null;
  trend: { magnitudesPerYear: number; nights: number; days: number } | null;
}

export interface SkyTrend {
  setups: SkyTrendSetup[];
  frames: number;
  nights: number;
}

export const getSkyBackground = (siteId: string | null) =>
  fetchJSON<SkyTrend>(`/library/sky-background${siteId ? `?siteId=${encodeURIComponent(siteId)}` : ''}`);
