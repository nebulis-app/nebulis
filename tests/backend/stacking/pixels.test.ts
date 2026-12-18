import { describe, expect, it } from 'vitest';
import { debayerBilinear, debayerGradient, debayerRcd } from '../../../server/lib/stacking/debayer.js';
import { mapByNoise, measureLevels } from '../../../server/lib/stacking/levels.js';
import { combine, type RejectRule } from '../../../server/lib/stacking/reject.js';
import { sampleAll } from '../../../server/lib/stacking/resample.js';
import { stackTile, type TileFrame, type TileJob } from '../../../server/lib/stacking/tile.js';
import { IDENTITY, invert, type Similarity } from '../../../server/lib/stacking/align.js';
import type { BayerPattern, FrameInfo, PixelSource, Rect } from '../../../server/lib/stacking/types.js';
import { NOISE, SKY, SyntheticSky } from './syntheticSky.js';

const SIGMA: RejectRule = { kind: 'sigma', low: 3, high: 3, iterations: 3 };
const NONE: RejectRule = { ...SIGMA, kind: 'none' };
const PATTERNS: BayerPattern[] = ['RGGB', 'BGGR', 'GRBG', 'GBRG'];

/** A frame held in memory. */
function source(width: number, height: number, pixels: ArrayLike<number>, bayer: BayerPattern | null = null): PixelSource {
  const info: FrameInfo = {
    width, height, bitpix: 16, bzero: 0, bscale: 1, bayer, channels: bayer ? 3 : 1, exposureSec: 10, dateObs: null, object: null, rowOrder: null, dataOffset: 0,
  };
  return { info, read(r: Rect, into) { for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) into[y * r.width + x] = pixels[(r.y + y) * width + r.x + x]; } };
}

const merge = (values: number[], rule = SIGMA, weights = values.map(() => 1)) =>
  combine(Float32Array.from(values), Float32Array.from(weights), new Float32Array(values.length), values.length, rule);

describe('debayer', () => {
  it.each(PATTERNS)('gives a flat color field back in %s, from any corner', pattern => {
    const level: Record<string, number> = { R: 100, G: 200, B: 300 };
    for (const [x0, y0] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const rect = { x: x0, y: y0, width: 8, height: 8 };
      const mosaic = new Float32Array(64);
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) mosaic[y * 8 + x] = level[pattern[(((y + y0) & 1) << 1) | ((x + x0) & 1)]];
      const out: [Float32Array, Float32Array, Float32Array] = [new Float32Array(64), new Float32Array(64), new Float32Array(64)];
      debayerBilinear(mosaic, rect, pattern, out);
      for (let y = 1; y < 7; y++) for (let x = 1; x < 7; x++) expect(out.map(p => p[y * 8 + x])).toEqual([100, 200, 300]);
    }
  });
});

describe('gradient-corrected debayer', () => {
  const planesOf = (n: number): [Float32Array, Float32Array, Float32Array] => [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  const SIDE = 32, rect = { x: 0, y: 0, width: SIDE, height: SIDE };
  const mosaicOf = (f: (x: number, y: number, color: number) => number, pattern: BayerPattern): Float32Array =>
    Float32Array.from({ length: SIDE * SIDE }, (_, i) => { const x = i % SIDE, y = Math.floor(i / SIDE); return f(x, y, 'RGB'.indexOf(pattern[((y & 1) << 1) | (x & 1)])); });

  it.each(PATTERNS)('gives a flat color field back in %s, right to the edges', pattern => {
    const out = planesOf(SIDE * SIDE);
    debayerGradient(mosaicOf((_x, _y, c) => [100, 200, 300][c], pattern), rect, pattern, Infinity, out);
    out.forEach((p, c) => { expect(Math.max(...p.map(v => Math.abs(v - [100, 200, 300][c])))).toBeLessThan(1e-3); });
  });

  it('keeps a white star closer to its true shape than bilinear does, in every color', () => {
    const star = (x: number, y: number): number => 500 + 8000 * Math.exp(-((x - 15.3) ** 2 + (y - 16.2) ** 2) / (2 * 1.3 ** 2));
    const mosaic = mosaicOf(star, 'GRBG'), bilinear = planesOf(SIDE * SIDE), gradient = planesOf(SIDE * SIDE);
    debayerBilinear(mosaic, rect, 'GRBG', bilinear);
    debayerGradient(mosaic, rect, 'GRBG', Infinity, gradient);
    const miss = (p: Float32Array): number => p.reduce((sum, v, i) => sum + (v - star(i % SIDE, Math.floor(i / SIDE))) ** 2, 0);
    for (let c = 0; c < 3; c++) expect(miss(gradient[c])).toBeLessThan(miss(bilinear[c]) * 0.6);
  });

  it('leaves no dark ring beside a clipped star', () => {
    const out = planesOf(SIDE * SIDE);
    debayerGradient(mosaicOf((x, y) => (Math.hypot(x - 16, y - 16) < 4 ? 65535 : 1000), 'RGGB'), rect, 'RGGB', 30000, out);
    for (const p of out) expect(Math.min(...p)).toBeGreaterThanOrEqual(999.9);
  });
});

describe('RCD debayer', () => {
  const SIDE = 48, rect = { x: 0, y: 0, width: SIDE, height: SIDE };
  const planesOf = (n: number): [Float32Array, Float32Array, Float32Array] => [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  const mosaicOf = (f: (x: number, y: number) => number[], pattern: BayerPattern, side = SIDE): Float32Array =>
    Float32Array.from({ length: side * side }, (_, i) => { const x = i % side, y = Math.floor(i / side); return f(x, y)['RGB'.indexOf(pattern[((y & 1) << 1) | (x & 1)])]; });

  it.each(PATTERNS)('gives a flat color field back in %s', pattern => {
    const out = planesOf(SIDE * SIDE);
    debayerRcd(mosaicOf(() => [100, 200, 300], pattern), rect, pattern, Infinity, out);
    out.forEach((p, c) => { expect(Math.max(...p.map(v => Math.abs(v - [100, 200, 300][c])))).toBeLessThan(1e-3); });
  });

  it('keeps a white star closer to its true shape than bilinear does, in every color', () => {
    const star = (x: number, y: number): number => 500 + 8000 * Math.exp(-((x - 23.3) ** 2 + (y - 24.2) ** 2) / (2 * 1.1 ** 2));
    const mosaic = mosaicOf((x, y) => [star(x, y), star(x, y), star(x, y)], 'RGGB'), bilinear = planesOf(SIDE * SIDE), rcd = planesOf(SIDE * SIDE);
    debayerBilinear(mosaic, rect, 'RGGB', bilinear);
    debayerRcd(mosaic, rect, 'RGGB', Infinity, rcd);
    const miss = (p: Float32Array): number => p.reduce((sum, v, i) => sum + (v - star(i % SIDE, Math.floor(i / SIDE))) ** 2, 0);
    for (let c = 0; c < 3; c++) expect(miss(rcd[c])).toBeLessThan(miss(bilinear[c]) * 0.6);
  });

  it('gives a part of a frame the same values as the whole frame, ten pixels in from the part\'s edge', () => {
    let seed = 7;
    const noise = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const whole = Float32Array.from({ length: SIDE * SIDE }, () => 1000 + 500 * noise());
    const all = planesOf(SIDE * SIDE);
    debayerRcd(whole, rect, 'GRBG', Infinity, all);
    const part = { x: 6, y: 4, width: 30, height: 32 }, cut = new Float32Array(part.width * part.height);
    for (let y = 0; y < part.height; y++) for (let x = 0; x < part.width; x++) cut[y * part.width + x] = whole[(part.y + y) * SIDE + part.x + x];
    const some = planesOf(cut.length);
    debayerRcd(cut, part, 'GRBG', Infinity, some);
    for (let c = 0; c < 3; c++) {
      for (let y = 10; y < part.height - 10; y++) {
        for (let x = 10; x < part.width - 10; x++) expect(some[c][y * part.width + x]).toBeCloseTo(all[c][(part.y + y) * SIDE + part.x + x], 2);
      }
    }
  });
});

describe('levels', () => {
  it('measures sky and noise per color, and maps one sky onto another', () => {
    const sky = new SyntheticSky({ width: 320, height: 240, stars: 20, seed: 3 });
    const still = { degrees: 0, dx: 0, dy: 0 };
    const a = measureLevels(source(320, 240, sky.render(still), 'RGGB'));
    const b = measureLevels(source(320, 240, sky.render(still, { sky: 1500, noise: 45 }), 'RGGB'));
    expect(a.median).toHaveLength(3);
    expect(Math.abs(a.median[1] - SKY)).toBeLessThan(6);
    expect(Math.abs(a.spread[1] - NOISE)).toBeLessThan(4);
    const map = mapByNoise(b, a);
    map.forEach((m, c) => {
      expect(b.median[c] * m.gain + m.offset).toBeCloseTo(a.median[c], 2);
      expect(m.gain).toBeGreaterThan(0.55);
      expect(m.gain).toBeLessThan(0.8);
    });
  });
});

describe('combining one pixel', () => {
  it('removes one wild sample out of ten', () => {
    expect(Math.abs(merge([99, 100, 101, 100, 5000, 99, 101, 100, 100, 101]) - 100)).toBeLessThan(1);
  });
  it('removes a lone odd sample when the rest are identical', () => {
    expect(merge([7, 7, 7, 7, 7, 7, 7, 900])).toBe(7);
  });
  it('keeps every sample when they all agree', () => {
    expect(merge(Array<number>(10).fill(42))).toBe(42);
  });
  it('averages with weights', () => {
    expect(merge([10, 20], NONE, [3, 1])).toBe(12.5);
  });
  it('keeps each weight with its own sample when one is thrown out', () => {
    expect(merge([5000, 10, 10, 10, 20, 10, 10, 10, 10], { ...SIGMA, low: 1e9 }, [9, 1, 1, 1, 1, 1, 1, 1, 1])).toBeLessThan(21);
  });
  it('is zero where no frame reaches', () => { expect(merge([])).toBe(0); });
  it('still removes a trail from 250 frames, where the first pass looks at a subset', () => {
    // A trail across ten frames in a row, some of them among the frames the subset takes.
    const values = Array.from({ length: 250 }, (_, i) => 100 + ((i * 37) % 11) - 5 + (i >= 120 && i < 130 ? 4000 : 0));
    expect(Math.abs(merge(values) - 100)).toBeLessThan(0.5);
  });
});

describe('resampling', () => {
  const out = new Float32Array(1);
  it.each(['bilinear', 'lanczos3'] as const)('%s keeps a flat field flat and whole pixels as they are', kind => {
    const flat = new Float32Array(400).fill(50);
    sampleAll([flat], 20, 20, 7.3, 9.8, kind, out);
    expect(out[0]).toBeCloseTo(50, 3);
    const ramp = Float32Array.from({ length: 400 }, (_, i) => (i * 37) % 101);
    sampleAll([ramp], 20, 20, 6, 11, kind, out);
    expect(out[0]).toBeCloseTo(ramp[11 * 20 + 6], 3);
  });
  it('lanczos keeps a star sharper than bilinear does', () => {
    const star = Float32Array.from({ length: 400 }, (_, i) => 1000 * Math.exp(-(((i % 20) - 10) ** 2 + (Math.floor(i / 20) - 10) ** 2) / (2 * 1.2 ** 2)));
    const truth = 1000 * Math.exp(-0.5 / (2 * 1.2 ** 2));
    sampleAll([star], 20, 20, 10.5, 10.5, 'lanczos3', out);
    const sharp = Math.abs(out[0] - truth);
    sampleAll([star], 20, 20, 10.5, 10.5, 'bilinear', out);
    expect(sharp).toBeLessThan(Math.abs(out[0] - truth) / 4);
  });
  it('lanczos leaves no dark ring beside a clipped star', () => {
    const clipped = Float32Array.from({ length: 900 }, (_, i) => (Math.hypot((i % 30) - 15, Math.floor(i / 30) - 15) < 4 ? 65535 : 1000));
    for (let x = 3; x < 26; x += 0.31) {
      sampleAll([clipped], 30, 30, x, 15.4, 'lanczos3', out);
      expect(out[0]).toBeGreaterThanOrEqual(999.9);
    }
  });
});

describe('one tile', () => {
  const W = 200, H = 150;
  const sky = new SyntheticSky({ width: W, height: H, stars: 40, seed: 5 });
  const poses = [0, 1, 2, 3, 4, 5].map(i => ({ degrees: i * 0.7 - 1, dx: i * 2.3, dy: -i * 1.7 }));
  const sources = new Map(poses.map((p, i) => [`f${i}`, source(W, H, sky.render(p, { noiseSeed: i }), 'GRBG')]));
  const inverseOf = (t: Similarity): Similarity => { const i = invert(t); if (!i) throw new Error('no inverse'); return i; };
  const flatMap = [0, 1, 2].map(() => ({ gain: 1, offset: 0 }));
  const frames: TileFrame[] = poses.map((p, i) => ({ path: `f${i}`, inverse: inverseOf(sky.trueTransform(p)), map: flatMap, weight: 1, calibration: -1 }));
  const at = (f: TileFrame): PixelSource => { const s = sources.get(f.path); if (!s) throw new Error(f.path); return s; };
  const job = (rect: Rect, extra: Partial<TileJob> = {}): TileJob =>
    ({ rect, frames, width: W, height: H, rule: SIGMA, debayer: 'gradient', resample: 'lanczos3', clampAbove: 30000, fullCount: 6, ...extra });

  function whole(side: number, kind: TileJob['resample']): { planes: Float32Array[]; covered: Rect[] } {
    const planes = [0, 1, 2].map(() => new Float32Array(W * H)), covered: Rect[] = [];
    for (let y = 0; y < H; y += side) {
      for (let x = 0; x < W; x += side) {
        const rect = { x, y, width: Math.min(side, W - x), height: Math.min(side, H - y) };
        const r = stackTile(job(rect, { resample: kind }), at);
        if (r.covered) covered.push(r.covered);
        r.planes.forEach((p, c) => { for (let j = 0; j < rect.height; j++) planes[c].set(p.subarray(j * rect.width, (j + 1) * rect.width), (y + j) * W + x); });
      }
    }
    return { planes, covered };
  }

  it.each(['bilinear', 'lanczos3'] as const)('gives the same %s picture for tiles of 256, 64 and 16', kind => {
    const big = whole(256, kind).planes;
    expect(whole(64, kind).planes).toEqual(big);
    expect(whole(16, kind).planes).toEqual(big);
  });

  it('never averages missing pixels in as zero', () => {
    const shifted: TileFrame[] = [
      { path: 'a', inverse: IDENTITY, map: [{ gain: 1, offset: 0 }], weight: 1, calibration: -1 },
      { path: 'b', inverse: { a: 1, b: 0, tx: -20, ty: 0 }, map: [{ gain: 1, offset: 0 }], weight: 1, calibration: -1 },
    ];
    const r = stackTile(job({ x: 0, y: 0, width: 40, height: 10 }, { frames: shifted, width: 40, height: 10, fullCount: 2 }), () => source(40, 10, new Float32Array(400).fill(500)));
    expect([...r.planes[0]].every(v => v === 500)).toBe(true);
    expect(r.covered).toEqual({ x: 20, y: 0, width: 20, height: 10 });
  });

  it('handles a frame that misses the tile altogether', () => {
    const far: TileFrame[] = [{ path: 'a', inverse: { a: 1, b: 0, tx: 5000, ty: 0 }, map: [{ gain: 1, offset: 0 }], weight: 1, calibration: -1 }];
    const r = stackTile(job({ x: 0, y: 0, width: 8, height: 8 }, { frames: far, fullCount: 1 }), () => source(W, H, new Float32Array(W * H).fill(9)));
    expect([...r.planes[0]].every(v => v === 0)).toBe(true);
    expect(r.covered).toBeNull();
  });
});
