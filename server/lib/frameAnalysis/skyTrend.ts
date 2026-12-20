/**
 * The site's sky over the nights (jjmartres/nebulis#103), from the sky background frame analysis already measured on
 * each sub (skyBackground.ts). Nothing is measured here.
 *
 * Frames are only compared within one setup: the same camera, focal length (5 % groups, as the ranking does), filter
 * and binning. Electrons per second per square arcsecond take out the exposure, the gain and the plate scale; a
 * frame without them is compared in ADU per second, and then only with frames of the same gain too. The telescope's
 * aperture and the filter still change the number, which is why it never crosses setups.
 *
 * Absolute magnitudes per square arcsecond need a photometric zero point that headers do not carry, so nights are
 * given in magnitudes brighter than the setup's darkest moonless night. A frame counts as moonless when the Sun is
 * 18° under the horizon, the Moon under it, and the target (when the header says where it pointed) 30° up or more:
 * twilight, the Moon and a low target all brighten the sky, and none of them is the site's own glow.
 */
import SunCalc from 'suncalc';
import db from '../db.js';
import { isRecord } from '../typeGuards.js';
import { parseFilename } from '../telescopeFiles.js';
import { sessionDateForRow } from '../library/libraryFiles.js';
import { getFilterAliasMap, normalizeFilterName } from '../library/integration.js';
import { zonedDateTimeToUtc } from '../timezone.js';
import { altAz } from '../astroCalc.js';
import { FRAME_METRICS_VERSION, type FrameSky } from './measure.js';
import { coerceMetrics } from './metricsRecord.js';
import { focalGroups } from './ranking.js';
import { magnitudesBrighter, median } from './skyBackground.js';
import { frameAnalysisGeneration } from './cache.js';

/** One measured sub with a sky value, and what it takes to judge it. */
export interface SkyFrame {
  night: string;
  /** When it was taken, ms since 1970 (UTC), or null when the library has no capture time. */
  at: number | null;
  camera: string | null;
  focal: number | null;
  filter: string | null;
  gain: number | null;
  binning: number;
  sky: FrameSky;
  /** Where the telescope pointed, degrees. */
  ra: number | null;
  dec: number | null;
}

export interface SkyTrendNight {
  night: string;
  /** The night's median sky: of its moonless frames when it has at least MIN_MOONLESS of them, of all frames otherwise. */
  value: number;
  frames: number;
  moonlessFrames: number;
  /** The value rests on moonless frames. */
  moonless: boolean;
  /** Share of the frames taken with the Moon above the horizon, 0 to 1 (frames without a time left out). */
  moonUp: number;
  /** The Moon's lit fraction in the middle of the night's frames, 0 to 1. */
  moonIllumination: number | null;
  /** The target's median altitude, degrees, when the headers say where the telescope pointed. */
  targetAltitude: number | null;
  /** How much brighter than the setup's darkest moonless night, in magnitudes (0 for that night). */
  magnitudesBrighter: number | null;
}

export interface SkyTrendSetup {
  key: string;
  camera: string | null;
  focal: number | null;
  filter: string | null;
  /** Null in electrons, where the gain is taken out. */
  gain: number | null;
  binning: number;
  unit: 'e/s/arcsec2' | 'adu/s';
  nights: SkyTrendNight[];
  darkest: { night: string; value: number } | null;
  /** The moonless nights' drift, in magnitudes per year (positive: the sky is getting brighter), or null when they
   *  are too few or too close together to tell. */
  trend: { magnitudesPerYear: number; nights: number; days: number } | null;
}

export interface SkyTrend {
  setups: SkyTrendSetup[];
  frames: number;
  nights: number;
}

/** A night's value rests on its moonless frames once it has this many. */
export const MIN_MOONLESS = 3;
/** A trend needs this many moonless nights, this many days apart from first to last: close to a year, since the
 *  season (short summer nights, the Milky Way, airglow) moves the sky as much as a town's glow does. */
export const TREND_MIN_NIGHTS = 8;
export const TREND_MIN_DAYS = 330;

const SUN_LIMIT = -18;
const MOON_LIMIT = 0;
const TARGET_LIMIT = 30;
const DAY_MS = 86_400_000;

const round = (x: number, places: number) => Math.round(x * 10 ** places) / 10 ** places;
const deg = (rad: number) => rad * 180 / Math.PI;

interface Judged { frame: SkyFrame; value: number; moonUp: boolean | null; moonless: boolean; targetAltitude: number | null }

function judge(f: SkyFrame, value: number, site: { latitude: number; longitude: number }): Judged {
  if (f.at === null) return { frame: f, value, moonUp: null, moonless: false, targetAltitude: null };
  const t = new Date(f.at);
  const sun = deg(SunCalc.getPosition(t, site.latitude, site.longitude).altitude);
  const moon = deg(SunCalc.getMoonPosition(t, site.latitude, site.longitude).altitude);
  const target = f.ra !== null && f.dec !== null ? altAz(f.ra / 15, f.dec, site.latitude, site.longitude, t).alt : null;
  const moonless = sun <= SUN_LIMIT && moon < MOON_LIMIT && (target === null || target >= TARGET_LIMIT);
  return { frame: f, value, moonUp: moon >= MOON_LIMIT, moonless, targetAltitude: target };
}

/** Least-squares slope of y against x. */
function slope(points: { x: number; y: number }[]): number | null {
  const n = points.length;
  if (n < 2) return null;
  const mx = points.reduce((s, p) => s + p.x, 0) / n;
  const my = points.reduce((s, p) => s + p.y, 0) / n;
  let num = 0;
  let den = 0;
  for (const p of points) { num += (p.x - mx) * (p.y - my); den += (p.x - mx) ** 2; }
  return den > 0 ? num / den : null;
}

/** The sky trend of these frames, seen from `site`. Pure: the reader below gathers the frames. */
export function skyTrendOf(frames: SkyFrame[], site: { latitude: number; longitude: number }): SkyTrend {
  const focalOf = focalGroups(frames.flatMap(f => (f.focal !== null ? [f.focal] : [])));
  const bySetup = new Map<string, { setup: Omit<SkyTrendSetup, 'nights' | 'darkest' | 'trend'>; frames: Judged[] }>();
  for (const f of frames) {
    const electrons = f.sky.electronsPerSecondPerArcsec2;
    const unit = electrons !== null ? 'e/s/arcsec2' as const : 'adu/s' as const;
    const value = electrons ?? f.sky.aduPerSecond;
    if (!Number.isFinite(value) || value <= 0) continue;
    const focal = f.focal !== null ? focalOf(f.focal) : null;
    const gain = unit === 'adu/s' ? f.gain : null;
    const camera = f.camera?.trim() || null;
    const key = [camera?.toLowerCase() ?? '', focal ?? '', f.filter?.toLowerCase() ?? '', `bin${f.binning}`, unit, gain ?? ''].join('|');
    let entry = bySetup.get(key);
    if (!entry) {
      entry = { setup: { key, camera, focal, filter: f.filter, gain, binning: f.binning, unit }, frames: [] };
      bySetup.set(key, entry);
    }
    entry.frames.push(judge(f, value, site));
  }

  const setups: SkyTrendSetup[] = [];
  const allNights = new Set<string>();
  for (const { setup, frames: judged } of bySetup.values()) {
    const byNight = new Map<string, Judged[]>();
    for (const j of judged) {
      const list = byNight.get(j.frame.night);
      if (list) list.push(j); else byNight.set(j.frame.night, [j]);
    }
    const nights: SkyTrendNight[] = [];
    for (const [night, list] of byNight) {
      allNights.add(night);
      const clean = list.filter(j => j.moonless);
      const moonless = clean.length >= MIN_MOONLESS;
      const value = median((moonless ? clean : list).map(j => j.value));
      if (value === null) continue;
      const timed = list.filter(j => j.moonUp !== null);
      const times = timed.map(j => j.frame.at as number).sort((a, b) => a - b);
      const middle = times.length > 0 ? times[Math.floor(times.length / 2)] : null;
      const alts = list.flatMap(j => (j.targetAltitude !== null ? [j.targetAltitude] : []));
      const alt = median(alts);
      nights.push({
        night,
        value,
        frames: list.length,
        moonlessFrames: clean.length,
        moonless,
        moonUp: timed.length > 0 ? round(timed.filter(j => j.moonUp).length / timed.length, 2) : 0,
        moonIllumination: middle !== null ? round(SunCalc.getMoonIllumination(new Date(middle)).fraction, 2) : null,
        targetAltitude: alt !== null ? round(alt, 1) : null,
        magnitudesBrighter: null,
      });
    }
    nights.sort((a, b) => a.night.localeCompare(b.night));
    let darkest: SkyTrendSetup['darkest'] = null;
    for (const n of nights) if (n.moonless && (!darkest || n.value < darkest.value)) darkest = { night: n.night, value: n.value };
    if (darkest) {
      const ref = darkest.value;
      for (const n of nights) {
        const m = magnitudesBrighter(n.value, ref);
        n.magnitudesBrighter = m !== null ? round(m, 2) : null;
      }
    }
    const moonless = nights.filter(n => n.moonless && n.magnitudesBrighter !== null);
    let trend: SkyTrendSetup['trend'] = null;
    if (moonless.length >= TREND_MIN_NIGHTS) {
      const t0 = Date.parse(`${moonless[0].night}T00:00:00Z`);
      const days = (Date.parse(`${moonless[moonless.length - 1].night}T00:00:00Z`) - t0) / DAY_MS;
      const s = days >= TREND_MIN_DAYS
        ? slope(moonless.map(n => ({ x: (Date.parse(`${n.night}T00:00:00Z`) - t0) / DAY_MS, y: n.magnitudesBrighter as number })))
        : null;
      if (s !== null) trend = { magnitudesPerYear: round(s * 365.25, 2), nights: moonless.length, days: Math.round(days) };
    }
    for (const n of nights) n.value = round(n.value, 5);
    if (darkest) darkest.value = round(darkest.value, 5);
    setups.push({ ...setup, nights, darkest, trend });
  }
  // The setup with the most nights first: the one the site is best known by.
  setups.sort((a, b) => b.nights.length - a.nights.length || a.key.localeCompare(b.key));
  return { setups, frames: setups.reduce((s, x) => s + x.nights.reduce((t, n) => t + n.frames, 0), 0), nights: allNights.size };
}

/** Every measured sub with a sky value, from the stored metrics and the library's dates and times. */
export function readSkyFrames(timeZone: string): SkyFrame[] {
  const aliases = getFilterAliasMap();
  const rows = db.prepare(
    `SELECT fm.relPath, fm.metricsJson, lf.fileName, lf.captureDate, lf.captureTime, lf.sessionDateOverride
       FROM frameMetrics fm JOIN libraryFiles lf ON lf.relPath = fm.relPath
      WHERE fm.version = ? AND fm.metricsJson LIKE '%"sky":{%'`,
  ).all(FRAME_METRICS_VERSION);
  const out: SkyFrame[] = [];
  for (const row of rows) {
    if (!isRecord(row) || typeof row.metricsJson !== 'string' || typeof row.fileName !== 'string') continue;
    const parsed = parseFilename(row.fileName);
    if (parsed.type !== 'sub') continue;
    let metrics = null;
    try { metrics = coerceMetrics(JSON.parse(row.metricsJson)); } catch { metrics = null; }
    if (!metrics?.sky) continue;
    const fileRow = {
      fileName: row.fileName,
      captureDate: typeof row.captureDate === 'string' ? row.captureDate : null,
      captureTime: typeof row.captureTime === 'string' ? row.captureTime : null,
      sessionDateOverride: typeof row.sessionDateOverride === 'string' ? row.sessionDateOverride : null,
    };
    const night = sessionDateForRow(fileRow);
    if (!night) continue;
    out.push({
      night,
      at: captureMs(fileRow.captureDate, fileRow.captureTime, timeZone),
      camera: metrics.rig.camera,
      focal: metrics.rig.focal,
      filter: normalizeFilterName(parsed.filter, aliases) || null,
      gain: metrics.sensor?.gain ?? null,
      binning: metrics.sensor?.binning ?? 1,
      sky: metrics.sky,
      ra: metrics.ra,
      dec: metrics.dec,
    });
  }
  return out;
}

/** A capture date and HHMMSS on the site's clock, as an instant. */
function captureMs(date: string | null, hms: string | null, timeZone: string): number | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !hms || !/^\d{6}$/.test(hms)) return null;
  try {
    const t = zonedDateTimeToUtc(date, { hour: Number(hms.slice(0, 2)), minute: Number(hms.slice(2, 4)), second: Number(hms.slice(4, 6)) }, timeZone).getTime();
    return Number.isFinite(t) ? t : null;
  } catch {
    return null;
  }
}

let cached: { generation: number; at: number; site: string; trend: SkyTrend } | null = null;
const CACHE_TTL_MS = 5 * 60_000;

/** The trend for the active site, kept until a frame is measured again or five minutes pass. */
export function buildSkyTrend(site: { latitude: number; longitude: number; timeZone: string }): SkyTrend {
  const key = `${site.latitude},${site.longitude},${site.timeZone}`;
  const now = Date.now();
  if (cached && cached.generation === frameAnalysisGeneration() && cached.site === key && now - cached.at < CACHE_TTL_MS) return cached.trend;
  const trend = skyTrendOf(readSkyFrames(site.timeZone), site);
  cached = { generation: frameAnalysisGeneration(), at: now, site: key, trend };
  return trend;
}
