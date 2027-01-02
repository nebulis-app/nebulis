/**
 * Runs stacks, one at a time. Each has a work folder in `DATA_DIR/stacks`, where the result is built and which is removed
 * however the run ends. Nothing is written to the library until the stack is finished.
 */
import fs from 'fs';
import path from 'path';
import { setTimeout as delay } from 'timers/promises';
import { fileURLToPath } from 'url';
import { availableBytes } from '../archive/archiveSpace.js';
import { measureOffThread } from '../frameAnalysis/measureOffThread.js';
import { getLibraryDir, isLibraryAvailable, isNetworkLocation } from '../libraryPath.js';
import { readHeaderValuesAsync } from '../library/stackingExport.js';
import { log } from '../logger.js';
import { DATA_DIR } from '../paths.js';
import { resolveWorkerFile } from '../workerFile.js';
import { DEFAULT_SETTINGS, defaultMemoryBytes, defaultWorkers, runStack, type EngineHooks, type EngineReport, type StackSettings } from './engine.js';
import { buildMasters, type CalibrationWarning } from './masters.js';
import { planStacks, type PlannedFrame, type StackSpec } from './stackPlan.js';
import { asStackingError, saveStack, shownDetail, solveStack, stackFileName } from './stackSave.js';
import { activeRun, clearProgress, finishRun, getStack, insertRun, markInterrupted, markRunning, setProgress, type StackReport, type StackRun } from './stackStore.js';
import { StackingError, type CalibrationMasters, type FitsCard } from './types.js';
import { WorkerPool } from './workerPool.js';

export { getStack, listStacks } from './stackStore.js';

const STACKS_DIR = path.join(DATA_DIR, 'stacks');
const MASTERS_DIR = path.join(STACKS_DIR, 'masters');
const KEEP_MASTERS_MS = 30 * 24 * 3600 * 1000;
const FILES_AT_ONCE = 4;
/** The waits before a frame's copy is tried again. */
const COPY_RETRY_MS = [500, 2000];

const canceled = new Error('canceled'), stopping = new Error('the server is stopping');

interface Job { id: string; spec: StackSpec; rejection: StackSettings['rejection']; abort: AbortController }
const waiting: Job[] = [];
let current: Job | null = null;

/** A stack id that these nights do not make (any more). */
export class UnknownStackError extends Error {}

/** Starts the named stacks of these nights. One already waiting or running is returned instead of started again. */
export async function startStacks(
  objectId: string, nights: string[], specIds: string[], rejection: StackSettings['rejection'],
  options: { combineGains?: boolean } = {},
): Promise<StackRun[]> {
  const { stacks } = await planStacks(objectId, nights, options);
  const chosen = stacks.filter(s => specIds.includes(s.id));
  if (specIds.some(id => !stacks.some(s => s.id === id))) throw new UnknownStackError('No such stack for these nights');
  const free = await freeForStacks();
  // Nothing below waits, so two requests cannot both find the stack not started yet.
  const fresh = chosen.filter(s => !activeRun(objectId, s));
  for (const spec of fresh) {
    if (spec.totalFrames < DEFAULT_SETTINGS.minFrames) throw new StackingError('tooFewFrames', `${spec.totalFrames}`);
    if (free !== null && spaceNeeded(spec, isNetworkLocation()) > free) throw new StackingError('noSpace');
  }
  const runs = chosen.map(spec => {
    const going = activeRun(objectId, spec);
    if (going) return going;
    const run = insertRun(objectId, spec, rejection);
    waiting.push({ id: run.id, spec, rejection, abort: new AbortController() });
    return run;
  });
  void next();
  return runs;
}

/** The run as it is afterward, or null when there is none. One that has ended is left as it is. */
export function cancelStack(id: string): StackRun | null {
  finishRun(id, 'canceled');
  const at = waiting.findIndex(j => j.id === id);
  if (at >= 0) waiting.splice(at, 1);
  if (current?.id === id) current.abort.abort(canceled);
  return getStack(id);
}

export const isStacking = (): boolean => current !== null;

/** For a server that is shutting down: the run is marked as cut off, so the page can offer to start it again. */
export function stopStacks(): void {
  waiting.length = 0;
  markInterrupted();
  current?.abort.abort(stopping);
}

/** Runs the server left behind are marked as cut off, and what they had on disk is removed. */
export function recoverStacksOnBoot(): void {
  markInterrupted();
  for (const entry of readDir(STACKS_DIR)) if (entry !== path.basename(MASTERS_DIR)) fs.rmSync(path.join(STACKS_DIR, entry), { recursive: true, force: true });
  for (const entry of readDir(MASTERS_DIR)) {
    const file = path.join(MASTERS_DIR, entry);
    if (entry.endsWith('.part') || Date.now() - (fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) > KEEP_MASTERS_MS) fs.rmSync(file, { force: true });
  }
}

function readDir(dir: string): string[] {
  try { return fs.readdirSync(dir); } catch { return []; }
}

/** Free space where stacks are made, or null when the system does not say. */
export async function freeForStacks(): Promise<number | null> {
  await fs.promises.mkdir(STACKS_DIR, { recursive: true });
  return availableBytes(STACKS_DIR);
}

/**
 * An upper bound, worked out without opening a file: a 16-bit frame grows six times into three float colors. Masters are one
 * float plane each. Frames of a network library are copied first.
 */
export function spaceNeeded(spec: StackSpec, network: boolean): number {
  const frame = Math.max(0, ...spec.frames.map(f => f.bytes));
  const masters = new Set(spec.calibrations.flatMap(c => [c.darks, c.flats, c.flatDarks, c.bias].filter(list => list.length > 0).map(list => list.join('\n'))));
  return Math.ceil(1.1 * (outputBytes(spec) + masters.size * frame * 2 + (network ? spec.frames.reduce((sum, f) => sum + f.bytes, 0) : 0)));
}
const outputBytes = (spec: StackSpec): number => Math.max(0, ...spec.frames.map(f => f.bytes)) * 6;

async function next(): Promise<void> {
  if (current) return;
  for (let job = waiting.shift(); job; job = waiting.shift()) {
    if (!markRunning(job.id)) continue;
    current = job;
    const { signal } = job.abort, work = path.join(STACKS_DIR, job.id);
    try {
      const { report, processedId } = await stack(job, work);
      finishRun(job.id, 'done', { report, processedId });
    } catch (err) {
      const failure = await realCause(asStackingError(err, signal));
      if (!signal.aborted && failure instanceof StackingError) {
        log.warn({ err: failure, run: job.id }, '[stacking] the stack failed');
        finishRun(job.id, 'failed', { error: { code: failure.code, detail: shownDetail(failure), ...(failure.frames && { frames: failure.frames }) } });
      }
    } finally {
      await fs.promises.rm(work, { recursive: true, force: true }).catch(err => { log.warn({ err }, '[stacking] work folder not removed'); });
      clearProgress(job.id);
      current = null;
    }
  }
}

/** When the library's drive is gone, every frame is missing or unreadable. That is the drive's doing, so say that. */
async function realCause(failure: unknown): Promise<unknown> {
  if (!(failure instanceof StackingError) || failure.code === 'noSpace' || await isLibraryAvailable()) return failure;
  return new StackingError('libraryUnreachable', failure.message);
}

async function stack({ id, spec, rejection, abort: { signal } }: Job, work: string): Promise<{ report: StackReport; processedId: string }> {
  const hooks: EngineHooks = { signal, progress: (stage, done, total) => { setProgress(id, stage, done, total); } };
  const workerFile = resolveWorkerFile(path.dirname(fileURLToPath(import.meta.url)), DATA_DIR, 'stackWorker', 'stack-worker');
  if (!workerFile) throw new StackingError('internal', 'the stacking worker is missing');
  hooks.progress('preparing', 0, spec.frames.length);
  if (!await isLibraryAvailable()) throw new StackingError('libraryUnreachable');
  await checkRoom(spec);
  await fs.promises.mkdir(work, { recursive: true });

  const before = await stampsOf(spec.frames);
  const local = isNetworkLocation() ? await copyFrames(spec.frames, path.join(work, 'frames'), hooks) : spec.frames.map(f => f.path);
  const { masters, warnings } = await allMasters(spec, local, workerFile, hooks);

  const file = path.join(work, 'stack.fit');
  const engine = await runStack({
    // The judge compares like with like by night, exposure and calibration. Gain goes in that key for a combined stack,
    // so each gain keeps its own ordinary frame instead of a night's bright gain being taken for cloud on a dim one.
    frames: spec.frames.map((f, i) => ({
      path: local[i], exposureSec: f.exposureSec, night: spec.combineGains ? `${f.night}\u0000gain:${f.gain ?? '?'}` : f.night,
      calibration: f.calibration, hint: f.hint,
    })),
    calibrations: masters, output: file, settings: { ...DEFAULT_SETTINGS, rejection }, cards: await cardsFor(spec, local),
    workers: defaultWorkers(), memoryBytes: defaultMemoryBytes(), workerFile,
  }, hooks);

  hooks.progress('saving', 0, 1);
  const planned = new Map(spec.frames.map((f, i) => [local[i], f])), used = engine.used.map(p => planned.get(p)!);
  await checkUnchanged(used, before);
  const objectIdNow = (): string | null => getStack(id)?.objectId ?? null;
  const solved = await solveStack({ file, width: engine.width, height: engine.height }, engine.reference, objectIdNow() ?? '', signal);
  const fwhmPx = await starWidth(file, engine.width);
  signal.throwIfAborted();
  const saved = await saveStack(file, object => stackFileName(object, { ...spec, exposures: used.map(f => f.exposureSec) }), spec.nights, objectIdNow, signal);
  return { report: reportOf(spec, engine, planned, { warnings, solved, fwhmPx }), processedId: saved.id };
}

/** Space can have gone since the run was asked for, and the library may be on another drive. */
async function checkRoom(spec: StackSpec): Promise<void> {
  const [work, library] = await Promise.all([freeForStacks(), availableBytes(getLibraryDir())]);
  if ((work !== null && work < spaceNeeded(spec, isNetworkLocation())) || (library !== null && library < outputBytes(spec))) throw new StackingError('noSpace');
}

type Stamps = Map<PlannedFrame, string | null>;
async function stampsOf(frames: PlannedFrame[]): Promise<Stamps> {
  const stamps: Stamps = new Map();
  await each(frames, async f => {
    stamps.set(f, await fs.promises.stat(f.path).then(s => `${s.size}|${s.mtimeMs}`, () => null));
  });
  return stamps;
}

async function checkUnchanged(used: PlannedFrame[], before: Stamps): Promise<void> {
  for (const [frame, stamp] of await stampsOf(used)) {
    if (stamp === before.get(frame)) continue;
    throw new StackingError(stamp === null ? 'frameGone' : 'frameChanged', path.basename(frame.path));
  }
}

/** Tiles read every frame many times over, which a network share is far too slow for. One that cannot be copied is left out by the engine. */
async function copyFrames(frames: PlannedFrame[], dir: string, { progress, signal }: EngineHooks): Promise<string[]> {
  let done = 0;
  // A folder each: two nights can hold files of one name, and the name ends up in the result's header.
  const copies = frames.map((f, i) => path.join(dir, String(i), path.basename(f.path)));
  await each(frames, async (f, i) => {
    signal.throwIfAborted();
    await fs.promises.mkdir(path.dirname(copies[i]), { recursive: true });
    await copyFrame(f.path, copies[i], signal);
    progress('preparing', ++done, frames.length);
  });
  if (!await isLibraryAvailable()) throw new StackingError('libraryUnreachable');
  return copies;
}

/** A share that drops for a moment must not cost the stack its frames, so a failed copy is tried again. A full disk is not. */
async function copyFrame(from: string, to: string, signal: AbortSignal): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try { await fs.promises.copyFile(from, to); return; }
    catch (err) {
      const failure = asStackingError(err, signal);
      if (failure instanceof StackingError && failure.code === 'noSpace') throw failure;
      await fs.promises.rm(to, { force: true });
      signal.throwIfAborted();
      const wait = COPY_RETRY_MS[attempt];
      if (wait === undefined) {
        log.warn({ err, frame: path.basename(from), attempts: attempt + 1 }, '[stacking] a frame could not be copied and is left out');
        return;
      }
      await delay(wait, undefined, { signal }).catch(() => { signal.throwIfAborted(); });
    }
  }
}

/** The first failure stops the rest, and is reported once no work is left that could still write. */
async function each<T>(items: T[], work: (item: T, i: number) => Promise<void>): Promise<void> {
  let at = 0, failure: { reason: unknown } | null = null;
  await Promise.all(Array.from({ length: Math.min(FILES_AT_ONCE, items.length) }, async () => {
    while (at < items.length && !failure) {
      const i = at++;
      try { await work(items[i], i); } catch (reason) { failure ??= { reason }; }
    }
  }));
  if (failure) throw (failure as { reason: unknown }).reason;
}

async function allMasters(spec: StackSpec, local: string[], workerFile: string, { progress, signal }: EngineHooks): Promise<{ masters: CalibrationMasters[]; warnings: CalibrationWarning[] }> {
  const masters: CalibrationMasters[] = [], warnings = new Set<CalibrationWarning>();
  if (spec.calibrations.length === 0) return { masters, warnings: [] };
  const pool = new WorkerPool(defaultWorkers(), workerFile);
  const stop = (): void => { void pool.close(signal.reason as Error); };
  signal.addEventListener('abort', stop, { once: true });
  try {
    signal.throwIfAborted();
    for (const [i, input] of spec.calibrations.entries()) {
      progress('masters', i, spec.calibrations.length);
      const light = await firstReadable(pool, local.filter((_, f) => spec.frames[f].calibration === i), signal);
      const built = light ? await buildMasters(input, light, MASTERS_DIR, pool, signal) : { dark: null, flat: null, warnings: [] };
      const now = new Date();
      for (const file of [built.dark, built.flat]) if (file) await fs.promises.utimes(file, now, now);
      for (const w of built.warnings) warnings.add(w);
      masters.push({ dark: built.dark, flat: built.flat });
    }
  } finally {
    signal.removeEventListener('abort', stop);
    await pool.close();
  }
  return { masters, warnings: [...warnings] };
}

async function firstReadable(pool: WorkerPool, files: string[], signal: AbortSignal) {
  for (const file of files) {
    try { return await pool.run('info', { path: file }); } catch (err) { if (signal.aborted) throw err; }
  }
  return null;
}

/** What the result says about itself, from its first frame: the sensor, the optics, the filter, and where the telescope pointed
 *  (which lets another program plate solve a stack that was not solved here). */
async function cardsFor(spec: StackSpec, local: string[]): Promise<FitsCard[]> {
  const header = await readHeaderValuesAsync(local[0]);
  const cards: FitsCard[] = ['INSTRUME', 'TELESCOP', 'FOCALLEN', 'XPIXSZ', 'YPIXSZ', 'GAIN', 'XBINNING', 'YBINNING', 'RA', 'DEC', 'OBJCTRA', 'OBJCTDEC']
    .flatMap(key => (header[key] === undefined ? [] : [[key, header[key]] satisfies FitsCard]));
  if (spec.filter) cards.push(['FILTER', spec.filter]);
  if (spec.gains.length > 1) cards.push(['HISTORY', `Combined gains: ${spec.gains.map(g => g ?? 'unknown').join(', ')}`]);
  const { dark, flat, bias } = spec.calibration;
  cards.push(['HISTORY', `Calibration: dark ${dark}, flat ${flat}, bias ${bias}`]);
  return cards;
}

/** Width of the stars in the stack's own pixels. Only for the report, so a stack that cannot be measured is no failure. */
async function starWidth(file: string, width: number): Promise<number | null> {
  try {
    const m = await measureOffThread(file);
    return m.fwhm === null ? null : m.fwhm * (width / m.width);
  } catch (err) {
    log.info({ err }, '[stacking] the stack could not be measured');
    return null;
  }
}

function reportOf(spec: StackSpec, engine: EngineReport, planned: Map<string, PlannedFrame>, more: Pick<StackReport, 'warnings' | 'solved' | 'fwhmPx'>): StackReport {
  const nameOf = (file: string): string => path.basename(planned.get(file)?.path ?? file);
  return {
    framesUsed: engine.used.length, framesTotal: spec.totalFrames, exposureSec: engine.exposureSec,
    leftOut: engine.leftOut.map(l => ({ name: nameOf(l.path), reason: l.reason })),
    calibration: spec.calibration, coverage: engine.coverage, reference: nameOf(engine.reference), stars: engine.stars,
    width: engine.width, height: engine.height, seconds: engine.seconds, ...more,
  };
}
