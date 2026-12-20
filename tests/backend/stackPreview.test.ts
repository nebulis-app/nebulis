import { describe, it, expect } from 'vitest';
import { findStars, matchStars, applySimilarity, type Star, type Similarity } from '../../server/lib/stackPreview/align';
import { stackFrames } from '../../server/lib/stackPreview/stack';
import { selectFrames } from '../../server/lib/stackPreview/service';
import type { FrameAnalysisRow } from '../../server/lib/frameAnalysis/service';

/** Stacked preview (jjmartres/nebulis#105): stars, alignment, the clipped stack and which frames go in. */

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

/** A fixed sky of stars, in sky coordinates. */
function sky(count: number, w: number, h: number, seed = 1): Star[] {
  const r = rng(seed);
  return Array.from({ length: count }, () => ({ x: r() * w, y: r() * h, flux: 200 + r() * 5000 }));
}

/** The sky as one frame sees it: `t` maps sky to frame. */
function render(stars: Star[], w: number, h: number, t: Similarity, opts: { noise?: number; streakRow?: number; seed?: number } = {}): Float32Array {
  const r = rng(opts.seed ?? 7);
  const img = new Float32Array(w * h);
  for (let i = 0; i < img.length; i++) img[i] = 1000 + (r() - 0.5) * 2 * (opts.noise ?? 5);
  const sigma = 2.2;
  for (const s of stars) {
    const [cx, cy] = applySimilarity(t, s.x, s.y);
    const amp = s.flux / (2 * Math.PI * sigma * sigma);
    for (let y = Math.max(0, Math.floor(cy - 8)); y <= Math.min(h - 1, Math.ceil(cy + 8)); y++) {
      for (let x = Math.max(0, Math.floor(cx - 8)); x <= Math.min(w - 1, Math.ceil(cx + 8)); x++) {
        img[y * w + x] += amp * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * sigma * sigma));
      }
    }
  }
  if (opts.streakRow !== undefined) for (let x = 0; x < w; x++) for (let d = -1; d <= 1; d++) img[(opts.streakRow + d) * w + x] += 3000;
  return img;
}

function rotation(deg: number, tx: number, ty: number, cx = 0, cy = 0): Similarity {
  const a = Math.cos((deg * Math.PI) / 180), b = Math.sin((deg * Math.PI) / 180);
  // Turn about (cx, cy), then shift.
  return { a, b, tx: cx - (a * cx - b * cy) + tx, ty: cy - (b * cx + a * cy) + ty };
}

function fits(w: number, h: number, plane: Float32Array): Buffer {
  const cards = ['SIMPLE  =                    T', 'BITPIX  =                   16', 'NAXIS   =                    2',
    `NAXIS1  = ${String(w).padStart(20)}`, `NAXIS2  = ${String(h).padStart(20)}`, 'BZERO   =                32768', 'BSCALE  =                    1', 'END']
    .map(c => c.padEnd(80));
  const header = Buffer.from(cards.join('').padEnd(2880), 'ascii');
  const data = Buffer.alloc(Math.ceil((w * h * 2) / 2880) * 2880);
  for (let i = 0; i < w * h; i++) data.writeInt16BE(Math.max(0, Math.min(65535, Math.round(plane[i]))) - 32768, 2 * i);
  return Buffer.concat([header, data]);
}

describe('findStars', () => {
  it('finds the bright stars where they are, brightest first', () => {
    const stars = sky(40, 300, 200);
    const found = findStars(render(stars, 300, 200, rotation(0, 0, 0)), 300, 200);
    const brightest = stars.filter(s => s.x > 6 && s.y > 6 && s.x < 294 && s.y < 194).sort((p, q) => q.flux - p.flux)[0];
    expect(found.length).toBeGreaterThan(25);
    expect(Math.hypot(found[0].x - brightest.x, found[0].y - brightest.y)).toBeLessThan(0.5);
  });
});

describe('matchStars', () => {
  const ref = sky(80, 800, 600, 3);
  const seen = (t: Similarity, drop = 0) => ref.filter((_, i) => i % 7 !== drop).map(s => {
    const [x, y] = applySimilarity(t, s.x, s.y);
    return { x: x + 0.1, y: y - 0.1, flux: s.flux };
  });

  it('recovers a shift and a turn', () => {
    const t = rotation(20, 14, -9, 400, 300);
    const m = matchStars(ref, seen(t));
    expect(m).not.toBeNull();
    // The match maps the frame back onto the reference: compose and expect identity.
    const [x, y] = applySimilarity(m!.transform, ...applySimilarity(t, 123, 456));
    expect(Math.hypot(x - 123, y - 456)).toBeLessThan(0.5);
    expect(m!.inliers).toBeGreaterThan(50);
  });

  it('recovers a meridian flip (half a turn)', () => {
    const t = rotation(180, 3, 2, 400, 300);
    const m = matchStars(ref, seen(t, 3));
    const [x, y] = applySimilarity(m!.transform, ...applySimilarity(t, 700, 100));
    expect(Math.hypot(x - 700, y - 100)).toBeLessThan(0.5);
  });

  it('finds nothing between two unrelated fields', () => {
    expect(matchStars(ref, sky(80, 800, 600, 99))).toBeNull();
  });
});

/** How much brighter row `y` is than the rows 10 above and below, by their medians (stars do not move a median). */
function rowContrast(r: { rgb: Buffer; width: number }, y: number): number {
  const row = (yy: number) => {
    const v: number[] = [];
    for (let x = 20; x < r.width - 20; x++) v.push(r.rgb[(yy * r.width + x) * 3]);
    return v.sort((p, q) => p - q)[v.length >> 1];
  };
  return row(y) - (row(y - 10) + row(y + 10)) / 2;
}

describe('stackFrames', () => {
  const W = 480, H = 320;
  const stars = sky(70, W, H, 5);
  const files = new Map<string, Buffer>();
  const shifts: Array<[number, number, number]> = [[0, 0, 0], [3, -2, 0.4], [-4, 1, -0.3], [2, 4, 0.2], [-1, -3, 0], [5, 2, -0.5], [-3, -4, 0.3], [1, 3, 0]];
  shifts.forEach(([dx, dy, deg], i) => {
    files.set(`f${i}`, fits(W, H, render(stars, W, H, rotation(deg, dx, dy, W / 2, H / 2), { seed: i + 11, streakRow: i === 2 ? 150 : undefined })));
  });
  files.set('blank', fits(W, H, new Float32Array(W * H).fill(1000)));
  files.set('small', fits(200, 100, render(stars, 200, 100, rotation(0, 0, 0))));
  const read = (p: string) => files.get(p)!;

  it('aligns the frames, leaves the satellite out and says what it skipped', () => {
    const progress: string[] = [];
    const r = stackFrames(['blank', ...shifts.map((_, i) => `f${i}`), 'small'], { size: 240, read }, p => progress.push(p.phase));
    expect(r.reference).toBe('f0');
    expect(r.used).toBe(8);
    expect(r.skipped.map(s => s.path).sort()).toEqual(['blank', 'small']);
    expect(progress).toContain('align');
    expect(progress).toContain('stack');
    // The streak crossed row 150 of one frame (75 once reduced); clipped, the row is as dark as the rows around it.
    const y = 75 - r.origin.y;
    // Rows of plain sky differ by a few levels in the stretched picture.
    expect(Math.abs(rowContrast(r, y))).toBeLessThan(10);
    // Without the clip the streak shows: the check above means something.
    const plain = stackFrames(shifts.map((_, i) => `f${i}`), { size: 240, read, kappa: 1e9 });
    expect(rowContrast(plain, 75 - plain.origin.y)).toBeGreaterThan(40);
  });

  it('refuses when no frame shows stars', () => {
    expect(() => stackFrames(['blank'], { size: 240, read })).toThrow(/enough stars/);
  });
});

describe('selectFrames', () => {
  const row = (name: string, set: string, kept: boolean, stars: number, panel: string | null = null) => ({
    path: `obj/2026-12-04/${name}`, name, comparisonSet: set, kept, panel, metrics: { starCount: stars },
  }) as unknown as FrameAnalysisRow;

  it('keeps the kept frames of the main set, most stars first, and counts the rejected', () => {
    const rows = [
      row('a.fit', 'L', true, 100), row('b.fit', 'L', true, 300), row('c.fit', 'L', false, 50),
      row('d.fit', 'Ha', true, 900), row('e.jpg', 'L', true, 999),
    ];
    const s = selectFrames(rows);
    expect(s.rows.map(r => r.name)).toEqual(['b.fit', 'a.fit']);
    expect(s.rejected).toBe(1);
    expect(s.set).toBe('L');
  });

  it('stacks one mosaic panel at a time', () => {
    const rows = [row('a.fit', 'L', true, 1, '1-1'), row('b.fit', 'L', true, 1, '1-2'), row('c.fit', 'L', true, 1, '1-2')];
    expect(selectFrames(rows).panel).toBe('1-2');
    expect(selectFrames(rows, '1-1').rows.map(r => r.name)).toEqual(['a.fit']);
  });
});
