import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FrameReader } from '../../../server/lib/stacking/frameReader.js';
import { findStars, type Star } from '../../../server/lib/stacking/stars.js';
import { alignStars, apply, IDENTITY, invert, overlap } from '../../../server/lib/stacking/align.js';
import { SyntheticSky, type FrameOptions, type Pose } from './syntheticSky.js';

const W = 600, H = 420;
const STILL: Pose = { degrees: 0, dx: 0, dy: 0 };
const sky = new SyntheticSky({ width: W, height: H, stars: 110, seed: 7 });
let dir: string;
let n = 0;
beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-align-')); });
afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function starsOf(s: SyntheticSky, pose: Pose, opts: FrameOptions = {}): Star[] {
  const file = path.join(dir, `f${n++}.fit`);
  s.writeFrame(file, pose, opts);
  const frame = FrameReader.open(file);
  try { return findStars(frame).stars; } finally { frame.close(); }
}

describe('finding stars', () => {
  it('puts stars within 0.15 px of where they were drawn', () => {
    const found = starsOf(sky, STILL);
    expect(found.length).toBeGreaterThan(40);
    const errors = found.map(s => Math.min(...sky.stars.map(t => Math.hypot(t.x - s.x, t.y - s.y)))).sort((a, b) => a - b);
    expect(errors[errors.length >> 1]).toBeLessThan(0.15);
  });

  it('ignores a satellite trail and lone hot pixels', () => {
    const empty = new SyntheticSky({ width: W, height: H, stars: 0, seed: 1 });
    expect(starsOf(empty, STILL, {
      trail: { x0: 20, y0: 30, x1: 560, y1: 380, level: 6000 },
      hotPixels: [{ x: 100, y: 300, level: 20000 }, { x: 401, y: 55, level: 9000 }],
    })).toEqual([]);
  });

  it('finds nothing in a frame too small to search', () => {
    expect(starsOf(new SyntheticSky({ width: 20, height: 20, stars: 5, seed: 1 }), STILL)).toEqual([]);
  });
});

describe('aligning', () => {
  it.each([0, 0.4, 12, 90, 180])('recovers a %f degree turn to 0.1 px', degrees => {
    const pose = { degrees, dx: 13.3, dy: -8.7 };
    const a = alignStars(starsOf(sky, pose), starsOf(sky, STILL));
    expect(a).not.toBeNull();
    if (!a) return;
    const truth = sky.trueTransform(pose);
    // Over the part of the frame both pictures show: at 90 degrees the corners are outside the other picture.
    const points = [[150, 60], [450, 60], [150, 360], [450, 360]];
    const worst = Math.max(...points.map(([x, y]) => {
      const p = apply(a.transform, x, y), q = apply(truth, x, y);
      return Math.hypot(p[0] - q[0], p[1] - q[1]);
    }));
    expect(worst).toBeLessThan(0.1);
  });

  it('gives null for two different fields', () => {
    const other = new SyntheticSky({ width: W, height: H, stars: 110, seed: 99 });
    expect(alignStars(starsOf(other, STILL), starsOf(sky, STILL))).toBeNull();
  });

  it('gives null below 8 matches', () => {
    const ref = starsOf(sky, STILL);
    expect(alignStars(ref.slice(0, 7), ref)).toBeNull();
    expect(alignStars(ref.slice(0, 12), ref)).not.toBeNull();
  });

  it('reports a frame at 70% brightness as a flux ratio of 1.43', () => {
    const a = alignStars(starsOf(sky, { degrees: 1, dx: 4, dy: 3 }, { brightness: 0.7 }), starsOf(sky, STILL));
    expect(a?.fluxRatio).toBeGreaterThan(1.38);
    expect(a?.fluxRatio).toBeLessThan(1.48);
  });

  it('undoes itself', () => {
    const t = { a: 0.8, b: 0.6, tx: 12, ty: -5 };
    const back = invert(t);
    expect(back).not.toBeNull();
    if (!back) return;
    const [x, y] = apply(back, ...apply(t, 33, 44));
    expect(x).toBeCloseTo(33, 9);
    expect(y).toBeCloseTo(44, 9);
    expect(invert({ a: 0, b: 0, tx: 1, ty: 1 })).toBeNull();
  });

  it('measures how much two frames overlap', () => {
    expect(overlap(IDENTITY, W, H)).toBe(1);
    expect(overlap({ a: 1, b: 0, tx: W / 2, ty: 0 }, W, H)).toBeCloseTo(0.5, 1);
    expect(overlap({ a: 1, b: 0, tx: 2 * W, ty: 0 }, W, H)).toBe(0);
  });
});
