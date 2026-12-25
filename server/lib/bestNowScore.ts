/**
 * "Best right now": which of the objects in the Planner's tonight list to offer for the next run, and in what order.
 * This is the reference copy of the rule; the browser's copy is `src/lib/bestNow.ts` and the Swift and Kotlin copies follow
 * Rule 5 of the planner ranking notes. `tests/backend/bestNowScore.test.ts` pins the browser copy to this one.
 *
 * 1. Eligible: above the site's minimum altitude now, and staying above it for at least MIN_LEFT_MIN more minutes, so a run is not
 *    cut off by the horizon.
 * 2. Wanted first: on the wishlist, or goal time left. They are offered before everything else, each group in its own order.
 * 3. Within a group: 0.6 of the Planner's own rank (Moon included, `tonightRank`, else `bestTonightScore`) + 0.3 altitude now
 *    + 0.1 time left: 0 at the shortest eligible time left, 1 from FULL_TIME_MIN minutes on (or when the object never sets). An object
 *    high in the sky with hours left comes before an equal one that is low and falling, whose run would soon be cut off.
 *
 * 4. Fit: the whole score is then multiplied by `FIT_FLOOR + (1 - FIT_FLOOR) * sizeFit`, so an object far too small for the telescope's
 *    field (a 1 arcminute galaxy) sinks below one that fills a good part of it. `sizeFit` is in the function below. Size also counts
 *    in the Planner's rank; this is the telescope's own field, which the rank does not know.
 */
export const BEST_NOW_MIN_LEFT_MIN = 45;
/** This long above the minimum altitude is a full session: more time left earns nothing more. */
export const BEST_NOW_FULL_TIME_MIN = 180;
export const BEST_NOW_RANK_WEIGHT = 0.6;
export const BEST_NOW_ALTITUDE_WEIGHT = 0.3;
export const BEST_NOW_TIME_WEIGHT = 0.1;
/** Share of the score an object keeps when it is far too small or far too large for the field. */
export const BEST_NOW_FIT_FLOOR = 0.4;
/** The long side of the default telescope's field (a Seestar S50, 1.28 degrees), in arcminutes. */
export const BEST_NOW_DEFAULT_FOV_ARCMIN = 76.8;
/** Object length as a share of the field's long side: no credit up to the first, full credit from the second. */
export const BEST_NOW_FIT_MIN_RATIO = 0.03;
export const BEST_NOW_FIT_FULL_RATIO = 0.12;
/** Past one field long the object needs a mosaic; the fit falls to nothing at this many fields. */
export const BEST_NOW_FIT_MOSAIC_RATIO = 3;
/** Fit for an object with no size on record. */
export const BEST_NOW_FIT_UNKNOWN = 0.7;

export interface BestNowInput {
  altNow: number;
  /** ISO instant the object drops below the site's minimum altitude; null when it never does tonight. */
  setsAt: string | null;
  tonightRank?: number;
  /** Catalog length in arcminutes; null or absent when none is on record. */
  majorAxisArcmin?: number | null;
  bestTonightScore?: number;
  isInWishlist: boolean;
}

/**
 * Minutes the object stays above the minimum altitude; Infinity when it never sets (or the set time is not ahead).
 * The Planner clips `setsAt` to the end of the dark window, so a `setsAt` equal to `darkEnd` is the window closing, not the object
 * setting: it counts as not setting. Otherwise every object would drop out of the list in the last 45 minutes of the dark.
 */
export function minutesLeftUp(setsAt: string | null, nowMs: number, darkEnd?: string | null): number {
  if (setsAt && darkEnd && setsAt === darkEnd) return Infinity;
  const set = setsAt ? Date.parse(setsAt) : NaN;
  return Number.isFinite(set) && set > nowMs ? (set - nowMs) / 60_000 : Infinity;
}

export function isBestNowEligible(t: Pick<BestNowInput, 'altNow' | 'setsAt'>, nowMs: number, minAlt: number, darkEnd?: string | null): boolean {
  return t.altNow >= minAlt && minutesLeftUp(t.setsAt, nowMs, darkEnd) >= BEST_NOW_MIN_LEFT_MIN;
}

/** 0 to 1: how well the object's length suits a field `fovLongArcmin` long. Too small or too large (a mosaic) both lose. */
export function sizeFit(majorAxisArcmin: number | null | undefined, fovLongArcmin: number = BEST_NOW_DEFAULT_FOV_ARCMIN): number {
  if (majorAxisArcmin == null || !(majorAxisArcmin > 0) || !(fovLongArcmin > 0)) return BEST_NOW_FIT_UNKNOWN;
  const ratio = majorAxisArcmin / fovLongArcmin;
  if (ratio < BEST_NOW_FIT_FULL_RATIO) {
    return Math.max(0, Math.min(1, (ratio - BEST_NOW_FIT_MIN_RATIO) / (BEST_NOW_FIT_FULL_RATIO - BEST_NOW_FIT_MIN_RATIO)));
  }
  if (ratio <= 1) return 1;
  return Math.max(0, 1 - (ratio - 1) / (BEST_NOW_FIT_MOSAIC_RATIO - 1));
}

export function bestNowScore(t: BestNowInput, nowMs: number, darkEnd?: string | null, fovLongArcmin: number = BEST_NOW_DEFAULT_FOV_ARCMIN): number {
  const rank = t.tonightRank ?? t.bestTonightScore ?? 0;
  const altitude = Math.max(0, Math.min(90, t.altNow)) / 90;
  const left = minutesLeftUp(t.setsAt, nowMs, darkEnd);
  const timeLeft = Math.max(0, Math.min(1, (left - BEST_NOW_MIN_LEFT_MIN) / (BEST_NOW_FULL_TIME_MIN - BEST_NOW_MIN_LEFT_MIN)));
  const fit = BEST_NOW_FIT_FLOOR + (1 - BEST_NOW_FIT_FLOOR) * sizeFit(t.majorAxisArcmin, fovLongArcmin);
  return (BEST_NOW_RANK_WEIGHT * rank + BEST_NOW_ALTITUDE_WEIGHT * altitude + BEST_NOW_TIME_WEIGHT * timeLeft) * fit;
}

/** Sort key pair: wanted objects first, then the score. `wanted` is the wishlist or goal time left. */
export function compareBestNow(a: { score: number; wanted: boolean }, b: { score: number; wanted: boolean }): number {
  return Number(b.wanted) - Number(a.wanted) || b.score - a.score;
}
