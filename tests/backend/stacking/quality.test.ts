import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, runStack, type EngineReport, type FrameHint, type StackFrame } from '../../../server/lib/stacking/engine.js';
import { chooseReference, judgeFrames, type Candidate } from '../../../server/lib/stacking/quality.js';
import { resolveWorkerFile } from '../../../server/lib/workerFile.js';
import { SyntheticSky, readFloatFits, type FrameOptions } from './syntheticSky.js';

const hint = (fwhm: number, elongation = 1.1): FrameHint => ({ starCount: 100, fwhm, elongation });
const frame = (extra: Partial<Candidate & { fluxRatio: number }> = {}): Candidate & { fluxRatio: number } =>
  ({ exposureSec: 30, night: '2026-12-01', calibration: -1, stars: 100, levels: { median: [1000, 1100, 1050], spread: [30, 30, 30] }, hint: null, fluxRatio: 1, ...extra });

describe('the reference', () => {
  it('picks the sharpest round frame, not the one with the most stars', () => {
    const c = [frame({ stars: 150, hint: hint(4) }), frame({ stars: 100, hint: hint(2.5) }), frame({ stars: 110, hint: hint(2.4, 1.6) }), frame({ stars: 20, hint: hint(1.5) })];
    expect(chooseReference(c)).toBe(1);
  });
  it('picks the most stars when no frame has been measured', () => {
    expect(chooseReference([frame({ stars: 90 }), frame({ stars: 140 }), frame({ stars: 100 })])).toBe(1);
  });
  it('takes a measured frame over an unmeasured one', () => {
    expect(chooseReference([frame({ stars: 140 }), frame({ stars: 120, hint: hint(3) }), frame({ stars: 130, hint: { starCount: 9, fwhm: null, elongation: null } })])).toBe(1);
  });
  it('takes the reference from the most common exposure', () => {
    expect(chooseReference([frame({ exposureSec: 10, hint: hint(1.5) }), frame({ hint: hint(3) }), frame({ hint: hint(2.8) })])).toBe(2);
  });
});

describe('judging frames', () => {
  const ordinary = [frame(), frame({ fluxRatio: 1.02 }), frame({ fluxRatio: 0.98 }), frame()];
  it('leaves ordinary frames in and the reference as it is', () => {
    const j = judgeFrames(ordinary, 0, true);
    expect(j.map(x => x.leftOut)).toEqual([null, null, null, null]);
    expect(j[0].map).toEqual([{ gain: 1, offset: 0 }, { gain: 1, offset: 0 }, { gain: 1, offset: 0 }]);
    expect(j[0].weight).toBeCloseTo(1, 5);
  });
  it('leaves out a frame with half the starlight as dim', () => {
    expect(judgeFrames([...ordinary, frame({ fluxRatio: 2 })], 0, true)[4].leftOut).toBe('dim');
  });
  it('leaves out a frame whose sky jumped, and one with far fewer stars', () => {
    const j = judgeFrames([...ordinary, frame({ levels: { median: [1100, 1250, 1100], spread: [30, 30, 30] } }), frame({ stars: 50 })], 0, true);
    expect(j.slice(4).map(x => x.leftOut)).toEqual(['brightSky', 'fewStars']);
  });
  it('judges a frame against its like even when the reference is an unusual one', () => {
    // The reference was the clearest moment of the night. The rest are ordinary, not dim.
    const j = judgeFrames([frame({ stars: 150 }), ...Array.from({ length: 6 }, () => frame({ stars: 80, fluxRatio: 1.75 }))], 0, true);
    expect(j.every(x => x.leftOut === null)).toBe(true);
  });
  it('keeps a second night whose sky was brighter all night', () => {
    const second = (): Candidate & { fluxRatio: number } => frame({ night: '2026-12-02', levels: { median: [1150, 1265, 1200], spread: [32, 32, 32] } });
    const j = judgeFrames([...ordinary, ...ordinary, second(), second(), second(), { ...second(), levels: { median: [1300, 1400, 1350], spread: [32, 32, 32] } }], 0, true);
    expect(j.map(x => x.leftOut)).toEqual([...Array<null>(11).fill(null), 'brightSky']);
  });
  it('keeps a second night through haze or with another moon, at the weight its noise gives it', () => {
    const hazy = (): Candidate & { fluxRatio: number } => frame({ night: '2026-12-02', stars: 50, fluxRatio: 1.9 });
    const j = judgeFrames([...ordinary, ...ordinary, hazy(), hazy(), hazy()], 0, true);
    expect(j.slice(8).map(x => x.leftOut)).toEqual([null, null, null]);
    expect(j[8].weight).toBeLessThan(0.4);
  });
  it('keeps the frames of one night that have no dark beside those that do', () => {
    const raw = (): Candidate & { fluxRatio: number } => frame({ levels: { median: [1400, 1500, 1450], spread: [30, 30, 30] } });
    const j = judgeFrames([...[...ordinary, ...ordinary].map(f => ({ ...f, calibration: 0 })), raw(), raw(), raw()], 0, true);
    expect(j.every(x => x.leftOut === null)).toBe(true);
  });
  it('keeps 10 s frames beside 30 s ones, at a lower weight', () => {
    const short = (): Candidate & { fluxRatio: number } => frame({ exposureSec: 10, stars: 45, fluxRatio: 3, levels: { median: [400, 430, 410], spread: [18, 18, 18] } });
    const j = judgeFrames([...ordinary, short(), short(), short()], 0, true);
    expect(j.map(x => x.leftOut)).toEqual(Array(7).fill(null));
    expect(j[4].weight).toBeLessThan(j[1].weight / 2);
    // Their starlight is brought all the way up, or every star would be thrown out as an outlier or dimmed.
    expect(j[4].map[1].gain).toBeCloseTo(3, 5);
    expect(430 * j[4].map[1].gain + j[4].map[1].offset).toBeCloseTo(1100, 2);
  });
  it('gives every frame the same weight when weighting is off', () => {
    expect(judgeFrames([...ordinary, frame({ fluxRatio: 1.3 })], 0, false).map(x => x.weight)).toEqual([1, 1, 1, 1, 1]);
  });
  it('weights a noisier frame lower', () => {
    const j = judgeFrames([...ordinary, frame({ levels: { median: [1000, 1100, 1050], spread: [60, 60, 60] } })], 0, true);
    expect(j[4].weight).toBeCloseTo(0.25, 2);
  });
});

describe('judging inside a stack', { timeout: 60_000 }, () => {
  const W = 320, H = 240, sky = new SyntheticSky({ width: W, height: H, stars: 60, seed: 31 });
  let dir = '';
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-quality-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  function frames(list: (FrameOptions & { exposureSec?: number; night?: string })[]): StackFrame[] {
    return list.map((o, i) => {
      const file = path.join(dir, `f${String(i).padStart(2, '0')}.fit`);
      sky.writeFrame(file, { degrees: i * 0.2, dx: i % 3, dy: i % 2 }, { bayer: 'RGGB', noiseSeed: i, ...o });
      return { path: file, exposureSec: o.exposureSec ?? 30, night: o.night ?? '2026-12-01', calibration: -1, hint: null };
    });
  }
  function stack(list: StackFrame[], output: string, weighting = true): Promise<EngineReport> {
    const workerFile = resolveWorkerFile(path.resolve(__dirname, '../../../server/lib/stacking'), dir, 'stackWorker', 'stack-worker');
    if (!workerFile) throw new Error('no worker file');
    return runStack({ frames: list, calibrations: [], output, settings: { ...DEFAULT_SETTINGS, weighting }, cards: [], workers: 4, memoryBytes: 64 * 1024 * 1024, workerFile },
      { progress: () => undefined, signal: new AbortController().signal });
  }
  function noiseOf(file: string): number {
    const p = readFloatFits(file).planes[1], v: number[] = [];
    for (let y = 40; y < H - 40; y++) for (let x = 40; x < W - 40; x++) v.push(p[y * W + x]);
    const m = v.sort((a, b) => a - b)[v.length >> 1];
    return 1.4826 * v.map(x => Math.abs(x - m)).sort((a, b) => a - b)[v.length >> 1];
  }

  it('weighting lowers the noise of a set with ten hazy frames', async () => {
    const list = frames([...Array.from({ length: 12 }, () => ({})), ...Array.from({ length: 10 }, () => ({ brightness: 0.75, noise: 60 }))]);
    const on = path.join(dir, 'on.fit'), off = path.join(dir, 'off.fit');
    await stack(list, on);
    await stack(list, off, false);
    expect(noiseOf(on)).toBeLessThan(noiseOf(off) * 0.9);
  });

  it('leaves out the cloudy frame and the one with a lit sky, with reasons', async () => {
    const list = frames([...Array.from({ length: 8 }, () => ({})), { brightness: 0.45 }, { sky: 1400 }]);
    const report = await stack(list, path.join(dir, 'out.fit'));
    expect(report.leftOut.map(l => [list.findIndex(f => f.path === l.path), l.reason])).toEqual([[8, 'dim'], [9, 'brightSky']]);
  });

  it('stacks two nights with different skies and keeps every frame', async () => {
    const list = frames([...Array.from({ length: 7 }, () => ({})), ...Array.from({ length: 5 }, () => ({ night: '2026-12-02', sky: 1150 }))]);
    expect(await stack(list, path.join(dir, 'out.fit'))).toMatchObject({ leftOut: [] });
  });

  it('stacks 10 s and 30 s frames together without losing the short ones or dimming the stars', async () => {
    const list = frames([...Array.from({ length: 6 }, () => ({})), ...Array.from({ length: 5 }, () => ({ exposureSec: 10, brightness: 1 / 3, sky: 400, noise: 18 }))]);
    const mixed = path.join(dir, 'mixed.fit'), long = path.join(dir, 'long.fit');
    const report = await stack(list, mixed);
    expect(report.leftOut).toEqual([]);
    expect(report.exposureSec).toBe(230);
    const alone = await stack(list.slice(0, 6), long);
    expect(report.reference).toBe(alone.reference);
    const a = readFloatFits(mixed).planes[1], b = readFloatFits(long).planes[1];
    const ratios = report.stars.filter(s => s.x > 20 && s.y > 20 && s.x < W - 20 && s.y < H - 20).map(s => {
      const i = Math.round(s.y) * W + Math.round(s.x);
      return (a[i] - 1000) / (b[i] - 1000);
    }).sort((x, y) => x - y);
    expect(Math.abs(ratios[ratios.length >> 1] - 1)).toBeLessThan(0.03);
  });
});
