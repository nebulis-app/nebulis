/**
 * Judges each frame before it is averaged in, ported from `FrameQuality.swift`.
 *
 * A frame taken through thin cloud or under a rising Moon is dimmer in its stars and brighter and noisier in its sky. It is
 * leveled by what the sky did (an offset) and what the stars did (a gain), left out when either went too far, and weighted by
 * how much it can add. Unlike the Swift code, the limits compare a frame with the ordinary frame of its own night, exposure and
 * calibration. Next to a 30 s reference every 10 s frame has a third of the light, and that is not cloud; a night with a brighter
 * sky, or frames without a dark beside frames with one, are no worse for it. What such a set can add is the weight's business.
 */
import type { FrameHint } from './engine.js';
import type { ChannelLevels, ChannelMap } from './levels.js';

export interface Candidate {
  exposureSec: number | null;
  night: string | null;
  /** Which masters it was calibrated with: a dark takes the camera's own level out of the sky. */
  calibration: number;
  /** Stars found by the stacker. */
  stars: number;
  levels: ChannelLevels;
  hint: FrameHint | null;
}

export interface Judged {
  leftOut: 'dim' | 'brightSky' | 'fewStars' | null;
  /** Brings the frame to the reference's sky level and star brightness. */
  map: ChannelMap;
  weight: number;
}

const MIN_STAR_SHARE = 0.6;
const MIN_STARLIGHT = 0.6;
/** In noise widths. */
const MAX_SKY_RISE = 3;
const MIN_GAIN = 0.7, MAX_GAIN = 1.6;
const MIN_WEIGHT = 0.05, MAX_WEIGHT = 1.5;
const REFERENCE_STAR_SHARE = 0.8;

const likeOf = (f: Candidate): string => JSON.stringify([f.night, f.exposureSec, f.calibration]);
const clamp = (v: number, low: number, high: number): number => Math.min(high, Math.max(low, v));
const median = (values: number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1];

/** Index of the frame the others are lined up with: the sharpest, roundest one with a fair number of stars. */
export function chooseReference(c: Candidate[]): number {
  const counts = new Map<number | null, number>();
  for (const f of c) counts.set(f.exposureSec, (counts.get(f.exposureSec) ?? 0) + 1);
  const common = [...counts].reduce((best, e) => (e[1] > best[1] ? e : best))[0];
  const like = c.map((_, i) => i).filter(i => c[i].exposureSec === common);
  const enough = REFERENCE_STAR_SHARE * median(like.map(i => c[i].stars));
  const blur = (i: number): number => {
    const h = c[i].hint;
    return h?.fwhm ? h.fwhm * (h.elongation ?? 1) : Infinity;
  };
  return like.filter(i => c[i].stars >= enough)
    .reduce((best, i) => (blur(i) < blur(best) || (blur(i) === blur(best) && c[i].stars > c[best].stars) ? i : best));
}

/**
 * `fluxRatio` is the reference's star brightness over the frame's. With `weighting` off every frame counts the same; it is
 * still leveled and still judged.
 */
export function judgeFrames(c: (Candidate & { fluxRatio: number })[], reference: number, weighting: boolean): Judged[] {
  const ref = c[reference].levels;
  // Too few matched stars make the ratio a guess, which the aligner reports as 1.
  const ratioOf = (f: { fluxRatio: number }): number => (Number.isFinite(f.fluxRatio) && f.fluxRatio > 0 ? f.fluxRatio : 1);

  const groups = new Map<string, (Candidate & { fluxRatio: number })[]>();
  for (const f of c) groups.set(likeOf(f), [...(groups.get(likeOf(f)) ?? []), f]);
  const ordinary = new Map([...groups].map(([key, list]) => [key, {
    stars: median(list.map(f => f.stars)),
    ratio: median(list.map(ratioOf)),
    sky: ref.median.map((_, ch) => median(list.map(f => f.levels.median[ch]))),
    noise: ref.median.map((_, ch) => median(list.map(f => f.levels.spread[ch]))),
  }] as const));

  return c.map((f, index) => {
    const like = ordinary.get(likeOf(f));
    if (!like) throw new Error('every frame belongs to a group');
    const ratio = ratioOf(f);
    const gain = index === reference ? 1 : like.ratio * clamp(ratio / like.ratio, MIN_GAIN, MAX_GAIN);
    const map = ref.median.map((sky, ch) => ({ gain, offset: index === reference ? 0 : sky - f.levels.median[ch] * gain }));
    const rise = Math.max(...like.sky.map((sky, ch) => (f.levels.median[ch] - sky) / Math.max(1e-3, like.noise[ch])));
    const noise = ref.spread.reduce((sum, s, ch) => sum + (f.levels.spread[ch] * gain) / Math.max(1e-3, s), 0) / ref.spread.length;

    let leftOut: Judged['leftOut'] = null;
    if (index !== reference) {
      if (like.ratio / ratio < MIN_STARLIGHT) leftOut = 'dim';
      else if (rise > MAX_SKY_RISE) leftOut = 'brightSky';
      else if (f.stars < MIN_STAR_SHARE * like.stars) leftOut = 'fewStars';
    }
    return { leftOut, map, weight: weighting ? clamp(1 / Math.max(1e-6, noise * noise), MIN_WEIGHT, MAX_WEIGHT) : 1 };
  });
}
