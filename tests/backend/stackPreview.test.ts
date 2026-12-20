import { describe, it, expect } from 'vitest';
import { findStars, matchStars, applySimilarity, type Star, type Similarity } from '../../server/lib/stackPreview/align';
import { stackFrames } from '../../server/lib/stackPreview/stack';
import { groupOf, groupRows, looksColor } from '../../server/lib/stackPreview/service';
import { compose, filterBand, flattenSky, presetsFor, type FilterBand, type MonoStack } from '../../server/lib/stackPreview/compose';
import { comparisonKey } from '../../server/lib/frameAnalysis/ranking';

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

describe('groups', () => {
  const metrics = (camera: string) => ({ starCount: 0, rig: { camera, focal: 600 }, width: 1920, height: 1080 });
  const key = (filter: string, exposure: string, panel: string | null = null) =>
    comparisonKey(filter, exposure, metrics('ZWO ASI2600MM') as never, f => f, 'train1', panel);
  const row = (name: string, night: string, set: string, kept: boolean, stars: number) => ({
    path: `obj/${night}/${name}`, name, night, comparisonSet: set, kept, panel: null,
    metrics: { ...metrics('ZWO ASI2600MM'), starCount: stars },
  }) as never;

  it('drops the exposure from the comparison set, and keeps the filter and the panel', () => {
    const g = groupOf(key('Ha', '300.0s', '1-2'));
    expect(g.filter).toBe('ha');
    expect(g.panel).toBe('1-2');
    expect(g.group).toBe(groupOf(key('Ha', '600.0s', '1-2')).group);
    expect(g.group).not.toBe(groupOf(key('OIII', '300.0s', '1-2')).group);
    expect(g.family).toBe(groupOf(key('OIII', '300.0s', '1-2')).family);
  });

  it('puts one filter of several nights and exposures together, most stars first', () => {
    const groups = groupRows([
      row('a.fit', '2026-12-01', key('Ha', '300.0s'), true, 100),
      row('b.fit', '2026-12-04', key('Ha', '600.0s'), true, 300),
      row('c.fit', '2026-12-04', key('Ha', '600.0s'), false, 50),
      row('d.fit', '2026-12-04', key('OIII', '300.0s'), true, 900),
      row('e.jpg', '2026-12-04', key('Ha', '300.0s'), true, 999),
    ]);
    // The usual filter order, not the frame counts.
    expect(groups.map(g => g.meta.band)).toEqual(['Ha', 'OIII']);
    const ha = groups[0];
    expect(ha.kept.map(r => r.name)).toEqual(['b.fit', 'a.fit']);
    expect(ha.rejected).toBe(1);
    expect(ha.meta.exposures).toEqual(['300.0s', '600.0s']);
    expect(ha.meta.nights).toEqual(['2026-12-04', '2026-12-01']);
  });
});

describe('group order', () => {
  it("lists one camera's filters as L, R, G, B whatever their frame counts", () => {
    const m = { rig: { camera: 'QHY 600M', focal: null }, width: 100, height: 100 };
    const rows = (['B', 'B', 'B', 'G', 'L', 'R', 'R'] as const).map((f, i) => ({
      path: `o/${i}.fits`, name: `${i}.fits`, night: '2024-01-01', kept: true, panel: null,
      comparisonSet: comparisonKey(f, '300.0s', m as never, x => x, 't'), metrics: { ...m, starCount: i },
    })) as never;
    expect(groupRows(rows).map(g => g.meta.band)).toEqual(['L', 'R', 'G', 'B']);
  });
});

describe('filters and composites', () => {
  it('reads a color camera from its name until a stack says', () => {
    expect(['ZWO ASI585MC Air', 'ZWO ASI2600MC Pro', 'QHY268C', 'Seestar S50', 'DWARF 3'].map(looksColor)).toEqual([true, true, true, true, true]);
    expect(['QHY 600M', 'ZWO ASI2600MM Pro', 'FLI ProLine PL9000', 'FLI PL16803', '', null].map(looksColor)).toEqual([false, false, false, false, false, false]);
  });

  it('reads the band a filter name stands for', () => {
    expect(['L', 'Lum', 'Red', 'g', 'Blue', 'Ha', 'H-alpha', 'OIII', 'O3', 'SII', 'S2', 'None', 'L-eXtreme', ''].map(filterBand))
      .toEqual(['L', 'L', 'R', 'G', 'B', 'Ha', 'Ha', 'OIII', 'OIII', 'SII', 'SII', null, null, null]);
  });

  it('offers the presets the filters allow', () => {
    expect(presetsFor(['L', 'R', 'G', 'B'])).toEqual(['lrgb', 'rgb']);
    expect(presetsFor(['Ha', 'OIII', 'SII'])).toEqual(['sho', 'hoo']);
    expect(presetsFor(['Ha', 'OIII'])).toEqual(['hoo']);
    expect(presetsFor(['Ha'])).toEqual([]);
  });

  const W = 300, H = 200;
  const stars = sky(60, W, H, 9);
  // One nebula only red sees, one only blue sees: the composite must put them in their colors, wherever each layer sat.
  const layer = (dx: number, blob: 'r' | 'b' | null) => {
    const p = render(stars, W, H, rotation(0, dx, -dx));
    if (blob) {
      const [cx, cy] = blob === 'r' ? [80 + dx, 60 - dx] : [220 + dx, 140 - dx];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) p[y * W + x] += 400 * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / 200);
    }
    return p;
  };
  const mono = (band: FilterBand, dx: number, blob: 'r' | 'b' | null): MonoStack => ({ band, plane: layer(dx, blob), width: W, height: H, flip: false });

  it('lays the filters on each other and maps them to red, green and blue', () => {
    const out = compose([mono('R', 0, 'r'), mono('G', 3, null), mono('B', -4, 'b')], 'rgb');
    const px = (x: number, y: number) => { const i = (y * out.width + x) * 3; return [out.rgb[i], out.rgb[i + 1], out.rgb[i + 2]]; };
    // The crop moves the picture; find the red and blue blobs by where red and blue lead most.
    let redLead = 0, blueLead = 0;
    for (let y = 0; y < out.height; y++) for (let x = 0; x < out.width; x++) {
      const [r, g, b] = px(x, y);
      redLead = Math.max(redLead, r - Math.max(g, b));
      blueLead = Math.max(blueLead, b - Math.max(r, g));
    }
    expect(redLead).toBeGreaterThan(60);
    expect(blueLead).toBeGreaterThan(60);
  });

  it('takes a tilted sky out, and leaves the target', () => {
    const w = 200, h = 120;
    const p = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) p[y * w + x] = 100 + 0.5 * x + 0.2 * y + 300 * Math.exp(-((x - 100) ** 2 + (y - 60) ** 2) / 100);
    flattenSky(p, w, h);
    expect(Math.abs(p[10 * w + 5] - p[110 * w + 195])).toBeLessThan(2);
    expect(p[60 * w + 100] - p[10 * w + 5]).toBeGreaterThan(250);
  });

  it('says which filter is missing', () => {
    expect(() => compose([mono('Ha', 0, null), mono('OIII', 2, null)], 'sho')).toThrow(/SII/);
  });
});

describe('normalization', () => {
  it('stacks frames of different exposures without the short ones dragging the sky down', () => {
    const W = 400, H = 260;
    const stars = sky(60, W, H, 4);
    const files = new Map<string, Buffer>();
    for (let i = 0; i < 6; i++) {
      // Half the frames twice as long: twice the sky, twice the stars.
      const k = i % 2 ? 2 : 1;
      const p = render(stars, W, H, rotation(0, i, -i), { seed: 30 + i });
      files.set(`f${i}`, fits(W, H, p.map(v => v * k)));
    }
    const r = stackFrames([...files.keys()], { size: 200, read: p => files.get(p)! });
    expect(r.used).toBe(6);
    expect(r.planes).toHaveLength(1);
  });
});
