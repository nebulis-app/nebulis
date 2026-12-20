/**
 * Forecast against reality (jjmartres/nebulis#104): which weather model gets the clouds right at this site, judged by
 * the user's own frames.
 *
 * - **What the frames saw.** Frame Analysis flags a sub `clouds` when it holds far fewer stars than its set's typical
 *   frame (ranking.ts). The stored measurements are ranked night by night, against the night itself, as the rig trends
 *   do (rigTrends.ts), and counted per clock hour: an hour is cloudy when at least half of its frames are flagged.
 *   Only hours with frames count: a night not imaged says nothing about the forecast.
 * - **What each model said.** The cloud cover each model forecast for that hour one day ahead, from Open-Meteo's
 *   Previous Runs API (`cloud_cover_previous_day1`), archived from 2024 on. "Best match" is the blend Nebulis' own
 *   forecast uses. Past forecasts never change, so each day is fetched once and kept (`forecastVerificationDays`).
 * - **The score.** A model forecasts an hour cloudy above the cloud limit (30 % unless changed, the limit the outlook
 *   and the climate use). Per model: hits, misses (forecast clear, frames cloudy), false alarms (forecast cloudy,
 *   frames clear) and clear hours forecast clear. People image when the sky is clear, so most hours with frames are
 *   clear, and the share of hours right rewards a model that always says clear. The skill is the balanced accuracy
 *   instead: the mean of the share of cloudy hours caught and the share of clear hours forecast clear, 0.5 for a model
 *   that cannot tell them apart, 1 for a perfect one. A verdict needs MIN_NIGHTS nights, MIN_HOURS hours and at least
 *   MIN_CLOUDY_HOURS cloudy and MIN_CLEAR_HOURS clear ones.
 *
 * Frames carry no site: all of them are set against the chosen site's forecasts. The site's coordinates are only
 * used to ask Open-Meteo; the response carries none.
 */
import db from './db.js';
import { isRecord } from './typeGuards.js';
import { forecastSiteKey } from './forecastCache.js';
import { parseFilename } from './telescopeFiles.js';
import { sessionDateForRow } from './library/libraryFiles.js';
import { isDiscTarget } from './discTargets.js';
import { zonedDateTimeToUtc, addDaysToDateKey } from './timezone.js';
import { FRAME_METRICS_VERSION } from './frameAnalysis/measure.js';
import { coerceMetrics } from './frameAnalysis/metricsRecord.js';
import { rankNight, type NightFrame } from './frameAnalysis/ranking.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** The day-ahead models compared, all global. Best match first: it is what the Forecast page shows. */
export const VERIFICATION_MODELS = [
  { id: 'best_match', label: 'Best match' },
  { id: 'ecmwf_ifs025', label: 'ECMWF' },
  { id: 'icon_seamless', label: 'ICON' },
  { id: 'gfs_seamless', label: 'GFS' },
  { id: 'meteofrance_seamless', label: 'Météo-France' },
  { id: 'ukmo_seamless', label: 'UK Met Office' },
  { id: 'gem_seamless', label: 'GEM' },
] as const;
export type VerificationModelId = (typeof VERIFICATION_MODELS)[number]['id'];

/** The Previous Runs archive starts here for most models. */
export const ARCHIVE_START = '2024-01-01';
/** An hour counts with at least this many frames. */
export const MIN_FRAMES_PER_HOUR = 2;
/** An hour is cloudy when at least this share of its frames is flagged `clouds`. */
export const CLOUDY_SHARE = 0.5;
/** A model gets a verdict once it has been checked on this many nights and hours. */
export const MIN_NIGHTS = 5;
export const MIN_HOURS = 15;
export const MIN_CLOUDY_HOURS = 5;
export const MIN_CLEAR_HOURS = 10;
/** Days asked of Open-Meteo in one request. */
const CHUNK_DAYS = 31;

/** One clock hour with frames. */
export interface VerifiedHour {
  /** UTC, `YYYY-MM-DDTHH:00Z`. */
  hour: string;
  frames: number;
  cloudyFrames: number;
  cloudy: boolean;
  /** Each model's day-ahead cloud cover for the hour, percent, or null where the archive has none. */
  forecasts: Partial<Record<VerificationModelId, number | null>>;
}

export interface VerifiedNight {
  night: string;
  hours: VerifiedHour[];
}

export interface ModelScore {
  model: VerificationModelId;
  label: string;
  /** Hours with both frames and this model's forecast. */
  hours: number;
  nights: number;
  /** Forecast cloudy, frames cloudy. */
  hits: number;
  /** Forecast clear, frames clear. */
  correctClear: number;
  /** Forecast clear, frames cloudy. */
  misses: number;
  /** Forecast cloudy, frames clear. */
  falseAlarms: number;
  /** Share of hours right, 0 to 1. */
  accuracy: number | null;
  /** Balanced accuracy, 0 to 1 (0.5: no better than chance), or null until there is enough to judge. */
  skill: number | null;
  /** Best match is this other model at the site: the same forecast, hour for hour. */
  sameAs: VerificationModelId | null;
  /** Mean forecast cloud cover on the hours the frames found cloudy and clear, percent. */
  meanCloudWhenCloudy: number | null;
  meanCloudWhenClear: number | null;
}

export interface ForecastVerification {
  maxCloudCover: number;
  models: ModelScore[];
  /** The best model with a verdict, or null. */
  best: VerificationModelId | null;
  nights: VerifiedNight[];
  /** Imaged nights before the archive starts, left out. */
  nightsBeforeArchive: number;
  /** Hours with frames, and how many of them were cloudy. */
  hours: number;
  cloudyHours: number;
  /** Still fetching past forecasts: days done of days needed. */
  loading: { done: number; total: number } | null;
  source: 'open-meteo-previous-runs';
}

// ─── Frames ─────────────────────────────────────────────────────────

/** One sub-frame, judged. */
export interface JudgedFrame {
  night: string;
  /** ms since 1970, UTC. */
  at: number;
  clouds: boolean;
}

interface FrameRow {
  metricsJson: string;
  objectId: string;
  telescopeId: string | null;
  fileName: string;
  captureDate: string | null;
  captureTime: string | null;
  sessionDateOverride: string | null;
}

const framesStmt = db.prepare<[number], FrameRow>(
  `SELECT fm.metricsJson, lf.objectId, lf.telescopeId, lf.fileName, lf.captureDate, lf.captureTime, lf.sessionDateOverride
     FROM frameMetrics fm JOIN libraryFiles lf ON lf.relPath = fm.relPath
    WHERE fm.version = ? AND lf.captureTime IS NOT NULL`,
);

/** A capture date and HHMMSS on the site's clock, as an instant. */
export function captureMs(date: string | null, hms: string | null, timeZone: string): number | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !hms || !/^\d{6}$/.test(hms)) return null;
  try {
    const t = zonedDateTimeToUtc(date, { hour: Number(hms.slice(0, 2)), minute: Number(hms.slice(2, 4)), second: Number(hms.slice(4, 6)) }, timeZone).getTime();
    return Number.isFinite(t) ? t : null;
  } catch {
    return null;
  }
}

/** Every measured sub with a capture time, ranked night by night per telescope, as the rig trends rank them. */
export function readJudgedFrames(timeZone: string): JudgedFrame[] {
  const groups = new Map<string, { night: string; frames: NightFrame[]; at: number[] }>();
  const disc = new Map<string, boolean>();
  for (const row of framesStmt.all(FRAME_METRICS_VERSION)) {
    const parsed = parseFilename(row.fileName);
    if (parsed.type !== 'sub') continue;
    if (!disc.has(row.objectId)) disc.set(row.objectId, isDiscTarget(row.objectId));
    if (disc.get(row.objectId)) continue;
    const night = sessionDateForRow(row);
    const at = captureMs(row.captureDate, row.captureTime, timeZone);
    if (!night || at === null) continue;
    let metrics = null;
    try { metrics = coerceMetrics(JSON.parse(row.metricsJson)); } catch { metrics = null; }
    if (!metrics) continue;
    const key = `${night}|${row.telescopeId ?? ''}`;
    let group = groups.get(key);
    if (!group) groups.set(key, group = { night, frames: [], at: [] });
    group.frames.push({ filter: parsed.filter || null, exposure: parsed.exposure || null, metrics });
    group.at.push(at);
  }
  const out: JudgedFrame[] = [];
  for (const g of groups.values()) {
    const { verdicts } = rankNight(g.frames, []);
    verdicts.forEach((v, i) => { if (v) out.push({ night: g.night, at: g.at[i], clouds: v.flags.includes('clouds') }); });
  }
  return out;
}

/** The frames counted per clock hour (UTC), each night's hours in time order. Hours with too few frames are left out. */
export function hoursOf(frames: JudgedFrame[]): Map<string, Array<{ hour: string; frames: number; cloudyFrames: number }>> {
  const byHour = new Map<string, { night: string; frames: number; cloudy: number }>();
  for (const f of frames) {
    // eslint-disable-next-line local/no-utc-date-key -- hours are keyed in UTC, as the archive is asked for them
    const hour = new Date(Math.floor(f.at / HOUR_MS) * HOUR_MS).toISOString().slice(0, 13) + ':00Z';
    const k = `${f.night}|${hour}`;
    const h = byHour.get(k);
    if (h) { h.frames++; if (f.clouds) h.cloudy++; }
    else byHour.set(k, { night: f.night, frames: 1, cloudy: f.clouds ? 1 : 0 });
  }
  const nights = new Map<string, Array<{ hour: string; frames: number; cloudyFrames: number }>>();
  for (const [k, h] of [...byHour].sort(([a], [b]) => a.localeCompare(b))) {
    if (h.frames < MIN_FRAMES_PER_HOUR) continue;
    const hour = k.slice(k.indexOf('|') + 1);
    const list = nights.get(h.night);
    const entry = { hour, frames: h.frames, cloudyFrames: h.cloudy };
    if (list) list.push(entry); else nights.set(h.night, [entry]);
  }
  return nights;
}

// ─── Past forecasts ─────────────────────────────────────────────────

db.exec(`
  -- Forecast against reality (lib/forecastVerification.ts): each model's day-ahead cloud cover, hour by hour (UTC),
  -- for the days the user imaged, from Open-Meteo's Previous Runs archive. Past forecasts never change, so a day is
  -- fetched once; forecastVerificationDays records it even where a model had nothing.
  CREATE TABLE IF NOT EXISTS forecastVerificationCloud (
    siteKey TEXT NOT NULL,
    model   TEXT NOT NULL,
    hour    TEXT NOT NULL,
    cloud   REAL,
    PRIMARY KEY (siteKey, model, hour)
  );
  CREATE TABLE IF NOT EXISTS forecastVerificationDays (
    siteKey TEXT NOT NULL,
    day     TEXT NOT NULL,
    PRIMARY KEY (siteKey, day)
  );
`);

const daysStmt = db.prepare<[string], { day: string }>('SELECT day FROM forecastVerificationDays WHERE siteKey = ?');
const cloudStmt = db.prepare<[string], { model: string; hour: string; cloud: number | null }>(
  'SELECT model, hour, cloud FROM forecastVerificationCloud WHERE siteKey = ?',
);
const insertCloud = db.prepare('INSERT OR REPLACE INTO forecastVerificationCloud (siteKey, model, hour, cloud) VALUES (?, ?, ?, ?)');
const insertDay = db.prepare('INSERT OR IGNORE INTO forecastVerificationDays (siteKey, day) VALUES (?, ?)');

/** One model's hourly cloud cover, keyed by UTC hour (`YYYY-MM-DDTHH:00Z`). */
export type PastForecasts = Map<VerificationModelId, Map<string, number | null>>;

/** Fetch the day-ahead cloud cover of every model for a run of days (UTC). Throws on a failed request. */
export async function fetchPastForecasts(lat: number, lon: number, startDay: string, endDay: string): Promise<PastForecasts> {
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    hourly: 'cloud_cover_previous_day1',
    models: VERIFICATION_MODELS.map(m => m.id).join(','),
    start_date: startDay,
    end_date: endDay,
    timezone: 'GMT',
  });
  const res = await fetch(`https://previous-runs-api.open-meteo.com/v1/forecast?${params}`, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Open-Meteo previous runs: HTTP ${res.status}`);
  const raw: unknown = await res.json();
  if (!isRecord(raw) || !isRecord(raw.hourly) || !Array.isArray(raw.hourly.time)) throw new Error('Open-Meteo previous runs: unexpected response');
  const hourly = raw.hourly;
  const times = (hourly.time as unknown[]).map(t => (typeof t === 'string' ? `${t.slice(0, 13)}:00Z` : null));
  const out: PastForecasts = new Map();
  for (const m of VERIFICATION_MODELS) {
    const col = hourly[`cloud_cover_previous_day1_${m.id}`];
    const values = new Map<string, number | null>();
    times.forEach((t, i) => {
      if (!t) return;
      const v = Array.isArray(col) ? col[i] : null;
      values.set(t, typeof v === 'number' ? v : null);
    });
    out.set(m.id, values);
  }
  return out;
}

let fetcher: typeof fetchPastForecasts = fetchPastForecasts;
const inFlight = new Map<string, Promise<void>>();
const progress = new Map<string, { done: number; total: number }>();
const lastFailure = new Map<string, number>();
const RETRY_AFTER_MS = 30 * 60_000;

/** Swap the fetcher in tests; null restores the real one and forgets running jobs. */
export function setPastForecastFetcherForTests(fn: typeof fetchPastForecasts | null): void {
  fetcher = fn ?? fetchPastForecasts;
  inFlight.clear();
  progress.clear();
  lastFailure.clear();
}

/** Runs of consecutive days, at most CHUNK_DAYS long. */
export function dayRuns(days: string[]): Array<[string, string]> {
  const sorted = [...new Set(days)].sort();
  const runs: Array<[string, string]> = [];
  let start: string | null = null;
  let prev: string | null = null;
  let length = 0;
  for (const d of sorted) {
    if (start !== null && prev !== null && addDaysToDateKey(prev, 1) === d && length < CHUNK_DAYS) {
      prev = d; length++;
      continue;
    }
    if (start !== null && prev !== null) runs.push([start, prev]);
    start = d; prev = d; length = 1;
  }
  if (start !== null && prev !== null) runs.push([start, prev]);
  return runs;
}

/** Start fetching the days still missing for a site, in the background. Returns the job, or null when nothing is
 *  missing, a job already runs, or the last one failed less than RETRY_AFTER_MS ago. */
export function ensurePastForecasts(lat: number, lon: number, days: string[]): Promise<void> | null {
  const siteKey = forecastSiteKey(lat, lon);
  if (inFlight.has(siteKey)) return inFlight.get(siteKey)!;
  const failedAt = lastFailure.get(siteKey);
  if (failedAt !== undefined && Date.now() - failedAt < RETRY_AFTER_MS) return null;
  const have = new Set(daysStmt.all(siteKey).map(r => r.day));
  const missing = days.filter(d => !have.has(d));
  if (missing.length === 0) return null;
  const runs = dayRuns(missing);
  const state = { done: 0, total: missing.length };
  progress.set(siteKey, state);
  const job = (async () => {
    try {
      // Newest first: the nights the user remembers best.
      for (const [start, end] of runs.reverse()) {
        const data = await fetcher(lat, lon, start, end);
        db.transaction(() => {
          for (const [model, values] of data) for (const [hour, cloud] of values) insertCloud.run(siteKey, model, hour, cloud);
          for (let d = start; d <= end; d = addDaysToDateKey(d, 1)) insertDay.run(siteKey, d);
        })();
        state.done += Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS) + 1;
      }
      lastFailure.delete(siteKey);
    } catch {
      lastFailure.set(siteKey, Date.now());
    } finally {
      inFlight.delete(siteKey);
      progress.delete(siteKey);
    }
  })();
  inFlight.set(siteKey, job);
  return job;
}

function storedForecasts(siteKey: string): PastForecasts {
  const out: PastForecasts = new Map(VERIFICATION_MODELS.map(m => [m.id, new Map<string, number | null>()]));
  for (const r of cloudStmt.all(siteKey)) out.get(r.model as VerificationModelId)?.set(r.hour, r.cloud);
  return out;
}

// ─── Score ──────────────────────────────────────────────────────────

const mean = (xs: number[]) => (xs.length === 0 ? null : Math.round(xs.reduce((a, b) => a + b, 0) / xs.length));

/** Score each model against the frames' hours. Pure, for tests. */
export function verify(
  nightHours: Map<string, Array<{ hour: string; frames: number; cloudyFrames: number }>>,
  forecasts: PastForecasts,
  maxCloudCover: number,
): Pick<ForecastVerification, 'models' | 'best' | 'nights' | 'hours' | 'cloudyHours'> {
  const nights: VerifiedNight[] = [];
  let hours = 0;
  let cloudyHours = 0;
  const tallies = new Map(VERIFICATION_MODELS.map(m => [m.id, {
    hours: 0, nights: new Set<string>(), hits: 0, correctClear: 0, misses: 0, falseAlarms: 0, whenCloudy: [] as number[], whenClear: [] as number[],
  }]));
  for (const [night, list] of [...nightHours].sort(([a], [b]) => a.localeCompare(b))) {
    const verified: VerifiedHour[] = [];
    for (const h of list) {
      const cloudy = h.cloudyFrames / h.frames >= CLOUDY_SHARE;
      hours++;
      if (cloudy) cloudyHours++;
      const row: VerifiedHour = { ...h, cloudy, forecasts: {} };
      for (const m of VERIFICATION_MODELS) {
        const cloud = forecasts.get(m.id)?.get(h.hour) ?? null;
        row.forecasts[m.id] = cloud;
        if (cloud === null) continue;
        const t = tallies.get(m.id)!;
        const saysCloudy = cloud > maxCloudCover;
        t.hours++;
        t.nights.add(night);
        if (cloudy) t.whenCloudy.push(cloud); else t.whenClear.push(cloud);
        if (saysCloudy && cloudy) t.hits++;
        else if (!saysCloudy && !cloudy) t.correctClear++;
        else if (!saysCloudy && cloudy) t.misses++;
        else t.falseAlarms++;
      }
      verified.push(row);
    }
    nights.push({ night, hours: verified });
  }
  const models: ModelScore[] = VERIFICATION_MODELS.map(m => {
    const t = tallies.get(m.id)!;
    const cloudy = t.hits + t.misses;
    const clear = t.correctClear + t.falseAlarms;
    const enough = t.nights.size >= MIN_NIGHTS && t.hours >= MIN_HOURS && cloudy >= MIN_CLOUDY_HOURS && clear >= MIN_CLEAR_HOURS;
    return {
      model: m.id,
      label: m.label,
      hours: t.hours,
      nights: t.nights.size,
      hits: t.hits,
      correctClear: t.correctClear,
      misses: t.misses,
      falseAlarms: t.falseAlarms,
      accuracy: t.hours > 0 ? Math.round(((t.hits + t.correctClear) / t.hours) * 1000) / 1000 : null,
      skill: enough ? Math.round(((t.hits / cloudy + t.correctClear / clear) / 2) * 1000) / 1000 : null,
      sameAs: null as VerificationModelId | null,
      meanCloudWhenCloudy: mean(t.whenCloudy),
      meanCloudWhenClear: mean(t.whenClear),
    };
  });
  // Best match picks one model per place: say which, and leave it out of the ranking so one forecast is not counted twice.
  const blend = models.find(m => m.model === 'best_match')!;
  const checked = nights.flatMap(n => n.hours).filter(h => h.forecasts.best_match != null);
  if (checked.length > 0) {
    blend.sameAs = VERIFICATION_MODELS.find(m => m.id !== 'best_match'
      && checked.every(h => h.forecasts[m.id] === h.forecasts.best_match))?.id ?? null;
  }
  const ranked = models.filter(m => m.skill !== null && m.model !== 'best_match')
    .sort((a, b) => b.skill! - a.skill! || b.hours - a.hours);
  return { models, best: ranked[0]?.model ?? null, nights, hours, cloudyHours };
}

/** The UTC days a night's hours fall on, from the archive's start to the day before yesterday (a day-ahead forecast
 *  for yesterday may not be archived yet). */
function daysNeeded(nightHours: Map<string, Array<{ hour: string }>>, now: Date): string[] {
  // eslint-disable-next-line local/no-utc-date-key -- the archive is asked and keyed by UTC day, like the hours
  const last = new Date(now.getTime() - 2 * DAY_MS).toISOString().slice(0, 10);
  const days = new Set<string>();
  for (const list of nightHours.values()) for (const h of list) {
    const day = h.hour.slice(0, 10);
    if (day >= ARCHIVE_START && day <= last) days.add(day);
  }
  return [...days];
}

/** The verification for a site: the frames' hours scored against what is stored, fetching what is missing in the
 *  background (`loading` says how far it got). */
export function getForecastVerification(
  site: { lat: number; lon: number; timeZone: string },
  maxCloudCover: number,
  now: Date = new Date(),
): ForecastVerification {
  const all = hoursOf(readJudgedFrames(site.timeZone));
  const nightHours = new Map([...all].filter(([, list]) => list.some(h => h.hour.slice(0, 10) >= ARCHIVE_START)));
  const nightsBeforeArchive = all.size - nightHours.size;
  const siteKey = forecastSiteKey(site.lat, site.lon);
  ensurePastForecasts(site.lat, site.lon, daysNeeded(nightHours, now));
  const state = progress.get(siteKey);
  return {
    maxCloudCover,
    ...verify(nightHours, storedForecasts(siteKey), maxCloudCover),
    nightsBeforeArchive,
    loading: state ? { ...state } : null,
    source: 'open-meteo-previous-runs',
  };
}
