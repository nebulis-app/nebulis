/**
 * "Best right now" for the control page: the Planner's own "Best tonight" order, narrowed to what is high enough to shoot this minute.
 * The rule is rule 5 of the planner ranking notes; `server/lib/bestNowScore.ts` is the reference copy and
 * `tests/backend/bestNowScore.test.ts` pins this one to it. Keep the numbers equal.
 */
import type { PlannerTarget } from './api/planner';

/** Lowest altitude offered when the site gives none, degrees. A site's own minimum altitude replaces it. */
export const BEST_NOW_MIN_ALT = 30;
/** An object must stay above the minimum altitude this many minutes more, so a run is not cut off by the horizon. */
export const BEST_NOW_MIN_LEFT_MIN = 45;
/** This long above the minimum altitude is a full session: more time left earns nothing more. */
export const BEST_NOW_FULL_TIME_MIN = 180;
export const BEST_NOW_RANK_WEIGHT = 0.6;
export const BEST_NOW_ALTITUDE_WEIGHT = 0.3;
export const BEST_NOW_TIME_WEIGHT = 0.1;
/** Fit to the telescope's field: see `sizeFit` and the reference copy for what each number means. */
export const BEST_NOW_FIT_FLOOR = 0.4;
export const BEST_NOW_DEFAULT_FOV_ARCMIN = 76.8;
export const BEST_NOW_FIT_MIN_RATIO = 0.03;
export const BEST_NOW_FIT_FULL_RATIO = 0.12;
export const BEST_NOW_FIT_MOSAIC_RATIO = 3;
export const BEST_NOW_FIT_UNKNOWN = 0.7;

export type BestNowPhase = 'rising' | 'setting' | 'peaking' | 'upAtDawn' | 'climbingAtDawn';

export interface BestNowRow {
  target: PlannerTarget;
  /**
   * Still climbing toward its highest point tonight, past it, or within 20 minutes of it. The two `...AtDawn` values are for an object
   * the dark ends on: still up, or still climbing, so it has no set time or peak to name.
   */
  phase: BestNowPhase;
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

/**
 * The catalog can keep an object under two records with one name, which would list it twice.
 * Two galaxies that share a group's name, such as the Leo Triplet, are too far apart for their size to count as one.
 */
export function sameObject(a: PlannerTarget, b: PlannerTarget): boolean {
  const nameOf = (t: PlannerTarget) => (t.commonNames[0] ?? t.name).trim().toLowerCase();
  if (nameOf(a) === '' || nameOf(a) !== nameOf(b)) return false;
  const dRa = (a.ra - b.ra) * 15 * Math.cos((((a.dec + b.dec) / 2) * Math.PI) / 180);
  return Math.hypot(dRa, a.dec - b.dec) * 60 < Math.max(a.majorAxisArcmin ?? 0, b.majorAxisArcmin ?? 0) / 2;
}

export function bestNowScore(t: PlannerTarget, nowMs: number, darkEnd?: string | null, fovLongArcmin: number = BEST_NOW_DEFAULT_FOV_ARCMIN): number {
  const rank = t.tonightRank ?? t.bestTonightScore ?? 0;
  const altitude = Math.max(0, Math.min(90, t.altNow)) / 90;
  const left = minutesLeftUp(t.setsAt, nowMs, darkEnd);
  const timeLeft = Math.max(0, Math.min(1, (left - BEST_NOW_MIN_LEFT_MIN) / (BEST_NOW_FULL_TIME_MIN - BEST_NOW_MIN_LEFT_MIN)));
  const fit = BEST_NOW_FIT_FLOOR + (1 - BEST_NOW_FIT_FLOOR) * sizeFit(t.majorAxisArcmin, fovLongArcmin);
  return (BEST_NOW_RANK_WEIGHT * rank + BEST_NOW_ALTITUDE_WEIGHT * altitude + BEST_NOW_TIME_WEIGHT * timeLeft) * fit;
}

const PEAK_WINDOW_MS = 20 * 60_000;

/** The planner samples altitude this often, so a highest point this close to the end of the dark is where it stopped looking. */
const PLANNER_STEP_MS = 5 * 60_000;

function phaseOf(target: PlannerTarget, nowMs: number, darkEnd?: string | null): BestNowPhase {
  const peak = target.maxAltTime ? Date.parse(target.maxAltTime) : NaN;
  if (!Number.isFinite(peak)) return 'peaking';
  if (darkEnd && Date.parse(darkEnd) - peak <= PLANNER_STEP_MS) return 'climbingAtDawn';
  if (Math.abs(peak - nowMs) <= PEAK_WINDOW_MS) return 'peaking';
  if (peak > nowMs) return 'rising';
  return darkEnd && target.setsAt === darkEnd ? 'upAtDawn' : 'setting';
}

export type BestNowKind = 'galaxy' | 'nebula' | 'cluster';

/** The broad kind of an object, from its catalog type text. Null for the rest (stars, asterisms, and so on). */
export function bestNowKind(type: string | null | undefined): BestNowKind | null {
  const t = (type ?? '').toLowerCase();
  if (t.includes('galax')) return 'galaxy';
  if (t.includes('cluster')) return 'cluster';
  if (t.includes('nebula') || t.includes('supernova') || t.includes('hii') || t.includes('remnant')) return 'nebula';
  return null;
}

/** Where `nowMs` falls against the night the planner looked at. */
export type BestNowSky = 'dark' | 'beforeDark' | 'afterDark';

/**
 * The stretch targets can be shot in: the site's dark window, or sunset to sunrise on a night that has none (high latitudes
 * in summer), so the list still works there at night.
 */
export function bestNowWindow(
  planner: { nightStart?: string | null; nightEnd?: string | null; timelineStart?: string | null; timelineEnd?: string | null } | undefined,
): { darkStart: string | null; darkEnd: string | null } {
  return {
    darkStart: planner?.nightStart ?? planner?.timelineStart ?? null,
    darkEnd: planner?.nightEnd ?? planner?.timelineEnd ?? null,
  };
}

/** A window that is not known does not hold anything back. */
export function bestNowSky(nowMs: number, darkStart?: string | null, darkEnd?: string | null): BestNowSky {
  if (darkStart && nowMs < Date.parse(darkStart)) return 'beforeDark';
  if (darkEnd && nowMs >= Date.parse(darkEnd)) return 'afterDark';
  return 'dark';
}

export interface BestNowOptions {
  limit?: number;
  minAlt?: number;
  /** Start of that window (its `nightStart`, or `timelineStart`). Nothing is offered before it, however high it stands. */
  darkStart?: string | null;
  /**
   * End of the window the planner looked at (its `nightEnd`, or `timelineEnd` on a night with no dark). A `setsAt` equal to it is
   * the window closing, not the object setting.
   */
  darkEnd?: string | null;
  /** Only these kinds. Empty or absent means every kind. */
  kinds?: readonly BestNowKind[];
  /** Leave out what is already imaged. */
  hideImaged?: boolean;
  /** Long side of the telescope's field, arcminutes. Absent means a Seestar S50's. */
  fovLongArcmin?: number;
  /** True when the object has an integration goal with time still to shoot. */
  hasGoalTimeLeft?: (target: PlannerTarget) => boolean;
}

/**
 * The best objects to shoot now. `nowMs` is the time of the reading the altitudes came from.
 * Nothing is offered outside the dark window.
 * Only what is above `minAlt` and stays there for BEST_NOW_MIN_LEFT_MIN more minutes is offered. Whatever is on the wishlist or has goal
 * time left comes first; inside each group the order is `bestNowScore`. Of two records for one object the better ranked stays.
 */
export function selectBestNow(targets: readonly PlannerTarget[], nowMs: number, options: BestNowOptions = {}): BestNowRow[] {
  const { limit = 8, minAlt = BEST_NOW_MIN_ALT, kinds = [], hideImaged = false, hasGoalTimeLeft, darkStart, darkEnd, fovLongArcmin = BEST_NOW_DEFAULT_FOV_ARCMIN } = options;
  if (bestNowSky(nowMs, darkStart, darkEnd) !== 'dark') return [];
  // With the server's ranking, its order and its own idea of what can be shot now; wishlist and goals do not jump it.
  if (targets.some(t => t.best)) {
    return targets
      .filter(t => t.best?.nowRank != null && t.altNow >= minAlt)
      .filter(t => kinds.length === 0 || kinds.includes(bestNowKind(t.type) as BestNowKind))
      .filter(t => !hideImaged || !t.isAlreadyImaged)
      .sort((a, b) => a.best!.nowRank! - b.best!.nowRank!)
      .filter((target, i, sorted) => !sorted.slice(0, i).some(better => sameObject(better, target)))
      .slice(0, limit)
      .map(target => ({ target, phase: phaseOf(target, nowMs, darkEnd) }));
  }
  return targets
    .filter(t => t.altNow >= minAlt && minutesLeftUp(t.setsAt, nowMs, darkEnd) >= BEST_NOW_MIN_LEFT_MIN)
    .filter(t => kinds.length === 0 || kinds.includes(bestNowKind(t.type) as BestNowKind))
    .filter(t => !hideImaged || !(t.isAlreadyImaged || targets.some(other => other.isAlreadyImaged && sameObject(other, t))))
    .map(target => ({ target, wanted: target.isInWishlist || (hasGoalTimeLeft?.(target) ?? false), score: bestNowScore(target, nowMs, darkEnd, fovLongArcmin) }))
    .sort((a, b) => Number(b.wanted) - Number(a.wanted) || b.score - a.score || b.target.altNow - a.target.altNow)
    .filter(({ target }, i, sorted) => !sorted.slice(0, i).some(better => sameObject(better.target, target)))
    .slice(0, limit)
    .map(({ target }) => ({ target, phase: phaseOf(target, nowMs, darkEnd) }));
}

/** Wishlist objects and ones with goal time left that are well placed now: shown apart, since they no longer lead the list. */
export function selectWantedNow(targets: readonly PlannerTarget[], nowMs: number, options: BestNowOptions = {}): BestNowRow[] {
  const wanted = targets.filter(t => t.best?.wellPlacedNow && (t.isInWishlist || (options.hasGoalTimeLeft?.(t) ?? false)));
  return wanted.length === 0 ? [] : selectBestNow(wanted, nowMs, { ...options, limit: 3 });
}
