/**
 * Writes the shared stacking fixtures: a small made-up set of raw sub-frames with calibration frames, the stack the server's
 * engine makes of them, and the answers of its building blocks (debayer, rejection, frame judging, resampling, star finding).
 *
 * The Mac app has its own engine in Swift (nebulis-apple/NebulisStacking). The two agree only if something checks them against
 * the same inputs, so this script writes the files to this repo's tests/fixtures/stacking/ AND straight into the Mac package's
 * Tests/NebulisStackingTests/Fixtures/Stacking/ (no manual copy). `tests/backend/stacking/fixtures.test.ts` checks that the
 * server still gives these answers, and `StackingParityTests` in the Swift package checks that the Mac does.
 *
 * Run after any change to server/lib/stacking that is meant to change a result, and bump STACKING_ENGINE_VERSION in
 * engine.ts and `StackEngine.version` in Swift in the same change:
 *
 *   npx tsx scripts/gen-stacking-fixtures.ts
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SyntheticSky, type FrameOptions, type Pose } from '../tests/backend/stacking/syntheticSky.js';
import { alignStars } from '../server/lib/stacking/align.js';
import { findHotPixels } from '../server/lib/stacking/calibrate.js';
import { debayerBilinear, debayerRcd } from '../server/lib/stacking/debayer.js';
import { DEFAULT_SETTINGS, STACKING_ENGINE_VERSION, runStack, type FrameHint } from '../server/lib/stacking/engine.js';
import { FrameReader } from '../server/lib/stacking/frameReader.js';
import { measureLevels } from '../server/lib/stacking/levels.js';
import { buildMasters } from '../server/lib/stacking/masters.js';
import { chooseReference, judgeFrames } from '../server/lib/stacking/quality.js';
import { combine, type RejectRule } from '../server/lib/stacking/reject.js';
import { sampleAll, type ResampleKind } from '../server/lib/stacking/resample.js';
import { findStars } from '../server/lib/stacking/stars.js';
import type { BayerPattern } from '../server/lib/stacking/types.js';
import { WorkerPool } from '../server/lib/stacking/workerPool.js';
import { resolveWorkerFile } from '../server/lib/workerFile.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '..', 'tests', 'fixtures', 'stacking');
/** The Mac package's copy, written by the same run. Absent when nebulis-apple is not checked out beside nebulis-web. */
const MAC_OUT = path.join(HERE, '..', '..', 'nebulis-apple', 'NebulisStacking', 'Tests', 'NebulisStackingTests', 'Fixtures', 'Stacking');

const round = (v: number, digits = 4): number => Number(v.toFixed(digits));
const rng = (seed: number): () => number => {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
};

fs.rmSync(OUT, { recursive: true, force: true });
for (const dir of ['lights', 'darks', 'flats', 'bias', 'expected']) fs.mkdirSync(path.join(OUT, dir), { recursive: true });

// ---------------------------------------------------------------------------------------------------------------------
// The scenario: 12 lights of two nights, two sets of calibration frames, trouble in a few of them.
// ---------------------------------------------------------------------------------------------------------------------
const W = 200, H = 150;
const sky = new SyntheticSky({ width: W, height: H, stars: 70, seed: 21 });
const BAYER: BayerPattern = 'RGGB';
const HOT: [number, number][] = [[30, 40], [100, 75], [150, 20], [60, 110], [171, 130], [12, 90], [88, 140], [120, 50]];
const isHot = (x: number, y: number): boolean => HOT.some(([hx, hy]) => hx === x && hy === y);
const colorGain = (x: number, y: number): number => [0.85, 1, 1, 0.7][((y & 1) << 1) | (x & 1)];
const vignette = (x: number, y: number): number => {
  const dx = (x - W / 2) / (W / 2), dy = (y - H / 2) / (H / 2);
  return 1 - 0.35 * (dx * dx + dy * dy) * 0.5;
};
const flatFn = (x: number, y: number): number => vignette(x, y) * colorGain(x, y);
const darkA = (x: number, y: number): number => 200 + 0.05 * x + (isHot(x, y) ? 4000 : 0);
const darkB = (x: number, y: number): number => 150 + 0.03 * y + (isHot(x, y) ? 2000 : 0);
const pose = (i: number): Pose => ({ degrees: i * 0.55 - 3, dx: (i % 4) * 2.3 - 3, dy: (i % 3) * 1.7 - 2 });

interface LightSpec { name: string; night: string; exposureSec: number; calibration: number; hint: FrameHint | null; opts: FrameOptions }
const lights: LightSpec[] = [];
const hintOf = (i: number): FrameHint | null => (i < 8 ? { starCount: 40, fwhm: i === 2 ? 2.6 : 3.2 + 0.1 * i, elongation: 1.05 } : null);
for (let i = 0; i < 12; i++) {
  const night = i >= 8 && i <= 10 ? '2026-12-08' : '2026-12-07';
  const b = night === '2026-12-08';
  const opts: FrameOptions = {
    bayer: BAYER, noiseSeed: 100 + i, exposureSec: b ? 5 : 10, flat: flatFn, dark: b ? darkB : darkA,
    brightness: b ? 0.5 : 1,
  };
  if (i === 3) opts.trail = { x0: 10, y0: 20, x1: 190, y1: 130, level: 20000 };
  if (i === 6) opts.brightness = 0.4;
  if (i === 7) opts.sky = 1250;
  if (i === 11) opts.blank = true;
  lights.push({ name: `light_${String(i).padStart(2, '0')}.fit`, night, exposureSec: opts.exposureSec!, calibration: b ? 1 : 0, hint: hintOf(i), opts });
}
for (const l of lights) sky.writeFrame(path.join(OUT, 'lights', l.name), pose(Number(l.name.slice(6, 8))), l.opts);

const cal = (dir: string, count: number, make: (i: number) => FrameOptions, prefix: string): string[] =>
  Array.from({ length: count }, (_, i) => {
    const name = `${prefix}_${i}.fit`;
    sky.writeFrame(path.join(OUT, dir, name), { degrees: 0, dx: 0, dy: 0 }, { bayer: BAYER, blank: true, ...make(i) });
    return `${dir}/${name}`;
  });
const darksA = cal('darks', 3, i => ({ sky: 0, dark: darkA, noise: 8, noiseSeed: 500 + i, exposureSec: 10, header: { IMAGETYP: 'Dark' } }), 'dark_a');
const darksB = cal('darks', 2, i => ({ sky: 0, dark: darkB, noise: 8, noiseSeed: 600 + i, exposureSec: 5, header: { IMAGETYP: 'Dark' } }), 'dark_b');
const flats = cal('flats', 3, i => ({ sky: 20000, flat: flatFn, dark: () => 100, noise: 60, noiseSeed: 700 + i, exposureSec: 1, header: { IMAGETYP: 'Flat' } }), 'flat');
const bias = cal('bias', 2, i => ({ sky: 0, dark: () => 100, noise: 5, noiseSeed: 800 + i, exposureSec: 0, header: { IMAGETYP: 'Bias' } }), 'bias');
const calibrations = [
  { darks: darksA, flats, flatDarks: [] as string[], bias },
  { darks: darksB, flats: [] as string[], flatDarks: [] as string[], bias: [] as string[] },
];

const workerFile = resolveWorkerFile(path.join(HERE, '..', 'server', 'lib', 'stacking'), os.tmpdir(), 'stackWorker', 'stack-worker');
if (!workerFile) throw new Error('The stacking worker is missing.');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-stack-fixtures-'));
const signal = new AbortController().signal;
const abs = (rel: string): string => path.join(OUT, rel);

const pool = new WorkerPool(2, workerFile);
const masters = [];
for (const [i, c] of calibrations.entries()) {
  const light = await pool.run('info', { path: path.join(OUT, 'lights', lights.find(l => l.calibration === i)!.name) });
  const { warnings, ...built } = await buildMasters(
    { darks: c.darks.map(abs), flats: c.flats.map(abs), flatDarks: c.flatDarks.map(abs), bias: c.bias.map(abs) }, light, path.join(work, 'masters'), pool, signal);
  if (warnings.length > 0) throw new Error(`calibration ${i}: ${warnings.join(', ')}`);
  masters.push(built);
}
await pool.close();
const copyMaster = (file: string | null, to: string): void => { if (file) fs.copyFileSync(file, path.join(OUT, 'expected', to)); };
copyMaster(masters[0].dark, 'cal0-dark.fit'); copyMaster(masters[0].flat, 'cal0-flat.fit'); copyMaster(masters[1].dark, 'cal1-dark.fit');
const hot = findHotPixels(FrameReader.open(masters[0].dark!));

const output = path.join(work, 'stack.fit');
const settings = { ...DEFAULT_SETTINGS };
const report = await runStack({
  frames: lights.map(l => ({ path: path.join(OUT, 'lights', l.name), exposureSec: l.exposureSec, night: l.night, calibration: l.calibration, hint: l.hint })),
  calibrations: masters, output, settings, cards: [], workers: 2, memoryBytes: 64 * 1024 * 1024, workerFile,
}, { progress: () => undefined, signal });
fs.copyFileSync(output, path.join(OUT, 'expected', 'stack.fit'));
fs.rmSync(work, { recursive: true, force: true });

const base = (p: string): string => path.basename(p);
fs.writeFileSync(path.join(OUT, 'scenario.json'), JSON.stringify({
  version: STACKING_ENGINE_VERSION,
  width: W, height: H, bayer: BAYER,
  frames: lights.map(l => ({ file: `lights/${l.name}`, exposureSec: l.exposureSec, night: l.night, calibration: l.calibration, hint: l.hint })),
  calibrations,
  settings,
}, null, 2));
fs.writeFileSync(path.join(OUT, 'expected', 'report.json'), JSON.stringify({
  width: report.width, height: report.height, channels: report.channels, exposureSec: report.exposureSec,
  used: report.used.map(base), leftOut: report.leftOut.map(l => ({ file: base(l.path), reason: l.reason })),
  reference: base(report.reference), coverage: report.coverage, starCount: report.stars.length,
  hotPixels: [...hot],
  transforms: Object.fromEntries(Object.entries(report.transforms).map(([p, t]) => [base(p), { a: round(t.a, 6), b: round(t.b, 6), tx: round(t.tx, 3), ty: round(t.ty, 3) }])),
}, null, 2));

// ---------------------------------------------------------------------------------------------------------------------
// Building blocks.
// ---------------------------------------------------------------------------------------------------------------------
const units: Record<string, unknown> = { version: STACKING_ENGINE_VERSION };

// Debayer: a mosaic with a gentle gradient, a few stars and noise, cut from a larger picture at an offset.
{
  const cases = [] as unknown[];
  for (const [pattern, ox, oy] of [['RGGB', 0, 0], ['GRBG', 3, 5], ['BGGR', 1, 0], ['GBRG', 2, 7]] as [BayerPattern, number, number][]) {
    const w = 34, h = 30, rand = rng(900 + ox * 10 + oy), m = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const star = 18000 * Math.exp(-((x - 14.3) ** 2 + (y - 12.6) ** 2) / 6) + 9000 * Math.exp(-((x - 25) ** 2 + (y - 20.4) ** 2) / 4);
      m[y * w + x] = Math.round(2000 + 20 * x + 12 * y + star * (0.7 + 0.3 * (((x + ox) + (y + oy)) & 1)) + (rand() - 0.5) * 120);
    }
    const make = (): [Float32Array, Float32Array, Float32Array] => [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)];
    const rcd = make(), bil = make();
    debayerRcd(m, { x: ox, y: oy, width: w, height: h }, pattern, Infinity, rcd);
    debayerBilinear(m, { x: ox, y: oy, width: w, height: h }, pattern, bil);
    cases.push({ pattern, x: ox, y: oy, width: w, height: h, mosaic: [...m], rcd: rcd.map(p => [...p].map(v => round(v, 3))), bilinear: bil.map(p => [...p].map(v => round(v, 3))) });
  }
  units.debayer = cases;
}

// Rejection and weighted average.
{
  const rules: Record<string, RejectRule> = {
    auto: { kind: 'sigma', low: 3, high: 3, iterations: 3 }, strict: { kind: 'sigma', low: 2.5, high: 2.5, iterations: 3 }, none: { kind: 'none', low: 0, high: 0, iterations: 0 },
  };
  const rand = rng(77);
  const draw = (n: number, outliers: number[] = [], same = false): number[] => {
    const v = Array.from({ length: n }, () => (same ? 1000 : 1000 + (rand() - 0.5) * 60));
    outliers.forEach((at, k) => { if (at < n) v[at] = 1000 + (k % 2 ? -1 : 1) * 4000; });
    return v;
  };
  const cases = [] as unknown[];
  const add = (rule: string, values: number[], weights?: number[]): void => {
    const w = weights ?? values.map(() => 1);
    cases.push({ rule, values, weights: w, value: round(combine(Float32Array.from(values), Float32Array.from(w), new Float32Array(values.length), values.length, rules[rule]), 4) });
  };
  for (const n of [1, 2, 3, 4, 5, 8, 20, 100]) add('auto', draw(n));
  add('auto', draw(20, [3, 7]));
  add('strict', draw(30, [1, 9, 12]));
  add('none', draw(10, [2]));
  add('auto', draw(12, [4], true));
  add('auto', draw(6, [], true));
  add('auto', draw(25, [5]), draw(25).map((v, i) => 0.2 + (i % 5) * 0.3));
  add('auto', draw(150, [10, 80, 140]));
  units.combine = cases;
}

// Judging frames and choosing the reference.
{
  const rand = rng(31);
  const level = (sky: number, noise: number) => ({ median: [sky * 0.9, sky, sky * 0.8], spread: [noise * 1.1, noise, noise * 1.2] });
  const make = (spec: [string, number, number, number, number, number][]): unknown[] => spec.map(([night, exposureSec, calibration, stars, flux, sky]) => ({
    night, exposureSec, calibration, stars, fluxRatio: flux, levels: level(sky, 20 + rand() * 4), hint: null as FrameHint | null,
  }));
  const sets = [
    make([['a', 10, 0, 40, 1, 1000], ['a', 10, 0, 42, 1.05, 1004], ['a', 10, 0, 38, 0.97, 998], ['a', 10, 0, 41, 1.4, 1010], ['a', 10, 0, 40, 2.1, 1006], ['a', 10, 0, 39, 1, 1190], ['a', 10, 0, 15, 1, 1002],
          ['b', 5, 1, 30, 2.05, 800], ['b', 5, 1, 31, 2, 805], ['b', 5, 1, 29, 2.1, 799]]),
    make([['a', 30, 0, 80, 1, 500], ['a', 30, 0, 82, 1.1, 503], ['a', 30, 0, 79, 0.9, 499], ['a', 30, 0, 81, 1.0, 501]]),
  ];
  units.judge = sets.flatMap(set => [true, false].map(weighting => {
    const candidates = set as { fluxRatio: number }[];
    const judged = judgeFrames(candidates as Parameters<typeof judgeFrames>[0], 0, weighting);
    return { weighting, reference: 0, frames: set, judged: judged.map(j => ({ leftOut: j.leftOut, weight: round(j.weight, 5), map: j.map.map(m => ({ gain: round(m.gain, 5), offset: round(m.offset, 3) })) })) };
  }));
  const hinted = (fwhm: number | null, el: number, stars: number, exposureSec: number) => ({
    exposureSec, night: 'a', calibration: 0, stars, levels: level(1000, 20), hint: fwhm === null ? null : { starCount: stars, fwhm, elongation: el },
  });
  const refSets = [
    [hinted(3.5, 1.1, 40, 10), hinted(2.9, 1.05, 41, 10), hinted(2.5, 1.0, 12, 10), hinted(2.8, 1.5, 44, 10), hinted(4, 1, 70, 5)],
    [hinted(null, 1, 40, 10), hinted(null, 1, 55, 10), hinted(null, 1, 41, 10)],
    [hinted(3, 1, 30, 20), hinted(3.2, 1, 31, 10), hinted(3.1, 1, 32, 10), hinted(2.7, 1.2, 60, 10)],
  ];
  units.reference = refSets.map(set => ({ frames: set, index: chooseReference(set as Parameters<typeof chooseReference>[0]) }));
}

// Resampling.
{
  const rand = rng(5), w = 14, h = 12;
  const planes = [0, 1, 2].map(() => Float32Array.from({ length: w * h }, (_, i) => Math.round(1000 + 4000 * rand() + (i % w) * 30)));
  planes[0][5 * w + 6] = 40000;
  const points = [[3.3, 4.7], [6.1, 5.2], [0.4, 0.4], [w - 1.2, h - 1.3], [7.5, 6.5], [2.01, 9.99], [10.9, 2.2], [5, 5], [6.2, 5.1]];
  units.resample = (['bilinear', 'lanczos3'] as ResampleKind[]).map(kind => ({
    kind, width: w, height: h, planes: planes.map(p => [...p]),
    points: points.map(([x, y]) => { const out = new Float32Array(3); sampleAll(planes, w, h, x, y, kind, out); return { x, y, value: [...out].map(v => round(v, 3)) }; }),
  }));
}

// Stars, levels and alignment of the raw lights.
{
  const readers = lights.map(l => FrameReader.open(path.join(OUT, 'lights', l.name)));
  const fields = readers.map(r => findStars(r));
  units.stars = readers.slice(0, 4).map((r, i) => ({
    file: `lights/${lights[i].name}`, background: round(fields[i].background, 3),
    stars: fields[i].stars.slice(0, 60).map(s => ({ x: round(s.x, 3), y: round(s.y, 3), flux: round(s.flux, 2) })), count: fields[i].stars.length,
  }));
  units.levels = readers.slice(0, 3).map((r, i) => { const l = measureLevels(r); return { file: `lights/${lights[i].name}`, median: l.median.map(v => round(v, 3)), spread: l.spread.map(v => round(v, 3)) }; });
  units.align = [1, 2, 4, 5].map(i => {
    const a = alignStars(fields[i].stars, fields[0].stars, { maxRms: 1 });
    return { frame: `lights/${lights[i].name}`, reference: `lights/${lights[0].name}`, result: a && { a: round(a.transform.a, 6), b: round(a.transform.b, 6), tx: round(a.transform.tx, 3), ty: round(a.transform.ty, 3), matches: a.matches, rms: round(a.rms, 3), fluxRatio: round(a.fluxRatio, 4) } };
  });
}
fs.writeFileSync(path.join(OUT, 'units.json'), JSON.stringify(units));

// ---------------------------------------------------------------------------------------------------------------------
if (fs.existsSync(path.dirname(path.dirname(MAC_OUT)))) {
  fs.rmSync(MAC_OUT, { recursive: true, force: true });
  fs.cpSync(OUT, MAC_OUT, { recursive: true });
  console.log(`wrote ${MAC_OUT}`);
} else console.log('nebulis-apple is not beside nebulis-web: the Mac copy was not written.');
console.log(`wrote ${OUT}: ${report.used.length} of ${lights.length} frames used, left out: ${report.leftOut.map(l => `${base(l.path)} (${l.reason})`).join(', ') || 'none'}`);
