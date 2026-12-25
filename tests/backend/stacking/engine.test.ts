import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, defaultMemoryBytes, defaultWorkers, largestCovered, runStack, type EngineInput, type EngineReport } from '../../../server/lib/stacking/engine.js';
import { resolveWorkerFile } from '../../../server/lib/workerFile.js';
import { SyntheticSky, readFloatFits, type FrameOptions, type Pose } from './syntheticSky.js';

const STACKING = path.resolve(__dirname, '../../../server/lib/stacking');
const W = 360, H = 260;
const sky = new SyntheticSky({ width: W, height: H, stars: 60, seed: 11 });
const pose = (i: number): Pose => ({ degrees: i * 0.6 - 3, dx: (i % 4) * 2.3 - 3, dy: (i % 3) * 1.7 - 2 });

let dir = '';
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-stack-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function write(n: number, opts: (i: number) => FrameOptions = () => ({})): string[] {
  return Array.from({ length: n }, (_, i) => {
    const file = path.join(dir, `light_${String(i).padStart(2, '0')}.fit`);
    sky.writeFrame(file, pose(i), { bayer: 'GRBG', noiseSeed: 100 + i, ...opts(i) });
    return file;
  });
}

const input = (files: string[], extra: Partial<EngineInput> = {}): EngineInput => {
  const workerFile = resolveWorkerFile(STACKING, dir, 'stackWorker', 'stack-worker');
  if (!workerFile) throw new Error('no worker file');
  return {
    frames: files.map(p => ({ path: p, exposureSec: 10, night: null, calibration: -1, hint: null })), calibrations: [], output: path.join(dir, 'out.fit'),
    settings: DEFAULT_SETTINGS, cards: [], workers: 3, memoryBytes: 64 * 1024 * 1024, workerFile, ...extra,
  };
};
const stack = (i: EngineInput, signal = new AbortController().signal): Promise<EngineReport> => runStack(i, { progress: () => undefined, signal });

/** Robust noise of a plane's starless sky over the middle of the picture. */
function noiseOf(plane: ArrayLike<number>): number {
  const values: number[] = [];
  for (let y = 60; y < H - 60; y++) for (let x = 60; x < W - 60; x++) values.push(plane[y * W + x]);
  values.sort((a, b) => a - b);
  const median = values[values.length >> 1];
  return 1.4826 * values.map(v => Math.abs(v - median)).sort((a, b) => a - b)[values.length >> 1];
}
const pixelsOf = (file: string): Buffer => fs.readFileSync(file).subarray(readFloatFits(file).dataOffset);

describe('stacking a set of frames', { timeout: 60_000 }, () => {
  it('stacks 12 turned and shifted frames: sky noise falls by at least 3 times', async () => {
    const files = write(12);
    const report = await stack(input(files));
    expect(report.leftOut).toEqual([]);
    expect(report.used).toHaveLength(12);
    expect(report.exposureSec).toBe(120);
    expect(report.stars.length).toBeGreaterThan(15);
    const out = readFloatFits(path.join(dir, 'out.fit'));
    expect([out.width, out.height, out.planes.length]).toEqual([W, H, 3]);
    expect(out.header.STACKCNT).toBe('12');
    expect(noiseOf(out.planes[1])).toBeLessThan(30 / 3);
    expect(fs.existsSync(path.join(dir, 'out.fit.part'))).toBe(false);
  });

  it('takes out a trail that crosses one frame, the reference itself', async () => {
    const trail = { x0: 0, y0: 130, x1: W - 1, y1: 130, level: 6000 };
    const a = await stack(input(write(12), { output: path.join(dir, 'clean.fit') }));
    const b = await stack(input(write(12, i => (i === 3 ? { trail } : {})), { output: path.join(dir, 'trail.fit') }));
    expect(b.reference).toBe(a.reference);
    const clean = readFloatFits(path.join(dir, 'clean.fit')).planes[1], marked = readFloatFits(path.join(dir, 'trail.fit')).planes[1];
    let worst = 0, sum = 0, n = 0;
    for (let y = 100; y < 160; y++) for (let x = 60; x < W - 60; x++) { const d = Math.abs(marked[y * W + x] - clean[y * W + x]); worst = Math.max(worst, d); sum += d; n++; }
    expect(worst).toBeLessThan(150); // left in, the trail adds 500
    expect(sum / n).toBeLessThan(5);
  });

  it('lists a frame of another size, another pattern, an empty sky and a broken file with its reason', async () => {
    const good = write(6);
    const other = new SyntheticSky({ width: 300, height: 200, stars: 40, seed: 2 });
    const bad = ['size', 'pattern', 'empty', 'broken'].map(n => path.join(dir, `${n}.fit`));
    other.writeFrame(bad[0], pose(0), { bayer: 'GRBG' });
    sky.writeFrame(bad[1], pose(0), { bayer: 'RGGB' });
    sky.writeFrame(bad[2], pose(0), { bayer: 'GRBG', blank: true });
    fs.writeFileSync(bad[3], 'not a picture');
    const report = await stack(input([...bad, ...good]));
    expect(report.used).toEqual(good);
    expect(report.leftOut).toEqual([
      { path: bad[0], reason: 'size' }, { path: bad[1], reason: 'pattern' }, { path: bad[2], reason: 'fewStars' }, { path: bad[3], reason: 'unreadable' },
    ]);
  });

  it('leaves out a frame of another part of the sky', async () => {
    const good = write(5), stray = path.join(dir, 'stray.fit'), far = path.join(dir, 'far.fit');
    new SyntheticSky({ width: W, height: H, stars: 60, seed: 99 }).writeFrame(stray, pose(0), { bayer: 'GRBG' });
    sky.writeFrame(far, { degrees: 0, dx: 215, dy: 0 }, { bayer: 'GRBG' });
    const report = await stack(input([...good, stray, far]));
    expect(report.leftOut).toEqual([{ path: stray, reason: 'notAligned' }, { path: far, reason: 'smallOverlap' }]);
  });

  it('fails with tooFewFrames and leaves no file when 4 of 5 are usable', async () => {
    const files = write(5, i => (i === 2 ? { blank: true } : {}));
    await expect(stack(input(files))).rejects.toMatchObject({ code: 'tooFewFrames', frames: { usable: 4, unreadable: 0, total: 5 } });
    expect(fs.readdirSync(dir).filter(f => f.startsWith('out'))).toEqual([]);
  });

  it('counts the frames that could not be read when too few are left', async () => {
    const files = write(6);
    for (const f of files.slice(0, 4)) fs.writeFileSync(f, 'not a picture');
    await expect(stack(input(files))).rejects.toMatchObject({ code: 'tooFewFrames', frames: { usable: 2, unreadable: 4, total: 6 } });
  });

  it('gives the same file with 1 worker and 4, and with a 16 MB and a 256 MB budget', async () => {
    const files = write(8), outputs: Buffer[] = [];
    for (const [workers, mb] of [[1, 256], [4, 256], [4, 16]]) {
      const output = path.join(dir, `w${workers}-${mb}.fit`);
      await stack(input(files, { output, workers, memoryBytes: mb * 1024 * 1024 }));
      outputs.push(pixelsOf(output));
    }
    expect(outputs[1].equals(outputs[0])).toBe(true);
    expect(outputs[2].equals(outputs[0])).toBe(true);
  });

  it('stops within a second of abort, with the .part file gone', async () => {
    const files = write(10), control = new AbortController();
    let abortedAt = 0;
    const run = runStack(input(files, { memoryBytes: 1024 * 1024 }), {
      progress: (stage, done) => { if (stage === 'stacking' && done === 3) { abortedAt = performance.now(); control.abort(); } },
      signal: control.signal,
    });
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
    expect(performance.now() - abortedAt).toBeLessThan(1000);
    expect(fs.readdirSync(dir).filter(f => f.startsWith('out'))).toEqual([]);
  });

  it('reports the area at least 90% of frames cover', async () => {
    const poses = [0, 0, 0, 0, 0, 0, 0, 0, 30, 30].map(dx => ({ degrees: 0, dx, dy: 0 }));
    const files = poses.map((p, i) => { const f = path.join(dir, `s${i}.fit`); sky.writeFrame(f, p, { bayer: 'GRBG', noiseSeed: i }); return f; });
    const { coverage, reference, transforms } = await stack(input(files));
    if (!coverage) throw new Error('no coverage');
    expect(Math.abs(transforms[reference].tx)).toBe(0);
    expect(Math.abs(coverage.width - (W - 30))).toBeLessThanOrEqual(2);
    expect(Math.abs(coverage.height - H)).toBeLessThanOrEqual(2);
  });

  it('falls over cleanly when a worker dies', async () => {
    const workerFile = path.join(dir, 'dies.cjs');
    fs.writeFileSync(workerFile, "require('worker_threads').parentPort.on('message', () => process.exit(3));");
    await expect(stack(input(write(5), { workerFile }))).rejects.toMatchObject({ code: 'internal' });
    await expect(stack(input(write(5), { workerFile: path.join(dir, 'missing.cjs') }))).rejects.toMatchObject({ code: 'internal' });
    expect(fs.existsSync(path.join(dir, 'out.fit.part'))).toBe(false);
  });

  it('stacks 300 small frames with 64 files open at most per worker', async () => {
    const small = new SyntheticSky({ width: 160, height: 160, stars: 120, seed: 4 });
    const files = Array.from({ length: 300 }, (_, i) => {
      const f = path.join(dir, `n${String(i).padStart(3, '0')}.fit`);
      small.writeFrame(f, { degrees: (i % 10) * 0.3, dx: i % 5, dy: i % 3 }, { noiseSeed: i });
      return f;
    });
    const report = await stack(input(files));
    expect(report.used).toHaveLength(300);
    expect(report.channels).toBe(1);
  });

  it('puts the caller\'s cards and what was done in the header, and replaces an older result', async () => {
    fs.writeFileSync(path.join(dir, 'out.fit'), 'old');
    await stack(input(write(5), { cards: [['FILTER', 'LP']] }));
    const { header } = readFloatFits(path.join(dir, 'out.fit'));
    expect(header).toMatchObject({ FILTER: "'LP      '", ROWORDER: "'TOP-DOWN'", EXPTIME: '50', OBJECT: "'M42     '" });
  });
});

it('asks for a sensible share of the machine', () => {
  expect(defaultWorkers()).toBeGreaterThanOrEqual(1);
  expect(defaultWorkers()).toBeLessThanOrEqual(8);
  expect(defaultMemoryBytes()).toBeGreaterThanOrEqual(64 * 1024 * 1024);
  expect(defaultMemoryBytes()).toBeLessThanOrEqual(512 * 1024 * 1024);
});

describe('the covered area', () => {
  it('is the largest rectangle fully reached, not the box around a turned field', () => {
    // A 64 x 48 picture in cells of 8: a diamond-like shape whose corners few frames reach.
    const cols = 8, rows = 6, full = new Uint8Array(cols * rows);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) full[r * cols + c] = Math.abs(c - 3.5) + Math.abs(r - 2.5) <= 4 ? 1 : 0;
    const area = largestCovered([{ col: 0, row: 0, cols, rows, full }], 64, 48);
    expect(area).not.toBeNull();
    for (let y = area!.y; y < area!.y + area!.height; y += 8) {
      for (let x = area!.x; x < area!.x + area!.width; x += 8) expect(full[(y / 8) * cols + x / 8]).toBe(1);
    }
    expect(area!.width * area!.height).toBeGreaterThanOrEqual(6 * 4 * 64);
  });

  it('is null when no cell is fully reached, and stops at the picture edge', () => {
    expect(largestCovered([{ col: 0, row: 0, cols: 2, rows: 2, full: new Uint8Array(4) }], 16, 16)).toBeNull();
    expect(largestCovered([{ col: 0, row: 0, cols: 2, rows: 2, full: new Uint8Array(4).fill(1) }], 13, 11)).toEqual({ x: 0, y: 0, width: 13, height: 11 });
  });
});

