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
import { denoise } from './denoise.js';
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
}

export interface Rendered { rgb: Uint16Array; width: number; height: number }

/**
 * Raise when the same picture and recipe would give a different result. The Mac's Swift copy (`ImageEdit.version` in the
 * NebulisStacking package) carries the same number and its tests fail when the two differ. Regenerate the shared fixtures with
 * `npx tsx scripts/gen-processing-fixtures.ts`.
 */
export const IMAGE_EDIT_VERSION = 1;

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
  if (!(hi > lo)) throw new StackingError('unsupported', 'the picture is blank');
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
  samples.sort((a, b) => a - b);
  const median = samples[samples.length >> 1] ?? 0;
  const deviations = samples.map(s => Math.abs(s - median)).sort((a, b) => a - b);
  return { median, madn: 1.4826 * (deviations[deviations.length >> 1] ?? 0) };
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
export function stretchCurves(image: LinearImage, rect: ReturnType<typeof cropRect>, stretch: NonNullable<Recipe['stretch']>): Curve[] {
  const samples = image.skySamples ?? image.planes.map(p => sample(image, p, rect));
  const curve = (values: number[]): Curve => {
    const { median, madn } = skyOf([...values]);
    const black = Math.max(0, median - stretch.blackSigma * madn);
    const x = Math.min(1 - 1e-6, Math.max(1e-6, (median - black) / (1 - black)));
    const t = stretch.background;
    const mid = (x * (t - 1)) / (2 * t * x - t - x);
    return { black, mid: Math.min(1 - 1e-6, Math.max(1e-6, mid)) };
  };
  if (stretch.linked) {
    const one = curve(samples.flat());
    return image.planes.map(() => one);
  }
  return samples.map(curve);
}

/** The plane's `rect`, averaged down to `width` by `height`. */
function reduce(image: LinearImage, plane: Float32Array, rect: ReturnType<typeof cropRect>, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height), count = new Uint32Array(width * height);
  const column = new Int32Array(rect.width);
  for (let x = 0; x < rect.width; x++) column[x] = Math.floor((x * width) / rect.width);
  for (let y = 0; y < rect.height; y++) {
    const row = Math.floor((y * height) / rect.height) * width;
    const from = (rect.y + y) * image.width + rect.x;
    for (let x = 0; x < rect.width; x++) { out[row + column[x]] += plane[from + x]; count[row + column[x]]++; }
  }
  for (let i = 0; i < out.length; i++) out[i] /= count[i] || 1;
  return out;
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

/** Evens the sky's color, then scales red and blue so the average star is as bright in them as in green. */
function colorChanges(image: LinearImage, color: NonNullable<Recipe['color']>): Change[] | null {
  if (image.planes.length !== 3) return null;
  const all = cropRect(image, null);
  const skies = image.planes.map(p => skyOf(sample(image, p, all)));
  const level = skies.reduce((s, k) => s + k.median, 0) / 3;
  const sky = skies.map(k => (color.neutralSky ? level : k.median));
  const shifts = skies.map((k, c) => sky[c] - k.median);
  const even = shifts.map(shift => ({ scale: 1, shift }));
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

const STAR_RADIUS = 3, RING_IN = 6, RING_OUT = 9, MIN_STARS = 30, MAX_STARS = 20000;

/**
 * Red and blue gains that make the stars, taken together, as bright in them as in green, from aperture photometry: each star's light
 * inside `STAR_RADIUS` less its own local sky, the median of a ring around it. Only compact, unclipped stars count, so a
 * bright nebula, which fills the ring as much as the middle, does not pull the balance toward its own color. Null when
 * fewer than `MIN_STARS` stars qualify.
 */
function starGains(image: LinearImage, shifts: number[], sky: number, floor: number): number[] | null {
  const { width, height, planes } = image, [, g] = planes, edge = RING_OUT + 1;
  const totals = [0, 0, 0];
  let stars = 0;
  const ring: number[][] = [[], [], []];
  for (let y = edge; y < height - edge && stars < MAX_STARS; y++) {
    for (let x = edge; x < width - edge; x++) {
      const i = y * width + x, peak = g[i] + shifts[1];
      if (peak < floor) continue;
      let isPeak = true;
      for (let dy = -2; dy <= 2 && isPeak; dy++) for (let dx = -2; dx <= 2; dx++) if ((dx || dy) && g[i + dy * width + dx] > g[i]) { isPeak = false; break; }
      if (!isPeak) continue;
      ring.forEach(r => { r.length = 0; });
      const flux = [0, 0, 0];
      let clipped = false, area = 0;
      for (let dy = -RING_OUT; dy <= RING_OUT; dy++) {
        for (let dx = -RING_OUT; dx <= RING_OUT; dx++) {
          const d2 = dx * dx + dy * dy, j = i + dy * width + dx;
          if (d2 <= STAR_RADIUS * STAR_RADIUS) {
            area++;
            for (let c = 0; c < 3; c++) { const v = planes[c][j] + shifts[c]; if (v > 0.9) clipped = true; flux[c] += v; }
          } else if (d2 >= RING_IN * RING_IN && d2 <= RING_OUT * RING_OUT) {
            for (let c = 0; c < 3; c++) ring[c].push(planes[c][j] + shifts[c]);
          }
        }
      }
      if (clipped) continue;
      const local = ring.map(r => r.sort((a, b) => a - b)[r.length >> 1]);
      // Compact: the star stands as far above its own ring as the floor is above the sky, and most of its height above the
      // sky is its own, so a bright patch of nebula is not taken for a star.
      const rise = peak - local[1];
      if (rise < floor - sky || rise < 0.5 * (peak - sky)) continue;
      const net = flux.map((f, c) => f - area * local[c]);
      if (net.some(n => n <= 0)) continue;
      for (let c = 0; c < 3; c++) totals[c] += net[c];
      stars++;
    }
  }
  if (stars < MIN_STARS) return null;
  const clamp = (v: number): number => Math.min(2, Math.max(0.5, v));
  return [clamp(totals[1] / totals[0]), 1, clamp(totals[1] / totals[2])];
}

const changed = (image: LinearImage, changes: Change[] | null): LinearImage => (changes
  ? { ...image, planes: image.planes.map((p, c) => p.map(v => v * changes[c].scale + changes[c].shift)) }
  : image);

/**
 * The steps that work on the linear picture. A GraXpert background arrives already removed, and `toolDenoised` is GraXpert's
 * cleaned copy of the picture as cropped and with its background gone, mixed in by the strength (see service.ts).
 */
export function prepare(image: LinearImage, recipe: Recipe, toolDenoised?: LinearImage): LinearImage {
  let base = cropped(image, recipe.crop);
  if (recipe.background) base = removeBackground(base);
  const changes = recipe.color ? colorChanges(base, recipe.color) : null;
  const out = changed(base, changes);
  const strength = recipe.denoise?.strength ?? 0;
  if (!(strength > 0)) return out;
  const all = cropRect(out, null);
  const skySamples = out.planes.map(p => sample(out, p, all));
  if (!toolDenoised) return { ...denoise(out, strength), skySamples };
  const mixed = { ...base, planes: base.planes.map((p, c) => p.map((v, i) => v + strength * (toolDenoised.planes[c][i] - v))) };
  return { ...changed(mixed, changes), skySamples };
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

/**
 * A prepared picture as 16-bit RGB, its long side at most `longSide`, or full size when null. With a `region`, only that
 * part of it, stretched as the whole picture is.
 */
export function render(image: LinearImage, recipe: Recipe, longSide: number | null, region: Region | null = null): Rendered {
  const all = cropRect(image, null);
  const rect = region ? regionRect(all, region) : all;
  const scale = longSide ? Math.min(1, longSide / Math.max(rect.width, rect.height)) : 1;
  const width = Math.max(1, Math.round(rect.width * scale)), height = Math.max(1, Math.round(rect.height * scale));
  const curves = recipe.stretch ? stretchCurves(image, all, recipe.stretch) : null;
  const planes = image.planes.map(p => reduce(image, p, rect, width, height));
  if (curves && recipe.stretch?.linked && planes.length === 3) keepColor(planes, curves[0], recipe.stretch.background);
  else if (curves) {
    planes.forEach((small, c) => {
      const { black, mid } = curves[c];
      for (let i = 0; i < small.length; i++) small[i] = mtf((small[i] - black) / (1 - black), mid);
    });
  }
  const { brightness, contrast, saturation } = recipe.adjust;
  // Brightness bends the middle and leaves black and white where they are.
  const bend = 0.5 - 0.35 * brightness, gain = 1 + 0.8 * contrast;
  const tone = (v: number): number => (mtf(v, bend) - 0.5) * gain + 0.5;
  const rgb = new Uint16Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    const r = tone(planes[0][i]), g = planes[1] ? tone(planes[1][i]) : r, b = planes[2] ? tone(planes[2][i]) : r;
    const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    rgb[i * 3] = Math.round(Math.min(1, Math.max(0, gray + (r - gray) * saturation)) * 65535);
    rgb[i * 3 + 1] = Math.round(Math.min(1, Math.max(0, gray + (g - gray) * saturation)) * 65535);
    rgb[i * 3 + 2] = Math.round(Math.min(1, Math.max(0, gray + (b - gray) * saturation)) * 65535);
  }
  return { rgb, width, height };
}
