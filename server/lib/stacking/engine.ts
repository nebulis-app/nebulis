/**
 * Stacks raw sub-frames into one linear float FITS, with the steps of `Stacker.swift`: stars and levels of every frame, a
 * reference, alignment, then the result tile by tile. All pixel work happens in worker threads; this file only hands it out
 * and keeps score. It knows nothing about the library, so a run can be repeated from a script or a test.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { IDENTITY, invert, overlap, type Alignment, type Similarity } from './align.js';
import type { DebayerKind } from './debayer.js';
import { createFloatFits } from './fitsWriter.js';
import { mapByNoise } from './levels.js';
import { chooseReference, judgeFrames, type Judged } from './quality.js';
import type { RejectRule } from './reject.js';
import type { ResampleKind } from './resample.js';
import type { FrameStars } from './stackWorker.js';
import type { Star } from './stars.js';
import { COVER_CELL, type CoverCells, type TileFrame } from './tile.js';
import { tilesOf } from './tileGrid.js';
import { StackingError, type CalibrationMasters, type FitsCard, type Rect } from './types.js';
import { WorkerPool } from './workerPool.js';

/** What the frame analyzer already knows about a frame. */
export interface FrameHint { starCount: number; fwhm: number | null; elongation: number | null }
export interface StackFrame {
  path: string;
  exposureSec: number | null;
  /** The observing night. Frames are judged against others of their own night. */
  night: string | null;
  /** Index into `calibrations`, -1 for none. */
  calibration: number;
  hint: FrameHint | null;
}

/**
 * Raise when the same frames and settings would give a different stack. The Mac's Swift engine carries the same number
 * (`StackEngine.version`) and its tests fail when the two differ. Regenerate the shared fixtures with
 * `npx tsx scripts/gen-stacking-fixtures.ts`.
 */
export const STACKING_ENGINE_VERSION = 2;

export interface StackSettings {
  rejection: 'auto' | 'strict' | 'none';
  weighting: boolean;
  debayer: DebayerKind;
  resample: ResampleKind;
  /** How frames are brought to one brightness: by their noise, as the Swift engine does, or by their stars. */
  levels: 'noise' | 'stars';
  /** Pixels a frame's stars may miss the reference's by. */
  maxRms: number;
  minFrames: number;
}
/** A frame's alignment may be this many times as far off as the typical frame's before it is left out. */
const RMS_SPREAD = 2;
/** The first pass takes any alignment up to here; the limit that counts is `alignmentLimit`. */
const LOOSE_RMS = 4;

/**
 * Soft stars (a wide FWHM) put every frame's alignment off by the same amount, so a fixed limit leaves out a whole good set.
 * The limit is the setting, or twice the typical (median) error of the frames that did line up, whichever is larger.
 */
export function alignmentLimit(rms: number[], maxRms: number): number {
  if (rms.length === 0) return maxRms;
  const sorted = [...rms].sort((p, q) => p - q);
  return Math.max(maxRms, sorted[sorted.length >> 1] * RMS_SPREAD);
}

export const DEFAULT_SETTINGS: StackSettings = { rejection: 'auto', weighting: true, debayer: 'rcd', resample: 'bilinear', levels: 'stars', maxRms: 1, minFrames: 5 };
/** What the Swift engine does, for comparing the two. */
export const SWIFT_SETTINGS: StackSettings = { rejection: 'auto', weighting: false, debayer: 'bilinear', resample: 'bilinear', levels: 'noise', maxRms: 1.5, minFrames: 2 };

export type LeftOutReason = 'unreadable' | 'unsupported' | 'size' | 'pattern' | 'fewStars' | 'notAligned' | 'smallOverlap' | 'dim' | 'brightSky';
export type StackStage = 'preparing' | 'masters' | 'stars' | 'aligning' | 'stacking' | 'saving';

export interface EngineInput {
  frames: StackFrame[];
  calibrations: CalibrationMasters[];
  output: string;
  settings: StackSettings;
  /** Extra header cards for the result. */
  cards: FitsCard[];
  workers: number;
  memoryBytes: number;
  /** From `resolveWorkerFile(here, dataDir, 'stackWorker', 'stack-worker')`. */
  workerFile: string;
}

export interface EngineReport {
  width: number;
  height: number;
  channels: 1 | 3;
  used: string[];
  leftOut: { path: string; reason: LeftOutReason }[];
  reference: string;
  exposureSec: number;
  /**
   * The largest rectangle every pixel of which at least 90% of the frames reach. With the field turning through a night that is
   * smaller than the box around those pixels, whose corners only a few frames reach.
   */
  coverage: Rect | null;
  stars: Star[];
  seconds: number;
  /** From each used frame's pixels to the stack's. */
  transforms: Record<string, Similarity>;
}

export interface EngineHooks { progress(stage: StackStage, done: number, total: number): void; signal: AbortSignal }

const MIN_STARS = 8;
const MIN_OVERLAP = 0.5;
const FULL_COVERAGE = 0.9;
/**
 * How close to the brightest pixel of the reference, above the sky, a value must come to count as clipped. Only there do the
 * debayer and the resampling fall back to plain averages, which leave no rings around a flat-topped star. It was half, which
 * sent every bright star through the plain averages and made the stack's stars up to a fifth wider.
 */
const CLIPPED = 0.9;
const MAX_TILE = 256;
const MIN_TILE = 16;
const MB = 1024 * 1024;

const RULES: Record<StackSettings['rejection'], RejectRule> = {
  auto: { kind: 'sigma', low: 3, high: 3, iterations: 3 },
  strict: { kind: 'sigma', low: 2.5, high: 2.5, iterations: 3 },
  none: { kind: 'none', low: 0, high: 0, iterations: 0 },
};

export function defaultWorkers(): number {
  return Math.max(1, Math.min(8, os.availableParallelism() - 1));
}

/** A quarter of what is free, up to 512 MB, and within a container's limit. Never under 64 MB, or the tiles get too small to be worth it. */
export function defaultMemoryBytes(): number {
  const limit = process.constrainedMemory(), free = process.availableMemory();
  const room = limit > 0 ? Math.min(limit, free) : free;
  return Math.round(Math.max(64 * MB, Math.min(512 * MB, room / 4)));
}

export async function runStack(input: EngineInput, hooks: EngineHooks): Promise<EngineReport> {
  hooks.signal.throwIfAborted();
  const pool = startPool(input);
  const stop = (): void => { void pool.close(abortReason(hooks.signal)); };
  hooks.signal.addEventListener('abort', stop, { once: true });
  const part = `${input.output}.part`;
  try {
    const report = await stackWith(pool, input, part, hooks);
    hooks.signal.throwIfAborted();
    await finish(part, input.output);
    return report;
  } finally {
    hooks.signal.removeEventListener('abort', stop);
    // The workers first: one still writing would hold the file open.
    await pool.close();
    await fs.promises.rm(part, { force: true });
  }
}

function startPool(input: EngineInput): WorkerPool {
  try { return new WorkerPool(Math.max(1, input.workers), input.workerFile); }
  catch (err) { throw new StackingError('internal', err instanceof Error ? err.message : String(err)); }
}

const abortReason = (signal: AbortSignal): Error => (signal.reason instanceof Error ? signal.reason : new Error('aborted'));

/** Makes sure the pixels are on the disk before the file takes its final name. */
async function finish(part: string, output: string): Promise<void> {
  try {
    const file = await fs.promises.open(part, 'r+');
    try { await file.sync(); } finally { await file.close(); }
    await fs.promises.rename(part, output);
  } catch (err) {
    throw new StackingError('writeFailed', err instanceof Error ? err.message : String(err));
  }
}

interface Measured extends FrameStars { index: number }

async function stackWith(pool: WorkerPool, input: EngineInput, part: string, { progress, signal }: EngineHooks): Promise<EngineReport> {
  const started = performance.now();
  const { frames, settings } = input;
  const reasons = new Map<number, LeftOutReason>();

  // 1. Stars, sky level and noise of every frame. The pixels are not kept.
  progress('stars', 0, frames.length);
  const read = await pool.map(frames, async (f, index): Promise<Measured | null> => {
    try {
      return { index, ...await pool.run('stars', { path: f.path, masters: input.calibrations[f.calibration] ?? null }) };
    } catch (err) {
      if (!(err instanceof StackingError) || signal.aborted) throw err;
      if (err.code === 'invalidFits' || err.code === 'frameGone') reasons.set(index, 'unreadable');
      else if (err.code === 'unsupported') reasons.set(index, 'unsupported');
      else throw err;
      return null;
    }
  }, done => { progress('stars', done, frames.length); });
  const measured = sameKind(read.filter(m => m !== null), reasons).filter(m => {
    if (m.field.stars.length >= MIN_STARS) return true;
    reasons.set(m.index, 'fewStars');
    return false;
  });
  const enough = (usable: number): void => {
    if (usable >= Math.max(1, settings.minFrames)) return;
    const unreadable = [...reasons.values()].filter(r => r === 'unreadable').length;
    throw new StackingError('tooFewFrames', `${usable} of ${frames.length}`, { usable, unreadable, total: frames.length });
  };
  enough(measured.length);

  // 2. The reference. The Swift engine takes the frame with the most stars.
  const candidates = measured.map(m => ({
    exposureSec: frames[m.index].exposureSec ?? m.info.exposureSec, night: frames[m.index].night, calibration: frames[m.index].calibration,
    stars: m.field.stars.length, levels: m.levels, hint: frames[m.index].hint,
  }));
  const byStars = settings.levels === 'stars';
  const reference = measured[byStars ? chooseReference(candidates) : candidates.reduce((best, c, i) => (c.stars > candidates[best].stars ? i : best), 0)];
  const { width, height, channels } = reference.info;

  // 3. Line every other frame up with it.
  progress('aligning', 0, measured.length);
  const alignments = await pool.map(measured, m => (m === reference
    ? Promise.resolve<Alignment>({ transform: IDENTITY, matches: m.field.stars.length, rms: 0, fluxRatio: 1 })
    : pool.run('align', { frame: m.field.stars, reference: reference.field.stars, maxRms: Math.max(settings.maxRms, LOOSE_RMS) })),
  done => { progress('aligning', done, measured.length); });
  const rmsLimit = alignmentLimit(alignments.filter((x, i): x is Alignment => !!x && measured[i] !== reference).map(x => x.rms), settings.maxRms);
  const aligned: { m: Measured; transform: Similarity; inverse: Similarity; fluxRatio: number; exposureSec: number | null }[] = [];
  measured.forEach((m, i) => {
    const found = alignments[i], inverse = found && invert(found.transform);
    if (!found || !inverse || (m !== reference && found.rms > rmsLimit)) reasons.set(m.index, 'notAligned');
    else if (overlap(found.transform, width, height) < MIN_OVERLAP) reasons.set(m.index, 'smallOverlap');
    else aligned.push({ m, transform: found.transform, inverse, fluxRatio: found.fluxRatio, exposureSec: candidates[i].exposureSec });
  });
  enough(aligned.length);

  // 4. Bring every frame to the reference's brightness, and leave out those that cloud or light spoiled.
  const judged: Judged[] = byStars
    ? judgeFrames(aligned.map(a => ({ ...candidates[measured.indexOf(a.m)], fluxRatio: a.fluxRatio })), aligned.findIndex(a => a.m === reference), settings.weighting)
    : aligned.map(a => ({ leftOut: null, weight: 1, map: a.m === reference ? reference.levels.median.map(() => ({ gain: 1, offset: 0 })) : mapByNoise(a.m.levels, reference.levels) }));
  const used = aligned.flatMap((a, i) => {
    const { leftOut, map, weight } = judged[i];
    if (leftOut) { reasons.set(a.m.index, leftOut); return []; }
    return [{ ...a, map, weight }];
  });
  enough(used.length);

  // 5. The result, a square tile at a time.
  const exposureSec = used.reduce((sum, u) => sum + (u.exposureSec ?? 0), 0);
  const tileFrames: TileFrame[] = used.map(u => ({
    path: frames[u.m.index].path,
    inverse: u.inverse,
    map: u.map,
    weight: u.weight,
    calibration: frames[u.m.index].calibration,
  }));
  createFloatFits(part, { width, height, planes: channels }, [
    ...headerCards(reference, used.map(u => u.m.info.dateObs), exposureSec),
    ...input.cards,
    ['HISTORY', `Stacked by Nebulis from ${used.length} of ${frames.length} frames`],
    ['HISTORY', `Rejection: ${describeRule(RULES[settings.rejection])}`],
    ['HISTORY', `Reference frame: ${path.basename(frames[reference.index].path)}`],
  ]);
  const sky = Math.max(...reference.levels.median);
  const tiles = tilesOf(width, height, tileSide(input.memoryBytes / pool.size, channels, used.length));
  progress('stacking', 0, tiles.length);
  const results = await pool.map(tiles, rect => pool.run('tile', {
    output: part,
    calibrations: input.calibrations,
    job: {
      rect, frames: tileFrames, width, height, rule: RULES[settings.rejection], debayer: settings.debayer, resample: settings.resample,
      clampAbove: sky + (reference.peak - sky) * CLIPPED, fullCount: Math.ceil(FULL_COVERAGE * used.length),
    },
  }), done => { progress('stacking', done, tiles.length); });

  return {
    width, height, channels,
    used: used.map(u => frames[u.m.index].path),
    leftOut: [...reasons].sort((a, b) => a[0] - b[0]).map(([index, reason]) => ({ path: frames[index].path, reason })),
    reference: frames[reference.index].path,
    exposureSec,
    coverage: largestCovered(results.map(r => r.cells), width, height),
    stars: reference.field.stars,
    seconds: (performance.now() - started) / 1000,
    transforms: Object.fromEntries(used.map(u => [frames[u.m.index].path, u.transform])),
  };
}

/** Keeps the frames that share the most common size, then the most common color pattern among those. */
function sameKind(frames: Measured[], reasons: Map<number, LeftOutReason>): Measured[] {
  const keep = (from: Measured[], key: (m: Measured) => string, reason: LeftOutReason): Measured[] => {
    const counts = new Map<string, number>();
    for (const m of from) counts.set(key(m), (counts.get(key(m)) ?? 0) + 1);
    const common = [...counts].reduce((best, c) => (c[1] > best[1] ? c : best), ['', 0])[0];
    return from.filter(m => {
      if (key(m) === common) return true;
      reasons.set(m.index, reason);
      return false;
    });
  };
  return keep(keep(frames, m => `${m.info.width}x${m.info.height}`, 'size'), m => m.info.bayer ?? 'mono', 'pattern');
}

/** The largest tile whose samples, from every frame, fit a worker's share of the memory. */
function tileSide(memoryPerWorker: number, channels: number, frames: number): number {
  let side = MAX_TILE;
  while (side > MIN_TILE && side * side * channels * frames * 4 > memoryPerWorker * 0.6) side /= 2;
  return side;
}

/** The largest rectangle of fully covered cells, in pixels; null when no cell is. Rows of heights and a stack, one pass. */
export function largestCovered(tiles: CoverCells[], width: number, height: number): Rect | null {
  const cols = Math.ceil(width / COVER_CELL), rows = Math.ceil(height / COVER_CELL), grid = new Uint8Array(cols * rows);
  for (const t of tiles) {
    for (let r = 0; r < t.rows; r++) for (let c = 0; c < t.cols; c++) grid[(t.row + r) * cols + t.col + c] = t.full[r * t.cols + c];
  }
  const heights = new Int32Array(cols + 1);
  let best = { area: 0, col: 0, row: 0, cols: 0, rows: 0 };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) heights[c] = grid[r * cols + c] ? heights[c] + 1 : 0;
    const stack: number[] = [];
    for (let c = 0; c <= cols; c++) {
      while (stack.length > 0 && heights[stack[stack.length - 1]] >= heights[c]) {
        const h = heights[stack.pop()!], left = stack.length > 0 ? stack[stack.length - 1] + 1 : 0, area = h * (c - left);
        if (area > best.area) best = { area, col: left, row: r - h + 1, cols: c - left, rows: h };
      }
      stack.push(c);
    }
  }
  if (best.area === 0) return null;
  const x = best.col * COVER_CELL, y = best.row * COVER_CELL;
  return { x, y, width: Math.min(width, (best.col + best.cols) * COVER_CELL) - x, height: Math.min(height, (best.row + best.rows) * COVER_CELL) - y };
}

/** The rows are kept in the order the frames store them, so the result is labeled the way they are. */
function headerCards(reference: Measured, dates: (string | null)[], exposureSec: number): FitsCard[] {
  const { rowOrder, object } = reference.info;
  const cards: FitsCard[] = [['ROWORDER', rowOrder ?? 'TOP-DOWN'], ['PROGRAM', 'Nebulis'], ['STACKCNT', dates.length]];
  if (exposureSec > 0) cards.push(['EXPTIME', exposureSec, 'total exposure, seconds']);
  if (object) cards.push(['OBJECT', object]);
  const taken = dates.filter(d => d !== null).sort();
  if (taken.length > 0) cards.push(['DATE-OBS', taken[0], 'start of the first frame'], ['DATE-END', taken[taken.length - 1], 'start of the last frame']);
  return cards;
}

const describeRule = (r: RejectRule): string => (r.kind === 'none' ? 'none' : `sigma clipping, ${r.low} low, ${r.high} high, up to ${r.iterations} passes`);
