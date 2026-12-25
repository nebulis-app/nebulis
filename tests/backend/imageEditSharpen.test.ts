import { describe, expect, it } from 'vitest';
import { gaussianBlur, measureFwhm, sharpen } from '../../server/lib/imageEdit/sharpen.js';
import type { LinearImage } from '../../server/lib/imageEdit/pipeline.js';

/** A gray field of blurred stars on a noisy sky, as a three-plane picture. */
function field(blur: number, seed = 7): LinearImage {
  const width = 256, height = 256;
  let s = seed;
  const rand = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const sharpStars = new Float32Array(width * height);
  for (let y = 20; y < height - 20; y += 24) for (let x = 20; x < width - 20; x += 24) sharpStars[y * width + x] = 0.4 + rand() * 0.3;
  const stars = gaussianBlur(sharpStars, width, height, blur);
  const plane = new Float32Array(width * height);
  for (let i = 0; i < plane.length; i++) plane[i] = 0.05 + stars[i] * 2 * Math.PI * blur * blur * 0.3 + (rand() - 0.5) * 0.002;
  return { width, height, planes: [plane, Float32Array.from(plane), Float32Array.from(plane)] };
}

describe('sharpen', () => {
  it('measures the star width it was given', () => {
    expect(measureFwhm(field(1.7))).toBeGreaterThan(3.2);
    expect(measureFwhm(field(1.7))).toBeLessThan(4.8);
  });

  it('makes the stars narrower and leaves the sky as it was', () => {
    const before = field(1.7);
    const { image } = sharpen(before, 1);
    expect(measureFwhm(image)!).toBeLessThan(measureFwhm(before)! * 0.9);
    // A sky pixel far from any star.
    const sky = 8 * 256 + 8;
    expect(image.planes[0][sky]).toBeCloseTo(before.planes[0][sky], 4);
  });

  it('keeps the colors in step: every plane is scaled by the same brightness change', () => {
    const before = field(1.7);
    before.planes[0] = before.planes[0].map(v => v * 1.2);
    const { image } = sharpen(before, 0.6);
    const star = 20 * 256 + 20;
    expect(image.planes[0][star] / image.planes[1][star]).toBeCloseTo(before.planes[0][star] / before.planes[1][star], 3);
  });

  /** Stars on a sky with a broad, soft object in the middle that has an edge to sharpen. */
  function withObject(): LinearImage {
    const base = field(1.7);
    const { width, height } = base;
    const blob = new Float32Array(width * height);
    for (let y = 100; y < 160; y++) for (let x = 100; x < 160; x++) blob[y * width + x] = 0.25;
    const soft = gaussianBlur(blob, width, height, 2.4);
    const planes = base.planes.map(p => p.map((v, i) => v + soft[i]));
    return { width, height, planes };
  }

  it('sharpens only the stars when only the stars are asked for', () => {
    const before = withObject();
    const { image } = sharpen(before, { objects: 0, stars: 0.8 });
    const edge = 130 * 256 + 100; // the object's edge
    // The star mask can brush the object's own edge a little, so this is near, not exact.
    expect(image.planes[0][edge]).toBeCloseTo(before.planes[0][edge], 3);
    const star = 20 * 256 + 20;
    expect(image.planes[0][star]).toBeGreaterThan(before.planes[0][star]);
  });

  it('sharpens only the object when only the object is asked for', () => {
    const before = withObject();
    const { image } = sharpen(before, { objects: 0.8, stars: 0 });
    const star = 20 * 256 + 20;
    expect(image.planes[0][star]).toBeCloseTo(before.planes[0][star], 5);
    const edge = 130 * 256 + 100;
    expect(Math.abs(image.planes[0][edge] - before.planes[0][edge])).toBeGreaterThan(0.002);
  });

  /** Gray pictures with a little noise, made the same way every time. */
  function made(light: (x: number, y: number) => number, noise: number, scale = 1): LinearImage {
    let s = 7;
    const rand = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
    const width = 256, height = 256, soft = gaussianBlur(new Float32Array(width * height).map((_, i) => light(i % width, Math.floor(i / width))), width, height, 1.7);
    const plane = soft.map(v => (v + (rand() - 0.5) * noise) * scale);
    return { width, height, planes: [plane, Float32Array.from(plane), Float32Array.from(plane)] };
  }

  it('leaves no ring round a star with a faint disc, as real stars have', () => {
    const stars: [number, number, number][] = [];
    for (let y = 20; y < 236; y += 24) for (let x = 20; x < 236; x += 24) stars.push([x, y, stars.length === 0 ? 0.9 : 0.05 + 0.3 * ((stars.length * 7) % 10) / 10]);
    const image = made((x, y) => {
      let v = 0.004;
      for (const [sx, sy, a] of stars) {
        const d = Math.hypot(x - sx, y - sy);
        if (d < 12) v += (d === 0 ? a * 18 : 0) + a * 0.02 * Math.max(0, 1 - (d / 7) ** 4);
      }
      return v;
    }, 0.0003);
    const out = sharpen(image, { objects: 0, stars: 1 }, 4).image.planes[0];
    const rises = [[44, 44], [116, 92], [188, 164], [68, 140]].map(([cx, cy]) => {
      const circles: number[][] = Array.from({ length: 12 }, () => []);
      for (let dy = -11; dy <= 11; dy++) for (let dx = -11; dx <= 11; dx++) { const d = Math.round(Math.hypot(dx, dy)); if (d < 12) circles[d].push(out[(cy + dy) * 256 + cx + dx]); }
      let low = Infinity, rise = 0;
      for (const c of circles) { const v = c.sort((a, b) => a - b)[c.length >> 1]; low = Math.min(low, v); rise = Math.max(rise, v - low); }
      return rise;
    });
    expect(Math.max(...rises)).toBeLessThan(0.0001);
  });

  it('keeps a white star on a red nebula white', () => {
    const star = (x: number, y: number) => Math.exp(-(((x % 24) - 12) ** 2 + ((y % 24) - 12) ** 2) / 3);
    const gray = made(() => 0.03, 0.0005), image = { ...gray, planes: gray.planes.map((p, c) => p.map((v, i) => v + 0.2 * [1, 0.3, 0.2][c] + 0.3 * star(i % 256, Math.floor(i / 256)))) };
    const out = sharpen(image, { objects: 0.5, stars: 0.5 }).image;
    const light = out.planes.map((p, c) => p[132 * 256 + 132] - (0.03 + 0.2 * [1, 0.3, 0.2][c]));
    expect(light[1]).toBeGreaterThan(0.31);
    expect(light[0] / light[1]).toBeLessThan(1.03);
  });

  it('sharpens a very faint object as much as a bright one', () => {
    const block = (x: number, y: number) => 0.05 + (x >= 100 && x < 160 && y >= 100 && y < 160 ? 0.25 : 0);
    const most = (scale: number): number => {
      const image = made(block, 0.002, scale), out = sharpen(image, { objects: 1, stars: 0 }, 4).image.planes[0];
      return out.reduce((m, v, i) => Math.max(m, Math.abs(v / image.planes[0][i] - 1)), 0);
    };
    expect(most(0.01)).toBeGreaterThan(0.05);
    expect(most(0.01) / most(0.1)).toBeGreaterThan(0.9);
  });

  it('works on a nebula that fills the picture', () => {
    const image = made((x, y) => 0.01 + (0.012 * y) / 256 + (((x >> 4) + (y >> 4)) % 2 ? 0.004 : 0), 0.0002);
    const out = sharpen(image, { objects: 1, stars: 0 }, 4).image.planes[0];
    const changed = out.filter((v, i) => Math.abs(v / image.planes[0][i] - 1) > 0.02).length / out.length;
    expect(changed).toBeGreaterThan(0.1);
  });

  it('does nothing at strength 0', () => {
    const before = field(1.7);
    expect(sharpen(before, 0).image).toBe(before);
  });
});
