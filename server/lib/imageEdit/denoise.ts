/**
 * The built-in noise reduction: each color is split into layers of growing detail (an "à trous" wavelet transform), and each
 * layer is kept by how far it stands over its noise. The noise is measured per layer, because a debayered stack's noise is
 * not the same from pixel to pixel as over a few.
 *
 * A pixel is judged by the strength of its neighborhood, never alone: a filament is faint in every pixel but holds together,
 * and a bar for single pixels takes half of it out with the noise (measured on stacks of odd and even frames).
 *
 * The color noise goes all the way out in the empty sky, where it shows as colored blotches. Over an object it goes by the
 * strength, because there the filter takes some of the real color with it.
 *
 * Stars are lifted out first and keep their own pixels: filtered along with the sky, they come out with a dark ring. Only where
 * the star's light stands clear of the noise, though: past that its patch is sky, and left as it was it shows as dark specks.
 */
import type { LinearImage } from './pipeline.js';

const LAYERS = 4;
/** Color blotches are larger than grain, so color is cleaned over more layers. */
const COLOR_LAYERS = 6;
/** How many times a color layer's noise is taken off its strength. Color noise is harder on the eye and takes more than once. */
const COLOR = 2;
/** How far over its surroundings, in deviations, a pixel is part of a star. */
const STAR = 5;

/** One pass of the B3 spline filter with `gap` pixels between its taps, along x then y. Edges are mirrored. */
function smooth(plane: Float32Array, width: number, height: number, gap: number, out: Float32Array, scratch: Float32Array): void {
  const mirror = (i: number, n: number): number => {
    const period = 2 * n - 2 || 1;
    const m = ((i % period) + period) % period;
    return m < n ? m : period - m;
  };
  const near = 2 * gap, inside = Math.max(near, width - near);
  for (let base = 0; base < plane.length; base += width) {
    const edge = (x: number): void => {
      scratch[base + x] = (6 * plane[base + x] + 4 * (plane[base + mirror(x - gap, width)] + plane[base + mirror(x + gap, width)])
        + plane[base + mirror(x - near, width)] + plane[base + mirror(x + near, width)]) / 16;
    };
    for (let x = 0; x < Math.min(near, width); x++) edge(x);
    for (let i = base + near; i < base + inside; i++) {
      scratch[i] = (6 * plane[i] + 4 * (plane[i - gap] + plane[i + gap]) + plane[i - near] + plane[i + near]) / 16;
    }
    for (let x = inside; x < width; x++) edge(x);
  }
  // Row by row here too: going down the columns reads memory in the slowest order.
  for (let y = 0; y < height; y++) {
    const [a, b, c, d] = [-near, -gap, gap, near].map(k => mirror(y + k, height) * width), base = y * width;
    for (let x = 0; x < width; x++) {
      out[base + x] = (6 * scratch[base + x] + 4 * (scratch[b + x] + scratch[c + x]) + scratch[a + x] + scratch[d + x]) / 16;
    }
  }
}

/** The noise in a layer: its scaled median size, which the few large values from stars barely move. */
function noiseOf(layer: Float32Array): number {
  const step = Math.max(1, Math.floor(layer.length / 100_000));
  const sizes: number[] = [];
  for (let i = 0; i < layer.length; i += step) sizes.push(Math.abs(layer[i]));
  sizes.sort((a, b) => a - b);
  return 1.4826 * (sizes[sizes.length >> 1] ?? 0);
}

/** Splits a plane into `layers` and what is left, the last. */
function split(plane: Float32Array, width: number, height: number, layers: number): Float32Array[] {
  const scratch = new Float32Array(plane.length), out: Float32Array[] = [];
  let current = plane;
  for (let l = 0; l < layers; l++) {
    const next = new Float32Array(plane.length), layer = new Float32Array(plane.length);
    smooth(current, width, height, 2 ** l, next, scratch);
    for (let i = 0; i < layer.length; i++) layer[i] = current[i] - next[i];
    out.push(layer);
    current = next;
  }
  return [...out, current];
}

/** The light: cleaned once to see roughly what is there, then each layer kept by how that compares with the noise. */
function cleanLight(plane: Float32Array, width: number, height: number): Float32Array {
  const layers = split(plane, width, height, LAYERS), noise = layers.slice(0, LAYERS).map(l => noiseOf(l) ** 2);
  const first = keep(layers, noise, width, height, null);
  return keep(layers, noise, width, height, split(first, width, height, LAYERS));
}

function cleanColor(plane: Float32Array, width: number, height: number): Float32Array {
  const layers = split(plane, width, height, COLOR_LAYERS), noise = layers.slice(0, COLOR_LAYERS).map(l => COLOR * noiseOf(l) ** 2);
  return keep(layers, noise, width, height, null);
}

/** Puts the layers back together, each pixel by the share of its neighborhood's strength that is not noise. `guess` is a cleaner picture's layers to judge by. */
function keep(layers: Float32Array[], noise: number[], width: number, height: number, guess: Float32Array[] | null): Float32Array {
  const out = Float32Array.from(layers[noise.length]), power = new Float32Array(out.length), around = new Float32Array(out.length), scratch = new Float32Array(out.length);
  noise.forEach((floor, l) => {
    const layer = layers[l], by = guess ? guess[l] : layer;
    for (let i = 0; i < power.length; i++) power[i] = by[i] * by[i];
    smooth(power, width, height, 2 ** l, around, scratch);
    // A flat layer has no noise and nothing to keep.
    if (guess) for (let i = 0; i < out.length; i++) out[i] += around[i] > 0 ? layer[i] * (around[i] / (around[i] + floor)) : 0;
    else for (let i = 0; i < out.length; i++) if (around[i] > floor) out[i] += layer[i] * (1 - floor / around[i]);
  });
  return out;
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

/** A star's light over what is round it, in deviations: at the first it is lost in the noise, from the second it is surely there. */
const LIGHT_FROM = 1.5, LIGHT_TO = 4;

/** `stars`, less where a star's patch reaches past its light. `light` is the picture's brightness and `under` the same without its stars. */
function starLight(light: Float32Array, under: Float32Array, width: number, height: number, stars: Float32Array): Float32Array {
  const over = light.map((v, i) => v - under[i]), near = new Float32Array(light.length);
  smooth(over, width, height, 1, near, new Float32Array(light.length));
  const noise = Math.max(1e-12, noiseOf(near));
  return stars.map((s, i) => {
    const t = Math.min(1, Math.max(0, (near[i] / noise - LIGHT_FROM) / (LIGHT_TO - LIGHT_FROM)));
    return s * t * t * (3 - 2 * t);
  });
}

/** The plane filtered, as if it had no stars. */
function cleaned(plane: Float32Array, width: number, height: number, stars: Float32Array, clean: typeof cleanLight): Float32Array {
  const next = new Float32Array(plane.length), scratch = new Float32Array(plane.length);
  // Under each star goes the surrounding sky, from the pixels that are not star: with the star's own light in it, a large star's
  // glow would be nothing over it.
  let share = stars.map(s => (s === 1 ? 0 : 1)), sum = plane.map((v, i) => v * share[i]);
  for (let l = 0; l < LAYERS; l++) {
    smooth(sum, width, height, 2 ** l, next, scratch); sum = Float32Array.from(next);
    smooth(share, width, height, 2 ** l, next, scratch); share = Float32Array.from(next);
  }
  const under = plane.map((v, i) => (stars[i] === 1 && share[i] > 1e-4 ? sum[i] / share[i] : v));
  return clean(under, width, height);
}

/** Gives the stars in `clean` their own pixels of `plane` back, by `own`. */
function putStars(clean: Float32Array, plane: Float32Array, own: Float32Array): Float32Array {
  for (let i = 0; i < plane.length; i++) clean[i] += own[i] * (plane[i] - clean[i]);
  return clean;
}

/** The strength from which the sky's color noise is all taken out. Under it, it fades with the strength. */
const SKY_FULL = 0.5;
/** A pixel this many spreads of the sky over it is the object, not sky. */
const OBJECT = 3;

/** 1 where the smoothed brightness is the sky's, falling to 0 over an object. */
function skyness(light: Float32Array, width: number, height: number): Float32Array {
  const around = Float32Array.from(light), next = new Float32Array(light.length), scratch = new Float32Array(light.length);
  for (let l = 0; l < LAYERS; l++) { smooth(around, width, height, 2 ** l, next, scratch); around.set(next); }
  const step = Math.max(1, Math.floor(around.length / 100_000)), sample: number[] = [];
  for (let i = 0; i < around.length; i += step) sample.push(around[i]);
  sample.sort((a, b) => a - b);
  // The spread is the lower side's: the upper one has the object in it.
  const at = (q: number): number => sample[Math.floor(q * (sample.length - 1))];
  const sky = at(0.4), spread = Math.max(1e-9, sky - at(0.08));
  return around.map(v => 1 - Math.min(1, Math.max(0, (v - sky) / (OBJECT * spread))));
}

/** The least grain a hole is measured by, as a share of the picture's: a nearly clean sky still has some depth. */
const LEAST_GRAIN = 0.15;

/**
 * The sky's holes, filled: dark specks of a few pixels, which the eye picks out and the filter keeps when several stand together.
 * Nothing real in an empty sky is that small and that dark. `done` is the cleaned brightness, `under` the same without stars or grain,
 * `left` the share of the grain that was left in. Down to one deviation of that grain a pixel stays as it is, and none goes under two. `amount` fades it out with a weak denoise.
 */
function fillHoles(done: Float32Array, under: Float32Array, grain: number, left: (i: number) => number, sky: Float32Array, amount: number, width: number, height: number): void {
  const wide = Float32Array.from(under), next = new Float32Array(done.length), scratch = new Float32Array(done.length);
  for (let l = 0; l < LAYERS - 1; l++) { smooth(wide, width, height, 2 ** l, next, scratch); wide.set(next); }
  for (let i = 0; i < done.length; i++) {
    const unit = Math.max(1e-12, grain * Math.max(LEAST_GRAIN, left(i))), deep = (wide[i] - done[i]) / unit - 1;
    if (deep > 0) done[i] += amount * sky[i] * unit * (deep - deep / (1 + deep));
  }
}

/** `skyStrength` is how much of the brightness noise goes in the empty sky, when that is more than `strength`. */
export function denoise(image: LinearImage, strength: number, skyStrength = 0): LinearImage {
  const { width, height, planes } = image;
  const inSky = Math.min(1, strength / SKY_FULL), lightSky = Math.max(strength, skyStrength * inSky);
  if (planes.length !== 3) {
    return { ...image, planes: planes.map(p => {
      const stars = starsOf(p, width, height), under = cleaned(p, width, height, stars, cleanLight), sky = skyness(under, width, height);
      const to = putStars(Float32Array.from(under), p, starLight(p, under, width, height, stars));
      const left = (i: number): number => 1 - strength - (lightSky - strength) * sky[i], grain = noiseOf(p.map((v, i) => v - under[i]));
      const out = to.map((v, i) => v + left(i) * (p[i] - v));
      fillHoles(out, under, grain, left, sky, inSky, width, height);
      return out;
    }) };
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
  const under = cleaned(light, width, height, stars, cleanLight);
  const own = starLight(light, under, width, height, stars);
  const l = putStars(Float32Array.from(under), light, own);
  const cr = putStars(cleaned(red, width, height, stars, cleanColor), red, own);
  const cb = putStars(cleaned(blue, width, height, stars, cleanColor), blue, own);
  // Judged without the stars: by its glow, the sky round a star passes for an object and keeps its noise.
  const sky = skyness(under, width, height), left = (i: number): number => 1 - strength - (lightSky - strength) * sky[i];
  const grain = noiseOf(light.map((v, i) => v - under[i]));
  for (let i = 0; i < r.length; i++) {
    const byColor = strength + (Math.max(strength, inSky) - strength) * sky[i];
    l[i] += left(i) * (light[i] - l[i]);
    cr[i] = red[i] + byColor * (cr[i] - red[i]);
    cb[i] = blue[i] + byColor * (cb[i] - blue[i]);
  }
  fillHoles(l, under, grain, left, sky, inSky, width, height);
  const out = [new Float32Array(r.length), new Float32Array(r.length), new Float32Array(r.length)];
  for (let i = 0; i < r.length; i++) {
    out[0][i] = l[i] + cr[i];
    out[1][i] = l[i] - cr[i] - cb[i];
    out[2][i] = l[i] + cb[i];
  }
  return { ...image, planes: out };
}
