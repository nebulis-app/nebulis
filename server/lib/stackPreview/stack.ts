/**
 * The stacked preview of a night (jjmartres/nebulis#105): the kept frames, read at reduced size, laid on the
 * reference frame's stars and averaged with a sigma clip, then stretched. A look at what the night adds up to, not a
 * stack to process: no calibration, no drizzle, nothing written next to the frames.
 *
 * Memory stays at a few planes of the reduced size whatever the number of frames, at the cost of reading each frame
 * twice: the first pass aligns it and keeps a running mean and spread per pixel, the second averages only the values
 * within `kappa` spreads of the other frames' mean (satellites, planes, hot pixels left out).
 */
import fs from 'fs';
import { reduceFitsLinear, type ReducedLinear } from '../fitsReducedRender.js';
import { applyStretch, computeAutoStretch } from '../mtfStretch.js';
import { findStars, matchStars, type Similarity } from './align.js';

export interface StackOptions {
  /** Long side of the reduced frames and of the preview, pixels. */
  size: number;
  kappa?: number;
  read?: (path: string) => Buffer;
}

export interface StackProgress { phase: 'align' | 'stack'; done: number; total: number }

export interface StackResult {
  /** RGB bytes, `width` × `height`, stretched. */
  rgb: Buffer;
  /** The stack before the stretch, one plane per color, `width` × `height`: what a color composite is made from. */
  planes: Float32Array[];
  /** The planes' rows run bottom-up (the file's ROWORDER); `rgb` is already the right way up. */
  flip: boolean;
  width: number;
  height: number;
  channels: number;
  /** Where the cropped picture starts on the reference frame's reduced grid. */
  origin: { x: number; y: number };
  reference: string;
  used: number;
  /** Frames left out, and why (unreadable, another size, not enough stars to align on). */
  skipped: Array<{ path: string; reason: string }>;
}

export class StackError extends Error {}

function luminance(f: ReducedLinear): Float32Array {
  if (f.channels.length === 1) return f.channels[0];
  const n = f.width * f.height;
  const out = new Float32Array(n);
  for (const ch of f.channels) for (let i = 0; i < n; i++) out[i] += ch[i] / f.channels.length;
  return out;
}

/** Median and spread (median absolute deviation) of a plane, from a sample. */
function planeStats(plane: Float32Array): { median: number; spread: number } {
  const step = Math.max(1, Math.floor(plane.length / 50_000));
  const vals = new Float32Array(Math.ceil(plane.length / step));
  let k = 0;
  for (let i = 0; i < plane.length; i += step) vals[k++] = plane[i];
  const v = vals.subarray(0, k).sort();
  const median = v[k >> 1] ?? 0;
  for (let i = 0; i < k; i++) v[i] = Math.abs(v[i] - median);
  v.sort();
  return { median, spread: v[k >> 1] ?? 0 };
}

/**
 * How a frame's values are brought to the reference's, per color: v' = v·scale + offset, so its sky sits at the
 * reference's level with the reference's spread. Frames of other nights (another exposure, the Moon, thinner sky) then
 * average together and are clipped fairly.
 */
interface Normalization { scale: number[]; offset: number[] }

function normalizationTo(ref: Array<{ median: number; spread: number }>, f: ReducedLinear): Normalization {
  const scale: number[] = [], offset: number[] = [];
  f.channels.forEach((ch, c) => {
    const st = planeStats(ch);
    const k = st.spread > 0 && ref[c].spread > 0 ? ref[c].spread / st.spread : 1;
    scale.push(k);
    offset.push(ref[c].median - st.median * k);
  });
  return { scale, offset };
}

/**
 * Lays `frame` on the reference grid: for every reference pixel, the frame's value under it (bilinear), shifted so
 * the frame is normalized to the reference (`norm`). Pixels the frame does not cover are left out.
 */
function forEachWarped(
  f: ReducedLinear, t: Similarity, norm: Normalization,
  visit: (index: number, channel: number, value: number) => void,
): void {
  const { width: w, height: h } = f;
  const s2 = t.a * t.a + t.b * t.b;
  for (let yr = 0; yr < h; yr++) {
    for (let xr = 0; xr < w; xr++) {
      const dx = xr - t.tx, dy = yr - t.ty;
      const x = (t.a * dx + t.b * dy) / s2;
      const y = (-t.b * dx + t.a * dy) / s2;
      if (x < 0 || y < 0 || x > w - 1 || y > h - 1) continue;
      const x0 = Math.min(w - 2, Math.floor(x)), y0 = Math.min(h - 2, Math.floor(y));
      const fx = x - x0, fy = y - y0;
      const i00 = y0 * w + x0;
      const index = yr * w + xr;
      for (let c = 0; c < f.channels.length; c++) {
        const p = f.channels[c];
        const v = (p[i00] * (1 - fx) + p[i00 + 1] * fx) * (1 - fy) + (p[i00 + w] * (1 - fx) + p[i00 + w + 1] * fx) * fy;
        visit(index, c, v * norm.scale[c] + norm.offset[c]);
      }
    }
  }
}

/** Stacks `paths` (best frame first: it is the reference) into one stretched picture. */
export function stackFrames(paths: string[], opts: StackOptions, onProgress: (p: StackProgress) => void = () => {}): StackResult {
  const kappa = opts.kappa ?? 2.5;
  const read = opts.read ?? ((p: string) => fs.readFileSync(p));
  const skipped: StackResult['skipped'] = [];
  const load = (p: string): ReducedLinear | null => {
    try {
      const f = reduceFitsLinear(read(p), opts.size);
      if (!f) skipped.push({ path: p, reason: 'too small to reduce' });
      return f;
    } catch (err) {
      skipped.push({ path: p, reason: err instanceof Error ? err.message : String(err) });
      return null;
    }
  };

  // The reference: the first frame that reads and shows enough stars.
  let refIndex = -1;
  let ref: ReducedLinear | null = null;
  let refStars: ReturnType<typeof findStars> = [];
  for (let i = 0; i < paths.length && !ref; i++) {
    const f = load(paths[i]);
    if (!f) continue;
    const stars = findStars(luminance(f), f.width, f.height);
    if (stars.length < 8) { skipped.push({ path: paths[i], reason: 'too few stars' }); continue; }
    ref = f; refIndex = i; refStars = stars;
  }
  if (!ref) throw new StackError('No frame shows enough stars to align on');
  const { width: W, height: H } = ref;
  const C = ref.channels.length;
  const refStats = ref.channels.map(planeStats);

  const n = new Uint16Array(W * H);
  const mean = Array.from({ length: C }, () => new Float32Array(W * H));
  const m2 = Array.from({ length: C }, () => new Float32Array(W * H));
  const aligned: Array<{ path: string; t: Similarity; norm: Normalization }> = [];
  const identity: Similarity = { a: 1, b: 0, tx: 0, ty: 0 };

  const total = paths.length - refIndex;
  for (let k = refIndex; k < paths.length; k++) {
    onProgress({ phase: 'align', done: k - refIndex, total });
    const p = paths[k];
    const f = k === refIndex ? ref : load(p);
    if (!f) continue;
    if (f.width !== W || f.height !== H || f.channels.length !== C) { skipped.push({ path: p, reason: 'another frame size' }); continue; }
    let t = identity;
    if (k !== refIndex) {
      const match = matchStars(refStars, findStars(luminance(f), W, H));
      if (!match) { skipped.push({ path: p, reason: 'could not align on the stars' }); continue; }
      t = match.transform;
    }
    const norm = normalizationTo(refStats, f);
    aligned.push({ path: p, t, norm });
    // Welford's running mean and spread, per pixel and color.
    forEachWarped(f, t, norm, (i, c, v) => {
      if (c === 0) n[i]++;
      const delta = v - mean[c][i];
      mean[c][i] += delta / n[i];
      m2[c][i] += delta * (v - mean[c][i]);
    });
  }
  if (aligned.length === 0) throw new StackError('No frame could be aligned');

  const sum = Array.from({ length: C }, () => new Float32Array(W * H));
  const kept = Array.from({ length: C }, () => new Uint16Array(W * H));
  aligned.forEach((a, k) => {
    onProgress({ phase: 'stack', done: k, total: aligned.length });
    const f = a.path === paths[refIndex] ? ref : load(a.path);
    if (!f) return;
    forEachWarped(f, a.t, a.norm, (i, c, v) => {
      const count = n[i];
      if (count >= 4) {
        // Judged against the other frames only: a lone satellite in a few frames inflates the spread it is judged
        // by enough that it could never stand out (with 8 frames, one value can be at most 2.47 spreads away).
        const mu = mean[c][i];
        const others = (count * mu - v) / (count - 1);
        const spread = Math.max(0, m2[c][i] - (v - mu) * (v - others)) / (count - 2);
        if (Math.abs(v - others) > kappa * Math.sqrt(spread) + 1e-9) return;
      }
      sum[c][i] += v;
      kept[c][i]++;
    });
  });
  onProgress({ phase: 'stack', done: aligned.length, total: aligned.length });

  // Crop to where most frames overlap, so the edges a turning field leaves do not show.
  const need = Math.max(1, Math.floor(0.9 * aligned.length));
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (n[y * W + x] >= need) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
  }
  if (x1 < x0) { x0 = 0; y0 = 0; x1 = W - 1; y1 = H - 1; }
  const cw = x1 - x0 + 1, chh = y1 - y0 + 1;
  const planes = Array.from({ length: C }, (_, c) => {
    const out = new Float32Array(cw * chh);
    for (let y = 0; y < chh; y++) {
      for (let x = 0; x < cw; x++) {
        const i = (y + y0) * W + x + x0;
        out[y * cw + x] = kept[c][i] > 0 ? sum[c][i] / kept[c][i] : refStats[c].median;
      }
    }
    return out;
  });
  const sampleRate = Math.max(1, Math.floor((cw * chh) / 60_000));
  const params = planes.map(p => computeAutoStretch(p, sampleRate));
  const rgb = Buffer.alloc(cw * chh * 3);
  for (let y = 0; y < chh; y++) {
    const src = (ref.flip ? chh - 1 - y : y) * cw;
    for (let x = 0; x < cw; x++) {
      const d = (y * cw + x) * 3;
      for (let k = 0; k < 3; k++) {
        const c = C === 3 ? k : 0;
        rgb[d + k] = Math.round(applyStretch(planes[c][src + x], params[c]) * 255);
      }
    }
  }
  return { rgb, planes, flip: ref.flip, width: cw, height: chh, channels: C, origin: { x: x0, y: y0 }, reference: paths[refIndex], used: aligned.length, skipped };
}
