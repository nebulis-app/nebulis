/**
 * Sharpen: undoes some of the blur the telescope and the air put on a linear picture, with Richardson-Lucy deconvolution
 * (Richardson 1972, Lucy 1974). The blur is taken to be a Gaussian as wide as the picture's own stars.
 *
 * - Only the brightness is deconvolved. Each color is scaled by how much its pixel's brightness changed, so colors do not fringe. A star
 *   gains or loses light of its own color, not of the nebula it stands on, which would turn white stars on a red nebula pink.
 * - The object is sharpened where it is well above the sky and the noise. Its faint parts and the sky are left as they were, since there
 *   the noise would be sharpened with them.
 * - No rings round stars: only a star's core may get brighter, and nothing falls under the lowest light next to it.
 * - Around stars that ran into white the result is not used: deconvolving a clipped star rings.
 * - The object and the stars have an amount each. The passes follow the larger one (4 to 30); the other is scaled down from it.
 */
import type { LinearImage } from './pipeline.js';
import { smooth, starMask, window1d } from './stars.js';

const PEDESTAL = 0.01;
/** The object is sharpened from the first to, in full, the second height over the sky, in widths of the noise. */
const OBJECT_FROM = 3, OBJECT_TO = 15;
/** A star's core: the part of its height over what is round it from which it may start to get brighter, and may in full. */
const CORE_FROM = 0.2, CORE_TO = 0.5;
/** The box, in pixels, over which the light round a pixel is taken. */
const LEVEL_BOX = 7;

function median(values: Float32Array | number[], step = 1): number {
  const sample: number[] = [];
  for (let i = 0; i < values.length; i += step) sample.push(values[i]);
  if (sample.length === 0) return 0;
  return sample.sort((a, b) => a - b)[sample.length >> 1];
}

/** A separable Gaussian blur of `src` into a new array, edges mirrored. */
export function gaussianBlur(src: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kernel = new Float32Array(radius * 2 + 1);
  let total = 0;
  for (let k = -radius; k <= radius; k++) { const w = Math.exp(-(k * k) / (2 * sigma * sigma)); kernel[k + radius] = w; total += w; }
  for (let k = 0; k < kernel.length; k++) kernel[k] /= total;
  const mirror = (i: number, n: number) => (i < 0 ? -i - 1 : i >= n ? 2 * n - i - 1 : i);
  const rows = new Float32Array(src.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let s = 0;
      if (x >= radius && x < width - radius) for (let k = -radius; k <= radius; k++) s += kernel[k + radius] * src[row + x + k];
      else for (let k = -radius; k <= radius; k++) s += kernel[k + radius] * src[row + mirror(x + k, width)];
      rows[row + x] = s;
    }
  }
  const out = new Float32Array(src.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let s = 0;
      if (y >= radius && y < height - radius) for (let k = -radius; k <= radius; k++) s += kernel[k + radius] * rows[(y + k) * width + x];
      else for (let k = -radius; k <= radius; k++) s += kernel[k + radius] * rows[mirror(y + k, height) * width + x];
      out[y * width + x] = s;
    }
  }
  return out;
}

export function luminance(image: LinearImage): Float32Array {
  const out = new Float32Array(image.width * image.height);
  for (const plane of image.planes) for (let i = 0; i < out.length; i++) out[i] += plane[i] / image.planes.length;
  return out;
}

export function skyAndNoise(lum: Float32Array): { sky: number; noise: number } {
  const step = Math.max(1, Math.floor(lum.length / 200_000));
  const sky = median(lum, step);
  const dev: number[] = [];
  for (let i = 0; i < lum.length; i += step) dev.push(Math.abs(lum[i] - sky));
  return { sky, noise: Math.max(1e-6, median(dev) * 1.4826) };
}

/**
 * The stars' full width at half maximum in pixels: the median over isolated, unclipped stars of the width of the patch above half
 * their peak. Null when fewer than 15 stars qualify.
 */
export function measureFwhm(image: LinearImage): number | null {
  const { width, height } = image;
  const lum = luminance(image);
  const { sky, noise } = skyAndNoise(lum);
  let top = 0;
  for (let i = 0; i < lum.length; i++) if (lum[i] > top) top = lum[i];
  const r = 7;
  const widths: number[] = [];
  for (let y = r; y < height - r && widths.length < 600; y++) {
    for (let x = r; x < width - r; x += 1) {
      const v = lum[y * width + x];
      const peak = v - sky;
      if (peak < 20 * noise || v > top * 0.85) continue;
      let isMax = true;
      for (let dy = -r; dy <= r && isMax; dy++) for (let dx = -r; dx <= r; dx++) {
        if ((dx || dy) && lum[(y + dy) * width + x + dx] >= v) { isMax = false; break; }
      }
      if (!isMax) continue;
      // The patch's own floor, from the window's edge, so a star on a nebula is measured against the nebula.
      const ring: number[] = [];
      for (let k = -r; k <= r; k++) ring.push(lum[(y - r) * width + x + k], lum[(y + r) * width + x + k], lum[(y + k) * width + x - r], lum[(y + k) * width + x + r]);
      const floor = median(ring);
      const half = floor + (v - floor) / 2;
      if (v - floor < 20 * noise) continue;
      let area = 0;
      for (let dy = -r + 1; dy < r; dy++) for (let dx = -r + 1; dx < r; dx++) if (lum[(y + dy) * width + x + dx] >= half) area++;
      if (area >= 4 && area < (2 * r - 1) * (2 * r - 1) * 0.5) widths.push(2 * Math.sqrt(area / Math.PI));
      x += r;
    }
  }
  if (widths.length < 15) return null;
  return median(widths);
}

export interface SharpenResult { image: LinearImage; fwhm: number; iterations: number }
/** How much to sharpen, 0 to 1 each: the object (galaxy, nebula) and the stars. */
export interface SharpenAmount { objects: number; stars: number }

const passesFor = (strength: number) => Math.round(4 + 26 * Math.min(1, Math.max(0, strength)));

const ease = (v: number): number => { const t = Math.min(1, Math.max(0, v)); return t * t * (3 - 2 * t); };

/** The noise, and in two rounds which pixels hold a star: those of the mask, and those well over what is round them. */
function starsIn(lum: Float32Array, mask: Float32Array, width: number, height: number): { noise: number; rounds: Uint8Array[]; level: Float32Array } {
  // The noise from the finest detail, so a nebula that fills the picture is not taken for noise.
  const fine = gaussianBlur(lum, width, height, 1);
  const step = Math.max(1, Math.floor(lum.length / 200_000));
  const rough: number[] = [];
  for (let i = 0; i < lum.length; i += step) rough.push(Math.abs(lum[i] - fine[i]));
  const noise = Math.max(1e-6, (median(rough) * 1.4826) / 0.89);
  const starless = Float32Array.from(lum), rounds: Uint8Array[] = [];
  for (let n = 0; n < 2; n++) {
    const base = smooth(starless, width, height, LEVEL_BOX), star = new Uint8Array(lum.length);
    for (let i = 0; i < star.length; i++) if (mask[i] > 0.02 || lum[i] - base[i] > 5 * noise) { star[i] = 1; starless[i] = base[i]; }
    rounds.push(star);
  }
  return { noise, rounds, level: smooth(starless, width, height, LEVEL_BOX) };
}

/** What a plane is round each pixel, with its stars left out. */
function around(plane: Float32Array, rounds: Uint8Array[], width: number, height: number): Float32Array {
  const starless = Float32Array.from(plane);
  for (const star of rounds) {
    const base = smooth(starless, width, height, LEVEL_BOX);
    for (let i = 0; i < starless.length; i++) if (star[i]) starless[i] = base[i];
  }
  return smooth(starless, width, height, LEVEL_BOX);
}

/** The sky: the level that the darkest twelfth of the picture is under. */
function skyOf(level: Float32Array): number {
  const step = Math.max(1, Math.floor(level.length / 200_000));
  const some: number[] = [];
  for (let i = 0; i < level.length; i += step) some.push(level[i]);
  return some.sort((a, b) => a - b)[Math.floor(0.08 * (some.length - 1))];
}

/** The picture sharpened. `fwhm` overrides the measured star width. */
export function sharpen(image: LinearImage, amount: SharpenAmount | number, fwhm?: number | null): SharpenResult {
  const { objects, stars } = typeof amount === 'number' ? { objects: amount, stars: amount } : amount;
  const { width, height } = image;
  const measured = fwhm ?? measureFwhm(image) ?? 3;
  const starWidth = Math.min(8, Math.max(1.5, measured));
  if (!(objects > 0) && !(stars > 0)) return { image, fwhm: starWidth, iterations: 0 };
  const iterations = passesFor(Math.max(objects, stars));
  const sigma = starWidth / 2.3548;
  const lum = luminance(image);

  // Richardson-Lucy on the brightness, raised by a small pedestal so no value is zero.
  const data = new Float32Array(lum.length);
  for (let i = 0; i < lum.length; i++) data[i] = Math.max(0, lum[i]) + PEDESTAL;
  const estimate = Float32Array.from(data);
  const ratio = new Float32Array(lum.length);
  for (let n = 0; n < iterations; n++) {
    const blurred = gaussianBlur(estimate, width, height, sigma);
    for (let i = 0; i < ratio.length; i++) ratio[i] = data[i] / Math.max(1e-7, blurred[i]);
    const back = gaussianBlur(ratio, width, height, sigma);
    for (let i = 0; i < estimate.length; i++) estimate[i] *= back[i];
  }

  const { mask } = starMask(image);
  const { noise, rounds, level } = starsIn(lum, mask, width, height), sky = skyOf(level);

  // Rings. A real star is wider at its foot than a Gaussian, so the passes dig a gap round it and pile the light up outside the gap. Only
  // the core may get brighter, and a pixel may only come down to the lowest light next to it, which moves the star's edge in by a pixel.
  const calm = gaussianBlur(lum, width, height, 1);
  const peak = window1d(calm, width, height, Math.max(2, Math.round(starWidth)), false);
  const lowest = window1d(calm, width, height, 1, true);
  const nearStar = gaussianBlur(mask, width, height, Math.max(1.5, starWidth * 0.8));
  let top = 0;
  for (let i = 0; i < lum.length; i++) if (lum[i] > top) top = lum[i];
  const clipped = new Float32Array(lum.length);
  for (let i = 0; i < lum.length; i++) clipped[i] = lum[i] >= top * 0.95 ? 1 : 0;
  const nearClipped = gaussianBlur(clipped, width, height, Math.max(2, starWidth * 1.5));

  const gain = new Float32Array(lum.length);
  for (let i = 0; i < gain.length; i++) {
    let change = estimate[i] - data[i];
    if (change > 0) {
      const height01 = (calm[i] - level[i]) / Math.max(1e-7, peak[i] - level[i]);
      change *= 1 - Math.min(1, nearStar[i] * 3) * (1 - ease((height01 - CORE_FROM) / (CORE_TO - CORE_FROM)));
    } else change = Math.max(change, Math.min(0, lowest[i] - lum[i]));
    // Where each part applies: the object away from the stars, the stars where the star mask is, neither near a star that ran into white.
    const object = ease(((level[i] - sky) / noise - OBJECT_FROM) / (OBJECT_TO - OBJECT_FROM));
    const safe = Math.max(0, 1 - nearClipped[i] * 6);
    const use = Math.min(1, objects * object * (1 - mask[i]) * safe + stars * mask[i] * safe);
    // The change against the light itself, not the light and the pedestal: on a faint object the pedestal is most of the sum.
    gain[i] = 1 + use * (Math.min(4, Math.max(0.25, 1 + change / Math.max(1e-6, lum[i]))) - 1);
  }

  const planes = image.planes.map(plane => {
    const under = around(plane, rounds, width, height);
    return plane.map((v, i) => {
      const light = lum[i] - level[i];
      // How surely the light over the surroundings is a star's: its color is only known where it stands clear of the noise.
      const star = mask[i] * ease((light / noise - 5) / 15);
      if (!(star > 0)) return Math.max(0, v * gain[i]);
      const own = Math.min(3, Math.max(0, (v - under[i]) / light));
      return Math.max(0, v + (gain[i] - 1) * ((1 - star) * v + star * own * lum[i]));
    });
  });
  return { image: { ...image, planes }, fwhm: starWidth, iterations };
}
