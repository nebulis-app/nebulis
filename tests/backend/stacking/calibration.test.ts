import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { calibratedSource, findHotPixels } from '../../../server/lib/stacking/calibrate.js';
import { DEFAULT_SETTINGS, runStack } from '../../../server/lib/stacking/engine.js';
import { FrameReader } from '../../../server/lib/stacking/frameReader.js';
import { buildMasters, type MasterInput } from '../../../server/lib/stacking/masters.js';
import type { CalibrationMasters } from '../../../server/lib/stacking/types.js';
import { WorkerPool } from '../../../server/lib/stacking/workerPool.js';
import { resolveWorkerFile } from '../../../server/lib/workerFile.js';
import { SyntheticSky, flipRows, readFloatFits, seeded, writeFits, writeFits16 } from './syntheticSky.js';

const W = 240, H = 180;
const sky = new SyntheticSky({ width: W, height: H, stars: 40, seed: 21 });
const still = { degrees: 0, dx: 0, dy: 0 };
const none: MasterInput = { darks: [], flats: [], flatDarks: [], bias: [] };

const darkAt = (x: number, y: number): number => 200 + x * 0.5 + y * 0.2;
/** Dims toward the corners, with one dust ring of 10%. */
const flatAt = (x: number, y: number): number => {
  const r = Math.hypot(x - W / 2, y - H / 2) / Math.hypot(W / 2, H / 2), dust = Math.hypot(x - 80, y - 70);
  return (1 - 0.35 * r * r) * (dust > 8 && dust < 14 ? 0.9 : 1);
};

let dir = '', pool: WorkerPool;
const stackWorkerFile = (): string => {
  const f = resolveWorkerFile(path.resolve(__dirname, '../../../server/lib/stacking'), os.tmpdir(), 'stackWorker', 'stack-worker');
  if (!f) throw new Error('no worker file');
  return f;
};
beforeAll(() => { pool = new WorkerPool(2, stackWorkerFile()); });
afterAll(async () => { await pool.close(); });
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-masters-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

type Header = Record<string, string | number>;
/** Several files of a level per pixel plus noise. */
function series(name: string, n: number, level: (x: number, y: number) => number, header: Header = {}, noise = 8, flip = false): string[] {
  return Array.from({ length: n }, (_, i) => {
    const rng = seeded(name.length * 1000 + i);
    let pixels = new Uint16Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) pixels[y * W + x] = Math.max(0, Math.round(level(x, y) + noise * (rng() + rng() - 1) * 2));
    if (flip) pixels = flipRows(pixels, W);
    const file = path.join(dir, `${name}_${i}.fit`);
    writeFits16(file, W, H, pixels, header);
    return file;
  });
}

function light(opts: Parameters<SyntheticSky['writeFrame']>[2] = {}): FrameReader {
  const file = path.join(dir, 'light.fit');
  sky.writeFrame(file, still, { bayer: 'RGGB', blank: true, ...opts });
  return FrameReader.open(file);
}

const signal = new AbortController().signal;
const masters = (input: Partial<MasterInput>, of: FrameReader): ReturnType<typeof buildMasters> =>
  buildMasters({ ...none, ...input }, of.info, path.join(dir, 'masters'), pool, signal);

/** The whole light, calibrated. */
function calibrated(frame: FrameReader, m: CalibrationMasters): Float32Array {
  const dark = m.dark ? FrameReader.open(m.dark) : null, flat = m.flat ? FrameReader.open(m.flat) : null;
  const out = new Float32Array(W * H);
  calibratedSource(frame, { dark, flat, hot: dark && findHotPixels(dark) }).read({ x: 0, y: 0, width: W, height: H }, out);
  dark?.close(); flat?.close(); frame.close();
  return out;
}
function mean(p: Float32Array, cx: number, cy: number, pick: (dx: number, dy: number) => boolean, r = 14): number {
  let sum = 0, n = 0;
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (pick(dx, dy)) { sum += p[(cy + dy) * W + cx + dx]; n++; }
  return sum / n;
}
const box = (): boolean => true;

describe('calibration', { timeout: 60_000 }, () => {
  it('takes out a known dark and flat: the sky is even to 1% corner to corner', async () => {
    const frame = light({ dark: darkAt, flat: flatAt, sky: 8000 });
    const m = await masters({ darks: series('dark', 8, darkAt), flats: series('flat', 8, (x, y) => 300 + 30000 * flatAt(x, y)), bias: series('bias', 6, () => 300) }, frame);
    expect(m.warnings).toEqual([]);
    const p = calibrated(frame, m), places = [[20, 20], [W - 20, 20], [20, H - 20], [W - 20, H - 20], [W / 2, H / 2]].map(([x, y]) => mean(p, x, y, box));
    expect(Math.max(...places) / Math.min(...places)).toBeLessThan(1.01);
  });

  it('removes dust rings', async () => {
    const frame = light({ flat: flatAt, sky: 8000 });
    const p = calibrated(frame, await masters({ flats: series('flat', 8, (x, y) => 30000 * flatAt(x, y)) }, frame));
    const ring = mean(p, 80, 70, (dx, dy) => Math.hypot(dx, dy) > 9 && Math.hypot(dx, dy) < 13), inside = mean(p, 80, 70, (dx, dy) => Math.hypot(dx, dy) < 7);
    expect(Math.abs(ring / inside - 1)).toBeLessThan(0.01);
  });

  it('replaces hot pixels from the same color, and reads the same from any rectangle', async () => {
    const hot = (x: number, y: number): number => (x === 100 && y === 60 ? 9000 : 0);
    // Red sites far above the other colors, so a value taken from a green neighbor would show.
    const red = (x: number, y: number): number => ((x & 1) === 0 && (y & 1) === 0 ? 4000 : 0);
    const frame = light({ dark: (x, y) => 200 + hot(x, y) * 0.8 + red(x, y), sky: 1000 });
    const m = await masters({ darks: series('dark', 8, (x, y) => 200 + hot(x, y)) }, frame);
    const dark = FrameReader.open(m.dark ?? '');
    expect([...findHotPixels(dark)]).toEqual([60 * W + 100]);
    const part = new Float32Array(4);
    calibratedSource(frame, { dark, flat: null, hot: findHotPixels(dark) }).read({ x: 100, y: 60, width: 2, height: 2 }, part);
    dark.close();
    const p = calibrated(frame, m);
    expect(Math.abs(p[60 * W + 100] - 5000)).toBeLessThan(120);
    expect([...part]).toEqual([p[60 * W + 100], p[60 * W + 101], p[61 * W + 100], p[61 * W + 101]]);
  });

  it('takes work off the queue when its signal aborts before a worker starts it', async () => {
    const file = path.join(dir, 'light.fit');
    sky.writeFrame(file, still, { bayer: 'RGGB' });
    const one = new WorkerPool(1, stackWorkerFile()), gone = new AbortController();
    try {
      const first = one.run('info', { path: file });
      const dropped = one.run('info', { path: file }, gone.signal);
      const last = one.run('info', { path: file });
      gone.abort(new Error('the page moved on'));
      await expect(dropped).rejects.toThrow('the page moved on');
      expect((await first).width).toBe(W);
      expect((await last).width).toBe(W);
    } finally { await one.close(); }
  });

  it('finds hot pixels in a float dark saved scaled to 0..1', () => {
    const rng = seeded(7), values = new Float32Array(W * H);
    for (let i = 0; i < values.length; i++) values[i] = (200 + 8 * (rng() + rng() - 1)) / 65535;
    values[60 * W + 100] = 9000 / 65535;
    const file = path.join(dir, 'float-dark.fit');
    writeFits(file, W, H, -32, values);
    const dark = FrameReader.open(file);
    expect([...findHotPixels(dark)]).toEqual([60 * W + 100]);
    dark.close();
  });

  it('turns the dark over when it was written bottom-up and the light top-down', async () => {
    const frame = light({ dark: darkAt, rowOrder: 'TOP-DOWN' });
    const m = await masters({ darks: series('dark', 6, darkAt, { ROWORDER: 'BOTTOM-UP' }, 8, true) }, frame);
    const plane = readFloatFits(m.dark ?? '').planes[0];
    expect(Math.abs(mean(plane, 30, 20, box) - darkAt(30, 20))).toBeLessThan(1);
    expect(Math.abs(mean(plane, 30, 160, box) - darkAt(30, 160))).toBeLessThan(1);
  });

  it('leaves the rows alone when either file does not say', async () => {
    const frame = light({ rowOrder: 'TOP-DOWN' });
    const plane = readFloatFits((await masters({ darks: series('dark', 6, darkAt) }, frame)).dark ?? '').planes[0];
    expect(Math.abs(mean(plane, 30, 20, box) - darkAt(30, 20))).toBeLessThan(1);
  });

  it('uses flat darks over bias for the flat', async () => {
    const frame = light({ flat: flatAt, sky: 8000 });
    const flats = series('flat', 6, (x, y) => 3000 + 6000 * flatAt(x, y));
    const p = calibrated(frame, { dark: null, flat: (await masters({ flats, flatDarks: series('flatdark', 6, () => 3000), bias: series('bias', 6, () => 50) }, frame)).flat });
    expect(Math.abs(mean(p, 20, 20, box) / mean(p, W / 2, H / 2, box) - 1)).toBeLessThan(0.01);
  });

  it('uses the bias for lights that have no dark', async () => {
    const frame = light({ dark: () => 300, sky: 1000 });
    expect(Math.abs(mean(calibrated(frame, await masters({ bias: series('bias', 6, () => 300) }, frame)), 120, 90, box) - 1000)).toBeLessThan(3);
  });

  it('goes on without a dark of another size or a broken one, and says so', async () => {
    const frame = light(), small = path.join(dir, 'small.fit'), broken = path.join(dir, 'broken.fit');
    writeFits16(small, 20, 20, new Uint16Array(400).fill(200));
    fs.writeFileSync(broken, 'no');
    expect(await masters({ darks: [small] }, frame)).toEqual({ dark: null, flat: null, warnings: ['darkSize'] });
    expect((await masters({ flats: [small, broken] }, frame)).warnings.sort()).toEqual(['calibrationUnreadable', 'flatSize']);
    frame.close();
  });

  it('never divides by a dead flat pixel, and refuses a flat with no light in it', async () => {
    const frame = light({ sky: 1000 });
    const m = await masters({ flats: series('flat', 5, (x, y) => (x === 50 && y === 50 ? 0 : 20000), {}, 0) }, frame);
    const p = calibrated(frame, m);
    expect(Math.abs(p[50 * W + 50] - 1000)).toBeLessThan(200);
    const again = light();
    expect(await masters({ flats: series('black', 5, () => 0, {}, 0) }, again)).toEqual({ dark: null, flat: null, warnings: ['flatUnusable'] });
    again.close();
  });

  it('accepts a ready-made single master file', async () => {
    const frame = light({ dark: darkAt, flat: flatAt, sky: 8000 }), dark = path.join(dir, 'masterDark.fit'), flat = path.join(dir, 'masterFlat.fit');
    const plane = (f: (x: number, y: number) => number): number[] => Array.from({ length: W * H }, (_, i) => f(i % W, Math.floor(i / W)));
    writeFits(dark, W, H, -32, plane(darkAt));
    writeFits(flat, W, H, -32, plane(flatAt)); // already scaled to about 1: the bias must not be taken off it
    const p = calibrated(frame, await masters({ darks: [dark], flats: [flat], bias: series('bias', 5, () => 300) }, frame));
    expect(Math.abs(mean(p, 20, 20, box) / mean(p, W / 2, H / 2, box) - 1)).toBeLessThan(0.01);
  });

  it('averages flats of different brightness without throwing the odd ones out', async () => {
    const frame = light({ flat: flatAt, sky: 8000 });
    const flats = [12000, 16000, 20000, 24000, 45000].flatMap((level, i) => series(`flat${'x'.repeat(i)}`, 1, (x, y) => level * flatAt(x, y), {}, 200));
    const { flat } = await masters({ flats }, frame);
    const plane = readFloatFits(flat ?? '').planes[0];
    // One flat's noise is about 1% at the middle level; five averaged are well under that.
    const values = Array.from({ length: 400 }, (_, i) => plane[(80 + Math.floor(i / 20)) * W + 110 + (i % 20)]), m = values.reduce((a, b) => a + b) / 400;
    expect(Math.sqrt(values.reduce((s, v) => s + (v - m) ** 2, 0) / 400) / m).toBeLessThan(0.006);
    frame.close();
  });

  it('builds a master once for unchanged files, and again when one changes', async () => {
    const frame = light(), darks = series('dark', 5, darkAt);
    const first = await masters({ darks }, frame);
    const made = fs.statSync(first.dark ?? '').mtimeMs;
    expect((await masters({ darks: [...darks].reverse() }, frame)).dark).toBe(first.dark);
    expect(fs.statSync(first.dark ?? '').mtimeMs).toBe(made);
    fs.utimesSync(darks[0], new Date(), new Date(Date.now() + 5000));
    expect((await masters({ darks }, frame)).dark).not.toBe(first.dark);
    expect(fs.readdirSync(path.join(dir, 'masters')).filter(f => f.endsWith('.part'))).toEqual([]);
    frame.close();
  });

  it('calibrates frames inside a stack', async () => {
    const files = Array.from({ length: 6 }, (_, i) => {
      const f = path.join(dir, `l${i}.fit`);
      sky.writeFrame(f, { degrees: i * 0.4, dx: i, dy: -i }, { bayer: 'RGGB', dark: darkAt, flat: flatAt, sky: 8000, noiseSeed: i });
      return f;
    });
    const frame = FrameReader.open(files[0]);
    const m = await masters({ darks: series('dark', 6, darkAt), flats: series('flat', 6, (x, y) => 30000 * flatAt(x, y)) }, frame);
    frame.close();
    const output = path.join(dir, 'out.fit');
    await runStack({
      frames: files.map(p => ({ path: p, exposureSec: 10, calibration: 0, hint: null })), calibrations: [m], output,
      settings: DEFAULT_SETTINGS, cards: [], workers: 2, memoryBytes: 64 * 1024 * 1024, workerFile: stackWorkerFile(),
    }, { progress: () => undefined, signal });
    const green = readFloatFits(output).planes[1];
    const middle = (cx: number, cy: number): number => {
      const v: number[] = [];
      for (let y = -9; y <= 9; y++) for (let x = -9; x <= 9; x++) v.push(green[(cy + y) * W + cx + x]);
      return v.sort((a, b) => a - b)[v.length >> 1];
    };
    const places = [middle(30, 30), middle(W - 30, H - 30), middle(W / 2, H / 2)];
    expect(Math.max(...places) / Math.min(...places)).toBeLessThan(1.015);
  });
});
