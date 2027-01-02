/**
 * What a night comes to in one line, and how far to trust it. The Swift and Kotlin copies (`NightVerdict`) are held to
 * this by spikes/direct-mode/planner/forecast.golden.json.
 */
import type { CloudAgreement, ForecastHour } from './api/planner';
import type { DarkWindow } from './forecastScore';

/** An hour with this much cloud or less is clear. The two-week outlook and the ten-year chart use the same limit, and so does
 *  the server (`CLEAR_MAX_CLOUD`, server/lib/cloudBlend.ts). */
export const CLEAR_MAX_CLOUD = 30;
/** The one clear-hour rule shared by web, Apple and Android. The Moon does not count: a clear full-Moon night has clear hours. */
export function isClearHour(cloudCover: number): boolean {
  return cloudCover <= CLEAR_MAX_CLOUD;
}

export type NightVerdict =
  | { kind: 'clearAll' | 'cloudy' | 'noDarkness' }
  | { kind: 'clearFromTo'; from: number; to: number }
  /** More than one clear stretch: their hours together. */
  | { kind: 'clearParts'; hours: number }
  /** The clear part ended at this time. */
  | { kind: 'clearOver'; at: number };

const HALF = 1_800_000;
/** The hours that reach into the dark window. Each covers 30 minutes either side of its time. */
const inDark = (hours: ForecastHour[], dark: DarkWindow) => hours.flatMap((h) => {
  const t = new Date(h.time).getTime();
  const start = Math.max(t - HALF, dark.start), end = Math.min(t + HALF, dark.end);
  return end > start ? [{ hour: h, start, end }] : [];
});

/** Null when no hour of the night is known. `nowMs` turns a clear part that has gone by into `clearOver`. */
export function nightVerdict(hours: ForecastHour[], darkWindow: DarkWindow | null, nowMs?: number): NightVerdict | null {
  if (!darkWindow) return hours.length > 0 ? { kind: 'noDarkness' } : null;
  const known = inDark(hours, darkWindow);
  if (known.length === 0) return null;
  const stretches: { start: number; end: number }[] = [];
  for (const { hour, start, end } of known) {
    if (!isClearHour(hour.cloudCover)) continue;
    const last = stretches[stretches.length - 1];
    if (last && last.end === start) last.end = end;
    else stretches.push({ start, end });
  }
  // A clear half hour is not worth setting up for. A dark window shorter than an hour is taken as it is.
  const length = darkWindow.end - darkWindow.start;
  const runs = stretches.filter(r => r.end - r.start >= Math.min(3_600_000, length));
  if (runs.length === 0) return { kind: 'cloudy' };
  // Later than a stretch, only what is left of the night counts.
  const left = nowMs === undefined ? runs : runs.filter(r => r.end > nowMs);
  if (left.length === 0) return { kind: 'clearOver', at: runs[runs.length - 1].end };
  const total = (list: typeof runs) => list.reduce((a, r) => a + r.end - r.start, 0);
  if (total(runs) >= 0.9 * length) return { kind: 'clearAll' };
  if (left.length === 1) return { kind: 'clearFromTo', from: left[0].start, to: left[0].end };
  return { kind: 'clearParts', hours: Math.round(total(left) / 3_600_000) };
}

/** How well the weather models agree over the dark hours: the server's `agreementOf`. Null when the hours carry no spread. */
export function nightAgreement(hours: ForecastHour[], darkWindow: DarkWindow | null): CloudAgreement | null {
  if (!darkWindow) return null;
  const spreads = inDark(hours, darkWindow).flatMap(({ hour }) => (hour.cloudSpread === undefined ? [] : [hour.cloudSpread]));
  if (spreads.length === 0) return null;
  const spread = spreads.reduce((a, b) => a + b, 0) / spreads.length;
  return spread < 20 ? 'agree' : spread < 35 ? 'mostly' : 'disagree';
}
