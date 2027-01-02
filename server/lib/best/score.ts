/**
 * One object's score for one night: how close to a finished picture it would come, how good the night is for it, how it
 * fits the telescope, and how rewarding it is. Each is 0 to 1; the score is 100 times their weighted product.
 */
import type { DsoEntry } from '../dsoCatalog.js';
import type { FovDeg } from '../explore/fit.js';
import { altAz } from '../astroCalc.js';
import { CAN_WAIT, LEAN_BOOST, MOONLESS_BOOST, NOW, PLAN, STEP_MINUTES, WEIGHTS } from './constants.js';
import { bestTwoHourRate, clamp, skyClassOf, STEP_MS, usableClockHours, type GoodRates, type NightGrid } from './goodHours.js';
import type { Needed } from './neededHours.js';
import { reasonsFor } from './reasons.js';
import type { BestSettings, HaveHours, ScoredTarget } from './types.js';
import { isNeverOffered, worthPart, type WorthTier } from './worth.js';

/** A goal the person set, in hours on the clock. */
export interface GoalHours { hours: number; doneHours: number }

export interface ScoreInput {
  entry: DsoEntry;
  sky: GoodRates;
  grid: NightGrid;
  needed: Needed;
  have: HaveHours;
  fit: number;
  fov: FovDeg | null;
  narrowband: boolean;
  tier: WorthTier;
  /** Good hours on the object's best night of the year here, or null until that is worked out. */
  yearBest: number | null;
  moonless: boolean;
  settings: BestSettings;
  imaged: boolean;
  goal: GoalHours | null;
  now?: Date;
  telescopeId: string | null;
}

export const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Null for an object that is never offered, or not at all tonight. */
export function scoreTarget(i: ScoreInput): ScoredTarget | null {
  const { sky, grid, settings } = i;
  // Always the whole night: what an object is worth tonight does not fall because it is late.
  // A goal is the person asking for the object, whatever it is.
  if (sky.goodHours <= 0 || (!i.goal && isNeverOffered(i.entry))) return null;

  const counted = i.goal ? i.goal.doneHours : i.have.measured + (settings.countStacked ? i.have.estimated : 0);
  const needed = Math.max(0.01, i.goal ? i.goal.hours : i.needed.hours);
  const finished = counted >= needed;
  const leftHours = Math.max(0, needed - counted);

  // A goal is in clock hours, so tonight adds clock hours to it. Good hours are never added to clock hours.
  const adds = i.goal ? usableClockHours(sky.rates) : sky.goodHours;
  const cls = skyClassOf(i.entry.type);
  const ofYear = i.yearBest === null ? 1 : clamp(sky.goodHours / Math.max(i.yearBest, 0.01), 0, 1);
  const parts = {
    comesOut: clamp((counted + adds) / needed, 0, 1),
    tonight: ofYear * CAN_WAIT[cls],
    fit: i.fit,
    worth: worthPart(i.tier, settings.objects),
  };

  let raw = 100 * parts.comesOut ** WEIGHTS.comesOut * parts.tonight ** WEIGHTS.tonight * parts.fit ** WEIGHTS.fit * parts.worth ** WEIGHTS.worth;
  const started = i.imaged || i.have.measured + i.have.estimated > 0 || (i.goal?.doneHours ?? 0) > 0;
  if (settings.lean === 'new' ? !started : settings.lean === 'started' && !finished && (started || i.goal !== null)) raw *= LEAN_BOOST;
  if (settings.moonless === 'galaxies' && cls === 'dust' && i.moonless) raw *= MOONLESS_BOOST;

  const floor = PLAN.rateFloor * bestTwoHourRate(sky.rates);
  const first = sky.rates.findIndex(r => r >= floor && r > 0);
  const last = sky.rates.reduce((at, r, k) => (r >= floor && r > 0 ? k : at), -1);

  const base = {
    raw,
    score: Math.round(clamp(raw, 0, 100)),
    ...nowPart(i, raw),
    leftHours: round2(leftHours),
    leftBasis: i.goal ? 'clock' as const : 'good' as const,
    parts,
    goodHours: round2(sky.goodHours),
    neededHours: round2(needed),
    haveHours: { measured: round2(i.have.measured), estimated: round2(i.have.estimated) },
    finished,
    from: first < 0 ? null : new Date(grid.samples[first]!.t).toISOString(),
    to: last < 0 ? null : new Date(grid.samples[last]!.t + STEP_MS).toISOString(),
    telescopeId: i.telescopeId,
    brightnessKnown: i.needed.brightnessKnown,
  };
  return { ...base, reasons: reasonsFor(base, i) };
}

/**
 * Best now: the score, times how good the next two hours are against the object's own best two. Averages, so the last
 * two hours before dawn are judged like any others. Null outside the dark, while the object cannot be shot, and when it
 * has too little time left to be worth starting.
 */
function nowPart(i: ScoreInput, raw: number): { nowScore: number | null; wellPlacedNow: boolean } {
  const none = { nowScore: null, wellPlacedNow: false };
  const { samples } = i.grid;
  if (!i.now || samples.length === 0) return none;
  const nowMs = i.now.getTime();
  const at = samples.findIndex(s => nowMs >= s.t && nowMs < s.t + STEP_MS);
  if (at < 0 || !(i.sky.rates[at]! > 0)) return none;

  const best = bestTwoHourRate(i.sky.rates);
  const steps = NOW.minLeftMinutes / STEP_MINUTES;
  const left = i.sky.rates.subarray(at);
  if (left.filter(r => r >= PLAN.rateFloor * best).length < steps) return none;

  const next = left.subarray(0, NOW.spanMinutes / STEP_MINUTES);
  const share = clamp(next.reduce((a, r) => a + r, 0) / next.length / best, 0, 1);
  const { alt } = altAz(i.entry.ra, i.entry.dec, i.grid.lat, i.grid.lon, i.now);
  return {
    nowScore: Math.min(100, Math.round(raw * share * 10) / 10),
    wellPlacedNow: share >= NOW.wellPlacedShare && alt >= NOW.wellPlacedAlt,
  };
}
