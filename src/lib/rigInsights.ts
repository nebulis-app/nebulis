/**
 * What a rig's trends say, in words: the few things worth acting on, each with what it probably means and what to do.
 * Read from the same nights the charts show (lib/api/rigTrends.ts), so it follows the configuration and period picked.
 *
 * Every rule compares the recent nights with the earlier ones of the same optical train, so seeing and targets average
 * out and a reducer night never reads as a jump. The thresholds are deliberately loose: a hint to look, not a verdict.
 */
import type { MaintenanceEntry, RigTrends, TrendNight } from './api/rigTrends';

export type InsightLevel = 'warn' | 'info' | 'good';

export const INSIGHT_KEYS = [
  'starsGrowing', 'starsShrinking', 'elongated', 'dew', 'spots', 'guidingWorse', 'starLosses', 'focusTemp', 'focusNoTrend',
  'maintenanceBetter', 'maintenanceWorse', 'steady',
] as const;
export type InsightKey = typeof INSIGHT_KEYS[number];

export interface Insight {
  key: InsightKey;
  level: InsightLevel;
  /** Values for the sentence: numbers already rounded, the train's name, a maintenance entry's date and kind. */
  vars: Record<string, string | number>;
}

/** Nights counted as "recent", and the fewest needed on each side of a comparison. */
export const RECENT_NIGHTS = 5;
const MIN_RECENT = 3;
const MIN_EARLIER = 4;
/** Star size or guiding this much above the earlier nights is worth a look. */
export const STARS_CHANGE = 0.15;
export const GUIDING_CHANGE = 0.3;
/** Median elongation of the recent nights from which stars read as stretched. */
export const ELONGATED = 1.25;
/** Humidity (%) splitting humid nights from dry ones, and the gap in soft or spotted frames (points) that points at dew. */
export const HUMID = 85;
export const DEW_GAP = 15;
/** Share of spotted frames (%) on recent nights that points at dust when humidity does not explain it. */
export const SPOTS_SHARE = 10;
/** Guide-star losses over the recent nights worth a mention. */
export const LOSSES = 10;
/** A maintenance entry changed star size by at least this much (the nights just before against just after). */
export const MAINTENANCE_EFFECT = 0.08;

const median = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};
const pct = (part: number, whole: number) => (whole > 0 ? (100 * part) / whole : 0);
const round = (v: number, digits = 0) => Number(v.toFixed(digits));

type Framed = TrendNight & { frames: NonNullable<TrendNight['frames']> };

/** Recent against earlier of one series, oldest first. Null without enough nights on each side. */
function recentAgainstEarlier(values: number[]): { recent: number; earlier: number } | null {
  if (values.length < MIN_RECENT + MIN_EARLIER) return null;
  const recent = median(values.slice(-RECENT_NIGHTS));
  const earlier = median(values.slice(0, -RECENT_NIGHTS));
  return recent === null || earlier === null || earlier <= 0 ? null : { recent, earlier };
}

export function rigInsights(
  nights: TrendNight[],
  trends: Pick<RigTrends, 'focus'>,
  maintenance: MaintenanceEntry[],
  trainName: (configId: string | null) => string,
): Insight[] {
  const out: Insight[] = [];
  const framed = nights.filter((n): n is Framed => n.frames !== null).sort((a, b) => a.night.localeCompare(b.night));
  const trains = [...new Set(framed.map(n => n.configId))];
  const multi = trains.length > 1;
  const named = (c: string | null) => (multi ? trainName(c) : '');

  for (const c of trains) {
    const own = framed.filter(n => n.configId === c);
    const fwhm = own.flatMap(n => (n.frames.fwhmArcsec !== null ? [n.frames.fwhmArcsec] : []));
    const size = recentAgainstEarlier(fwhm);
    if (size) {
      const change = size.recent / size.earlier - 1;
      if (Math.abs(change) >= STARS_CHANGE) {
        out.push({
          key: change > 0 ? 'starsGrowing' : 'starsShrinking',
          level: change > 0 ? 'warn' : 'good',
          vars: { percent: round(Math.abs(change) * 100), recent: round(size.recent, 1), earlier: round(size.earlier, 1), train: named(c) },
        });
      }
    }
    const elong = median(own.slice(-RECENT_NIGHTS).flatMap(n => (n.frames.elongation !== null ? [n.frames.elongation] : [])));
    if (elong !== null && own.length >= MIN_RECENT && elong >= ELONGATED) {
      out.push({ key: 'elongated', level: 'warn', vars: { value: round(elong, 2), train: named(c) } });
    }

    // The effect of each maintenance entry on star size: the nights just before against just after.
    for (const m of maintenance) {
      const before = own.filter(n => n.night < m.date).slice(-RECENT_NIGHTS).flatMap(n => (n.frames.fwhmArcsec !== null ? [n.frames.fwhmArcsec] : []));
      const after = own.filter(n => n.night >= m.date).slice(0, RECENT_NIGHTS).flatMap(n => (n.frames.fwhmArcsec !== null ? [n.frames.fwhmArcsec] : []));
      const b = median(before);
      const a = median(after);
      if (before.length < 2 || after.length < 2 || a === null || b === null || b <= 0) continue;
      const change = a / b - 1;
      if (Math.abs(change) < MAINTENANCE_EFFECT) continue;
      out.push({
        key: change < 0 ? 'maintenanceBetter' : 'maintenanceWorse',
        level: change < 0 ? 'good' : 'warn',
        vars: { kind: m.kind, date: m.date, percent: round(Math.abs(change) * 100), before: round(b, 1), after: round(a, 1), train: named(c) },
      });
    }
  }

  // Dew: soft or spotted frames on humid nights against dry ones.
  const share = (n: Framed) => pct(n.frames.flags.soft + n.frames.flags.spots, n.frames.count);
  const withHumidity = framed.filter(n => n.weather?.humidity != null);
  const humid = withHumidity.filter(n => n.weather!.humidity! >= HUMID).map(share);
  const dry = withHumidity.filter(n => n.weather!.humidity! < HUMID).map(share);
  const dewGap = humid.length >= 2 && dry.length >= 2 ? (median(humid)! - median(dry)!) : null;
  if (dewGap !== null && dewGap >= DEW_GAP) {
    out.push({ key: 'dew', level: 'warn', vars: { humid: round(median(humid)!), dry: round(median(dry)!), threshold: HUMID } });
  }
  // Spots on recent nights that humidity does not explain: dust on the sensor window or a filter.
  const recentSpots = median(framed.slice(-RECENT_NIGHTS).map(n => pct(n.frames.flags.spots, n.frames.count)));
  if (recentSpots !== null && framed.length >= MIN_RECENT && recentSpots >= SPOTS_SHARE && !(dewGap !== null && dewGap >= DEW_GAP)) {
    out.push({ key: 'spots', level: 'warn', vars: { percent: round(recentSpots) } });
  }

  // Guiding, once per night.
  const byNight = new Map<string, TrendNight>();
  for (const n of [...nights].sort((a, b) => a.night.localeCompare(b.night))) if (n.guiding && !byNight.has(n.night)) byNight.set(n.night, n);
  const guided = [...byNight.values()];
  const rms = recentAgainstEarlier(guided.map(n => n.guiding!.rmsArcsec));
  if (rms && rms.recent / rms.earlier - 1 >= GUIDING_CHANGE) {
    out.push({ key: 'guidingWorse', level: 'warn', vars: { recent: round(rms.recent, 2), earlier: round(rms.earlier, 2) } });
  }
  const losses = guided.slice(-RECENT_NIGHTS).reduce((sum, n) => sum + n.guiding!.losses, 0);
  if (losses >= LOSSES) out.push({ key: 'starLosses', level: 'info', vars: { count: losses, nights: Math.min(RECENT_NIGHTS, guided.length) } });

  // Focus against temperature, per train.
  for (const fit of trends.focus.fits) {
    const vars = { slope: round(Math.abs(fit.slope)), r2: round(fit.r2, 2), points: fit.points, train: named(fit.configId) };
    if (fit.r2 >= 0.5 && Math.abs(fit.slope) >= 1) out.push({ key: 'focusTemp', level: 'info', vars });
    else if (fit.points >= 8 && fit.r2 < 0.3) out.push({ key: 'focusNoTrend', level: 'info', vars });
  }

  if (!out.some(i => i.level === 'warn') && framed.length >= MIN_RECENT + MIN_EARLIER) {
    out.unshift({ key: 'steady', level: 'good', vars: {} });
  }
  // Problems first, then what helped, then the rest.
  const order: Record<InsightLevel, number> = { warn: 0, good: 1, info: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}
