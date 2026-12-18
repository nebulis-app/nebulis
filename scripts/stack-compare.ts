/**
 * Compares two stacks of the same frames: how far their pixels differ, and each one's sky noise, star width and star signal.
 * It only reads the two files. Signal to noise is for a star's light in a circle of 7 pixels radius.
 *
 *   npm run stack:compare -- a.fit b.fit
 *
 * The second stack may be turned, shifted, flipped or on another scale (Siril writes 0 to 1 and may use another reference):
 * it is lined up by its stars, and its figures are given on the first one's scale.
 */
import { alignStars, apply, type Similarity } from '../server/lib/stacking/align.js';
import { measureLevels } from '../server/lib/stacking/levels.js';
import { findStars, type Star } from '../server/lib/stacking/stars.js';
import type { FrameInfo, PixelSource } from '../server/lib/stacking/types.js';
import { parseFitsHeader } from '../server/lib/fitsParser.js';
import fs from 'node:fs';

interface Picture { width: number; height: number; planes: Float32Array[] }

function readPicture(file: string): Picture {
  const buf = fs.readFileSync(file);
  let end = 0;
  while (buf.toString('latin1', end, end + 8) !== 'END     ') { end += 80; if (end > buf.length) throw new Error(`${file} is not a FITS file`); }
  const start = Math.ceil((end + 80) / 2880) * 2880, v = parseFitsHeader(buf.subarray(0, start)).values;
  const n = (key: string, fallback: number): number => (typeof v[key] === 'number' ? v[key] : fallback);
  const width = n('NAXIS1', 0), height = n('NAXIS2', 0), count = n('NAXIS3', 1), bitpix = n('BITPIX', 0), zero = n('BZERO', 0), scale = n('BSCALE', 1);
  const size = width * height;
  const planes = Array.from({ length: count }, (_, p) => {
    const plane = new Float32Array(size);
    for (let i = 0; i < size; i++) {
      const at = p * size + i;
      plane[i] = (bitpix === -32 ? buf.readFloatBE(start + at * 4) : buf.readInt16BE(start + at * 2)) * scale + zero;
    }
    return plane;
  });
  return { width, height, planes };
}

/** One plane as something the engine's own star finder and level meter can read. */
function sourceOf(p: Picture, plane: Float32Array): PixelSource {
  const info: FrameInfo = {
    width: p.width, height: p.height, bitpix: -32, bzero: 0, bscale: 1, bayer: null, channels: 1,
    exposureSec: null, dateObs: null, object: null, rowOrder: null, dataOffset: 0,
  };
  return { info, read(r, into) { for (let y = 0; y < r.height; y++) into.set(plane.subarray((r.y + y) * p.width + r.x, (r.y + y) * p.width + r.x + r.width), y * r.width); } };
}

function flipped(p: Picture): Picture {
  return { ...p, planes: p.planes.map(plane => {
    const out = new Float32Array(plane.length);
    for (let y = 0; y < p.height; y++) out.set(plane.subarray((p.height - 1 - y) * p.width, (p.height - y) * p.width), y * p.width);
    return out;
  }) };
}

const median = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1] ?? NaN;

/** Solves a small linear system by elimination with pivoting; null when it is singular. */
function solveSmall(a: number[][], b: number[]): number[] | null {
  const n = b.length, m = a.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[pivot][c])) pivot = r;
    [m[c], m[pivot]] = [m[pivot], m[c]];
    if (Math.abs(m[c][c]) < 1e-30) return null;
    for (let r = 0; r < n; r++) if (r !== c) { const f = m[r][c] / m[c][c]; for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k]; }
  }
  return m.map((row, i) => row[n] / row[i]);
}

/**
 * Width of a star from a least-squares fit of a round Gaussian with its own sky to the 13 x 13 pixels around it. A width from
 * moments above a cut (what this used before) hardly moves when the core gets sharper, and hid a fifth of lost sharpness.
 */
function gaussianFwhm(p: Picture, plane: Float32Array, cx: number, cy: number, sky: number, peak: number): number | null {
  const R = 6;
  let A = peak, x0 = cx, y0 = cy, s = 1.2, B = sky;
  for (let iteration = 0; iteration < 30; iteration++) {
    const jtj = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]), jtr = [0, 0, 0, 0, 0];
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        const x = cx + dx, y = cy + dy, ex = x - x0, ey = y - y0, r2 = ex * ex + ey * ey, g = Math.exp(-r2 / (2 * s * s));
        const j = [g, (A * g * ex) / (s * s), (A * g * ey) / (s * s), (A * g * r2) / (s * s * s), 1];
        const miss = plane[y * p.width + x] - (A * g + B);
        for (let i = 0; i < 5; i++) { jtr[i] += j[i] * miss; for (let k = 0; k < 5; k++) jtj[i][k] += j[i] * j[k]; }
      }
    }
    const step = solveSmall(jtj, jtr);
    if (!step) return null;
    A += step[0]; x0 += step[1]; y0 += step[2]; s += step[3]; B += step[4];
    if (!(s > 0.3 && s < 6) || Math.hypot(x0 - cx, y0 - cy) > 2) return null;
    if (Math.abs(step[3]) < 1e-5) break;
  }
  return 2.3548 * s;
}

/** Light of a star (a sum over 7 pixels around it, sky taken off locally) and its width from a Gaussian fit. */
function measureStar(p: Picture, plane: Float32Array, x: number, y: number): { flux: number; fwhm: number } | null {
  const cx = Math.round(x), cy = Math.round(y), R = 7, OUT = 12;
  if (cx < OUT || cy < OUT || cx >= p.width - OUT || cy >= p.height - OUT) return null;
  const ring: number[] = [];
  for (let dy = -OUT; dy <= OUT; dy++) for (let dx = -OUT; dx <= OUT; dx++) if (Math.hypot(dx, dy) > 9) ring.push(plane[(cy + dy) * p.width + cx + dx]);
  const sky = median(ring);
  let peak = 0, flux = 0;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) peak = Math.max(peak, plane[(cy + dy) * p.width + cx + dx] - sky);
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) if (Math.hypot(dx, dy) <= R) flux += plane[(cy + dy) * p.width + cx + dx] - sky;
  const fwhm = gaussianFwhm(p, plane, cx, cy, sky, peak);
  return flux > 0 && fwhm !== null ? { flux, fwhm } : null;
}

/**
 * Noise over the darkest parts, from the difference between neighboring squares of `side` pixels, so nebula and gradients do
 * not count. Given per pixel. With `side` 1 a blurred picture looks less noisy than it is, since neighbors share their noise;
 * at 4 pixels, about a star's width, that advantage is gone and two stacks can be compared.
 */
function noiseAt(p: Picture, plane: Float32Array, side: number): number {
  const B = 64, blocks: { sky: number; noise: number }[] = [];
  const square = (x: number, y: number): number => {
    let sum = 0;
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) sum += plane[(y + j) * p.width + x + i];
    return sum;
  };
  for (let y = B * 2; y + B < p.height - B * 2; y += B) {
    for (let x = B * 2; x + B < p.width - B * 2; x += B) {
      const values: number[] = [], steps: number[] = [];
      for (let j = 0; j < B; j += side) for (let i = 0; i < B; i += side * 2) { const one = square(x + i, y + j); values.push(one); steps.push(Math.abs(square(x + i + side, y + j) - one)); }
      blocks.push({ sky: median(values), noise: (1.4826 * median(steps)) / Math.SQRT2 / side });
    }
  }
  blocks.sort((a, b) => a.sky - b.sky);
  return median(blocks.slice(0, blocks.length >> 2).map(b => b.noise));
}

const [fileA, fileB] = process.argv.slice(2);
if (!fileA || !fileB) { console.error('usage: npm run stack:compare -- a.fit b.fit'); process.exit(2); }
const a = readPicture(fileA);
let b = readPicture(fileB);
if (a.planes.length !== b.planes.length) throw new Error('The two stacks do not have the same number of colors.');
const green = Math.min(1, a.planes.length - 1);
const starsA = findStars(sourceOf(a, a.planes[green])).stars;
const lineUp = (p: Picture): { stars: Star[]; t: Similarity; rms: number; matches: number } | null => {
  const stars = findStars(sourceOf(p, p.planes[green])).stars, found = alignStars(starsA, stars, { maxRms: 2 });
  return found && { stars, t: found.transform, rms: found.rms, matches: found.matches };
};
let fit = lineUp(b);
if (!fit) { b = flipped(b); fit = lineUp(b); if (fit) console.log('the second stack has its rows the other way up'); }
if (!fit) throw new Error('The two stacks could not be lined up.');
const { t } = fit;
console.log(`lined up on ${fit.matches} stars, ${fit.rms.toFixed(3)} px: rotation ${((Math.atan2(t.b, t.a) * 180) / Math.PI).toFixed(3)} deg, shift ${t.tx.toFixed(2)}, ${t.ty.toFixed(2)}`);

const same = a.width === b.width && a.height === b.height && Math.hypot(t.a - 1, t.b) < 1e-4 && Math.hypot(t.tx, t.ty) < 0.05;
a.planes.forEach((plane, c) => {
  const other = b.planes[c], name = a.planes.length === 3 ? ['red', 'green', 'blue'][c] : 'mono';
  if (same) {
    const diffs = new Float32Array(plane.length);
    let close = 0;
    for (let i = 0; i < plane.length; i++) { diffs[i] = Math.abs(plane[i] - other[i]); if (diffs[i] <= 0.5) close++; }
    diffs.sort();
    console.log(`${name}: median difference ${diffs[diffs.length >> 1].toFixed(4)}, within 0.5 ADU ${((100 * close) / plane.length).toFixed(3)}%, largest ${diffs[diffs.length - 1].toFixed(1)}`);
  }
  // The same stars in both, leaving out clipped ones.
  let peak = 0;
  for (const v of plane) if (v > peak) peak = v;
  const pairs = starsA.flatMap(s => {
    if (plane[Math.round(s.y) * a.width + Math.round(s.x)] > peak * 0.8) return [];
    const [x, y] = apply(t, s.x, s.y), one = measureStar(a, plane, s.x, s.y), two = measureStar(b, other, x, y);
    return one && two ? [{ one, two }] : [];
  });
  const scale = median(pairs.map(p => p.one.flux / p.two.flux));
  const row = (label: string, p: Picture, data: Float32Array, pick: (x: typeof pairs[number]) => { flux: number; fwhm: number }, k: number): void => {
    const noise = noiseAt(p, data, 4), sky = measureLevels(sourceOf(p, data)).median[0];
    console.log(`  ${name.padEnd(5)} ${label}: sky ${(sky * k).toFixed(1)}, noise ${(noise * k).toFixed(3)} (pixel to pixel ${(noiseAt(p, data, 1) * k).toFixed(3)}), star width ${median(pairs.map(x => pick(x).fwhm)).toFixed(3)} px, star signal to noise ${median(pairs.map(x => pick(x).flux / (noise * Math.sqrt(Math.PI) * 7))).toFixed(0)}`);
  };
  row('first ', a, plane, x => x.one, 1);
  row('second', b, other, x => x.two, scale);
  console.log(`  ${name.padEnd(5)} ${pairs.length} stars, scale ${scale.toPrecision(5)}`);
});
