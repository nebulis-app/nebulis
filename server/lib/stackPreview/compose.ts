/**
 * Color from a mono camera's stacked previews (jjmartres/nebulis#105): the stacks of one target through several
 * filters, laid on each other by their stars and mapped to red, green and blue. RGB and LRGB for broadband filters,
 * SHO (the Hubble palette) and HOO for narrowband ones. Each channel is stretched on its own, which balances the colors
 * well enough for a preview.
 */
import { applyStretch, computeAutoStretch } from '../mtfStretch.js';
import { findStars, matchStars, type Similarity } from './align.js';

export type FilterBand = 'L' | 'R' | 'G' | 'B' | 'Ha' | 'OIII' | 'SII';
export type CompositePreset = 'rgb' | 'lrgb' | 'sho' | 'hoo';

/** The band a filter name stands for, or null for a name that says nothing (None, a dual-band, an empty one). */
export function filterBand(name: string | null | undefined): FilterBand | null {
  const n = (name ?? '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (/^(l|lum|luminance|lum(inance)?filter|clear)$/.test(n)) return 'L';
  if (/^(r|red)$/.test(n)) return 'R';
  if (/^(g|green)$/.test(n)) return 'G';
  if (/^(b|blue)$/.test(n)) return 'B';
  if (/^(h|ha|halpha|hα|hα)$/.test(n)) return 'Ha';
  if (/^(o|o3|oiii|oxygen)$/.test(n)) return 'OIII';
  if (/^(s|s2|sii|sulfur|sulphur)$/.test(n)) return 'SII';
  return null;
}

/** Red, green and blue of each preset, and the luminance band when there is one. */
export const PRESETS: Record<CompositePreset, { r: FilterBand; g: FilterBand; b: FilterBand; l?: FilterBand }> = {
  rgb: { r: 'R', g: 'G', b: 'B' },
  lrgb: { r: 'R', g: 'G', b: 'B', l: 'L' },
  sho: { r: 'SII', g: 'Ha', b: 'OIII' },
  hoo: { r: 'Ha', g: 'OIII', b: 'OIII' },
};

/** The presets the bands at hand allow, most complete first. */
export function presetsFor(bands: Iterable<FilterBand>): CompositePreset[] {
  const have = new Set(bands);
  return (['lrgb', 'rgb', 'sho', 'hoo'] as CompositePreset[]).filter(p => {
    const { r, g, b, l } = PRESETS[p];
    return [r, g, b, ...(l ? [l] : [])].every(x => have.has(x));
  });
}

export interface MonoStack { band: FilterBand; plane: Float32Array; width: number; height: number; flip: boolean }

export class ComposeError extends Error {}

function warp(src: MonoStack, t: Similarity, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h).fill(Number.NaN);
  const s2 = t.a * t.a + t.b * t.b;
  for (let yr = 0; yr < h; yr++) {
    for (let xr = 0; xr < w; xr++) {
      const dx = xr - t.tx, dy = yr - t.ty;
      const x = (t.a * dx + t.b * dy) / s2, y = (-t.b * dx + t.a * dy) / s2;
      if (x < 0 || y < 0 || x > src.width - 1 || y > src.height - 1) continue;
      const x0 = Math.min(src.width - 2, Math.floor(x)), y0 = Math.min(src.height - 2, Math.floor(y));
      const fx = x - x0, fy = y - y0, i = y0 * src.width + x0, p = src.plane;
      out[yr * w + xr] = (p[i] * (1 - fx) + p[i + 1] * fx) * (1 - fy) + (p[i + src.width] * (1 - fx) + p[i + src.width + 1] * fx) * fy;
    }
  }
  return out;
}

/**
 * Takes the sky's tilt out of a plane: a plane fitted to the faintest cells of a 16 × 16 grid, minus its mean. Each
 * filter's stack has its own gradient (light pollution, the Moon), which would otherwise tint one side of the picture.
 * Exported for tests.
 */
export function flattenSky(p: Float32Array, w: number, h: number): void {
  const N = 16, cw = Math.max(1, Math.floor(w / N)), ch = Math.max(1, Math.floor(h / N));
  const cells: Array<{ x: number; y: number; v: number }> = [];
  const buf = new Float32Array(cw * ch);
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      let k = 0;
      for (let y = gy * ch; y < Math.min(h, (gy + 1) * ch); y += 2) for (let x = gx * cw; x < Math.min(w, (gx + 1) * cw); x += 2) buf[k++] = p[y * w + x];
      if (k === 0) continue;
      const v = buf.subarray(0, k).sort()[k >> 1];
      cells.push({ x: (gx + 0.5) * cw, y: (gy + 0.5) * ch, v });
    }
  }
  if (cells.length < 12) return;
  // The faintest half: sky, not the target or a bright star's halo.
  const sky = [...cells].sort((a, b) => a.v - b.v).slice(0, cells.length >> 1);
  // Least squares for v = a + b·x + c·y.
  let n = 0, sx = 0, sy = 0, sv = 0, sxx = 0, syy = 0, sxy = 0, sxv = 0, syv = 0;
  for (const c of sky) { n++; sx += c.x; sy += c.y; sv += c.v; sxx += c.x * c.x; syy += c.y * c.y; sxy += c.x * c.y; sxv += c.x * c.v; syv += c.y * c.v; }
  const mx = sx / n, my = sy / n, mv = sv / n;
  const cxx = sxx / n - mx * mx, cyy = syy / n - my * my, cxy = sxy / n - mx * my, cxv = sxv / n - mx * mv, cyv = syv / n - my * mv;
  const det = cxx * cyy - cxy * cxy;
  if (Math.abs(det) < 1e-9) return;
  const b = (cxv * cyy - cyv * cxy) / det, c = (cyv * cxx - cxv * cxy) / det;
  for (let y = 0; y < h; y++) {
    const row = c * (y - my);
    for (let x = 0; x < w; x++) p[y * w + x] -= b * (x - mx) + row;
  }
}

/** The preset's color picture from the stacks, laid on the first one the preset names. */
export function compose(stacks: MonoStack[], preset: CompositePreset): { rgb: Buffer; width: number; height: number } {
  const { r, g, b, l } = PRESETS[preset];
  const wanted = [...new Set([l, r, g, b].filter((x): x is FilterBand => !!x))];
  const byBand = new Map(stacks.map(s => [s.band, s]));
  const missing = wanted.filter(x => !byBand.has(x));
  if (missing.length) throw new ComposeError(`No stacked preview through ${missing.join(', ')} yet`);
  const base = byBand.get(wanted[0])!;
  const { width: W, height: H } = base;
  const baseStars = findStars(base.plane, W, H);
  const laid = new Map<FilterBand, Float32Array>();
  for (const band of wanted) {
    const s = byBand.get(band)!;
    if (s === base) { laid.set(band, s.plane); continue; }
    const m = matchStars(baseStars, findStars(s.plane, s.width, s.height));
    if (!m) throw new ComposeError(`The ${band} stack could not be laid on the ${base.band} one`);
    laid.set(band, warp(s, m.transform, W, H));
  }
  // Keep the rectangle every band covers.
  let x0 = 0, y0 = 0, x1 = W - 1, y1 = H - 1;
  const covered = (x: number, y: number) => [...laid.values()].every(p => !Number.isNaN(p[y * W + x]));
  while (y0 < y1 && !covered(W >> 1, y0)) y0++;
  while (y1 > y0 && !covered(W >> 1, y1)) y1--;
  while (x0 < x1 && !covered(x0, H >> 1)) x0++;
  while (x1 > x0 && !covered(x1, H >> 1)) x1--;
  // A turned layer leaves corners uncovered: walk in until the corners are covered too.
  while (x1 - x0 > 16 && y1 - y0 > 16 && !(covered(x0, y0) && covered(x1, y0) && covered(x0, y1) && covered(x1, y1))) { x0++; y0++; x1--; y1--; }
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  const crop = (p: Float32Array) => {
    const out = new Float32Array(cw * ch);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const v = p[(y + y0) * W + x + x0]; out[y * cw + x] = Number.isNaN(v) ? 0 : v; }
    return out;
  };
  const sampleRate = Math.max(1, Math.floor((cw * ch) / 60_000));
  const stretched = new Map<FilterBand, Float32Array>();
  for (const [band, p] of laid) {
    const c = crop(p);
    flattenSky(c, cw, ch);
    const params = computeAutoStretch(c, sampleRate);
    for (let i = 0; i < c.length; i++) c[i] = applyStretch(c[i], params);
    stretched.set(band, c);
  }
  const R = stretched.get(r)!, G = stretched.get(g)!, B = stretched.get(b)!, L = l ? stretched.get(l)! : null;
  const rgb = Buffer.alloc(cw * ch * 3);
  for (let y = 0; y < ch; y++) {
    const src = (base.flip ? ch - 1 - y : y) * cw;
    for (let x = 0; x < cw; x++) {
      const i = src + x;
      let rv = R[i], gv = G[i], bv = B[i];
      if (L) {
        // LRGB: the color's hue and saturation, the luminance filter's detail.
        const y0 = 0.2126 * rv + 0.7152 * gv + 0.0722 * bv;
        const k = y0 > 1e-4 ? L[i] / y0 : 0;
        rv *= k; gv *= k; bv *= k;
      }
      const d = (y * cw + x) * 3;
      rgb[d] = Math.round(Math.min(1, Math.max(0, rv)) * 255);
      rgb[d + 1] = Math.round(Math.min(1, Math.max(0, gv)) * 255);
      rgb[d + 2] = Math.round(Math.min(1, Math.max(0, bv)) * 255);
    }
  }
  return { rgb, width: cw, height: ch };
}
