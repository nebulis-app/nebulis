/**
 * The built-in noise reduction: each color is split into layers of growing detail (an "à trous" wavelet transform), and in
 * each layer what is no stronger than that layer's noise is taken out. The noise is measured per layer, because a debayered
 * stack's noise is not the same from pixel to pixel as over a few.
 *
 * Stars are lifted out first and keep their own pixels: filtered along with the sky, they come out with a dark ring.
 */
import type { LinearImage } from './pipeline.js';

const LAYERS = 4;
/** How many times a layer's noise is removed. Color noise is harder on the eye and takes more. */
const LIGHT = 3, COLOR = 5;
/** The finest layer takes more still: what survives there shows as single dots. */
const FINEST = 1.5;
/** How far over its surroundings, in deviations, a pixel is part of a star. */
const STAR = 5;

/** One pass of the B3 spline filter with `gap` pixels between its taps, along x then y. Edges are mirrored. */
function smooth(plane: Float32Array, width: number, height: number, gap: number, out: Float32Array, scratch: Float32Array): void {
  const mirror = (i: number, n: number): number => {
    const period = 2 * n - 2 || 1;
    const m = ((i % period) + period) % period;
    return m < n ? m : period - m;
  };
  const pass = (from: Float32Array, to: Float32Array, length: number, lines: number, step: number, line: number) => {
    const at = [-2, -1, 1, 2].map(k => Int32Array.from({ length }, (_, i) => mirror(i + k * gap, length) * step));
    for (let l = 0; l < lines; l++) {
      const base = l * line;
      for (let i = 0; i < length; i++) {
        to[base + i * step] = (6 * from[base + i * step] + 4 * (from[base + at[1][i]] + from[base + at[2][i]])
          + from[base + at[0][i]] + from[base + at[3][i]]) / 16;
      }
    }
  };
  pass(plane, scratch, width, height, 1, width);
  pass(scratch, out, height, width, width, 1);
}

/** The noise in a layer: its scaled median size, which the few large values from stars barely move. */
function noiseOf(layer: Float32Array): number {
  const step = Math.max(1, Math.floor(layer.length / 100_000));
  const sizes: number[] = [];
  for (let i = 0; i < layer.length; i += step) sizes.push(Math.abs(layer[i]));
  sizes.sort((a, b) => a - b);
  return 1.4826 * (sizes[sizes.length >> 1] ?? 0);
}

function denoisePlane(plane: Float32Array, width: number, height: number, times: number): Float32Array {
  let current = Float32Array.from(plane);
  let next = new Float32Array(plane.length);
  const scratch = new Float32Array(plane.length), layer = new Float32Array(plane.length), kept = new Float32Array(plane.length);
  for (let l = 0; l < LAYERS; l++) {
    smooth(current, width, height, 2 ** l, next, scratch);
    for (let i = 0; i < layer.length; i++) layer[i] = current[i] - next[i];
    const floor = (times * (l === 0 ? FINEST : 1) * noiseOf(layer)) ** 2;
    // Small values go to nothing; large ones are left almost as they were.
    for (let i = 0; i < layer.length; i++) if (layer[i] * layer[i] > floor) kept[i] += layer[i] - floor / layer[i];
    [current, next] = [next, current];
  }
  for (let i = 0; i < kept.length; i++) kept[i] += current[i];
  return kept;
}

/** How much of each pixel is star: 1 over one, falling to 0 a few pixels from its edge. */
function starsOf(plane: Float32Array, width: number, height: number): Float32Array {
  const scratch = new Float32Array(plane.length), next = new Float32Array(plane.length);
  const without = Float32Array.from(plane), stars = new Uint8Array(plane.length);
  let around = without;
  // Twice: a bright star lifts its own surroundings the first time.
  for (let pass = 0; pass < 2; pass++) {
    around = Float32Array.from(without);
    for (let l = 0; l < LAYERS; l++) { smooth(around, width, height, 2 ** l, next, scratch); around.set(next); }
    for (let i = 0; i < plane.length; i++) next[i] = plane[i] - around[i];
    const over = STAR * noiseOf(next);
    for (let i = 0; i < plane.length; i++) if (next[i] > over) { stars[i] = 1; without[i] = around[i]; }
  }
  // A star's edge is below the bar, so each is taken three pixels wider.
  for (let grown = 0; grown < 3; grown++) {
    const from = Uint8Array.from(stars);
    for (let i = 0; i < from.length; i++) {
      const x = i % width;
      if (!from[i] && ((x > 0 && from[i - 1]) || (x < width - 1 && from[i + 1]) || from[i - width] || from[i + width])) stars[i] = 1;
    }
  }
  const soft = new Float32Array(plane.length);
  smooth(Float32Array.from(stars), width, height, 1, soft, scratch);
  for (let i = 0; i < soft.length; i++) if (stars[i]) soft[i] = 1;
  return soft;
}

/** The plane filtered, except over its stars, which keep their own pixels. */
function cleaned(plane: Float32Array, width: number, height: number, stars: Float32Array, times: number): Float32Array {
  const scratch = new Float32Array(plane.length), next = new Float32Array(plane.length);
  // Under each star goes the surrounding sky, taken from the pixels that are not one.
  const under = Float32Array.from(plane);
  for (let pass = 0; pass < 3; pass++) {
    const around = Float32Array.from(under);
    for (let l = 0; l < LAYERS - 1; l++) { smooth(around, width, height, 2 ** l, next, scratch); around.set(next); }
    for (let i = 0; i < plane.length; i++) if (stars[i] === 1) under[i] = around[i];
  }
  const out = denoisePlane(under, width, height, times);
  for (let i = 0; i < plane.length; i++) out[i] += stars[i] * (plane[i] - out[i]);
  return out;
}

export function denoise(image: LinearImage, strength: number): LinearImage {
  const { width, height, planes } = image;
  const mix = (from: Float32Array, to: Float32Array) => from.map((v, i) => v + strength * (to[i] - v));
  if (planes.length !== 3) {
    return { ...image, planes: planes.map(p => mix(p, cleaned(p, width, height, starsOf(p, width, height), LIGHT))) };
  }
  // Brightness and color are cleaned apart.
  const [r, g, b] = planes;
  const light = new Float32Array(r.length), red = new Float32Array(r.length), blue = new Float32Array(r.length);
  for (let i = 0; i < r.length; i++) {
    light[i] = (r[i] + g[i] + b[i]) / 3;
    red[i] = r[i] - light[i];
    blue[i] = b[i] - light[i];
  }
  const stars = starsOf(light, width, height);
  const l = cleaned(light, width, height, stars, LIGHT);
  const cr = cleaned(red, width, height, stars, COLOR);
  const cb = cleaned(blue, width, height, stars, COLOR);
  const out = [new Float32Array(r.length), new Float32Array(r.length), new Float32Array(r.length)];
  for (let i = 0; i < r.length; i++) {
    out[0][i] = l[i] + cr[i];
    out[1][i] = l[i] - cr[i] - cb[i];
    out[2][i] = l[i] + cb[i];
  }
  return { ...image, planes: planes.map((p, c) => mix(p, out[c])) };
}
