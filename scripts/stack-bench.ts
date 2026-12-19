/**
 * Stacks a folder of sub-frames with the server's engine and prints what it did, without a server or a library.
 * It only reads the frames. Give `--out` a path outside their folder.
 *
 *   npm run stack:bench -- <folder> --out x.fit [--swift] [--workers n] [--memory MB] [--match text] [--limit n] [--dark f] [--flat f] [--flat-dark f] [--bias f] [--plain-weights] [--lanczos] [--plain-debayer] [--gradient] [--rejection auto|strict|none] [--min n] [--max-rms px]
 *
 * `--dark` and the rest take a file or a folder of them.
 * `--swift` uses the settings of the Swift engine (`nebulis-stack-bench` in the Apple repo), to compare the two.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DEFAULT_SETTINGS, SWIFT_SETTINGS, defaultMemoryBytes, defaultWorkers, runStack, type StackStage } from '../server/lib/stacking/engine.js';
import { buildMasters } from '../server/lib/stacking/masters.js';
import type { CalibrationMasters } from '../server/lib/stacking/types.js';
import { WorkerPool } from '../server/lib/stacking/workerPool.js';
import { resolveWorkerFile } from '../server/lib/workerFile.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string' }, swift: { type: 'boolean', default: false }, workers: { type: 'string' }, memory: { type: 'string' },
    match: { type: 'string' }, limit: { type: 'string' },
    dark: { type: 'string' }, flat: { type: 'string' }, 'flat-dark': { type: 'string' }, bias: { type: 'string' },
    'plain-weights': { type: 'boolean', default: false }, lanczos: { type: 'boolean', default: false }, 'plain-debayer': { type: 'boolean', default: false }, gradient: { type: 'boolean', default: false }, rejection: { type: 'string' }, min: { type: 'string' }, 'max-rms': { type: 'string' },
  },
});
const folder = positionals[0];
if (!folder || !values.out) {
  console.error('usage: npm run stack:bench -- <folder> --out x.fit [--swift] [--workers n] [--memory MB] [--match text] [--limit n] [--dark f] [--flat f] [--flat-dark f] [--bias f] [--plain-weights] [--lanczos] [--plain-debayer] [--gradient] [--rejection auto|strict|none] [--min n] [--max-rms px]');
  process.exit(2);
}
const output = path.resolve(values.out);
if (path.dirname(output) === path.resolve(folder)) {
  console.error('The result may not go into the folder of the frames.');
  process.exit(2);
}

const isFits = (f: string): boolean => /\.(fit|fits|fts)$/i.test(f);
const filesOf = (p: string | undefined): string[] => {
  if (!p) return [];
  return fs.statSync(p).isDirectory() ? fs.readdirSync(p).filter(isFits).map(f => path.resolve(p, f)) : [path.resolve(p)];
};
const match = values.match;
const files = fs.readdirSync(folder)
  .filter(f => isFits(f) && (!match || f.includes(match))).sort()
  .slice(0, values.limit ? Number(values.limit) : undefined)
  .map(f => path.resolve(folder, f));
const workerFile = resolveWorkerFile(path.join(path.dirname(fileURLToPath(import.meta.url)), '../server/lib/stacking'), os.tmpdir(), 'stackWorker', 'stack-worker');
if (!workerFile) throw new Error('The stacking worker is missing.');

let stage: StackStage | null = null, since = performance.now(), peakRss = 0;
const stageDone = (): void => {
  if (stage) console.log(`${stage.padEnd(10)} ${((performance.now() - since) / 1000).toFixed(1)} s`);
  since = performance.now();
};
const watch = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage.rss()); }, 100);
const workers = values.workers ? Number(values.workers) : defaultWorkers();
const memoryBytes = values.memory ? Number(values.memory) * 1024 * 1024 : defaultMemoryBytes();
console.log(`${files.length} frames, ${workers} workers, ${Math.round(memoryBytes / 1024 / 1024)} MB for samples`);
const cpu = process.cpuUsage(), signal = new AbortController().signal;
const calibration = { darks: filesOf(values.dark), flats: filesOf(values.flat), flatDarks: filesOf(values['flat-dark']), bias: filesOf(values.bias) };
const calibrations: CalibrationMasters[] = [];
if (Object.values(calibration).some(list => list.length > 0)) {
  const pool = new WorkerPool(workers, workerFile);
  try {
    const { warnings, ...masters } = await buildMasters(calibration, await pool.run('info', { path: files[0] }), path.join(path.dirname(output), 'masters'), pool, signal);
    calibrations.push(masters);
    console.log(`masters    ${((performance.now() - since) / 1000).toFixed(1)} s`, masters, warnings);
  } finally { await pool.close(); }
  since = performance.now();
}
const report = await runStack({
  frames: files.map(p => ({ path: p, exposureSec: null, night: null, calibration: calibrations.length - 1, hint: null })), calibrations, output,
  settings: values.swift ? SWIFT_SETTINGS : {
    ...DEFAULT_SETTINGS, rejection: (values.rejection as typeof DEFAULT_SETTINGS.rejection | undefined) ?? DEFAULT_SETTINGS.rejection, weighting: !values['plain-weights'], resample: values.lanczos ? 'lanczos3' : 'bilinear', debayer: values['plain-debayer'] ? 'bilinear' : values.gradient ? 'gradient' : 'rcd', minFrames: values.min ? Number(values.min) : DEFAULT_SETTINGS.minFrames, maxRms: values['max-rms'] ? Number(values['max-rms']) : DEFAULT_SETTINGS.maxRms,
  }, cards: [], workers, memoryBytes, workerFile,
}, {
  progress(next) { if (next !== stage) { stageDone(); stage = next; } },
  signal,
});
stageDone();
clearInterval(watch);
const used = process.cpuUsage(cpu);
console.log(`stacked ${report.used.length} of ${files.length} frames into ${output}`);
console.log(`size ${report.width} x ${report.height}, ${report.channels} channel(s), ${report.seconds.toFixed(1)} s, ${((used.user + used.system) / 1e6).toFixed(1)} s of CPU, peak memory ${Math.round(peakRss / 1024 / 1024)} MB`);
console.log(`total exposure ${report.exposureSec} s; reference ${path.basename(report.reference)}`);
if (report.coverage) console.log(`covered by 90%: x ${report.coverage.x}, y ${report.coverage.y}, ${report.coverage.width} x ${report.coverage.height}`);
for (const f of report.leftOut) console.log(`left out: ${path.basename(f.path)}: ${f.reason}`);
for (const [file, t] of Object.entries(report.transforms)) {
  console.log(`  ${path.basename(file)}: rotation ${((Math.atan2(t.b, t.a) * 180) / Math.PI).toFixed(3)} deg, shift ${t.tx.toFixed(1)}, ${t.ty.toFixed(1)}`);
}
