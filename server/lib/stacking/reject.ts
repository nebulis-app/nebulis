import { medianOf, selectNth } from './numeric.js';

export interface RejectRule { kind: 'none' | 'sigma'; low: number; high: number; iterations: number }

/**
 * The most samples the first pass looks at. Above this it takes an evenly spaced subset: the first pass only has to find a
 * center and spread that a satellite trail cannot move, and the later passes refine both on every sample kept. With 249
 * frames this makes rejection about four times as fast.
 */
const FIRST_PASS_SAMPLES = 64;

/** The median of every `step`-th of the first `n` values, copied into `scratch`. */
function median(values: Float32Array, n: number, scratch: Float32Array, step: number): number {
  let m = 0;
  for (let i = 0; i < n; i += step) scratch[m++] = values[i];
  const upper = selectNth(scratch, m, m >> 1);
  if (m & 1) return upper;
  let lower = -Infinity;
  for (let i = 0; i < m >> 1; i++) if (scratch[i] > lower) lower = scratch[i];
  return (lower + upper) * 0.5;
}

/**
 * Combines one pixel's samples, one from each frame that covers it, into their weighted average after throwing out the outliers.
 *
 * The first pass finds center and spread from medians: a single bad sample among n can never lie more than (n - 1) / sqrt(n)
 * deviations from a mean it inflates itself (2.85 for ten frames), so a plain 3 sigma cut would never remove a satellite trail.
 * Later passes use the mean and deviation of what is left. Reorders `values` and `weights` together.
 */
export function combine(values: Float32Array, weights: Float32Array, scratch: Float32Array, n: number, rule: RejectRule): number {
  if (n === 0) return 0;
  let count = n;
  if (rule.kind === 'sigma' && n >= 3) {
    for (let pass = 0; pass < rule.iterations; pass++) {
      let center: number, spread: number;
      if (pass === 0 && count >= 5) {
        const step = Math.ceil(count / FIRST_PASS_SAMPLES);
        center = median(values, count, scratch, step);
        let m = 0;
        for (let i = 0; i < count; i += step) scratch[m++] = Math.abs(values[i] - center);
        spread = 1.4826 * medianOf(scratch, m);
        // More than half the samples identical makes that zero. The mean distance from the median still tells a lone odd sample.
        if (spread < 1e-9) {
          let total = 0;
          for (let i = 0; i < count; i++) total += Math.abs(values[i] - center);
          spread = (1.2533 * total) / count;
        }
      } else {
        // One loop for both. In doubles the cancellation costs nothing at 16-bit levels.
        let sum = 0, squares = 0;
        for (let i = 0; i < count; i++) { const v = values[i]; sum += v; squares += v * v; }
        center = sum / count;
        spread = Math.sqrt(Math.max(0, squares / count - center * center));
      }
      if (spread < 1e-9) break;
      const lowest = center - rule.low * spread, highest = center + rule.high * spread;
      // Kept samples to the front by swapping, so nothing is lost: with fewer than two kept, all of them still count.
      let kept = 0;
      for (let i = 0; i < count; i++) {
        const v = values[i];
        if (v >= lowest && v <= highest) {
          if (i !== kept) { values[i] = values[kept]; values[kept] = v; const wt = weights[i]; weights[i] = weights[kept]; weights[kept] = wt; }
          kept++;
        }
      }
      if (kept === count || kept < 2) break;
      count = kept;
    }
  }
  let sum = 0, weight = 0;
  for (let i = 0; i < count; i++) { sum += values[i] * weights[i]; weight += weights[i]; }
  return weight > 0 ? sum / weight : 0;
}
