/**
 * The focus guard's judgment, with no telescope in it: given the frames measured so far, is the focus drifting? It reasons like the
 * Session health panel (`assessHealth`), tightened for acting on it, because acting costs a night: a refocus stops the stack and starts
 * another, and about three focuses in ten fail.
 *
 * It only calls a drift when nothing else explains bigger stars:
 *  - Cloud. Stars look bigger in cloud, so a falling star count (against the frames just before, not the start of the night) is cloud.
 *  - Trails. Wind or tracking stretch stars; stretched stars are not a focus problem.
 *  - Seeing and altitude. Stars also change size as the target climbs or sinks and as the air settles. Focus moves with temperature, so
 *    a drift only counts once the telescope has cooled (or warmed) by [MIN_TEMP_CHANGE_C] since it was last focused.
 *
 * The reference size is the sharpest the stars have been (not the first frames, which are often the softest), so a slow slide from the
 * best focus is seen however the night began.
 */
import { median } from '../frameAnalysis/measure.js';

/** Frames measured before judging starts, besides the newest ones being judged. */
export const BASELINE_FRAMES = 5;
/** Fewest stars a frame needs to be read at all. */
const NO_STARS = 5;
/** The share of the frames just before that the newest must keep, or it is cloud. */
const CLOUD_STAR_SHARE = 0.6;
/** How many frames just before the newest the star count is compared with. */
const STAR_REFERENCE_FRAMES = 10;
/** Median elongation at or over this reads as trailing, not defocus. */
export const TRAIL_ELONGATION = 1.4;
/** Degrees the telescope must have cooled or warmed since its last focus before a size change counts as focus drift. */
export const MIN_TEMP_CHANGE_C = 2;

export interface GuardPoint {
  starCount: number;
  /** Star size in pixels, null when the frame has no measurable stars. */
  fwhm: number | null;
  /** How stretched the stars are (1 is round), null when not measured. */
  elongation?: number | null;
}

export type DriftVerdict =
  | { kind: 'collecting' }
  /** Stars are the same size as the sharpest they have been, or close enough. */
  | { kind: 'steady'; baseline: number; recent: number; percentSofter: number }
  /** Stars have grown past the limit while their number held, round, and the telescope has changed temperature: the focus has drifted. */
  | { kind: 'drift'; baseline: number; recent: number; percentSofter: number }
  /** Stars have thinned out: cloud, not focus. A refocus now would find nothing to focus on. */
  | { kind: 'cloud'; baseline: number; recent: number; percentSofter: number }
  /** Stars are stretched: wind or tracking, not focus. */
  | { kind: 'trails'; baseline: number; recent: number; percentSofter: number }
  /** Stars are bigger, but the telescope has not changed temperature, so it is the air or the target's height, not the focus. */
  | { kind: 'seeing'; baseline: number; recent: number; percentSofter: number };

const sizeOf = (points: GuardPoint[]): number[] => points.map(p => p.fwhm).filter((v): v is number => v !== null && Number.isFinite(v));
const round2 = (v: number): number => Math.round(v * 100) / 100;

/** The sharpest median size over any run of [window] frames. Null when no run has enough measurable frames. */
export function bestSize(frames: GuardPoint[], window: number): number | null {
  let best: number | null = null;
  for (let i = 0; i + window <= frames.length; i++) {
    const sizes = sizeOf(frames.slice(i, i + window));
    if (sizes.length < Math.min(2, window)) continue;
    const m = median(sizes);
    if (m !== null && (best === null || m < best)) best = m;
  }
  return best;
}

export interface DriftInput {
  /** Every frame measured since the guard (re)started, oldest first. */
  frames: GuardPoint[];
  /** The newest this many frames are judged together, so one bad frame cannot trigger a refocus. */
  confirmFrames: number;
  /** Stars this many percent bigger than the sharpest seen count as softer. */
  softerPercent: number;
  /** The sharpest size seen before the guard last restarted (a refocus), or null. */
  priorBest: number | null;
  /** Degrees the telescope's temperature has moved since the last focus, or null when unknown (then it does not hold a drift back). */
  tempChangeC: number | null;
}

/** Pure. */
export function assessDrift(input: DriftInput): DriftVerdict {
  const { frames, confirmFrames, softerPercent, priorBest, tempChangeC } = input;
  if (frames.length < BASELINE_FRAMES + confirmFrames) return { kind: 'collecting' };
  const recent = frames.slice(-confirmFrames);
  const earlier = frames.slice(0, -confirmFrames);
  const now = median(sizeOf(recent));
  const earlierBest = bestSize(earlier, confirmFrames);
  const reference = earlierBest === null ? priorBest : priorBest === null ? earlierBest : Math.min(earlierBest, priorBest);
  // Too few measurable frames on either side to say anything: wait for more.
  if (now === null || reference === null || sizeOf(recent).length < 2) return { kind: 'collecting' };

  const percentSofter = Math.round((now / reference - 1) * 100);
  const figures = { baseline: round2(reference), recent: round2(now), percentSofter };

  const recentStars = median(recent.map(p => p.starCount)) ?? 0;
  const before = earlier.slice(-STAR_REFERENCE_FRAMES);
  const beforeStars = median(before.map(p => p.starCount)) ?? 0;
  if (recentStars < NO_STARS || (beforeStars > 0 && recentStars <= beforeStars * CLOUD_STAR_SHARE)) return { kind: 'cloud', ...figures };

  const stretch = median(recent.map(p => p.elongation ?? null).filter((v): v is number => v !== null && Number.isFinite(v)));
  if (stretch !== null && stretch >= TRAIL_ELONGATION) return { kind: 'trails', ...figures };

  if (now < reference * (1 + softerPercent / 100)) return { kind: 'steady', ...figures };
  if (tempChangeC !== null && Math.abs(tempChangeC) < MIN_TEMP_CHANGE_C) return { kind: 'seeing', ...figures };
  return { kind: 'drift', ...figures };
}

/** Minutes to wait before retry number [attempt] (0 for the first retry): doubles each time, never over 15. */
export function retryWaitMinutes(firstWaitMin: number, attempt: number): number {
  return Math.min(15, firstWaitMin * 2 ** attempt);
}
