/**
 * Cloud cover from six weather models instead of one.
 *
 * Tested against a year of satellite cloud records at 55 places: day-ahead hours wrong fall from 15% (Open-Meteo's best
 * match) to 10%, and the spread between the models says how far to trust the answer. The rule is the plain average: the
 * middle value finds a few more good nights but calls more bad ones good than best match does.
 *
 * Pure on purpose: no database, no network, no clock. The iPhone, iPad, Mac and Android apps hold a copy for when they
 * work without a server (ForecastBuilder.swift, ForecastBuilder.kt), held to this one by forecast.golden.json.
 */

/** Global models Open-Meteo serves, all free and without a key. */
export const BLEND_MODELS = [
  'ecmwf_ifs025', 'icon_seamless', 'gfs_seamless', 'meteofrance_seamless', 'ukmo_seamless', 'gem_seamless',
] as const;

/** Fewer models than this for an hour is no blend; the caller falls back. */
export const MIN_MODELS = 3;
/** An hour with this much cloud or less is clear. The two-week outlook and the ten-year chart use the same limit. */
export const CLEAR_MAX_CLOUD = 30;

export type CloudAgreement = 'agree' | 'mostly' | 'disagree';

export interface CloudBlend {
  /** The average, 0-100. */
  cloud: number;
  /** The middle half of the models lies between these. */
  p25: number;
  p75: number;
  /** Standard deviation between the models, percentage points. */
  spread: number;
  models: number;
}

export interface BlendedHour {
  total: CloudBlend;
  low: number | null;
  mid: number | null;
  high: number | null;
}

/** Linear-interpolated quantile of a sorted list. */
function quantile(sorted: number[], q: number): number {
  const at = (sorted.length - 1) * q, lo = Math.floor(at), hi = Math.ceil(at);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
}

/** The average of the models' cloud cover for one hour, or null when fewer than MIN_MODELS have a value. */
export function blendCloud(values: readonly unknown[]): CloudBlend | null {
  const v = values.filter((x): x is number => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length < MIN_MODELS) return null;
  const mean = v.reduce((s, x) => s + x, 0) / v.length;
  return {
    cloud: Math.round(mean),
    p25: Math.round(quantile(v, 0.25)),
    p75: Math.round(quantile(v, 0.75)),
    spread: Math.round(Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / v.length)),
    models: v.length,
  };
}

export function agreementOf(spread: number): CloudAgreement {
  return spread < 20 ? 'agree' : spread < 35 ? 'mostly' : 'disagree';
}

/** From the third night on, models that agree were right less often, so the best a far night gets is `mostly`. */
export function capAgreement(agreement: CloudAgreement | null, daysAhead: number): CloudAgreement | null {
  return agreement === 'agree' && daysAhead >= 2 ? 'mostly' : agreement;
}

/**
 * Which whole UTC hour an instant belongs to, for matching Open-Meteo's local rows with its GMT ones. In a zone half an
 * hour off, the local row at 00:00 (18:30 UTC) carries the values of 19:00 UTC, so this rounds rather than cuts.
 */
export function utcHourKey(ms: number): number {
  return Math.round(ms / 3_600_000);
}

/** The blended hours of one Open-Meteo response asked for in GMT with `models=`, keyed by `utcHourKey`. */
export function blendResponse(hourly: Record<string, unknown>): Map<number, BlendedHour> {
  const out = new Map<number, BlendedHour>();
  if (!Array.isArray(hourly.time)) return out;
  const columns = (name: string) => BLEND_MODELS.map((m) => hourly[`${name}_${m}`]);
  const total = columns('cloud_cover'), low = columns('cloud_cover_low'), mid = columns('cloud_cover_mid'), high = columns('cloud_cover_high');
  const at = (cols: unknown[], i: number) => blendCloud(cols.map((c) => (Array.isArray(c) ? c[i] : null)));
  hourly.time.forEach((t: unknown, i) => {
    const ms = typeof t === 'string' ? Date.parse(`${t}Z`) : Number.NaN;
    const blend = Number.isFinite(ms) ? at(total, i) : null;
    if (!blend) return;
    out.set(utcHourKey(ms), { total: blend, low: at(low, i)?.cloud ?? null, mid: at(mid, i)?.cloud ?? null, high: at(high, i)?.cloud ?? null });
  });
  return out;
}

export interface NightClouds {
  /** How well the models agree over the dark hours; null when the hours carry no spread. */
  agreement: CloudAgreement | null;
  /** Dark hours at CLEAR_MAX_CLOUD or less. */
  clearHours: number;
  /** The longest clear stretch inside the dark window. */
  clearStart: string | null;
  clearEnd: string | null;
}

/** A night's clear hours. Each hour covers 30 minutes either side of its time, as in the browser's best window. */
export function nightClouds(
  hours: ReadonlyArray<{ time: string; cloudCover: number; cloudSpread?: number }>,
  darkWindow: { start: number; end: number } | null,
): NightClouds {
  if (!darkWindow) return { agreement: null, clearHours: 0, clearStart: null, clearEnd: null };
  const HALF = 1_800_000;
  const spreads: number[] = [];
  let clearMs = 0;
  let run: { start: number; end: number } | null = null;
  let best: { start: number; end: number } | null = null;
  for (const h of hours) {
    const t = new Date(h.time).getTime();
    const start = Math.max(t - HALF, darkWindow.start), end = Math.min(t + HALF, darkWindow.end);
    if (!(end > start)) continue;
    if (h.cloudSpread !== undefined) spreads.push(h.cloudSpread);
    if (h.cloudCover > CLEAR_MAX_CLOUD) { run = null; continue; }
    clearMs += end - start;
    run = run && run.end === start ? { start: run.start, end } : { start, end };
    if (!best || run.end - run.start > best.end - best.start) best = run;
  }
  return {
    agreement: spreads.length > 0 ? agreementOf(spreads.reduce((a, b) => a + b, 0) / spreads.length) : null,
    clearHours: Math.round((clearMs / 3_600_000) * 10) / 10,
    clearStart: best ? new Date(best.start).toISOString() : null,
    clearEnd: best ? new Date(best.end).toISOString() : null,
  };
}
