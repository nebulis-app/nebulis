/**
 * The pixel work of an edit. It runs in a stacking worker, so it must not import the database, `paths.ts` or the logger.
 * The preview and the exported file go through the same functions, and the stretch is measured on the full-size picture,
 * so what is previewed is what is saved.
 */
import fs from 'fs';
import { fitsDataOffset, parseFitsHeader } from '../fitsParser.js';
import { createFloatFits, openFloatFits } from '../stacking/fitsWriter.js';
import { StackingError } from '../stacking/types.js';
import { removeBackground } from './background.js';
import { addGasColor, blackPoint, coreMask, darkenSky, gentleBlackPoint, highlights, openHighlights, fixStarColors, fixStarGlow, gasChange, gasShare, largeStars, type LargeStar } from './finish.js';
import { denoise } from './denoise.js';
import { sharpen } from './sharpen.js';
import { expectedRatios } from './colorCatalog.js';
import { measureStars, type StarFlux } from './starPhotometry.js';
import { reduceStars } from './stars.js';
import { withStarLayer } from './starnetStretch.js';
import type { Recipe, Region } from './schemas.js';

export interface LinearImage {
  width: number;
  height: number;
  /** One or three planes, top row first, scaled so the file's lowest value is 0 and its highest 1. */
  planes: Float32Array[];
  /** Each plane's sky as it was before denoising, so that the stretch does not turn the noise left over back up. */
  skySamples?: number[][];
  /** The file stores its bottom row first; `planes` are already turned over. */
  bottomUp?: boolean;
  /** StarNet's star layer, set aside by `prepare` when the stars are stretched on their own; `render` puts it back. */
  starLayer?: LinearImage;
}

export interface Rendered { rgb: Uint16Array; width: number; height: number }

/**
 * Raise when the same picture and recipe would give a different result. The Mac's Swift copy (`ImageEdit.version` in the
 * NebulisStacking package) carries the same number and its tests fail when the two differ. Regenerate the shared fixtures with
 * `npx tsx scripts/gen-processing-fixtures.ts`.
 */
export const IMAGE_EDIT_VERSION = 9;

const MAX_PIXELS = 80_000_000;
/** A linear picture's sky sits just above its darkest pixel; a stretched one's has been lifted well clear of it. */
const STRETCHED_SKY = 0.1;

/** `asStored` keeps the file's own values: for a file Nebulis wrote and a tool gave back, which is blended with what was sent. */
export function readLinearImage(file: string, asStored = false): LinearImage {
  const buf = fs.readFileSync(file);
  const v = parseFitsHeader(buf).values;
  const num = (key: string, fallback: number): number => {
    const value = v[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  };
  const bitpix = num('BITPIX', 0), width = num('NAXIS1', 0), height = num('NAXIS2', 0), depth = num('NAXIS3', 1);
  if (width < 1 || height < 1 || width * height > MAX_PIXELS) throw new StackingError('invalidFits', 'impossible image size');
  if (![8, 16, 32, -32, -64].includes(bitpix) || (depth !== 1 && depth !== 3)) throw new StackingError('unsupported', 'not a picture this can edit');
  if (depth === 1 && typeof v.BAYERPAT === 'string') throw new StackingError('unsupported', 'a raw sub-frame: stack it first');
  const bytes = Math.abs(bitpix) / 8, pixels = width * height, start = fitsDataOffset(buf);
  if (buf.length - start < pixels * depth * bytes) throw new StackingError('invalidFits', 'the pixel data is shorter than the header says');

  const bscale = num('BSCALE', 1), bzero = num('BZERO', 0);
  const bottomUp = typeof v.ROWORDER === 'string' && v.ROWORDER.toUpperCase() === 'BOTTOM-UP';
  const read = bitpix === 8 ? (at: number) => buf[at]
    : bitpix === 16 ? (at: number) => buf.readInt16BE(at)
    : bitpix === 32 ? (at: number) => buf.readInt32BE(at)
    : bitpix === -32 ? (at: number) => buf.readFloatBE(at)
    : (at: number) => buf.readDoubleBE(at);
  let lo = Infinity, hi = -Infinity;
  const planes = Array.from({ length: depth }, (_, p) => {
    const plane = new Float32Array(pixels);
    for (let y = 0; y < height; y++) {
      const from = start + (p * pixels + (bottomUp ? height - 1 - y : y) * width) * bytes;
      for (let x = 0; x < width; x++) {
        const value = read(from + x * bytes) * bscale + bzero;
        if (!Number.isFinite(value)) { plane[y * width + x] = NaN; continue; }
        plane[y * width + x] = value;
        if (value < lo) lo = value;
        if (value > hi) hi = value;
      }
    }
    return plane;
  });
  // A file Nebulis wrote may be all one value: a star layer of a field with no stars is all zero.
  if (!asStored && !(hi > lo)) throw new StackingError('unsupported', 'the picture is blank');
  const floor = asStored ? 0 : lo, range = asStored ? 1 : hi - lo;
  for (const plane of planes) for (let i = 0; i < plane.length; i++) plane[i] = Number.isNaN(plane[i]) ? 0 : (plane[i] - floor) / range;
  return { width, height, planes, bottomUp };
}

export function cropRect(image: LinearImage, crop: Recipe['crop']): { x: number; y: number; width: number; height: number } {
  const x = Math.round(image.width * (crop?.left ?? 0)), y = Math.round(image.height * (crop?.top ?? 0));
  const width = Math.max(1, image.width - x - Math.round(image.width * (crop?.right ?? 0)));
  const height = Math.max(1, image.height - y - Math.round(image.height * (crop?.bottom ?? 0)));
  return { x, y, width, height };
}

/** The middle value of a plane's samples and their scaled median deviation. */
function skyOf(samples: number[]): { median: number; madn: number } {
  const sorted = Float64Array.from(samples).sort();
  const median = sorted[sorted.length >> 1] ?? 0;
  const deviations = sorted.map(s => Math.abs(s - median)).sort();
  return { median, madn: 1.4826 * (deviations[deviations.length >> 1] ?? 0) };
}

/**
 * What `render` measures on a prepared picture and needs again for the next slider move, or for the gentle stretch of the same
 * one. Kept only as long as the picture is, whose planes are never changed once it is prepared.
 */
interface Measured { core?: { key: string; image: LinearImage }; linked?: Sky[]; apart?: Sky[]; small: Map<string, Float32Array[]>; starPeak?: number }
type Sky = ReturnType<typeof skyOf>;
const measured = new WeakMap<LinearImage, Measured>();
function measuredOf(image: LinearImage): Measured {
  let known = measured.get(image);
  if (!known) measured.set(image, known = { small: new Map() });
  return known;
}

function sample(image: LinearImage, plane: Float32Array, rect: ReturnType<typeof cropRect>): number[] {
  const step = Math.max(1, Math.floor((rect.width * rect.height) / 100_000));
  const out: number[] = [];
  for (let i = 0; i < rect.width * rect.height; i += step) {
    out.push(plane[(rect.y + Math.floor(i / rect.width)) * image.width + rect.x + (i % rect.width)]);
  }
  return out;
}

export function isStretched(image: LinearImage): boolean {
  const all = cropRect(image, null);
  return skyOf(image.planes.flatMap(p => sample(image, p, all))).median > STRETCHED_SKY;
}

export function mtf(x: number, mid: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return ((mid - 1) * x) / ((2 * mid - 1) * x - mid);
}

interface Curve { black: number; mid: number }

/** One curve per plane, putting that plane's sky at `background`. White stays at the brightest value, so stars keep their shape. */
export function stretchCurves(image: LinearImage, stretch: NonNullable<Recipe['stretch']>): Curve[] {
  const samples = (): number[][] => image.skySamples ?? image.planes.map(p => sample(image, p, cropRect(image, null)));
  const curve = ({ median, madn }: Sky): Curve => {
    const black = Math.max(0, median - stretch.blackSigma * madn);
    const x = Math.min(1 - 1e-6, Math.max(1e-6, (median - black) / (1 - black)));
    const t = stretch.background;
    const mid = (x * (t - 1)) / (2 * t * x - t - x);
    return { black, mid: Math.min(1 - 1e-6, Math.max(1e-6, mid)) };
  };
  const known = measuredOf(image);
  if (stretch.linked) {
    const one = curve((known.linked ??= [skyOf(samples().flat())])[0]);
    return image.planes.map(() => one);
  }
  return (known.apart ??= samples().map(skyOf)).map(curve);
}

/** Strongest pull of the shoulder, as a share of the range: more would flatten the upper middle of the picture. */
const SHOULDER_DEPTH = 0.3;
/** How far the middle of the faint range is brought forward at full lift: a midtones balance of 0.5 less this. */
const LIFT_DEPTH = 0.4;

/**
 * A stretched brightness `v` (0 black, 1 white, sky at `sky`) shaped for the kind of object. The sky and everything under it
 * stay, and white stays white. `lift` brightens what is over the sky, most in the faint range, where an outer arm or a wisp of
 * nebula lives; `shoulder` brings the upper middle down and spreads the very top, which is where a bright core would otherwise
 * run together into white. Both are smooth and rise with brightness at every setting.
 */
export function shapeLevel(v: number, sky: number, lift: number, shoulder: number): number {
  if (v <= sky || (lift <= 0 && shoulder <= 0)) return v;
  let u = Math.min(1, (v - sky) / (1 - sky));
  if (lift > 0) u = mtf(u, 0.5 - LIFT_DEPTH * lift);
  // A bump low in the upper half, with its peak at two thirds, taken off: lowers the upper middle, spreads the top.
  if (shoulder > 0) u -= SHOULDER_DEPTH * shoulder * (27 / 4) * u * u * (1 - u);
  return sky + u * (1 - sky);
}

/** Shapes the stretched planes in place. Three colors move together by their average, so a faint tint keeps its hue. */
function shapeStretched(planes: Float32Array[], sky: number, lift: number, shoulder: number): void {
  const n = planes[0].length, count = planes.length;
  for (let i = 0; i < n; i++) {
    let lum = 0;
    for (const p of planes) lum += p[i];
    lum /= count;
    if (lum <= sky) continue;
    const k = shapeLevel(lum, sky, lift, shoulder) / lum;
    for (const p of planes) p[i] = Math.min(1, p[i] * k);
  }
}

/** The plane's `rect`, averaged down to `width` by `height`. */
function reduce(image: LinearImage, plane: Float32Array, rect: ReturnType<typeof cropRect>, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  if (width === rect.width && height === rect.height) {
    for (let y = 0; y < height; y++) {
      const from = (rect.y + y) * image.width + rect.x;
      out.set(plane.subarray(from, from + width), y * width);
    }
    return out;
  }
  const column = new Int32Array(rect.width), across = new Uint32Array(width), down = new Uint32Array(height);
  for (let x = 0; x < rect.width; x++) across[column[x] = Math.floor((x * width) / rect.width)]++;
  for (let y = 0; y < rect.height; y++) {
    const to = Math.floor((y * height) / rect.height), row = to * width;
    const from = (rect.y + y) * image.width + rect.x;
    down[to]++;
    for (let x = 0; x < rect.width; x++) out[row + column[x]] += plane[from + x];
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[y * width + x] /= (across[x] * down[y]) || 1;
  return out;
}

/** Every plane's `rect` at this size, to be changed freely. A coarse copy of the whole picture is kept, as each render asks for the same one. */
function reducedPlanes(image: LinearImage, rect: ReturnType<typeof cropRect>, width: number, height: number): Float32Array[] {
  const make = (): Float32Array[] => image.planes.map(p => reduce(image, p, rect, width, height));
  if (rect.width !== image.width || rect.height !== image.height || Math.max(width, height) > COARSE) return make();
  const { small } = measuredOf(image), key = `${width}x${height}`;
  let kept = small.get(key);
  if (!kept) small.set(key, kept = make());
  return kept.map(p => p.slice());
}

function cropped(image: LinearImage, crop: Recipe['crop']): LinearImage {
  if (!crop) return image;
  const rect = cropRect(image, crop);
  return {
    width: rect.width,
    height: rect.height,
    planes: image.planes.map(plane => {
      const out = new Float32Array(rect.width * rect.height);
      for (let y = 0; y < rect.height; y++) {
        const from = (rect.y + y) * image.width + rect.x;
        out.set(plane.subarray(from, from + rect.width), y * rect.width);
      }
      return out;
    }),
  };
}

/** How one plane's values are changed: `value * scale + shift`. */
interface Change { scale: number; shift: number }

/** How many sky noises green must stand over both red and blue before it is taken for a cast. */
const GREEN_MARGIN = 2;

/**
 * Takes green out where it is brighter than both red and blue. Real objects are not green (an oxygen nebula is teal, so its
 * green stays level with blue), so what is left over the brighter of the two is a cast. The first `GREEN_MARGIN` noises of it
 * stay, so the sky's own grain, which sits over red and blue about half the time, is not clipped into a magenta tint.
 */
function withoutGreen(image: LinearImage): LinearImage {
  if (image.planes.length !== 3) return image;
  const [r, g, b] = image.planes;
  const margin = GREEN_MARGIN * skyOf(sample(image, g, cropRect(image, null))).madn;
  const out = Float32Array.from(g);
  for (let i = 0; i < out.length; i++) {
    const over = g[i] - Math.max(r[i], b[i]) - margin;
    if (over > 0) out[i] = g[i] - over;
  }
  return { ...image, planes: [r, out, b] };
}

/**
 * The stars of a color picture measured the way the color step measures them, for matching to a star catalog: each one's position
 * and its net light in red, green and blue. Empty for a picture with one plane.
 */
export function colorStarList(image: LinearImage): StarFlux[] {
  if (image.planes.length !== 3) return [];
  const all = cropRect(image, null);
  const skies = image.planes.map(p => skyOf(sample(image, p, all)));
  const level = skies.reduce((s, k) => s + k.median, 0) / 3;
  const shifts = skies.map(k => level - k.median);
  return measureStars(image, shifts, level, level + 10 * Math.max(skies[1].madn, 1e-4));
}

/** The side of the squares the dark sky is looked for in, and the share of them, the darkest, that is taken for it. */
const DARK_BLOCK = 16;
const DARK_SHARE = 0.1;

/**
 * How much red the dark sky is short of once `changes` are made. Glowing hydrogen over much of a picture lifts red's median, so making the
 * medians equal takes red out of the sky that has no gas in it, which turns teal, and the gas itself goes brown. Measured in the
 * darkest squares, against the lower of green and blue, so a sky that is short of blue as well, as beside a galaxy, is left alone.
 */
function missingRed(image: LinearImage, changes: Change[]): number {
  const across = Math.floor(image.width / DARK_BLOCK), down = Math.floor(image.height / DARK_BLOCK);
  const squares: number[][] = [];
  for (let by = 0; by < down; by++) {
    for (let bx = 0; bx < across; bx++) {
      squares.push(image.planes.map((plane, c) => {
        let sum = 0;
        for (let y = by * DARK_BLOCK; y < (by + 1) * DARK_BLOCK; y++) {
          for (let x = bx * DARK_BLOCK; x < (bx + 1) * DARK_BLOCK; x++) sum += plane[y * image.width + x];
        }
        return (sum / (DARK_BLOCK * DARK_BLOCK)) * changes[c].scale + changes[c].shift;
      }));
    }
  }
  const total = (v: number[]): number => v[0] + v[1] + v[2];
  squares.sort((a, b) => total(a) - total(b));
  const dark = squares.slice(0, Math.floor(squares.length * DARK_SHARE));
  if (!dark.length) return 0;
  const [r, g, b] = [0, 1, 2].map(c => middle(dark.map(v => v[c])));
  return Math.max(0, Math.min(g, b) - r);
}

const middle = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1];

/** Evens the sky's color, then scales red and blue so a star like the Sun is as bright in them as in green. */
function colorChanges(image: LinearImage, color: NonNullable<Recipe['color']>): Change[] | null {
  const changes = balanced(image, color);
  if (!changes || !color.neutralSky) return changes;
  const [red, ...rest] = changes;
  return [{ ...red, shift: red.shift + missingRed(image, changes) }, ...rest];
}

function balanced(image: LinearImage, color: NonNullable<Recipe['color']>): Change[] | null {
  if (image.planes.length !== 3) return null;
  const all = cropRect(image, null);
  const skies = image.planes.map(p => skyOf(sample(image, p, all)));
  const level = skies.reduce((s, k) => s + k.median, 0) / 3;
  const sky = skies.map(k => (color.neutralSky ? level : k.median));
  const shifts = skies.map((k, c) => sky[c] - k.median);
  const even = shifts.map(shift => ({ scale: 1, shift }));
  if (color.catalog) {
    const gains = color.catalog;
    return shifts.map((shift, c) => ({ scale: gains[c], shift: sky[c] + (shift - sky[c]) * gains[c] }));
  }
  if (!color.starBalance) return even;

  const floor = sky[1] + 10 * Math.max(skies[1].madn, 1e-4);
  const measured = starGains(image, shifts, sky[1], floor);
  if (measured) return shifts.map((shift, c) => ({ scale: measured[c], shift: sky[c] + (shift - sky[c]) * measured[c] }));

  // Too few clean stars: every pixel well above the sky in green, and not so bright that a channel has run out of room.
  const sums = [0, 0, 0];
  let count = 0;
  const [r, g, b] = image.planes;
  for (let i = 0; i < g.length; i++) {
    const values = [r[i] + shifts[0], g[i] + shifts[1], b[i] + shifts[2]];
    if (values[1] < floor || values[0] > 0.9 || values[1] > 0.9 || values[2] > 0.9) continue;
    for (let c = 0; c < 3; c++) sums[c] += values[c] - sky[c];
    count++;
  }
  if (count < 50 || sums.some(s => s <= 0)) return even;
  return shifts.map((shift, c) => {
    const gain = c === 1 ? 1 : Math.min(2, Math.max(0.5, sums[1] / sums[c]));
    return { scale: gain, shift: sky[c] + (shift - sky[c]) * gain };
  });
}

const MIN_STARS = 30;
/**
 * The color (Gaia BP-RP) of the stars of a field taken together, weighted by their light. They are a little more orange than the Sun: on eight broadband
 * Seestar fields their mean is 0.91 to 1.17, and 0.98 leaves the balance nearest the catalog's. Taking them for white turned a cluster of
 * Sun-colored stars such as M13 blue.
 */
const FIELD_BP_RP = 0.98;

/**
 * Red and blue gains that give the stars, taken together, the color a field of stars has, so a star like the Sun comes out white. Only compact, unclipped stars count (see
 * `measureStars`), so a bright nebula does not pull the balance toward its own color. Null when fewer than `MIN_STARS` qualify.
 */
function starGains(image: LinearImage, shifts: number[], sky: number, floor: number): number[] | null {
  const stars = measureStars(image, shifts, sky, floor);
  if (stars.length < MIN_STARS) return null;
  const totals = [0, 0, 0];
  for (const star of stars) for (let c = 0; c < 3; c++) totals[c] += star.flux[c];
  const clamp = (v: number): number => Math.min(2, Math.max(0.5, v));
  const field = expectedRatios(FIELD_BP_RP);
  return [clamp((field[0] * totals[1]) / totals[0]), 1, clamp((field[2] * totals[1]) / totals[2])];
}

const changed = (image: LinearImage, changes: Change[] | null): LinearImage => (changes
  ? { ...image, planes: image.planes.map((p, c) => p.map(v => v * changes[c].scale + changes[c].shift)) }
  : image);

/**
 * Everything in a recipe that `prepare` reads, so a kept prepared picture is used again only while these stay as they are.
 * A new linear step goes in this list, or its slider shows the old picture.
 */
export function preparedKey(recipe: Recipe): string {
  const { crop, background, color, stars, sharpen, denoise, stretch } = recipe;
  // Of the stretch, only whether there is one matters here: without it the stars are not set aside.
  return JSON.stringify([crop, background, color, stars, sharpen, denoise, stretch !== null]);
}

/**
 * The steps that work on the linear picture. A GraXpert background arrives already removed, and `toolDenoised` is GraXpert's
 * cleaned copy of the picture as cropped and with its background gone, mixed in by the strength (see service.ts).
 */
export function prepare(image: LinearImage, recipe: Recipe, toolDenoised?: LinearImage, starLayer?: LinearImage): LinearImage {
  const out = stepped(image, recipe, toolDenoised, starLayer);
  return recipe.color?.greenCast && recipe.color.greenFull ? withoutAnyGreen(out) : out;
}

/** How many sky noises green may stand over the middle of red and blue. With none, half of the sky's grain is cut and the sky turns magenta. */
const FULL_GREEN_MARGIN = 1;

/** Holds green to the middle of red and blue. After the denoise: clipping the grain first would tint the sky magenta. */
function withoutAnyGreen(image: LinearImage): LinearImage {
  if (image.planes.length !== 3) return image;
  const [r, g, b] = image.planes;
  const margin = FULL_GREEN_MARGIN * skyOf(sample(image, g, cropRect(image, null))).madn;
  return { ...image, planes: [r, g.map((v, i) => Math.min(v, (r[i] + b[i]) / 2 + margin)), b] };
}

function stepped(image: LinearImage, recipe: Recipe, toolDenoised?: LinearImage, starLayer?: LinearImage): LinearImage {
  const done = prepared(image, recipe, toolDenoised);
  const amount = recipe.stars?.reduce ?? 0;
  const putBack = recipe.stars?.putBack ?? null;
  if (putBack !== null && recipe.stretch && recipe.stars?.method === 'starnet' && starLayer) {
    // The starless picture goes on alone; the layer waits to be stretched by itself and put back in `render`.
    const starless = withStarLayer(done, starLayer, 1);
    if (starless) return { ...starless, skySamples: done.skySamples, starLayer };
  }
  if (!(amount > 0)) return done;
  // StarNet's star layer when there is one that fits; else the built-in reduction.
  const fewer = (recipe.stars?.method === 'starnet' && starLayer && withStarLayer(done, starLayer, amount)) || reduceStars(done, amount);
  return { ...fewer, skySamples: done.skySamples };
}

function sharpened(image: LinearImage, recipe: Recipe): LinearImage {
  const s = recipe.sharpen;
  return s && (s.objects > 0 || s.stars > 0) ? sharpen(image, s).image : image;
}

function prepared(image: LinearImage, recipe: Recipe, toolDenoised?: LinearImage): LinearImage {
  let base = cropped(image, recipe.crop);
  if (recipe.background) base = removeBackground(base);
  const changes = recipe.color ? colorChanges(base, recipe.color) : null;
  const colored = (picture: LinearImage): LinearImage => (recipe.color?.greenCast ? withoutGreen(changed(picture, changes)) : changed(picture, changes));
  const out = sharpened(colored(base), recipe);
  const strength = recipe.denoise?.strength ?? 0;
  if (!(strength > 0)) return out;
  const all = cropRect(out, null);
  const skySamples = out.planes.map(p => sample(out, p, all));
  if (!toolDenoised) return { ...denoise(out, strength, recipe.denoise?.sky), skySamples };
  const mixed = { ...base, planes: base.planes.map((p, c) => p.map((v, i) => v + strength * (toolDenoised.planes[c][i] - v))) };
  // A tool's denoise is made from the picture before Sharpen, so here Sharpen follows it.
  return { ...sharpened(colored(mixed), recipe), skySamples };
}

/** The picture as a 0 to 1 FITS, for a program that reads files. */
export function writeFits(out: LinearImage, output: string): void {
  const planes = out.planes.length === 3 ? 3 : 1;
  createFloatFits(output, { width: out.width, height: out.height, planes }, [['ROWORDER', 'TOP-DOWN']]);
  const file = openFloatFits(output);
  try {
    out.planes.forEach((plane, c) => { file.writeRect(c, { x: 0, y: 0, width: out.width, height: out.height }, plane); });
  } finally { file.close(); }
}

function regionRect(all: ReturnType<typeof cropRect>, region: Region): ReturnType<typeof cropRect> {
  const x = Math.min(all.width - 1, Math.round(region.x * all.width)), y = Math.min(all.height - 1, Math.round(region.y * all.height));
  return { x, y, width: Math.max(1, Math.min(all.width - x, Math.round(region.width * all.width))), height: Math.max(1, Math.min(all.height - y, Math.round(region.height * all.height))) };
}

/** A small copy of a picture, for the step thumbnails. */
export function shrink(image: LinearImage, longSide: number): LinearImage {
  const rect = cropRect(image, null);
  const scale = Math.min(1, longSide / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale)), height = Math.max(1, Math.round(image.height * scale));
  return { width, height, planes: image.planes.map(p => reduce(image, p, rect, width, height)) };
}

/** How far over the sky, in stretched brightness, the stretch has moved fully from the colors' own curves to keeping color. */
const KEEP_COLOR_RAMP = 0.2;
/** Linear brightness, in shares of the curve's range, from which a color counts as running out of room. */
const NEAR_CLIP = 0.8;

/**
 * The linked stretch, keeping each pixel's color: the curve brightens the pixel's luminance, and all three colors are
 * multiplied by that same factor, so a star or a bright nebula keeps its hue instead of washing out to white as three
 * separately bent colors do. Near the sky, where the ratio between colors is mostly noise, the pixel stays on the plain
 * curve and moves to the kept color over `KEEP_COLOR_RAMP` above the sky. A pixel with a color close to clipping goes back
 * to the plain curve, since the ratio there is the camera running out of room, not the star's color, and a color pushed
 * past white is desaturated toward the pixel's brightness rather than taking the brightness down.
 */
function keepColor(planes: Float32Array[], curve: Curve, sky: number): void {
  const [r, g, b] = planes, { black, mid } = curve, span = 1 - black;
  for (let i = 0; i < r.length; i++) {
    const lr = (r[i] - black) / span, lg = (g[i] - black) / span, lb = (b[i] - black) / span;
    const pr = mtf(lr, mid), pg = mtf(lg, mid), pb = mtf(lb, mid);
    const lum = (lr + lg + lb) / 3, bright = mtf(lum, mid);
    const top = Math.max(lr, lg, lb);
    const rise = Math.min(1, Math.max(0, (bright - sky) / KEEP_COLOR_RAMP));
    const room = Math.min(1, Math.max(0, (1 - top) / (1 - NEAR_CLIP)));
    const w = lum > 0 ? rise * room : 0;
    if (w === 0) { r[i] = pr; g[i] = pg; b[i] = pb; continue; }
    const k = bright / lum;
    let kr = Math.max(0, lr * k), kg = Math.max(0, lg * k), kb = Math.max(0, lb * k);
    const over = Math.max(kr, kg, kb);
    if (over > 1) {
      const keep = (1 - bright) / (over - bright);
      kr = bright + (kr - bright) * keep; kg = bright + (kg - bright) * keep; kb = bright + (kb - bright) * keep;
    }
    r[i] = pr + w * (kr - pr); g[i] = pg + w * (kg - pg); b[i] = pb + w * (kb - pb);
  }
}

/** Stretches planes in place, and shapes them (`lift`, `shoulder`): everything `render` does to a picture before Adjust. */
function stretchPlanes(planes: Float32Array[], curves: Curve[] | null, stretch: Recipe['stretch']): void {
  if (!curves || !stretch) return;
  if (stretch.linked && planes.length === 3) keepColor(planes, curves[0], stretch.background);
  else {
    planes.forEach((small, c) => {
      const { black, mid } = curves[c];
      for (let i = 0; i < small.length; i++) small[i] = mtf((small[i] - black) / (1 - black), mid);
    });
  }
  if (stretch.lift > 0 || stretch.shoulder > 0) shapeStretched(planes, stretch.background, stretch.lift, stretch.shoulder);
}

/** The long side, in pixels, of the coarse copy the local contrast and the veil are measured on. */
const COARSE = 384;
/** Radius of the local contrast's blur, and of the veil's floor, as shares of the long side. */
const LOCAL_RADIUS = 0.03, VEIL_RADIUS = 0.025;
/** Detail added back by local contrast at full strength, as a multiple of what stands over the blur. */
const LOCAL_GAIN = 1.5;
/** The brightness over the sky at which local contrast is at full strength, and where it fades away toward white (stars). */
const LOCAL_RAMP = 0.1, LOCAL_CAP = 0.75, LOCAL_TOP = 0.97;
/** Brightness (stretched) over which the veil fades out: a floor this high is the body of a nebula, not haze over the sky. */
const VEIL_FROM = 0.2, VEIL_TO = 0.45;

/** A box blur, three times over (close to a bell), the edge carried on as it is. */
function blur(values: Float32Array, width: number, height: number, radius: number): Float32Array {
  const r = Math.max(1, Math.round(radius));
  let src = Float32Array.from(values), dst = new Float32Array(values.length);
  const pass = (length: number, count: number, at: (line: number, i: number) => number): void => {
    for (let line = 0; line < count; line++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += src[at(line, Math.min(length - 1, Math.max(0, k)))];
      for (let i = 0; i < length; i++) {
        dst[at(line, i)] = sum / (2 * r + 1);
        sum += src[at(line, Math.min(length - 1, i + r + 1))] - src[at(line, Math.max(0, i - r))];
      }
    }
  };
  for (let n = 0; n < 3; n++) {
    pass(width, height, (line, i) => line * width + i);
    [src, dst] = [dst, src];
    pass(height, width, (line, i) => i * width + line);
    [src, dst] = [dst, src];
  }
  return src;
}

/** The smallest value within `radius` of each cell. */
function lowest(values: Float32Array, width: number, height: number, radius: number): Float32Array {
  const r = Math.max(1, Math.round(radius)), across = new Float32Array(values.length), out = new Float32Array(values.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let low = Infinity;
    for (let k = Math.max(0, x - r); k <= Math.min(width - 1, x + r); k++) low = Math.min(low, values[y * width + k]);
    across[y * width + x] = low;
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let low = Infinity;
    for (let k = Math.max(0, y - r); k <= Math.min(height - 1, y + r); k++) low = Math.min(low, across[k * width + x]);
    out[y * width + x] = low;
  }
  return out;
}

/** What local contrast and the veil are measured against, on a coarse copy of the whole picture so a region draws as the whole does. */
interface Detail { width: number; height: number; blur: Float32Array; haze: Float32Array; sky: number }

function detailOf(image: LinearImage, all: ReturnType<typeof cropRect>, recipe: Recipe, curves: Curve[] | null): Detail {
  const scale = Math.min(1, COARSE / Math.max(all.width, all.height));
  const width = Math.max(1, Math.round(all.width * scale)), height = Math.max(1, Math.round(all.height * scale));
  const planes = reducedPlanes(image, all, width, height);
  stretchPlanes(planes, curves, recipe.stretch);
  const lum = new Float32Array(width * height);
  for (let i = 0; i < lum.length; i++) lum[i] = planes.reduce((sum, p) => sum + p[i], 0) / planes.length;
  const sky = recipe.stretch?.background ?? Float32Array.from(lum).sort()[lum.length >> 1];
  const long = Math.max(width, height), veil = recipe.adjust.veil;
  // The haze is what the picture never drops under, as seen from far off: the lowest of the neighborhood, smoothed.
  const floor = veil > 0 ? blur(lowest(lum, width, height, VEIL_RADIUS * long), width, height, VEIL_RADIUS * long) : new Float32Array(lum.length);
  const faint = (v: number): number => { const t = Math.min(1, Math.max(0, (v - VEIL_FROM) / (VEIL_TO - VEIL_FROM))); return 1 - t * t * (3 - 2 * t); };
  const haze = Float32Array.from(floor, v => Math.max(0, v - sky) * faint(v));
  // The blur is of the picture with its veil already gone and its stars held down, so a star leaves no dark ring round it.
  const calm = Float32Array.from(lum, (v, i) => Math.min(LOCAL_CAP, Math.max(0, v - veil * haze[i])));
  return { width, height, blur: blur(calm, width, height, LOCAL_RADIUS * long), haze, sky };
}

/** The coarse map at a place in the picture: `x` and `y` are shares of the width and the height. */
function sampleDetail(map: Float32Array, d: Pick<Detail, 'width' | 'height'>, x: number, y: number): number {
  const fx = Math.min(d.width - 1, Math.max(0, x * d.width - 0.5)), fy = Math.min(d.height - 1, Math.max(0, y * d.height - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(d.width - 1, x0 + 1), y1 = Math.min(d.height - 1, y0 + 1);
  const tx = fx - x0, ty = fy - y0;
  const top = map[y0 * d.width + x0] * (1 - tx) + map[y0 * d.width + x1] * tx;
  const bottom = map[y1 * d.width + x0] * (1 - tx) + map[y1 * d.width + x1] * tx;
  return top * (1 - ty) + bottom * ty;
}

/**
 * Local contrast and the veil, on the stretched planes in place. The veil takes the broad haze off every color; local contrast
 * adds what stands over the picture's own blur back to the brightness, in full over `LOCAL_RAMP` above the sky and not at all
 * in the sky (that would be grain) or toward white (a star), and every color moves with it so the hue is kept.
 * With `places`, the planes hold only those pixels of the frame.
 */
function finishDetail(planes: Float32Array[], { width, height, rect, all }: Frame, places: Uint32Array | null, d: Detail, adjust: Recipe['adjust']): void {
  for (let i = 0; i < planes[0].length; i++) {
    const at = places ? places[i] : i, x = at % width, y = (at - x) / width;
    const v = (rect.y + ((y + 0.5) * rect.height) / height) / all.height, u = (rect.x + ((x + 0.5) * rect.width) / width) / all.width;
    if (adjust.veil > 0) {
      const lower = adjust.veil * sampleDetail(d.haze, d, u, v);
      for (const p of planes) p[i] = Math.max(0, p[i] - lower);
    }
    if (adjust.localContrast <= 0) continue;
    let lum = 0;
    for (const p of planes) lum += p[i];
    lum /= planes.length;
    if (lum <= 1e-6) continue;
    const rise = Math.min(1, Math.max(0, (lum - d.sky) / LOCAL_RAMP)) * (1 - smoothstep(LOCAL_CAP, LOCAL_TOP, lum));
    // In the sky and in a star nothing is added, so there is no need to look the blur up.
    const added = rise === 0 ? 0 : adjust.localContrast * LOCAL_GAIN * (lum - sampleDetail(d.blur, d, u, v)) * rise;
    const target = Math.min(1, Math.max(0, lum + added));
    const k = target / lum;
    for (const p of planes) p[i] = Math.min(1, p[i] * k);
  }
}

/** Stars put back on their own: the share of the layer's brightest value under which a pixel is not a star, which part of the stars sets white, and how far the curve bends at full strength. */
const STAR_FLOOR = 0.02, STAR_QUANTILE = 0.9, STAR_MID_DEPTH = 0.45;

/** The linear brightness of a typical star core in the layer, which the stretch sets at white. Sampled on a fixed stride, so it is the same for every size of preview. */
export function starPeak(layer: LinearImage): number {
  const n = layer.planes[0].length, count = layer.planes.length;
  const lum = (i: number): number => { let sum = 0; for (const p of layer.planes) sum += p[i]; return sum / count; };
  let top = 0;
  for (let i = 0; i < n; i++) top = Math.max(top, lum(i));
  if (!(top > 0)) return 0;
  const step = Math.max(1, Math.floor(n / 200_000)), values: number[] = [];
  for (let i = 0; i < n; i += step) { const v = lum(i); if (v > STAR_FLOOR * top) values.push(v); }
  if (values.length === 0) return top;
  values.sort((a, b) => a - b);
  return values[Math.floor(STAR_QUANTILE * (values.length - 1))];
}

/** Stretches the star layer's planes (already reduced to the picture's size) and lays them over the stretched starless planes as light does: the dark parts add nothing. `keep` is what Reduce stars leaves. */
function putStarsBack(planes: Float32Array[], stars: Float32Array[], peak: number, putBack: number, keep: number): void {
  if (!(peak > 0)) return;
  const mid = 0.5 - STAR_MID_DEPTH * putBack;
  for (let c = 0; c < planes.length; c++) {
    const under = planes[c], over = stars[c];
    for (let i = 0; i < under.length; i++) {
      const lit = mtf(Math.min(1, Math.max(0, over[i] / peak)), mid) * keep;
      under[i] = 1 - (1 - under[i]) * (1 - lit);
    }
  }
}

const smoothstep = (a: number, b: number, v: number): number => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** The stretched brightness from which a core is brought down, and the one it is kept under. */
const CORE_LOW = 0.6, CORE_HIGH = 0.9;
/** What is smaller than this, as a share of the long side, is a star and no core. Inside a core its own peak has to count, so there only the smallest stars are left out. */
const CORE_SMALL = 0.01, CORE_FINE = 0.003;
/**
 * Where a core's own peak comes to count: by the broad light there, in multiples of where a core starts. At half strength only inside a
 * broad core. At full strength also for a small one, such as a galaxy's, which sits on the glow of its galaxy. A star has less round it (0.22 at most, in M45).
 */
const CORE_PEAK = [1, 2], CORE_PEAK_FULL = [0.24, 0.64];
/** How many times as bright as the broad light round it a peak may be and still be a small core, and from where it is surely a star. Cores have 3 to 9, stars 15 and more. */
const CORE_STEEP = [10, 14];

/**
 * The picture with its bright core brought into the range of the stretch. A core can be a hundred times as bright as the gas round
 * it, and any curve that shows the gas makes it one white patch. So its broad light, on a coarse copy without stars, is brought
 * down before the stretch, and what stands out in it stands out as much as before. All colors go by the same factor, which keeps
 * the hue. A picture with no such core is given back as it is.
 */
function openCore(image: LinearImage, stretch: NonNullable<Recipe['stretch']>, curves: Curve[]): LinearImage {
  const share = stretch.coreDetail;
  if (!(share > 0)) return image;
  const known = measuredOf(image), key = JSON.stringify(stretch);
  if (known.core?.key === key) return known.core.image;
  const all = cropRect(image, null), scale = Math.min(1, COARSE / Math.max(all.width, all.height));
  const width = Math.max(1, Math.round(all.width * scale)), height = Math.max(1, Math.round(all.height * scale)), long = Math.max(width, height);
  const planes = reducedPlanes(image, all, width, height);
  const light = new Float32Array(width * height);
  planes.forEach((p, c) => { for (let i = 0; i < light.length; i++) light[i] += Math.max(0, p[i] - curves[c].black) / (1 - curves[c].black) / planes.length; });
  // The lowest near each place and then the highest of those: what is smaller than the square is gone, the rest is as it was.
  const without = (size: number): Float32Array => blur(lowest(lowest(light, width, height, size * long).map(v => -v), width, height, size * long).map(v => -v), width, height, size * long);
  const broad = without(CORE_SMALL), fine = without(CORE_FINE);
  // The linear light that the stretch draws at a brightness.
  const mid = curves.reduce((sum, c) => sum + c.mid, 0) / curves.length;
  const drawnAt = (level: number): number => {
    let from = 0, to = 1;
    for (let n = 0; n < 40; n++) { const x = (from + to) / 2; if (shapeLevel(mtf(x, mid), stretch.background, stretch.lift, stretch.shoulder) < level) from = x; else to = x; }
    return from;
  };
  const start = drawnAt(CORE_LOW), room = Math.log(drawnAt(CORE_HIGH) / start);
  const more = Math.max(0, 2 * share - 1), [from, to] = CORE_PEAK.map((v, n) => v + more * (CORE_PEAK_FULL[n] - v));
  // The highest near each place, so that the whole of a star goes by its peak and no ring is left in its glow.
  const peak = more > 0 ? blur(lowest(fine.map(v => -v), width, height, CORE_SMALL * long).map(v => -v), width, height, CORE_FINE * long) : fine;
  let found = false;
  const gain = broad.map((v, i) => {
    if (!(v > from * start)) return 1;
    const core = 1 - Math.min(1, 4 * more) * smoothstep(CORE_STEEP[0], CORE_STEEP[1], peak[i] / v);
    const over = Math.log(v / start) + core * Math.min(1, (v / start - from) / (to - from)) * Math.max(0, Math.log(fine[i] / v));
    if (!(over > 0)) return 1;
    found = true;
    // As steep as before where it starts, and never past the room there is.
    return Math.exp(share * ((room * over) / (room + over) - over));
  });
  let out = image;
  if (found) {
    out = { ...image, planes: image.planes.map(p => Float32Array.from(p)) };
    // The sky the stretch goes by is the picture's own.
    out.skySamples = image.skySamples ?? image.planes.map(p => sample(image, p, all));
    const map = { width, height };
    for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
      const k = sampleDetail(gain, map, (x + 0.5) / image.width, (y + 0.5) / image.height);
      if (k === 1) continue;
      const i = y * image.width + x;
      out.planes.forEach((p, c) => { p[i] = curves[c].black + (p[i] - curves[c].black) * k; });
    }
  }
  known.core = { key, image: out };
  return out;
}

/** The part of the picture being drawn, and the size it is drawn at. */
interface Frame { width: number; height: number; rect: ReturnType<typeof cropRect>; all: ReturnType<typeof cropRect> }

/** The planes and the stars of a frame before the stretch, all of its pixels or only those at `places`. */
interface Source { planes: Float32Array[]; stars: Float32Array[] | null; places: Uint32Array | null }

/** Stretches and finishes a source in place, up to and with the tone and saturation of Adjust. */
function drawn(image: LinearImage, recipe: Recipe, curves: Curve[] | null, frame: Frame, { planes, stars, places }: Source): Uint16Array {
  stretchPlanes(planes, curves, recipe.stretch);
  const { brightness, contrast, saturation, localContrast, veil } = recipe.adjust;
  if (localContrast > 0 || veil > 0) finishDetail(planes, frame, places, detailOf(image, frame.all, recipe, curves), recipe.adjust);
  if (stars && image.starLayer && recipe.stars && recipe.stars.putBack !== null) {
    putStarsBack(planes, stars, measuredOf(image).starPeak ??= starPeak(image.starLayer), recipe.stars.putBack, 1 - recipe.stars.reduce);
  }
  // Brightness bends the middle and leaves black and white where they are.
  const bend = 0.5 - 0.35 * brightness, gain = 1 + 0.8 * contrast;
  const tone = (v: number): number => (mtf(v, bend) - 0.5) * gain + 0.5;
  const count = planes[0].length, rgb = new Uint16Array(count * 3);
  for (let i = 0; i < count; i++) {
    const r = tone(planes[0][i]), g = planes[1] ? tone(planes[1][i]) : r, b = planes[2] ? tone(planes[2][i]) : r;
    const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    rgb[i * 3] = Math.round(Math.min(1, Math.max(0, gray + (r - gray) * saturation)) * 65535);
    rgb[i * 3 + 1] = Math.round(Math.min(1, Math.max(0, gray + (g - gray) * saturation)) * 65535);
    rgb[i * 3 + 2] = Math.round(Math.min(1, Math.max(0, gray + (b - gray) * saturation)) * 65535);
  }
  return rgb;
}

/**
 * A prepared picture as 16-bit RGB, its long side at most `longSide`, or full size when null. With a `region`, only that
 * part of it, stretched as the whole picture is.
 */
export function render(prepared: LinearImage, recipe: Recipe, longSide: number | null, region: Region | null = null): Rendered {
  const curves = recipe.stretch ? stretchCurves(prepared, recipe.stretch) : null;
  const image = recipe.stretch && curves ? openCore(prepared, recipe.stretch, curves) : prepared;
  const all = cropRect(image, null);
  const rect = region ? regionRect(all, region) : all;
  const scale = longSide ? Math.min(1, longSide / Math.max(rect.width, rect.height)) : 1;
  const width = Math.max(1, Math.round(rect.width * scale)), height = Math.max(1, Math.round(rect.height * scale));
  const frame: Frame = { width, height, rect, all };
  const planes = reducedPlanes(image, rect, width, height), layer = image.starLayer;
  const stars = layer && recipe.stretch && recipe.stars && recipe.stars.putBack !== null ? layer.planes.map(p => reduce(layer, p, rect, width, height)) : null;
  const protect = recipe.stretch !== null && recipe.stretch.coreProtect > 0;
  // Drawing changes the planes in place, and holding the core back starts from them again.
  const before = protect ? planes.map(p => p.slice()) : planes;
  const rgb = drawn(image, recipe, curves, frame, { planes, stars, places: null });
  if (protect) holdCore(rgb, image, recipe, frame, before, stars);
  const { starColor, gasColor, skyCut, skyDark } = recipe.adjust;
  if (starColor > 0) {
    const k = width / rect.width;
    fixStarColors(rgb, width, height, starColor, k);
    fixStarGlow(rgb, width, height, starColor, starsIn(image, recipe, curves).map(s => ({ x: (s.x - rect.x) * k - 0.5, y: (s.y - rect.y) * k - 0.5, radius: s.radius * k })));
  }
  if (gasColor > 0 && image.planes.length === 3) {
    const gas = gasIn(image, all, recipe, curves);
    for (let y = 0; y < height; y++) {
      const v = (rect.y + ((y + 0.5) * rect.height) / height) / all.height;
      for (let x = 0; x < width; x++) {
        const u = (rect.x + ((x + 0.5) * rect.width) / width) / all.width;
        const red = gasColor * sampleDetail(gas.red, gas, u, v), even = gasColor * sampleDetail(gas.even, gas, u, v);
        if (red > 0 || even !== 0) addGasColor(rgb, (y * width + x) * 3, red, even, sampleDetail(gas.light, gas, u, v));
      }
    }
  }
  if (skyCut > 0 || skyDark > 0) {
    const levels = skyLevels(image, all, recipe, curves);
    darkenSky(rgb, Math.max(skyCut > 0 ? blackPoint(levels, skyCut) : 0, gentleBlackPoint(levels, skyDark)));
  }
  return { rgb, width, height };
}

/** The stretch the bright core is given instead: a low sky and no shaping, which leaves the top of the range room. */
const CORE_SKY = 0.025;

/**
 * Brings the bright core back from a gentle stretch: by `openHighlights`, or, as older recipes ask, blended in where the core
 * is, found on a coarse copy of the whole so a region draws as the whole does. The gentle stretch is drawn only for the pixels
 * that take something from it, which is a small part of most pictures.
 */
function holdCore(rgb: Uint16Array, image: LinearImage, recipe: Recipe, frame: Frame, planes: Float32Array[], stars: Float32Array[] | null): void {
  const { width, height, rect, all } = frame;
  const stretch = recipe.stretch as NonNullable<Recipe['stretch']>;
  const bare: Recipe = { ...recipe, stretch: { ...stretch, coreProtect: 0, coreDetail: 0 }, adjust: { ...recipe.adjust, skyCut: 0, skyDark: 0, starColor: 0, gasColor: 0 } };
  const soft = { ...stretch, coreProtect: 0, background: CORE_SKY, lift: 0, shoulder: 0 };
  const gentleAt = (places: Uint32Array): Uint16Array => {
    const only = (p: Float32Array): Float32Array => Float32Array.from(places, i => p[i]);
    return drawn(image, { ...bare, stretch: soft }, stretchCurves(image, soft), frame, { planes: planes.map(only), stars: stars && stars.map(only), places });
  };
  if (stretch.coreCurve) {
    const places = highlights(rgb);
    if (places.length > 0) openHighlights(rgb, places, gentleAt(places), stretch.coreProtect);
    return;
  }
  const coarse = render(image, bare, COARSE);
  const mask = coreMask(coarse.rgb, coarse.width, coarse.height, blur);
  if (!mask.some(v => v > 0)) return;
  const share = new Float64Array(width * height);
  let count = 0;
  for (let y = 0; y < height; y++) {
    const v = (rect.y + ((y + 0.5) * rect.height) / height) / all.height;
    for (let x = 0; x < width; x++) {
      const k = stretch.coreProtect * sampleDetail(mask, coarse, (rect.x + ((x + 0.5) * rect.width) / width) / all.width, v);
      if (k !== 0) { share[y * width + x] = k; count++; }
    }
  }
  const places = new Uint32Array(count);
  for (let i = 0, n = 0; i < share.length; i++) if (share[i] !== 0) places[n++] = i;
  const gentle = gentleAt(places);
  for (let n = 0; n < count; n++) {
    const i = places[n] * 3, k = share[places[n]];
    for (let c = 0; c < 3; c++) rgb[i + c] = Math.round(rgb[i + c] * (1 - k) + gentle[n * 3 + c] * k);
  }
}

/** The black point is measured on a grid of parts over the full-size picture, this many each way, with this many pixels a side from each. */
const SKY_PARTS = 16, SKY_PER_PART = 20;

/** Every this many pixels each way is enough to find a large star. */
const LARGE_STAR_STEP = 2;

/** The large stars of the full-size picture, so that a star's glow is the same in a preview, a part and the export. */
function starsIn(image: LinearImage, recipe: Recipe, curves: Curve[] | null): LargeStar[] {
  const across = Math.floor(image.width / LARGE_STAR_STEP), down = Math.floor(image.height / LARGE_STAR_STEP);
  const samples = image.planes.map(plane => {
    const out = new Float32Array(across * down);
    for (let y = 0; y < down; y++) for (let x = 0; x < across; x++) out[y * across + x] = plane[y * LARGE_STAR_STEP * image.width + x * LARGE_STAR_STEP];
    return out;
  });
  stretchPlanes(samples, curves, recipe.stretch);
  return largeStars(samples[0].map((_, i) => samples.reduce((sum, p) => sum + p[i], 0) / samples.length), across, down, LARGE_STAR_STEP);
}

/** Faint gas is measured on a grid with this long side, from this many pixels each way in each cell. */
const GAS_COARSE = 192, GAS_PER_CELL = 6;
/** A red patch narrower than twice this many cells, and one, is the glow of a warm star and not gas. */
const GAS_NARROW = 2;

/** What the whole picture's faint gas is given (`gasChange`), and the light round each place, measured on the full-size picture so that a part draws as the whole does. */
function gasIn(image: LinearImage, all: ReturnType<typeof cropRect>, recipe: Recipe, curves: Curve[] | null): { width: number; height: number; red: Float32Array; even: Float32Array; light: Float32Array } {
  const scale = Math.min(1, GAS_COARSE / Math.max(all.width, all.height));
  const width = Math.max(1, Math.round(all.width * scale)), height = Math.max(1, Math.round(all.height * scale));
  const across = width * GAS_PER_CELL, down = height * GAS_PER_CELL;
  const at = (i: number, side: number, n: number): number => Math.min(n - 1, Math.floor(((i + 0.5) * n) / side));
  const samples = image.planes.map(plane => {
    const out = new Float32Array(across * down);
    for (let y = 0; y < down; y++) {
      const row = (all.y + at(y, down, all.height)) * image.width + all.x;
      for (let x = 0; x < across; x++) out[y * across + x] = plane[row + at(x, across, all.width)];
    }
    return out;
  });
  stretchPlanes(samples, curves, recipe.stretch);
  const { brightness, contrast, saturation } = recipe.adjust;
  const bend = 0.5 - 0.35 * brightness, gain = 1 + 0.8 * contrast;
  for (let i = 0; i < across * down; i++) {
    const [r, g, b] = samples.map(p => (mtf(p[i], bend) - 0.5) * gain + 0.5), gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    [r, g, b].forEach((v, c) => { samples[c][i] = Math.min(1, Math.max(0, gray + (v - gray) * saturation)); });
  }
  // The darker middle of each cell's pixels: what is there without its stars, and with the grain evened out.
  const count = GAS_PER_CELL * GAS_PER_CELL, from = count >> 2, to = (count * 5) >> 3, cell = new Float32Array(count);
  const calm = samples.map(p => {
    const out = new Float32Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      for (let j = 0; j < count; j++) cell[j] = p[(y * GAS_PER_CELL + Math.floor(j / GAS_PER_CELL)) * across + x * GAS_PER_CELL + (j % GAS_PER_CELL)];
      cell.sort();
      let sum = 0;
      for (let j = from; j < to; j++) sum += cell[j];
      out[y * width + x] = sum / (to - from);
    }
    return blur(out, width, height, 1);
  });
  const patches = calm[0].map((r, i) => gasShare(r, calm[1][i], calm[2][i]));
  // Shrunk and grown back: what is too narrow does not come back.
  const shrunk = lowest(patches, width, height, GAS_NARROW).map(v => -v);
  const broad = blur(lowest(shrunk, width, height, GAS_NARROW).map(v => -v), width, height, 1);
  const change = Array.from(broad, (share, i) => gasChange(calm[0][i], calm[1][i], calm[2][i], share));
  return {
    width, height,
    red: Float32Array.from(change, c => c.red),
    even: Float32Array.from(change, c => c.even),
    light: calm[0].map((r, i) => (r + calm[1][i] + calm[2][i]) / 3),
  };
}

/** Finished brightnesses of pixels taken from the full-size picture, part by part, without the steps that leave the sky alone. */
function skyLevels(image: LinearImage, all: ReturnType<typeof cropRect>, recipe: Recipe, curves: Curve[] | null): number[][] {
  const side = SKY_PARTS * SKY_PER_PART;
  const at = (i: number, n: number): number => Math.min(n - 1, Math.floor(((i + 0.5) * n) / side));
  const samples = image.planes.map(plane => {
    const out = new Float32Array(side * side);
    for (let y = 0; y < side; y++) {
      const row = (all.y + at(y, all.height)) * image.width + all.x;
      for (let x = 0; x < side; x++) out[y * side + x] = plane[row + at(x, all.width)];
    }
    return out;
  });
  stretchPlanes(samples, curves, recipe.stretch);
  const { brightness, contrast } = recipe.adjust;
  const bend = 0.5 - 0.35 * brightness, gain = 1 + 0.8 * contrast;
  const parts: number[][] = Array.from({ length: SKY_PARTS * SKY_PARTS }, () => []);
  for (let i = 0; i < side * side; i++) {
    let sum = 0;
    for (const p of samples) sum += Math.min(1, Math.max(0, (mtf(p[i], bend) - 0.5) * gain + 0.5));
    parts[Math.floor(Math.floor(i / side) / SKY_PER_PART) * SKY_PARTS + Math.floor((i % side) / SKY_PER_PART)].push(sum / samples.length);
  }
  return parts;
}
