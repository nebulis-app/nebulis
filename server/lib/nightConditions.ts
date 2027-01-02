/**
 * Weather on the night, kept for the logbook.
 *
 * Every forecast the server builds is also a record of what a night was
 * predicted to be like. `recordNightConditions` keeps the sunset-to-sunrise
 * hours of the current observing night, merging across fetches so each hour
 * ends up with the newest value we saw for it. Seeing and transparency come
 * from 7Timer, which has no history, so they can only ever be captured this way.
 *
 * Deliberately free of runtime imports from forecastCache.ts (which calls
 * this): the caller hands in the hours. The score itself is the shared night
 * score (nightScore.ts), so the logbook, the Planner and the Forecast cards
 * can never rate the same night differently.
 */
import SunCalc from 'suncalc';
import { withMoonUp } from './moonTimes.js';
import { brightTimes, getNightWindow, sunStaysUp } from './astroCalc.js';
import db from './db.js';
import { addDaysToDateKey, timeZoneOrLocal, zonedDateTimeToUtc } from './timezone.js';
import { observingNightDateKey } from './telescopeFiles.js';
import type { ForecastHour } from './forecastCache.js';
import { hourScore, scoreNightHours, type NightScore } from './nightScore.js';
import { nightClouds, type NightClouds } from './cloudBlend.js';
import { DEFAULT_WINDOW_PREFS, resolveWindow, type ImagingWindowPrefs, type TwilightDates, type WindowDarkness } from './imagingWindow.js';

export type NightConditionsSource = 'forecast' | 'archive';

export interface NightConditions {
  siteKey: string;
  night: string;
  source: NightConditionsSource;
  hours: ForecastHour[];
  avgCloud: number;
  maxWind: number;
  /** Smallest temperature minus dew point across the dark hours, in °C. */
  minDewGap: number;
  avgHumidity: number;
  medianSeeing: number | null;
  moonIllum: number;
  darkHours: number;
  nightScore: number;
  fetchedAt: string;
}

/** The hours either side of sunset and sunrise that are kept, so dusk and dawn show on the chart. */
const PAD_MS = 45 * 60 * 1000;

interface NightWindow {
  sunset: Date;
  sunrise: Date;
  /** The site's imaging window (lib/imagingWindow.ts), else sunset to sunrise where it leaves none. */
  coreStart: Date;
  coreEnd: Date;
  /** Which of those `core*` is. `none` means the sun never gets 12 degrees down (high-latitude summer). */
  darkKind: WindowDarkness | 'none';
  darkHours: number;
  middle: Date;
}

function valid(d: Date | undefined): Date | null {
  return d && !Number.isNaN(d.getTime()) ? d : null;
}

/** One night's twilight times, from SunCalc's answers for its evening and the next morning. */
function twilightOf(today: ReturnType<typeof SunCalc.getTimes>, next: ReturnType<typeof SunCalc.getTimes>): TwilightDates {
  return {
    astronomicalDusk: valid(today.night), astronomicalDawn: valid(next.nightEnd),
    nauticalDusk: valid(today.nauticalDusk), nauticalDawn: valid(next.nauticalDawn),
    brightDusk: valid(brightTimes(today).brightDusk), brightDawn: valid(brightTimes(next).brightDawn),
  };
}

/** Sunset to sunrise of the night that begins on `night` (yyyy-MM-dd) at this place, with the site's imaging window inside it. */
export function nightWindow(night: string, lat: number, lon: number, timeZone: string, prefs: ImagingWindowPrefs = DEFAULT_WINDOW_PREFS): NightWindow | null {
  const tz = timeZoneOrLocal(timeZone);
  const today = SunCalc.getTimes(zonedDateTimeToUtc(night, { hour: 12 }, tz), lat, lon);
  const next = SunCalc.getTimes(zonedDateTimeToUtc(addDaysToDateKey(night, 1), { hour: 12 }, tz), lat, lon);
  const sunset = valid(today.sunset);
  const sunrise = valid(next.sunrise);
  if (!sunset || !sunrise || sunrise <= sunset) return null;

  const imaging = resolveWindow(twilightOf(today, next), prefs);
  let coreStart = sunset, coreEnd = sunrise, darkHours = 0;
  let darkKind: NightWindow['darkKind'] = 'none';
  if (imaging) {
    coreStart = imaging.start; coreEnd = imaging.end; darkKind = imaging.darkness;
    // Hours of the window on a full or nautical night; a bright night has none.
    if (imaging.darkness !== 'bright') darkHours = (imaging.end.getTime() - imaging.start.getTime()) / 3600000;
  }
  return {
    sunset, sunrise, coreStart, coreEnd, darkKind,
    darkHours: Math.round(darkHours * 10) / 10,
    middle: new Date((sunset.getTime() + sunrise.getTime()) / 2),
  };
}

/**
 * The night score for the hours inside a night's dark window. The moon is
 * sampled at the middle of that window, the same instant the Planner's night
 * strip uses, so a night reads the same wherever it is shown.
 */
export function scoreNightWindow(
  hours: ForecastHour[],
  w: Pick<NightWindow, 'coreStart' | 'coreEnd' | 'darkKind'>,
  timeZone: string,
): NightScore | null {
  const start = w.coreStart.getTime(), end = w.coreEnd.getTime();
  const moonIllumination = Math.round(SunCalc.getMoonIllumination(new Date((start + end) / 2)).fraction * 100);
  return scoreNightHours(hours, {
    moonIllumination,
    darkWindow: w.darkKind === 'none' ? null : { start, end },
    timeZone,
  });
}

/** A bright night is what a narrowband filter is for, so it carries that score too. */
function brightExtras(hours: ForecastHour[], start: number, end: number): { level: 'bright'; narrowbandScore: number } {
  const moon = Math.round(SunCalc.getMoonIllumination(new Date((start + end) / 2)).fraction * 100);
  const scores = hours.map((h) => hourScore(h, moon, true, true));
  return { level: 'bright', narrowbandScore: Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) };
}

/**
 * What tonight is, whatever the weather: when the Sun is lowest, how far down it gets, and the first later night with
 * nautical dark or better.
 */
export function nightFacts(night: string, lat: number, lon: number, timeZone: string): { darkestAt: string; sunDepth: number; nextDarkDate: string | null } | null {
  const tz = timeZoneOrLocal(timeZone);
  const noonOf = (date: string) => zonedDateTimeToUtc(date, { hour: 12 }, tz);
  const darkest = valid(SunCalc.getTimes(new Date(noonOf(night).getTime() + 86_400_000), lat, lon).nadir);
  if (!darkest) return null;
  let nextDarkDate: string | null = null;
  for (let d = 1; d <= 250 && !nextDarkDate; d++) {
    const date = addDaysToDateKey(night, d);
    const w = getNightWindow(noonOf(date), lat, lon).imaging;
    if (w && w.darkness !== 'bright') nextDarkDate = date;
  }
  return {
    darkestAt: darkest.toISOString(),
    sunDepth: Math.round((-SunCalc.getPosition(darkest, lat, lon).altitude * 1800) / Math.PI) / 10,
    nextDarkDate,
  };
}

/**
 * The score of one observing night, from a forecast's hours: the dark window's
 * hours when the sun sets and rises, else (polar night) the fixed 20:00-06:00
 * local band, where there is no dark window to measure against and the Moon is
 * judged over 19:00-05:00. Null when the Sun stays up, or when fewer than two
 * hours fall in the night. This is what the Forecast outlook cards show, with the night's clear hours and how well the weather
 * models agree on them. The polar night has no sunset but does get dark, so its clear hours run from dusk to dawn, the
 * window the hero uses. A night that never gets dark has none to offer.
 */
export function scoreObservingNight(
  hours: ForecastHour[],
  night: string,
  lat: number,
  lon: number,
  timeZone: string,
  prefs: ImagingWindowPrefs = DEFAULT_WINDOW_PREFS,
): (NightScore & NightClouds & { level?: 'bright'; narrowbandScore?: number }) | null {
  const tz = timeZoneOrLocal(timeZone);
  const w = nightWindow(night, lat, lon, tz, prefs);
  if (w) {
    // Never dark enough, even for a bright night: nothing to rate.
    if (w.darkKind === 'none') return null;
    const start = w.coreStart.getTime(), end = w.coreEnd.getTime();
    const inNight = withMoonUp(hours, lat, lon).filter((h) => {
      const t = new Date(h.time).getTime();
      return t >= start && t <= end;
    });
    const score = inNight.length < 2 ? null : scoreNightWindow(inNight, w, tz);
    // The hours either side reach half an hour into the window.
    return score && { ...score, ...nightClouds(hours, { start, end }), ...(w.darkKind === 'bright' ? brightExtras(inNight, start, end) : {}) };
  }

  // Midnight sun: there is no night to rate.
  if (sunStaysUp(zonedDateTimeToUtc(night, { hour: 12 }, tz), lat, lon)) return null;

  const anchor = zonedDateTimeToUtc(night, { hour: 22 }, tz).getTime();
  const inBand = withMoonUp(hours, lat, lon).filter((h) => {
    const diff = (new Date(h.time).getTime() - anchor) / 3600000;
    return diff >= -2 && diff <= 8;
  });
  if (inBand.length < 2) return null;
  const score = scoreNightHours(inBand, {
    moonIllumination: Math.round(SunCalc.getMoonIllumination(new Date(anchor)).fraction * 100),
    darkWindow: null,
    timeZone: tz,
  });
  if (!score) return null;
  const today = SunCalc.getTimes(zonedDateTimeToUtc(night, { hour: 12 }, tz), lat, lon);
  const next = SunCalc.getTimes(zonedDateTimeToUtc(addDaysToDateKey(night, 1), { hour: 12 }, tz), lat, lon);
  const dark = resolveWindow(twilightOf(today, next), prefs);
  return { ...score, ...nightClouds(hours, dark && dark.end > dark.start ? { start: dark.start.getTime(), end: dark.end.getTime() } : null) };
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** One hour per timestamp; for a repeated hour the later entry wins, but never loses a seeing value it lacks. */
export function mergeHours(older: ForecastHour[], newer: ForecastHour[]): ForecastHour[] {
  const byTime = new Map<string, ForecastHour>();
  for (const h of older) byTime.set(h.time, h);
  for (const h of newer) {
    const prior = byTime.get(h.time);
    byTime.set(h.time, prior
      ? { ...h, seeing: h.seeing ?? prior.seeing, transparency: h.transparency ?? prior.transparency }
      : h);
  }
  return [...byTime.values()].sort((a, b) => a.time.localeCompare(b.time));
}

export function summarizeNight(
  hours: ForecastHour[],
  w: Pick<NightWindow, 'coreStart' | 'coreEnd' | 'darkKind'>,
  timeZone: string,
): Pick<NightConditions, 'avgCloud' | 'maxWind' | 'minDewGap' | 'avgHumidity' | 'medianSeeing' | 'nightScore'> | null {
  const core = hours.filter((h) => {
    const t = new Date(h.time).getTime();
    return t >= w.coreStart.getTime() - 1800_000 && t <= w.coreEnd.getTime() + 1800_000;
  });
  const used = core.length > 0 ? core : hours;
  const rated = scoreNightWindow(used, w, timeZone);
  if (!rated) return null;
  const mean = (f: (h: ForecastHour) => number) => used.reduce((s, h) => s + f(h), 0) / used.length;
  return {
    avgCloud: Math.round(mean((h) => h.cloudCover) * 10) / 10,
    maxWind: Math.max(...used.map((h) => h.wind)),
    minDewGap: Math.round(Math.min(...used.map((h) => h.temperature - h.dewPoint)) * 10) / 10,
    avgHumidity: Math.round(mean((h) => h.humidity) * 10) / 10,
    medianSeeing: median(used.flatMap((h) => (h.seeing == null ? [] : [h.seeing]))),
    nightScore: rated.score,
  };
}

interface Row {
  siteKey: string; night: string; source: NightConditionsSource; hourlyJson: string;
  avgCloud: number; maxWind: number; minDewGap: number; avgHumidity: number; medianSeeing: number | null;
  moonIllum: number; darkHours: number; nightScore: number; fetchedAt: string;
}

const stmts = {
  get: db.prepare<[string, string, string], Row>('SELECT * FROM nightConditions WHERE siteKey = ? AND night = ? AND source = ?'),
  range: db.prepare<[string, string, string], Row>(
    'SELECT * FROM nightConditions WHERE siteKey = ? AND night >= ? AND night <= ? ORDER BY night, source',
  ),
  upsert: db.prepare(
    `INSERT INTO nightConditions
       (siteKey, night, source, hourlyJson, avgCloud, maxWind, minDewGap, avgHumidity, medianSeeing, moonIllum, darkHours, nightScore, fetchedAt)
     VALUES (@siteKey, @night, @source, @hourlyJson, @avgCloud, @maxWind, @minDewGap, @avgHumidity, @medianSeeing, @moonIllum, @darkHours, @nightScore, @fetchedAt)
     ON CONFLICT (siteKey, night, source) DO UPDATE SET
       hourlyJson = excluded.hourlyJson, avgCloud = excluded.avgCloud, maxWind = excluded.maxWind,
       minDewGap = excluded.minDewGap, avgHumidity = excluded.avgHumidity, medianSeeing = excluded.medianSeeing,
       moonIllum = excluded.moonIllum, darkHours = excluded.darkHours, nightScore = excluded.nightScore,
       fetchedAt = excluded.fetchedAt`,
  ),
};

function fromRow(row: Row): NightConditions | null {
  try {
    const hours = JSON.parse(row.hourlyJson) as ForecastHour[];
    return Array.isArray(hours) ? { ...row, hours } : null;
  } catch {
    return null;
  }
}

export function getNightConditions(siteKey: string, night: string, source: NightConditionsSource = 'forecast'): NightConditions | null {
  const row = stmts.get.get(siteKey, night, source);
  return row ? fromRow(row) : null;
}

/** Every stored night between two dates inclusive, a forecast row before an archive row for the same night. */
export function listNightConditions(siteKey: string, from: string, to: string): NightConditions[] {
  return stmts.range.all(siteKey, from, to).flatMap((r) => fromRow(r) ?? []);
}

export interface RecordInput {
  siteKey: string;
  lat: number;
  lon: number;
  timezone: string;
  hourly: ForecastHour[];
  now?: Date;
  /** The site's imaging window; the astronomical night when absent. */
  window?: ImagingWindowPrefs;
}

/**
 * Keep this fetch's hours for the observing night that `now` falls in.
 *
 * That night is picked by the 7 AM rule, not by the forecast's own "tonight":
 * between midnight and 7 AM the forecast has already moved on to the coming
 * evening, but the night actually in progress is still the one to finish.
 * Merging by hour keeps what an earlier fetch stored for any hour this one
 * lacks, such as seeing.
 *
 * Never throws: recording history must not be able to break serving a forecast.
 */
export function recordNightConditions(input: RecordInput): NightConditions | null {
  try {
    const now = input.now ?? new Date();
    const tz = timeZoneOrLocal(input.timezone);
    const night = observingNightDateKey(now, tz);
    const w = nightWindow(night, input.lat, input.lon, tz, input.window);
    if (!w) return null;

    const lo = w.sunset.getTime() - PAD_MS, hi = w.sunrise.getTime() + PAD_MS;
    const fresh = input.hourly.filter((h) => {
      const t = new Date(h.time).getTime();
      return Number.isFinite(t) && t >= lo && t <= hi;
    });
    if (fresh.length === 0) return null;

    const existing = getNightConditions(input.siteKey, night, 'forecast');
    const hours = withMoonUp(mergeHours(existing?.hours ?? [], fresh), input.lat, input.lon);
    const summary = summarizeNight(hours, w, tz);
    if (!summary) return null;

    const record: NightConditions = {
      siteKey: input.siteKey, night, source: 'forecast', hours, ...summary,
      moonIllum: Math.round(SunCalc.getMoonIllumination(w.middle).fraction * 100),
      darkHours: w.darkHours,
      fetchedAt: now.toISOString(),
    };
    stmts.upsert.run({ ...record, hourlyJson: JSON.stringify(hours) });
    return record;
  } catch (err) {
    console.error('[nightConditions] Could not record the night:', err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * Keep the weather a past night actually had, from the Open-Meteo archive, as an `archive` row. Unlike the forecast
 * snapshots this can fill in any night after the fact, so a season can tell its clear nights from its cloudy ones
 * even before the server was running. Returns null when the hours do not cover the night's dark window.
 */
export function recordArchiveNight(input: {
  siteKey: string; night: string; lat: number; lon: number; timezone: string; hours: ForecastHour[]; now?: Date;
}): NightConditions | null {
  const tz = timeZoneOrLocal(input.timezone);
  const w = nightWindow(input.night, input.lat, input.lon, tz);
  if (!w) return null;
  const lo = w.sunset.getTime() - PAD_MS, hi = w.sunrise.getTime() + PAD_MS;
  const hours = withMoonUp(input.hours, input.lat, input.lon).filter((h) => {
    const t = new Date(h.time).getTime();
    return Number.isFinite(t) && t >= lo && t <= hi;
  });
  if (hours.length < 2) return null;
  // The archive row is never asked for again, so a night half covered must not become a verdict for good.
  const inDark = hours.filter((h) => {
    const t = new Date(h.time).getTime();
    return t >= w.coreStart.getTime() && t <= w.coreEnd.getTime();
  }).length;
  const darkSpan = Math.floor((w.coreEnd.getTime() - w.coreStart.getTime()) / 3_600_000);
  if (inDark < Math.ceil(darkSpan * 0.8)) return null;
  const summary = summarizeNight(hours, w, tz);
  if (!summary) return null;
  const record: NightConditions = {
    siteKey: input.siteKey, night: input.night, source: 'archive', hours, ...summary,
    moonIllum: Math.round(SunCalc.getMoonIllumination(w.middle).fraction * 100),
    darkHours: w.darkHours,
    fetchedAt: (input.now ?? new Date()).toISOString(),
  };
  stmts.upsert.run({ ...record, hourlyJson: JSON.stringify(hours) });
  return record;
}
