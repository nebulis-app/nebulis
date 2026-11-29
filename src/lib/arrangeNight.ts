/**
 * "Optimize plan": reorder and re-time the blocks already on a night so they
 * run back-to-back through the best hours, instead of wherever they were
 * dropped.
 *
 * The blocks are the user's own — same objects, same durations, same filters.
 * Only their order and start times change. Every block keeps its exact length
 * and the whole run is packed with no gaps, so the schedule is one unbroken
 * stretch from its first start to its last end.
 *
 * Placement is scored the way the rest of the planner scores a block:
 *
 *   altitude   the mean altitude across the block, dominant
 *   sky view   how much of the block is inside the observer's visible-sky map
 *   moon       the closest the Moon comes during the block, band aware
 *   weather    the mean cloud cover across the block
 *
 * A target below the site's altitude floor is pushed down in the same
 * proportion the floor is missed, so the arrangement prefers hours where the
 * object really is up rather than merely in the sky.
 *
 * The search is a greedy order (best remaining block for each free slot) plus
 * a two-swap local pass, then a slide across every start time the packed run
 * fits in, repeated until neither the order nor the start improves. With a
 * night's handful of blocks this is instant, and it avoids the combinatorial
 * order search nobody needs.
 */
import { altAz } from './altaz';
import {
  moonSeparationAt,
  moonThresholdForIllumination,
  moonVerdictFor,
  type FilterBand,
} from './moonProximity';
import { isPointVisible, type VisibleSkyMap } from './visibilityCheck';

/** A block to place, as the night already describes it. */
export interface ArrangeNightBlock {
  id: number;
  /** Decimal hours. */
  ra: number;
  /** Decimal degrees. */
  dec: number;
  /** Exact length to keep, in minutes. */
  durationMinutes: number;
  /** What it is shot through, for the Moon threshold. Null/absent = broadband. */
  filterBand?: FilterBand | null;
  /** Where it starts now (epoch ms). Only used to prefer the smallest change when two placements score the same. */
  currentStartMs: number;
}

/** The slice of an hourly forecast the arranger reads. */
export interface ArrangeNightForecastHour {
  time: string;
  cloudCover: number;
}

export interface ArrangeNightInput {
  blocks: ArrangeNightBlock[];
  lat: number;
  lon: number;
  /** First moment a block may start. */
  windowStart: Date;
  /** Hard end of the night. */
  windowEnd: Date;
  /** 0-100. Omit to score without the Moon. */
  moonIllumination?: number | null;
  /** The site's altitude floor in degrees. */
  minAlt?: number | null;
  /** The observer's visible-sky mask, when one is set. */
  visibleSkyMap?: VisibleSkyMap | null;
  /** This night's hourly forecast, when one is available. */
  forecast?: ArrangeNightForecastHour[] | null;
  /** Candidate start cadence in minutes. Defaults to 10, the timeline's snap grid. */
  stepMinutes?: number;
}

export interface ArrangedNightBlock {
  id: number;
  start: Date;
  end: Date;
}

export type ArrangeNightFailure = 'no-blocks' | 'no-window' | 'too-long';

export type ArrangeNightResult =
  | { ok: true; blocks: ArrangedNightBlock[] }
  | { ok: false; reason: ArrangeNightFailure };

const DEFAULT_STEP_MINUTES = 10;
const MIN_STEP_MINUTES = 5;
const HOUR_MS = 3_600_000;
const EPSILON = 1e-6;

/** A block's sky samples across the whole window, taken once. */
interface BlockProfile {
  band: FilterBand;
  alt: Float64Array;
  visible: Float64Array;
  moonSeparation: Float64Array;
}

function ceilToStep(ms: number, stepMs: number): number {
  return Math.ceil(ms / stepMs) * stepMs;
}

/** The hour that contains `ms`, or null when the forecast does not cover it. */
function cloudAt(hours: { start: number; cloud: number }[], ms: number): number {
  for (const hour of hours) {
    if (ms >= hour.start && ms < hour.start + HOUR_MS) return hour.cloud;
  }
  return 0;
}

/**
 * Score one block in one slot. Higher is better; the units are "degrees of
 * altitude", so every other term is a deliberate, visible trade.
 */
function scoreSlot(
  profile: BlockProfile,
  cloud: Float64Array,
  i0: number,
  i1: number,
  moonIllumination: number | null,
  minAlt: number | null,
): number {
  let altSum = 0;
  let visibleSum = 0;
  let cloudSum = 0;
  let count = 0;
  let minSeparation = Infinity;

  for (let i = i0; i <= i1; i++) {
    altSum += profile.alt[i];
    visibleSum += profile.visible[i];
    cloudSum += cloud[i];
    if (profile.moonSeparation[i] < minSeparation) minSeparation = profile.moonSeparation[i];
    count++;
  }

  const meanAlt = count > 0 ? altSum / count : 0;
  const visibleFraction = count > 0 ? visibleSum / count : 0;
  const meanCloud = count > 0 ? cloudSum / count : 0;

  let score = meanAlt;

  // The user's own floor: miss it and the block is demoted in proportion.
  if (minAlt != null) score -= Math.max(0, minAlt - meanAlt) * 1.5;
  // Trees, roof lines and the like. A fully blocked block is a last resort.
  score -= (1 - visibleFraction) * 25;
  // Cloudy hours are worth avoiding when a clearer hour can take the block.
  score -= (meanCloud / 100) * 12;

  if (moonIllumination != null) {
    const threshold = moonThresholdForIllumination(moonIllumination, profile.band);
    const verdict = moonVerdictFor(minSeparation, threshold);
    if (verdict === 'warning') score -= 45;
    else if (verdict === 'caution') score -= 12;
  }

  return score;
}

export function arrangeNight(input: ArrangeNightInput): ArrangeNightResult {
  const blocks = input.blocks.filter(b => Number.isFinite(b.durationMinutes) && b.durationMinutes > 0);
  if (blocks.length === 0) return { ok: false, reason: 'no-blocks' };

  const stepMinutes = Math.max(MIN_STEP_MINUTES, input.stepMinutes ?? DEFAULT_STEP_MINUTES);
  const stepMs = stepMinutes * 60_000;
  const earliest = ceilToStep(input.windowStart.getTime(), stepMs);
  const latest = input.windowEnd.getTime();
  if (latest <= earliest) return { ok: false, reason: 'no-window' };

  const durationMs = blocks.map(b => b.durationMinutes * 60_000);
  const totalMs = durationMs.reduce((sum, ms) => sum + ms, 0);
  if (latest - earliest < totalMs) return { ok: false, reason: 'too-long' };

  // Samples and candidate starts share one clock-aligned grid, so a start is
  // always a sample and a slot always maps to whole samples.
  const gridStart = Math.floor(input.windowStart.getTime() / stepMs) * stepMs;
  const sampleCount = Math.max(1, Math.floor((latest - gridStart) / stepMs) + 1);

  const forecastHours = (input.forecast ?? [])
    .map(h => ({ start: Date.parse(h.time), cloud: h.cloudCover }))
    .filter(h => Number.isFinite(h.start))
    .sort((a, b) => a.start - b.start);

  const cloud = new Float64Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    cloud[i] = forecastHours.length > 0 ? cloudAt(forecastHours, gridStart + i * stepMs) : 0;
  }

  const profiles: BlockProfile[] = blocks.map(block => {
    const alt = new Float64Array(sampleCount);
    const visible = new Float64Array(sampleCount);
    const moonSeparation = new Float64Array(sampleCount).fill(Infinity);
    for (let i = 0; i < sampleCount; i++) {
      const when = new Date(gridStart + i * stepMs);
      const point = altAz(block.ra, block.dec, input.lat, input.lon, when);
      alt[i] = point.alt;
      visible[i] = isPointVisible(input.visibleSkyMap, point.az, point.alt) ? 1 : 0;
      if (input.moonIllumination != null) {
        moonSeparation[i] = moonSeparationAt(block.ra, block.dec, input.lat, input.lon, when).separation;
      }
    }
    return { band: block.filterBand ?? 'broadband', alt, visible, moonSeparation };
  });

  /** Sample range covered by a slot, as inclusive indexes. */
  const rangeFor = (startMs: number, endMs: number): { i0: number; i1: number } => {
    const i0 = Math.max(0, Math.min(sampleCount - 1, Math.round((startMs - gridStart) / stepMs)));
    const i1 = Math.max(i0, Math.min(sampleCount - 1, Math.round((endMs - gridStart) / stepMs)));
    return { i0, i1 };
  };

  const scoreAt = (index: number, startMs: number): number => {
    const { i0, i1 } = rangeFor(startMs, startMs + durationMs[index]);
    return scoreSlot(profiles[index], cloud, i0, i1, input.moonIllumination ?? null, input.minAlt ?? null);
  };

  const orderScore = (order: number[], startMs: number): number => {
    let cursor = startMs;
    let total = 0;
    for (const index of order) {
      total += scoreAt(index, cursor);
      cursor += durationMs[index];
    }
    return total;
  };

  /** Walk the packed run, giving each slot the best remaining block. */
  const greedyOrder = (startMs: number): number[] => {
    const remaining = blocks.map((_, i) => i);
    const order: number[] = [];
    let cursor = startMs;
    while (remaining.length > 0) {
      let best = remaining[0];
      let bestScore = scoreAt(best, cursor);
      for (const index of remaining) {
        if (index === best) continue;
        const score = scoreAt(index, cursor);
        if (
          score > bestScore + EPSILON ||
          (Math.abs(score - bestScore) <= EPSILON &&
            blocks[index].currentStartMs < blocks[best].currentStartMs)
        ) {
          best = index;
          bestScore = score;
        }
      }
      order.push(best);
      remaining.splice(remaining.indexOf(best), 1);
      cursor += durationMs[best];
    }
    return order;
  };

  /** Two-swap local search: accept the best improving pair until none helps. */
  const improveOrder = (order: number[], startMs: number): { order: number[]; score: number } => {
    let bestOrder = order.slice();
    let bestScore = orderScore(bestOrder, startMs);
    const maxPasses = Math.min(24, order.length * 2);
    for (let pass = 0; pass < maxPasses; pass++) {
      let nextOrder: number[] | null = null;
      let nextScore = bestScore;
      for (let i = 0; i < bestOrder.length - 1; i++) {
        for (let j = i + 1; j < bestOrder.length; j++) {
          const candidate = bestOrder.slice();
          [candidate[i], candidate[j]] = [candidate[j], candidate[i]];
          const score = orderScore(candidate, startMs);
          if (score > nextScore + EPSILON) {
            nextScore = score;
            nextOrder = candidate;
          }
        }
      }
      if (!nextOrder) break;
      bestOrder = nextOrder;
      bestScore = nextScore;
    }
    return { order: bestOrder, score: bestScore };
  };

  const starts: number[] = [];
  for (let start = earliest; start + totalMs <= latest; start += stepMs) starts.push(start);

  let bestStart = starts[0];
  let bestOrder = improveOrder(greedyOrder(bestStart), bestStart);
  let bestScore = bestOrder.score;

  // Slide the packed run, re-optimize its order where it now sits, repeat.
  for (let iteration = 0; iteration < 3; iteration++) {
    let slideStart = bestStart;
    let slideScore = orderScore(bestOrder.order, bestStart);
    for (const start of starts) {
      const score = orderScore(bestOrder.order, start);
      if (score > slideScore + EPSILON) {
        slideScore = score;
        slideStart = start;
      }
    }

    const atNewStart = improveOrder(greedyOrder(slideStart), slideStart);
    const refined = improveOrder(bestOrder.order, slideStart);
    const candidate = atNewStart.score >= refined.score ? atNewStart : refined;

    if (candidate.score > bestScore + EPSILON) {
      bestStart = slideStart;
      bestOrder = candidate;
      bestScore = candidate.score;
    } else {
      break;
    }
  }

  const out: ArrangedNightBlock[] = [];
  let cursor = bestStart;
  for (const index of bestOrder.order) {
    const start = new Date(cursor);
    const end = new Date(cursor + durationMs[index]);
    out.push({ id: blocks[index].id, start, end });
    cursor += durationMs[index];
  }
  return { ok: true, blocks: out };
}
