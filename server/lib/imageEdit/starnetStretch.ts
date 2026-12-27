/**
 * The pixel work around StarNet. StarNet is trained on stretched pictures, so the linear picture is stretched by one known
 * curve (the same for every color, so color is kept), StarNet takes the stars out of that, and the curve is undone on both
 * pictures. What StarNet took away, back in linear values, is the star layer that Reduce stars then subtracts.
 *
 * Pure and synchronous, for the worker: no files, no sharp.
 */
import type { LinearImage } from './pipeline.js';

/** The midtones curve, as in pipeline.ts (not imported from there, which imports this file). */
function mtf(x: number, mid: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return ((mid - 1) * x) / ((2 * mid - 1) * x - mid);
}

/** Where the sky's median lands after the stretch: about where StarNet's training pictures have it. */
const SKY_TARGET = 0.25;
/** The black point, in sky noises under the sky's median. */
const BLACK_SIGMA = 2.8;

/** StarNet looks at the picture through a window of this many pixels, and refuses a smaller picture. */
export const STARNET_WINDOW = 512;

/**
 * `width` and `height` are the picture's; the TIFF StarNet gets is `paddedWidth` by `paddedHeight`, the picture mirrored past
 * its right and bottom edges up to the window, so a small crop can still go through.
 */
export interface StarnetStretch { width: number; height: number; paddedWidth: number; paddedHeight: number; channels: number; black: number; mid: number }

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

/** The midtones balance that puts `x` at `target`: the inverse of `mtf` in its balance. */
export function midFor(x: number, target: number): number {
  if (x <= 0 || x >= 1) return 0.5;
  return (x * (target - 1)) / (2 * target * x - target - x);
}

/** One curve for all colors, from the picture's own sky. */
export function stretchFor(image: LinearImage): { black: number; mid: number } {
  const step = Math.max(1, Math.floor(image.planes[0].length / 100_000));
  const lum: number[] = [];
  for (let i = 0; i < image.planes[0].length; i += step) lum.push(image.planes.reduce((sum, p) => sum + p[i], 0) / image.planes.length);
  const sky = median(lum);
  const madn = 1.4826 * median(lum.map(v => Math.abs(v - sky)));
  const black = Math.min(sky, Math.max(0, sky - BLACK_SIGMA * madn));
  const x = (sky - black) / (1 - black);
  return { black, mid: Math.min(0.999, Math.max(0.001, midFor(x, SKY_TARGET))) };
}

/** The picture stretched, as 16-bit values with the colors of a pixel next to each other: what a TIFF holds. */
export function stretchedForStarnet(image: LinearImage): { data: Uint16Array; meta: StarnetStretch } {
  const { black, mid } = stretchFor(image);
  const { width, height } = image, channels = image.planes.length;
  const paddedWidth = Math.max(width, STARNET_WINDOW), paddedHeight = Math.max(height, STARNET_WINDOW);
  // Mirrored, so the edge is not a step StarNet could take for structure; a picture smaller than half the window repeats.
  const mirror = (v: number, size: number): number => { const period = 2 * size; const m = v % period; return m < size ? m : period - 1 - m; };
  const data = new Uint16Array(paddedWidth * paddedHeight * channels);
  for (let y = 0; y < paddedHeight; y++) {
    const row = mirror(y, height) * width;
    for (let x = 0; x < paddedWidth; x++) {
      const from = row + mirror(x, width), to = (y * paddedWidth + x) * channels;
      for (let c = 0; c < channels; c++) {
        data[to + c] = Math.round(65535 * mtf(Math.min(1, Math.max(0, (image.planes[c][from] - black) / (1 - black))), mid));
      }
    }
  }
  return { data, meta: { width, height, paddedWidth, paddedHeight, channels, black, mid } };
}

/** A stretched 16-bit value back to the linear one it came from. The inverse of a midtones curve is the curve with 1 - mid. */
const unstretch = (v: number, { black, mid }: StarnetStretch): number => black + (1 - black) * mtf(v / 65535, 1 - mid);

/**
 * What StarNet took away, in linear values, one plane per color of the picture. `starless` may come back with another number
 * of colors than it was given (a gray picture as RGB): then each gray value is the average of its colors.
 */
export function starLayer(input: Uint16Array, starless: Uint16Array, starlessChannels: number, meta: StarnetStretch): LinearImage {
  const { width, height, paddedWidth, paddedHeight, channels } = meta, n = width * height;
  if (starless.length !== paddedWidth * paddedHeight * starlessChannels) throw new Error('StarNet gave back a picture of another size');
  const planes = Array.from({ length: channels }, () => new Float32Array(n));
  for (let i = 0; i < n; i++) {
    // The same pixel in the padded pictures.
    const at = Math.floor(i / width) * paddedWidth + (i % width);
    for (let c = 0; c < channels; c++) {
      let after: number;
      if (starlessChannels === channels) after = starless[at * starlessChannels + c];
      else {
        let sum = 0;
        for (let k = 0; k < starlessChannels; k++) sum += starless[at * starlessChannels + k];
        after = sum / starlessChannels;
      }
      planes[c][i] = Math.max(0, unstretch(input[at * channels + c], meta) - unstretch(after, meta));
    }
  }
  return { width, height, planes };
}

/** The picture less `amount` of the star layer, which is never negative, so nothing is brightened. Null when the layer does not fit the picture, so the caller can fall back. */
export function withStarLayer(image: LinearImage, layer: LinearImage, amount: number): LinearImage | null {
  if (layer.width !== image.width || layer.height !== image.height || layer.planes.length !== image.planes.length) return null;
  return { ...image, planes: image.planes.map((plane, c) => plane.map((v, i) => v - amount * layer.planes[c][i])) };
}
