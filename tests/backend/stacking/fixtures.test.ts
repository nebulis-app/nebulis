/**
 * The shared stacking fixtures (tests/fixtures/stacking, written by scripts/gen-stacking-fixtures.ts) against the server's
 * engine. The Mac's Swift engine is checked against the same files, so a result that changes here must be written out again
 * for both, with STACKING_ENGINE_VERSION raised.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, STACKING_ENGINE_VERSION, runStack } from '../../../server/lib/stacking/engine.js';
import { buildMasters } from '../../../server/lib/stacking/masters.js';
import { debayerBilinear, debayerRcd } from '../../../server/lib/stacking/debayer.js';
import { chooseReference, judgeFrames } from '../../../server/lib/stacking/quality.js';
import { combine, type RejectRule } from '../../../server/lib/stacking/reject.js';
import { sampleAll } from '../../../server/lib/stacking/resample.js';
import type { BayerPattern } from '../../../server/lib/stacking/types.js';
import { WorkerPool } from '../../../server/lib/stacking/workerPool.js';
import { resolveWorkerFile } from '../../../server/lib/workerFile.js';
import { readFloatFits } from './syntheticSky.js';

const FIXTURES = path.resolve(__dirname, '../../fixtures/stacking');
const STACKING = path.resolve(__dirname, '../../../server/lib/stacking');
// The fixture files are untyped JSON; the assertions below are what check their shape.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (name: string) => JSON.parse(fs.readFileSync(path.join(FIXTURES, name), 'utf8')) as Record<string, any>;
const units = read('units.json');
const near = (actual: ArrayLike<number>, expected: ArrayLike<number>, tolerance: number): void => {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) if (Math.abs(actual[i] - expected[i]) > tolerance) throw new Error(`index ${i}: ${actual[i]} is not ${expected[i]} within ${tolerance}`);
};

describe('the shared stacking fixtures', { timeout: 60_000 }, () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-stack-fixtures-'));
  afterAll(() => { fs.rmSync(work, { recursive: true, force: true }); });

  it('are for this version of the engine', () => {
    expect(units.version).toBe(STACKING_ENGINE_VERSION);
    expect(read('scenario.json').version).toBe(STACKING_ENGINE_VERSION);
  });

  it('stack to the same picture and the same report', async () => {
    const scenario = read('scenario.json'), expected = read('expected/report.json');
    const workerFile = resolveWorkerFile(STACKING, work, 'stackWorker', 'stack-worker')!;
    const abs = (rel: string): string => path.join(FIXTURES, rel);
    const pool = new WorkerPool(2, workerFile);
    const masters = [];
    try {
      for (const [i, c] of (scenario.calibrations as Record<string, string[]>[]).entries()) {
        const first = scenario.frames.find((f: { calibration: number }) => f.calibration === i);
        const light = await pool.run('info', { path: abs(first.file) });
        const { warnings, ...built } = await buildMasters({ darks: c.darks.map(abs), flats: c.flats.map(abs), flatDarks: c.flatDarks.map(abs), bias: c.bias.map(abs) }, light, path.join(work, 'masters'), pool, new AbortController().signal);
        expect(warnings).toEqual([]);
        masters.push(built);
      }
    } finally { await pool.close(); }
    const output = path.join(work, 'stack.fit');
    const report = await runStack({
      frames: scenario.frames.map((f: Record<string, unknown>) => ({ path: abs(f.file as string), exposureSec: f.exposureSec, night: f.night, calibration: f.calibration, hint: f.hint })),
      calibrations: masters, output, settings: scenario.settings, cards: [], workers: 2, memoryBytes: 64 * 1024 * 1024, workerFile,
    }, { progress: () => undefined, signal: new AbortController().signal });

    expect(report.used.map(p => path.basename(p))).toEqual(expected.used);
    expect(report.leftOut.map(l => ({ file: path.basename(l.path), reason: l.reason }))).toEqual(expected.leftOut);
    expect(path.basename(report.reference)).toBe(expected.reference);
    expect(report.coverage).toEqual(expected.coverage);
    expect(report.exposureSec).toBe(expected.exposureSec);
    const got = readFloatFits(output), want = readFloatFits(abs('expected/stack.fit'));
    expect(got.planes).toHaveLength(want.planes.length);
    got.planes.forEach((plane, c) => { near(plane, want.planes[c], 1e-3); });
    expect(DEFAULT_SETTINGS).toEqual(scenario.settings);
  });

  it('debayer the same', () => {
    for (const c of units.debayer) {
      const m = Float32Array.from(c.mosaic as number[]), rect = { x: c.x, y: c.y, width: c.width, height: c.height };
      const make = (): [Float32Array, Float32Array, Float32Array] => [new Float32Array(m.length), new Float32Array(m.length), new Float32Array(m.length)];
      const rcd = make(), bil = make();
      debayerRcd(m, rect, c.pattern as BayerPattern, Infinity, rcd);
      debayerBilinear(m, rect, c.pattern as BayerPattern, bil);
      for (let p = 0; p < 3; p++) { near(rcd[p], c.rcd[p], 2e-3); near(bil[p], c.bilinear[p], 2e-3); }
    }
  });

  it('combine, judge, choose and resample the same', () => {
    const rules: Record<string, RejectRule> = { auto: { kind: 'sigma', low: 3, high: 3, iterations: 3 }, strict: { kind: 'sigma', low: 2.5, high: 2.5, iterations: 3 }, none: { kind: 'none', low: 0, high: 0, iterations: 0 } };
    for (const c of units.combine) expect(combine(Float32Array.from(c.values), Float32Array.from(c.weights), new Float32Array(c.values.length), c.values.length, rules[c.rule])).toBeCloseTo(c.value, 3);
    for (const set of units.judge) {
      const judged = judgeFrames(set.frames, set.reference, set.weighting);
      judged.forEach((j, i) => {
        expect(j.leftOut).toBe(set.judged[i].leftOut);
        expect(j.weight).toBeCloseTo(set.judged[i].weight, 4);
        j.map.forEach((m, ch) => { expect(m.gain).toBeCloseTo(set.judged[i].map[ch].gain, 4); expect(m.offset).toBeCloseTo(set.judged[i].map[ch].offset, 2); });
      });
    }
    for (const r of units.reference) expect(chooseReference(r.frames)).toBe(r.index);
    for (const s of units.resample) {
      const planes = s.planes.map((p: number[]) => Float32Array.from(p));
      for (const pt of s.points) { const out = new Float32Array(3); sampleAll(planes, s.width, s.height, pt.x, pt.y, s.kind, out); near(out, pt.value, 2e-3); }
    }
  });
});
