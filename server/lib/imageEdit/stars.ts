/**
 * Star reduction on a linear picture. Stars are found as what an opening (erode, then dilate) removes from the luminance, so
 * anything wider than the window, a nebula or a galaxy, stays. Where a star is, each color is replaced by its own opened and
 * smoothed copy, and `amount` says how far from the picture to that starless one.
 *
 * No neural network: a very bright star's halo is wider than the window, so some of it is left. Pure, safe for a worker.
 */
import type { LinearImage } from './pipeline.js';

/** The window's radius is this share of the long side, held between the two bounds in pixels. */
const WINDOW_SHARE = 0.008, WINDOW_MIN = 3, WINDOW_MAX = 10;
/** A star is the part of the top-hat, in noise units, from where it starts to count to where it counts fully. */
const STAR_FROM = 3, STAR_TO = 8;
/** How far the mask is spread past the star so its wings go too, in windows. */
const GROW = 1.5;

/** The lowest (or highest) value within `r` of each place along one line, by a monotone queue: the work does not grow with `r`. */
function slide(src: Float32Array, dst: Float32Array, at: (i: number) => number, length: number, r: number, low: boolean): void {
  const queue = new Int32Array(length);
  let head = 0, tail = 0, next = 0;
  const worse = (a: number, b: number) => (low ? a >= b : a <= b);
  for (let i = 0; i < length; i++) {
    const last = Math.min(length - 1, i + r);
    for (; next <= last; next++) {
      while (tail > head && worse(src[at(queue[tail - 1])], src[at(next)])) tail--;
      queue[tail++] = next;
    }
    while (queue[head] < i - r) head++;
    dst[at(i)] = src[at(queue[head])];
  }
}

/** The lowest (or highest) value in a square of `r` pixels each way. */
export function window1d(values: Float32Array, width: number, height: number, r: number, low: boolean): Float32Array {
  const across = new Float32Array(values.length), out = new Float32Array(values.length);
  for (let y = 0; y < height; y++) slide(values, across, i => y * width + i, width, r, low);
  for (let x = 0; x < width; x++) slide(across, out, i => i * width + x, height, r, low);
  return out;
}

/** A box blur twice over, with the edge counted as far as it goes, by running sums. */
export function smooth(values: Float32Array, width: number, height: number, r: number): Float32Array {
  let src = Float32Array.from(values), dst = new Float32Array(values.length);
  const sums = new Float64Array(width);
  for (let turn = 0; turn < 2; turn++) {
    for (let y = 0; y < height; y++) {
      const row = y * width;
      let sum = 0, n = 0;
      for (let k = 0; k <= Math.min(width - 1, r); k++) { sum += src[row + k]; n++; }
      for (let x = 0; x < width; x++) {
        dst[row + x] = sum / n;
        if (x + r + 1 < width) { sum += src[row + x + r + 1]; n++; }
        if (x - r >= 0) { sum -= src[row + x - r]; n--; }
      }
    }
    [src, dst] = [dst, src];
    // Down the columns, all of them a row at a time: walking one column after another is several times slower.
    sums.fill(0);
    let n = 0;
    for (let k = 0; k <= Math.min(height - 1, r); k++) { for (let x = 0; x < width; x++) sums[x] += src[k * width + x]; n++; }
    for (let y = 0; y < height; y++) {
      const row = y * width, add = (y + r + 1) * width, drop = (y - r) * width;
      for (let x = 0; x < width; x++) dst[row + x] = sums[x] / n;
      if (y + r + 1 < height) { for (let x = 0; x < width; x++) sums[x] += src[add + x]; n++; }
      if (y - r >= 0) { for (let x = 0; x < width; x++) sums[x] -= src[drop + x]; n--; }
    }
    [src, dst] = [dst, src];
  }
  return src;
}

const opened = (values: Float32Array, width: number, height: number, r: number): Float32Array =>
  window1d(window1d(values, width, height, r, true), width, height, r, false);

/** Noise of the top-hat, from the median absolute deviation of its lower half so stars do not raise it. */
function noiseOf(top: Float32Array): number {
  const step = Math.max(1, Math.floor(top.length / 50_000));
  const sample: number[] = [];
  for (let i = 0; i < top.length; i += step) sample.push(top[i]);
  sample.sort((a, b) => a - b);
  const median = sample[sample.length >> 1];
  const deviations = sample.map(v => Math.abs(v - median)).sort((a, b) => a - b);
  return Math.max(1e-9, 1.4826 * deviations[deviations.length >> 1]);
}

function median(values: Float32Array): number {
  const step = Math.max(1, Math.floor(values.length / 50_000)), sample: number[] = [];
  for (let i = 0; i < values.length; i += step) sample.push(values[i]);
  return sample.sort((a, b) => a - b)[sample.length >> 1];
}

const ramp = (v: number, from: number, to: number) => { const t = Math.min(1, Math.max(0, (v - from) / (to - from))); return t * t * (3 - 2 * t); };

/**
 * The star mask, 0 to 1 per pixel, and the opening radius used. Exposed so tests can look at it. A few full-size arrays at a
 * time, reused where they can be, since a mosaic can be tens of megapixels.
 */
export function starMask(image: LinearImage): { mask: Float32Array; radius: number } {
  const { width, height, planes } = image;
  const radius = Math.min(WINDOW_MAX, Math.max(WINDOW_MIN, Math.round(Math.max(width, height) * WINDOW_SHARE)));
  const work = new Float32Array(width * height);
  for (const plane of planes) for (let i = 0; i < work.length; i++) work[i] += plane[i] / planes.length;
  const base = smooth(work, width, height, 1);
  // The top-hat of smoothed data is quieter than the grain, so a clean sky would count a nebula's curve as stars: never below half the grain.
  for (let i = 0; i < work.length; i++) work[i] = Math.abs(work[i] - base[i]);
  const grain = median(work) * 1.4826 * 0.5;
  const top = opened(base, width, height, radius);
  for (let i = 0; i < top.length; i++) top[i] = Math.max(0, base[i] - top[i]);
  const sigma = Math.max(noiseOf(top), grain);
  for (let i = 0; i < top.length; i++) top[i] = ramp(top[i], STAR_FROM * sigma, STAR_TO * sigma);
  const mask = smooth(top, width, height, Math.max(1, Math.round(radius * GROW)));
  for (let i = 0; i < mask.length; i++) mask[i] = Math.min(1, Math.max(top[i], mask[i] * 3));
  return { mask, radius };
}

/** The picture with its stars brought down by `amount`: 0 leaves it as it is, 1 takes them out as far as it can. */
export function reduceStars(image: LinearImage, amount: number): LinearImage {
  if (!(amount > 0)) return image;
  const { width, height } = image;
  const { mask, radius } = starMask(image);
  const planes = image.planes.map(plane => {
    const fill = smooth(opened(smooth(plane, width, height, 1), width, height, radius), width, height, Math.max(1, Math.round(radius / 2)));
    for (let i = 0; i < fill.length; i++) fill[i] = plane[i] - amount * mask[i] * Math.max(0, plane[i] - fill[i]);
    return fill;
  });
  return { ...image, planes };
}
