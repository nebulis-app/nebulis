/**
 * Plan My Night: the whole night is planned at once, so an object gets the time its picture needs and not an equal
 * slice. A quarter of an hour is worth the object's score, squared, times how close the object is to its own best then.
 * Reaching the hours it still needs earns a quarter more, and each change costs a quarter of an hour, so short hops
 * lose. It keeps the best few partial plans at each step (a beam search).
 */
import { altAz } from '../astroCalc.js';
import { PLAN, STEP_MINUTES } from './constants.js';
import { bestTwoHourRate, STEP_HOURS, type NightGrid } from './goodHours.js';
import type { BestSettings } from './types.js';

export interface PlanTarget {
  id: string;
  ra: number;
  dec: number;
  /** What each step of the window is worth to it. */
  rates: Float64Array;
  raw: number;
  neededHours: number;
  leftHours: number;
  /** `clock` for a goal the person set: its hours are hours on the clock. */
  leftBasis: 'good' | 'clock';
  finished: boolean;
}

export interface PlanInput {
  grid: NightGrid;
  targets: readonly PlanTarget[];
  settings: Pick<BestSettings, 'nightStyle' | 'avoidMeridian'>;
  /** Steps too cloudy to shoot in. */
  cloudy?: readonly boolean[];
  /** The longest a block may be. Absent: as long as the object needs. */
  maxBlockMinutes?: number;
  maxObjects?: number;
  /** Whether the whole night gives any object a good hour, when the grid covers only part of it. */
  nightOffers?: boolean;
}

/** Steps `from` up to, not including, `to`. */
export interface PlannedBlock { id: string; from: number; to: number; goodHours: number }

export interface BestPlan {
  blocks: PlannedBlock[];
  /** Left out because they have the hours they need. */
  stepsAside: string[];
  /** Nothing gets a good hour tonight. */
  notWorthIt: boolean;
}

interface Candidate {
  target: PlanTarget;
  best: number;
  /** Hours after which its picture is there. */
  left: number;
  worth: number;
  /** The step in which it crosses the meridian, or -1. */
  peak: number;
}
interface Block { o: number; from: number; to: number; good: number }
interface Partial { value: number; blocks: Block[] }

function meridianStep(grid: NightGrid, target: PlanTarget): number {
  let peak = -1;
  let top = -Infinity;
  grid.samples.forEach((s, k) => {
    const { alt } = altAz(target.ra, target.dec, grid.lat, grid.lon, new Date(s.t));
    if (alt > top) { top = alt; peak = k; }
  });
  return peak === 0 || peak === grid.samples.length - 1 ? -1 : peak;
}

export function planNight(p: PlanInput): BestPlan {
  const steps = p.grid.samples.length;
  const lighter = p.settings.nightStyle === 'lighter';
  const longest = Math.min(p.maxBlockMinutes ?? Infinity, lighter ? PLAN.lighterMaxMinutes : Infinity);
  const maxSteps = Math.max(1, Math.min(steps, Math.floor(longest / STEP_MINUTES)));
  const minSteps = Math.min(PLAN.minBlockMinutes / STEP_MINUTES, maxSteps);

  const stepsAside = p.targets.filter(t => t.finished).map(t => t.id);
  const open = p.targets.filter(t => !t.finished && t.raw > 0);
  const clearHours = (t: PlanTarget) => t.rates.reduce((sum, r, k) => sum + (p.cloudy?.[k] ? 0 : r), 0) * STEP_HOURS;
  if (!(p.nightOffers ?? open.some(t => clearHours(t) >= PLAN.minGoodHours))) return { blocks: [], stepsAside, notWorthIt: true };

  const candidates = open.map((target): Candidate => {
    const best = bestTwoHourRate(target.rates, p.cloudy);
    const left = Math.max(0.01, target.leftHours);
    return {
      target, best,
      left: lighter ? Math.min(left, target.neededHours * PLAN.lighterMaxFraction) : left,
      worth: (target.raw / 100) ** PLAN.scorePower * Math.min(1, best / PLAN.fullCreditRate),
      peak: p.settings.avoidMeridian ? meridianStep(p.grid, target) : -1,
    };
  }).filter(c => c.best > 0);
  /** Clear, near enough to its best, and not across the meridian in a block that started before it. */
  const usable = (c: Candidate, k: number, from: number): boolean =>
    k < steps && !p.cloudy?.[k] && c.target.rates[k]! >= PLAN.rateFloor * c.best && !(c.peak > from && k >= c.peak);

  const plansAt: Partial[][] = Array.from({ length: steps + 1 }, () => []);
  const keep = (k: number, plan: Partial): void => {
    const list = plansAt[k]!;
    if (list.length >= PLAN.beam && plan.value <= list[list.length - 1]!.value) return;
    let at = list.length;
    while (at > 0 && list[at - 1]!.value < plan.value) at--;
    list.splice(at, 0, plan);
    if (list.length > PLAN.beam) list.pop();
  };
  keep(0, { value: 0, blocks: [] });
  for (let from = 0; from < steps; from++) {
    const here = plansAt[from]!;
    for (const plan of here) keep(from + 1, plan);
    candidates.forEach((c, o) => {
      const plans = here.filter(plan => plan.blocks.length < (p.maxObjects ?? Infinity) && !plan.blocks.some(b => b.o === o));
      if (plans.length === 0) return;
      let good = 0;
      let value = 0;
      for (let k = from; k - from < maxSteps && usable(c, k, from); k++) {
        good += c.target.rates[k]! * STEP_HOURS;
        value += c.worth * Math.min(1, c.target.rates[k]! / c.best) * STEP_HOURS;
        const length = k + 1 - from;
        if (length < minSteps) continue;
        const done = (c.target.leftBasis === 'clock' ? length * STEP_HOURS : good) >= c.left - 1e-9;
        const total = value * (done ? 1 + PLAN.finishBonus : 1) - PLAN.changeCostHours * c.worth;
        for (const plan of plans) keep(k + 1, { value: plan.value + total, blocks: [...plan.blocks, { o, from, to: k + 1, good }] });
        if (done) break;
      }
    });
  }

  const blocks = plansAt[steps]![0]?.blocks ?? [];
  // A gap too short for another object goes to the one before it, while that one is still well placed.
  if (!lighter) {
    blocks.forEach((b, i) => {
      const next = blocks[i + 1]?.from ?? steps;
      if (next - b.to >= minSteps) return;
      const c = candidates[b.o]!;
      while (b.to < next && b.to - b.from < maxSteps && usable(c, b.to, b.from)) b.good += c.target.rates[b.to++]! * STEP_HOURS;
    });
  }
  return {
    blocks: blocks.map(b => ({ id: candidates[b.o]!.target.id, from: b.from, to: b.to, goodHours: b.good })),
    stepsAside,
    notWorthIt: blocks.length === 0,
  };
}
