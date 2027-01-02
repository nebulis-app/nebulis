/**
 * Site climatology: how often the sky was clear at a site, week by week, over the last ten complete years, and how many
 * of those clear hours an object was high enough to use.
 *
 * The weather comes from Open-Meteo's archive (ERA5 reanalysis, about 25 km cells), one request per site and year,
 * stored for good once it is complete: a past year does not change. Only cloud cover is kept, hour by hour, so the
 * statistics are worked out with the site's own imaging window and the chosen definition of a clear night, the same one
 * the 15-night outlook uses (lib/ensembleOutlook.ts). Seeing has no usable history and the Moon averages out over ten
 * years, so neither is part of it.
 *
 * Only saved sites are fetched, one site at a time, and the years of a place that is no longer a site are deleted.
 */
import db from './db.js';
import { altAz, getNightWindow } from './astroCalc.js';
import { DEFAULT_OUTLOOK_THRESHOLDS } from './ensembleOutlook.js';
import { yieldTurn, type LocatedSite } from './frameAnalysis/siteFrames.js';
import { windowPrefsOf, DEFAULT_WINDOW_PREFS, type ImagingWindowPrefs } from './imagingWindow.js';
import { forecastSiteKey } from './forecastCache.js';
import { openMeteoHourly } from './openMeteo.js';
import { dropUnusedPlaces } from './savedPlaces.js';
import { log } from './logger.js';

const HOUR_MS = 3_600_000;
/** Ten complete years: enough to see a pattern, recent enough that the climate is still today's. */
export const CLIMATE_YEARS = 10;
/** A night counts only when the archive has this share of its dark hours. */
const MIN_COVERAGE = 0.8;
/** Weeks of the year: days 1-7 are week 0, and the last one or two days of the year join week 51. */
export const CLIMATE_WEEKS = 52;
/** A week is part of the best period when it gives at least this share of the best week's hours. */
const BEST_SHARE = 0.6;
/** A year is stored only with this share of its hours: anything less is an answer cut short. */
const COMPLETE_YEAR = 0.99;
/** The archive runs about five days behind. A year is asked for once its last night is surely in. */
const ARCHIVE_SETTLES_MS = 10 * 24 * HOUR_MS;

export interface ClimateThresholds {
  /** A clear hour has cloud cover at or under this (%). */
  maxCloudCover: number;
  /** A clear night has at least this many clear hours (or the whole window when the night is shorter). */
  minClearHours: number;
}

export const DEFAULT_CLIMATE_THRESHOLDS: ClimateThresholds = DEFAULT_OUTLOOK_THRESHOLDS;

/** One archived year at one site: hourly values from `startMs` (00:00 UTC on 1 January) to 00:00 UTC on 2 January the year after. */
export interface ClimateYear {
  year: number;
  startMs: number;
  cloud: (number | null)[];
}

export interface ClimateWeek {
  /** 0-51. */
  week: number;
  /** First day of the week, `MM-DD`. */
  start: string;
  /** Nights with enough data, all years together. */
  nights: number;
  /** Share of those nights that were clear, 0-1; null with no data. */
  clearProbability: number | null;
  /** Mean clear hours per night in the imaging window. */
  clearHoursMean: number | null;
  /** Mean length of the imaging window, hours. */
  darkHoursMean: number | null;
  /** With an object: mean hours per night that were clear with the object above the site's minimum altitude. */
  objectHoursMean?: number | null;
}

/** One calendar month: clear nights in a mean month, and the worst and best year for it. */
export interface ClimateMonth {
  /** 1-12. */
  month: number;
  /** Mean clear nights in that month over the years with data. */
  clearNightsMean: number | null;
  clearNightsMin: number | null;
  clearNightsMax: number | null;
  minYear: number | null;
  maxYear: number | null;
}

/**
 * One day of the year: the share of clear nights around it, over every year. Each day pools the nights from three days
 * before to three days after (wrapping past the year's end), so ten years give about seventy nights a day and the curve
 * follows the season instead of one year's storm.
 */
export interface ClimateDay {
  /** "MM-DD" in a non-leap year; 29 February counts with the 28th. */
  day: string;
  /** Nights the share is taken from. */
  nights: number;
  /** 0-1, or null with no night judged. */
  clearProbability: number | null;
}

/** Days on each side of a day that count with it. */
const DAY_SPREAD = 3;

export interface ClimateObjectSummary {
  /** Clear hours with the object high enough, in a mean year. */
  hoursPerYear: number;
  /** Weeks of the best period, which may wrap past the end of the year; null when the object never gets clear hours. */
  bestStartWeek: number | null;
  bestEndWeek: number | null;
  /** Clear hours in a mean year within the best period. */
  bestHours: number;
}

export interface SiteClimate {
  years: number[];
  thresholds: ClimateThresholds;
  minAlt: number;
  weeks: ClimateWeek[];
  /** The twelve calendar months, January first. */
  months: ClimateMonth[];
  /** The 365 days of a non-leap year, 1 January first. */
  days: ClimateDay[];
  /** Clear nights in a mean year. */
  clearNightsPerYear: number | null;
  object: ClimateObjectSummary | null;
  /** Years of `years` the archive has given so far. */
  yearsWithData: number;
  /** Years being fetched; null when every year is in, or when fetching stopped after a failure (`yearsWithData` is then short). */
  loading: { done: number; total: number } | null;
  source: 'open-meteo-archive';
}

// ─── Storage ──────────────────────────────────────────────────────────

db.exec(`
  -- One archived year of hourly cloud cover for a saved site (forecastSiteKey), as a JSON array of percentages from
  -- 00:00 UTC on 1 January to 00:00 UTC on 2 January the year after. Written once, when the year is complete.
  CREATE TABLE IF NOT EXISTS siteClimateYears (
    siteKey   TEXT NOT NULL,
    year      INTEGER NOT NULL,
    cloudJson TEXT NOT NULL,
    PRIMARY KEY (siteKey, year)
  );
`);

const stmts = {
  years: db.prepare<[string], { year: number }>('SELECT year FROM siteClimateYears WHERE siteKey = ?'),
  year: db.prepare<[string, number], { cloudJson: string }>('SELECT cloudJson FROM siteClimateYears WHERE siteKey = ? AND year = ?'),
  put: db.prepare('INSERT OR REPLACE INTO siteClimateYears (siteKey, year, cloudJson) VALUES (?, ?, ?)'),
  dropBefore: db.prepare('DELETE FROM siteClimateYears WHERE siteKey = ? AND year < ?'),
  siteKeys: db.prepare<[], { siteKey: string }>('SELECT DISTINCT siteKey FROM siteClimateYears'),
  dropSite: db.prepare('DELETE FROM siteClimateYears WHERE siteKey = ?'),
};

/** The years the statistics cover: the last `CLIMATE_YEARS` complete ones. */
export function climateYearsFor(now: Date = new Date()): number[] {
  const last = new Date(now.getTime() - ARCHIVE_SETTLES_MS).getUTCFullYear() - 1;
  return Array.from({ length: CLIMATE_YEARS }, (_, i) => last - CLIMATE_YEARS + 1 + i);
}

function storedYear(siteKey: string, year: number): ClimateYear | null {
  const row = stmts.year.get(siteKey, year);
  if (!row) return null;
  const cloud: unknown = JSON.parse(row.cloudJson);
  return Array.isArray(cloud) ? { year, startMs: Date.UTC(year, 0, 1), cloud: cloud.map(v => (typeof v === 'number' ? v : null)) } : null;
}

// ─── Fetching ─────────────────────────────────────────────────────────

/** Fetch one year from the archive, hour by hour in UTC. Exported for tests. */
export async function fetchClimateYear(lat: number, lon: number, year: number): Promise<ClimateYear> {
  const hourly = await openMeteoHourly(lat, lon, {
    vars: ['cloud_cover'],
    startDate: `${year}-01-01`,
    // The night of 31 December ends on 1 January.
    endDate: `${year + 1}-01-01`,
    archive: true,
    timezone: 'GMT',
    // The same model for every year: the archive's own choice is a finer one in recent years, and years would not compare.
    model: 'era5',
    timeoutMs: 60_000,
  });
  if (!hourly || hourly.time.length === 0) throw new Error(`No archive data for ${year}`);
  const startMs = Date.UTC(year, 0, 1);
  const length = Math.round((Date.UTC(year + 1, 0, 2) - startMs) / HOUR_MS);
  const cloud: (number | null)[] = new Array(length).fill(null);
  hourly.time.forEach((t, i) => {
    // With timezone=GMT the stamps are UTC, e.g. `2024-03-01T21:00`.
    const idx = Math.round((Date.parse(`${t}:00Z`) - startMs) / HOUR_MS);
    if (idx < 0 || idx >= length) return;
    const v = hourly.series.cloud_cover?.[i];
    cloud[idx] = typeof v === 'number' ? Math.round(v) : null;
  });
  const known = cloud.filter(v => v !== null).length;
  if (known < length * COMPLETE_YEAR) throw new Error(`The archive has only ${known} of ${length} hours for ${year}`);
  return { year, startMs, cloud };
}

const inFlight = new Map<string, Promise<void>>();
/** One site at a time: Open-Meteo is a free service, and this is a background errand. */
let queue: Promise<void> = Promise.resolve();
const lastFailure = new Map<string, number>();
/** After a failed fetch, wait this long before asking the archive again for that site. */
const RETRY_AFTER_MS = 30 * 60_000;

let fetchYear = fetchClimateYear;
/** Tests replace the network fetch. */
export function setClimateFetcherForTests(fn: typeof fetchClimateYear | null): void {
  fetchYear = fn ?? fetchClimateYear;
  inFlight.clear();
  lastFailure.clear();
}

/**
 * Fetch the years a site is missing, newest first. Returns at once; the job runs in the background and a second call
 * while it runs joins it. Null when nothing is missing, or when the last try failed a short while ago.
 */
export function ensureClimateYears(lat: number, lon: number, now: Date = new Date()): Promise<void> | null {
  const siteKey = forecastSiteKey(lat, lon);
  const running = inFlight.get(siteKey);
  if (running) return running;
  const years = climateYearsFor(now);
  const have = new Set(stmts.years.all(siteKey).map(r => r.year));
  const missing = years.filter(y => !have.has(y)).reverse();
  if (missing.length === 0) return null;
  const failedAt = lastFailure.get(siteKey);
  if (failedAt !== undefined && Date.now() - failedAt < RETRY_AFTER_MS) return null;
  const job = queue.then(async () => {
    try {
      dropUnusedPlaces(stmts.siteKeys.all().map(r => r.siteKey), siteKey, key => stmts.dropSite.run(key));
      stmts.dropBefore.run(siteKey, years[0]);
      for (const year of missing) {
        const y = await fetchYear(lat, lon, year);
        stmts.put.run(siteKey, y.year, JSON.stringify(y.cloud));
      }
      lastFailure.delete(siteKey);
    } catch (err) {
      lastFailure.set(siteKey, Date.now());
      log.warn({ err }, '[climate] archive fetch failed');
    } finally {
      inFlight.delete(siteKey);
    }
  });
  queue = job;
  inFlight.set(siteKey, job);
  return job;
}

// ─── Statistics ───────────────────────────────────────────────────────

interface NightHours {
  year: number;
  week: number;
  /** 0-11. */
  month: number;
  /** Day of a non-leap year, 0-364; 29 February counts as the 28th. */
  doy: number;
  /** Hour starts (ms, UTC) in the imaging window, with their values. */
  hours: { t: number; cloud: number | null }[];
  darkHours: number;
}

function weekStartLabel(week: number): string {
  // A non-leap year, so the label is the same every year.
  const d = new Date(Date.UTC(2025, 0, 1 + week * 7));
  return `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/** Day of a non-leap year (0-364) for a month (0-11) and day of the month; 29 February is the 28th. */
function dayOfYear(month: number, date: number): number {
  return Math.round((Date.UTC(2025, month, Math.min(date, month === 1 ? 28 : 31)) - Date.UTC(2025, 0, 1)) / 86_400_000);
}

function nightsOf(y: ClimateYear, site: { lat: number; lon: number; window: ImagingWindowPrefs }): NightHours[] {
  const out: NightHours[] = [];
  for (let day = Date.UTC(y.year, 0, 1); new Date(day).getUTCFullYear() === y.year; day += 86_400_000) {
    // Anchored at mean solar noon at the site's longitude, like computeBestImagingWindow: the evening of that day
    // wherever the site is, without a time zone lookup per night (Intl made ten years take seconds).
    const anchor = new Date(day + 12 * HOUR_MS - (site.lon / 15) * HOUR_MS);
    const w = getNightWindow(anchor, site.lat, site.lon, site.window).imaging;
    // A bright night is never counted among the clear dark ones.
    if (!w || w.darkness === 'bright') continue;
    const start = w.start.getTime();
    const end = w.end.getTime();
    const hours: NightHours['hours'] = [];
    // Hours whose start falls in the window, as in the outlook.
    const first = Math.ceil((start - HOUR_MS / 2 - y.startMs) / HOUR_MS);
    for (let i = Math.max(0, first); i < y.cloud.length; i++) {
      const t = y.startMs + i * HOUR_MS;
      if (t >= end) break;
      hours.push({ t, cloud: y.cloud[i] });
    }
    // `day` is the calendar day itself (00:00 UTC stands for the date, not an instant at the site).
    const week = Math.min(CLIMATE_WEEKS - 1, Math.floor((day - Date.UTC(y.year, 0, 1)) / (7 * 86_400_000)));
    const date = new Date(day);
    out.push({ year: y.year, week, month: date.getUTCMonth(), doy: dayOfYear(date.getUTCMonth(), date.getUTCDate()), hours, darkHours: (end - start) / HOUR_MS });
  }
  return out;
}

const mean = (xs: number[]) => (xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length);
const round1 = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);
const round2 = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);

interface Place { lat: number; lon: number; window?: ImagingWindowPrefs; minAlt: number }
type Statistics = Omit<SiteClimate, 'loading' | 'source'>;

/** The statistics for a site and, optionally, an object (RA in hours, Dec in degrees). Pauses after every year, so a
 *  request can let others through. */
function* climateSteps(
  data: Iterable<ClimateYear>,
  site: Place,
  years: number[],
  thresholds: ClimateThresholds,
  object: { ra: number; dec: number } | null,
): Generator<undefined, Statistics> {
  const window = site.window ?? DEFAULT_WINDOW_PREFS;
  const yearIndex = new Map(years.map((y, i) => [y, i]));
  type Acc = { nights: number; clear: number; clearHours: number[]; dark: number[]; object: number[] };
  const acc: Acc[] = Array.from({ length: CLIMATE_WEEKS }, () => ({
    nights: 0, clear: 0, clearHours: [], dark: [], object: [],
  }));

  // Nights counted, and clear ones, per calendar month and year.
  const monthAcc = Array.from({ length: 12 }, () => years.map(() => ({ nights: 0, clear: 0 })));
  // Nights counted, and clear ones, per day of the year.
  const dayAcc = Array.from({ length: 365 }, () => ({ nights: 0, clear: 0 }));

  let yearsWithData = 0;

  for (const y of data) {
    const yi = yearIndex.get(y.year);
    if (yi === undefined) continue;
    yearsWithData++;
    for (const n of nightsOf(y, { lat: site.lat, lon: site.lon, window })) {
      const known = n.hours.filter(h => h.cloud !== null);
      if (n.hours.length === 0 || known.length < n.hours.length * MIN_COVERAGE) continue;
      const clearHours = known.filter(h => h.cloud! <= thresholds.maxCloudCover);
      const isClear = clearHours.length >= Math.min(thresholds.minClearHours, n.darkHours);
      const a = acc[n.week];
      a.nights++;
      if (isClear) a.clear++;
      monthAcc[n.month][yi].nights++;
      if (isClear) monthAcc[n.month][yi].clear++;
      dayAcc[n.doy].nights++;
      if (isClear) dayAcc[n.doy].clear++;
      a.clearHours.push(clearHours.length);
      a.dark.push(n.darkHours);
      if (object) {
        // An hour counts when it is clear and the object is above the minimum altitude at its middle.
        const up = clearHours.filter(h => altAz(object.ra, object.dec, site.lat, site.lon, new Date(h.t + HOUR_MS / 2)).alt >= site.minAlt).length;
        a.object.push(up);
      }
    }
    yield;
  }

  const weeks: ClimateWeek[] = acc.map((a, week) => {
    const w: ClimateWeek = {
      week,
      start: weekStartLabel(week),
      nights: a.nights,
      clearProbability: a.nights > 0 ? round2(a.clear / a.nights) : null,
      clearHoursMean: round1(mean(a.clearHours)),
      darkHoursMean: round1(mean(a.dark)),
    };
    if (object) {
      w.objectHoursMean = round1(mean(a.object));
    }
    return w;
  });

  // The yearly rate over the weeks with data, so a week without any does not read as cloudy.
  const judged = acc.filter(a => a.nights > 0);
  const clearNightsPerYear = judged.length === 0 ? null : Math.round(mean(judged.map(a => a.clear / a.nights))! * 365);

  const months: ClimateMonth[] = monthAcc.map((perYear, m) => {
    // A month counts for a year when most of its nights could be judged; its clear nights are scaled to the whole
    // month, so a few nights without data do not read as cloudy ones.
    const days = new Date(Date.UTC(2025, m + 1, 0)).getUTCDate();
    const byYear = perYear.map(p => (p.nights >= days * MIN_COVERAGE ? round1((p.clear / p.nights) * days) : null));
    const known = byYear.map((v, i) => ({ v, year: years[i] })).filter((x): x is { v: number; year: number } => x.v !== null);
    if (known.length === 0) {
      return { month: m + 1, clearNightsMean: null, clearNightsMin: null, clearNightsMax: null, minYear: null, maxYear: null };
    }
    const lo = known.reduce((a, b) => (b.v < a.v ? b : a));
    const hi = known.reduce((a, b) => (b.v > a.v ? b : a));
    return {
      month: m + 1,
      clearNightsMean: round1(mean(known.map(x => x.v))),
      clearNightsMin: lo.v,
      clearNightsMax: hi.v,
      minYear: lo.year,
      maxYear: hi.year,
    };
  });

  const days: ClimateDay[] = dayAcc.map((_, d) => {
    let nights = 0;
    let clear = 0;
    for (let k = -DAY_SPREAD; k <= DAY_SPREAD; k++) {
      const a = dayAcc[(d + k + 365) % 365];
      nights += a.nights;
      clear += a.clear;
    }
    const date = new Date(Date.UTC(2025, 0, 1 + d));
    return {
      day: `${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`,
      nights,
      clearProbability: nights > 0 ? round2(clear / nights) : null,
    };
  });

  return {
    years,
    thresholds,
    minAlt: site.minAlt,
    weeks,
    months,
    days,
    clearNightsPerYear,
    object: object ? summarizeObject(weeks) : null,
    yearsWithData,
  };
}

/** The statistics in one go, for tests. */
export function computeSiteClimate(
  data: ClimateYear[],
  site: Place,
  years: number[],
  thresholds: ClimateThresholds = DEFAULT_CLIMATE_THRESHOLDS,
  object: { ra: number; dec: number } | null = null,
): Statistics {
  const steps = climateSteps(data, site, years, thresholds, object);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** The object's year: total hours, the best period around its peak week (wrapping past the year's end), and its hours. */
export function summarizeObject(weeks: ClimateWeek[]): ClimateObjectSummary {
  const perWeek = weeks.map(w => (w.objectHoursMean ?? 0) * 7);
  const n = perWeek.length;
  const hoursPerYear = Math.round(perWeek.reduce((a, b) => a + b, 0));
  // The period is found on a three-week running mean: one cloudy week in the middle of a good stretch (ten years are
  // still a small sample) must not split it in two.
  const smooth = perWeek.map((_, i) => (perWeek[(i - 1 + n) % n] + perWeek[i] + perWeek[(i + 1) % n]) / 3);
  const peak = smooth.reduce((best, v, i) => (v > smooth[best] ? i : best), 0);
  if (smooth[peak] <= 0) return { hoursPerYear, bestStartWeek: null, bestEndWeek: null, bestHours: 0 };
  const floor = smooth[peak] * BEST_SHARE;
  let start = peak;
  let end = peak;
  while (smooth[(start - 1 + n) % n] >= floor && (start - 1 + n) % n !== end) start = (start - 1 + n) % n;
  while (smooth[(end + 1) % n] >= floor && (end + 1) % n !== start) end = (end + 1) % n;
  let bestHours = 0;
  for (let i = start; ; i = (i + 1) % n) {
    bestHours += perWeek[i];
    if (i === end) break;
  }
  return { hoursPerYear, bestStartWeek: start, bestEndWeek: end, bestHours: Math.round(bestHours) };
}

/** Answers kept: a person looks at a few sites and cloud limits, and opens object after object. */
const MAX_KEPT = 50;
const kept = new Map<string, Promise<Statistics>>();

async function statisticsFor(site: LocatedSite, years: number[], thresholds: ClimateThresholds, object: { ra: number; dec: number } | null): Promise<Statistics> {
  const siteKey = forecastSiteKey(site.latitude, site.longitude);
  const place = { lat: site.latitude, lon: site.longitude, window: windowPrefsOf(site), minAlt: site.minAlt };
  const stored = new Set(stmts.years.all(siteKey).map(r => r.year));
  const have = years.filter(y => stored.has(y));
  const key = JSON.stringify([place, years, have, thresholds, object]);
  const hit = kept.get(key);
  if (hit) {
    kept.delete(key);
    kept.set(key, hit);
    return hit;
  }
  const answer = (async () => {
    function* data() {
      for (const year of have) {
        const y = storedYear(siteKey, year);
        if (y) yield y;
      }
    }
    const steps = climateSteps(data(), place, years, thresholds, object);
    for (;;) {
      const step = steps.next();
      if (step.done) return step.value;
      await yieldTurn();
    }
  })();
  kept.set(key, answer);
  answer.catch(() => kept.delete(key));
  if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
  return answer;
}

/** Statistics for a site, starting the fetch of any year it is missing. */
export async function getSiteClimate(
  site: LocatedSite,
  thresholds: ClimateThresholds = DEFAULT_CLIMATE_THRESHOLDS,
  object: { ra: number; dec: number } | null = null,
  now: Date = new Date(),
): Promise<SiteClimate> {
  const years = climateYearsFor(now);
  void ensureClimateYears(site.latitude, site.longitude, now);
  const busy = inFlight.has(forecastSiteKey(site.latitude, site.longitude));
  const statistics = await statisticsFor(site, years, thresholds, object);
  const done = statistics.yearsWithData;
  return {
    ...statistics,
    loading: done < years.length && busy ? { done, total: years.length } : null,
    source: 'open-meteo-archive',
  };
}
