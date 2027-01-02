/**
 * Background frame analysis after an import.
 *
 * Off by default (Settings → Library → "Analyze frames after import"). When on, a tick runs every couple of
 * minutes and measures the newest raw FITS frames that have no current measurement, one at a time, but only while
 * nothing else is working on the library. An import therefore finishes first and the analysis follows it, never
 * competing with it. Opening a night's frame list still measures that night on demand, whatever this setting says.
 */
import db from '../db.js';
import { getSettingsData } from '../telescopes.js';
import { currentLibraryWork } from '../libraryBusy.js';
import { FRAME_METRICS_VERSION } from './measure.js';
import { isQueued } from './queue.js';
import { measureLibraryFile } from './service.js';
import {
  MAX_FRAME_MEASURE_ATTEMPTS, blockedFramePaths, clearFrameFailure, frameMeasureFailureSummary, recordFrameFailure,
  type FrameMeasureFailure,
} from './failures.js';
import { frameAnalysisGeneration } from './cache.js';
import { collectFromWindows, fileWindows } from '../library/fileWindows.js';
import { libraryChangeNumber } from '../library/storedTotals.js';
import { gradedFileSql } from '../ungradedObjects.js';
import { log } from '../logger.js';

const TICK_MS = 2 * 60_000;
const BOOT_DELAY_MS = 3 * 60_000;
const MAX_PER_TICK = 300;
const TICK_BUDGET_MS = 10 * 60_000;
/** The nightly pass stops after this long and carries on the next night, so it never holds the library all morning. */
const NIGHTLY_BUDGET_MS = 3 * 60 * 60_000;

// Each of these reads one window of file rows (fileWindows.ts). NOT INDEXED keeps SQLite on the id range.
const stmts = {
  pending: db.prepare<[number, number, number, string], { relPath: string }>(
    `SELECT f.relPath FROM libraryFiles f NOT INDEXED
     WHERE f.id > ? AND f.id <= ? AND f.role = 'sub' AND f.missingSince IS NULL AND ${gradedFileSql('f')}
       AND (lower(f.fileName) LIKE '%.fit' OR lower(f.fileName) LIKE '%.fits' OR lower(f.fileName) LIKE '%.fts')
       AND NOT EXISTS (SELECT 1 FROM frameMetrics m WHERE m.relPath = f.relPath AND m.version = ?)
       AND f.relPath NOT IN (SELECT value FROM json_each(?))
     ORDER BY f.id DESC`,
  ),
  /** Raw frames of linked folders switched to "analyze at night". */
  pendingLinked: db.prepare<[number, number, number, string], { relPath: string }>(
    `SELECT f.relPath FROM libraryFiles f NOT INDEXED CROSS JOIN librarySources s ON s.id = f.sourceId
     WHERE f.id > ? AND f.id <= ? AND s.enabled = 1 AND json_extract(s.importOptions, '$.analyzeFrames') = 1
       AND f.role = 'sub' AND f.missingSince IS NULL AND ${gradedFileSql('f')}
       AND (lower(f.fileName) LIKE '%.fit' OR lower(f.fileName) LIKE '%.fits' OR lower(f.fileName) LIKE '%.fts')
       AND NOT EXISTS (SELECT 1 FROM frameMetrics m WHERE m.relPath = f.relPath AND m.version = ?)
       AND f.relPath NOT IN (SELECT value FROM json_each(?))
     ORDER BY f.id DESC`,
  ),
  /** Raw frames, and how many of them have a current measurement. */
  count: db.prepare<[number, number, number], { total: number; measured: number }>(
    `SELECT COUNT(*) AS total, COUNT(m.relPath) AS measured
     FROM libraryFiles f NOT INDEXED LEFT JOIN frameMetrics m ON m.relPath = f.relPath AND m.version = ?
     WHERE f.id > ? AND f.id <= ? AND f.role = 'sub' AND f.missingSince IS NULL AND ${gradedFileSql('f')}
       AND (lower(f.fileName) LIKE '%.fit' OR lower(f.fileName) LIKE '%.fits' OR lower(f.fileName) LIKE '%.fts')`,
  ),
};

function pendingIn(stmt: typeof stmts.pending, above: number, upTo: number, blocked: string): string[] {
  return stmt.all(above, upTo, FRAME_METRICS_VERSION, blocked).map(r => r.relPath);
}

/** The newest raw frames of linked folders switched to "analyze at night" that wait for a measurement. Exported for tests. */
export function pendingLinkedFrames(limit: number): Promise<string[]> {
  const blocked = JSON.stringify(blockedFramePaths());
  return collectFromWindows((above, upTo) => pendingIn(stmts.pendingLinked, above, upTo, blocked), limit);
}

export interface NightlyMeasureResult {
  measured: number;
  failed: number;
  /** Why the pass ended: nothing left, an import needed the library, the time budget, or another pass was running. */
  stoppedFor: 'done' | 'library-busy' | 'time-budget' | 'already-running';
}

/**
 * The nightly maintenance's share of frame analysis.
 *
 * Two sources, one budget, one lock:
 *
 * - every linked folder whose owner switched on "Analyze sub-frames at night". That choice belongs to
 *   the folder, and it is honoured whatever the global setting says.
 * - when Settings → Maintenance has "Analyze unmeasured frames overnight" on, every frame the managed
 *   library still has unmeasured. The import tick only ever sees the newest 300 per run, so a library
 *   imported in one go would otherwise stay half-analysed for days.
 *
 * It yields to an import as soon as one starts and picks the rest up the next night, and it stops at
 * its own time budget so it never holds the library all morning.
 */
export async function measureNightlyFrames(budgetMs: number = NIGHTLY_BUDGET_MS): Promise<NightlyMeasureResult> {
  const result: NightlyMeasureResult = { measured: 0, failed: 0, stoppedFor: 'done' };
  if (running) return { ...result, stoppedFor: 'already-running' };
  running = true;
  const startedAt = Date.now();
  const measureAll = isNightlyFrameAnalysisEnabled();
  try {
    const stmt = measureAll ? stmts.pending : stmts.pendingLinked;
    const blocked = JSON.stringify(blockedFramePaths());
    // Oldest first, so a backlog drains in the order it arrived. One pass: a frame that fails waits for the next night.
    for await (const { above, upTo } of fileWindows('oldest')) {
      for (const relPath of pendingIn(stmt, above, upTo, blocked).reverse()) {
        if (currentLibraryWork() !== null) return { ...result, stoppedFor: 'library-busy' };
        if (Date.now() - startedAt > budgetMs) return { ...result, stoppedFor: 'time-budget' };
        // The on-open queue has this one: two runs of the same path would race on the same row.
        if (isQueued(relPath)) continue;
        try {
          await measureLibraryFile(relPath);
          clearFrameFailure(relPath);
          result.measured++;
        } catch (err) {
          // Persisted, so a frame with no chance is not retried from zero every night.
          recordFrameFailure(relPath, err instanceof Error ? err.message : 'Could not read');
          result.failed++;
        }
        await new Promise<void>(resolve => setImmediate(resolve));
      }
    }
  } finally {
    running = false;
  }
  return result;
}

export interface AutoMeasureTick {
  measured: number;
  failed: number;
  skippedBecause: 'disabled' | 'already-running' | 'library-busy' | null;
}

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;

export function isAutoMeasureEnabled(): boolean {
  return getSettingsData().autoMeasureFrames === true;
}

/** Settings → Maintenance → "Analyze unmeasured frames overnight". */
export function isNightlyFrameAnalysisEnabled(): boolean {
  return getSettingsData().nightlyFrameAnalysis === true;
}

/** The state of the library in which every raw frame was last found measured, so an idle tick reads nothing. */
let nothingPendingAt: string | null = null;

/** The newest raw frames still waiting for a measurement. Exported for tests. */
export async function pendingFrames(limit: number): Promise<string[]> {
  const blocked = JSON.stringify(blockedFramePaths());
  const state = JSON.stringify([libraryChangeNumber(), frameAnalysisGeneration(), blocked]);
  if (nothingPendingAt === state) return [];
  let waiting = 0;
  // `isQueued` keeps the tick off a frame the on-open queue is already measuring: two runs of the same
  // path would race one success against one failure on the same row.
  const frames = await collectFromWindows((above, upTo) => {
    const found = pendingIn(stmts.pending, above, upTo, blocked);
    waiting += found.length;
    return found.filter(relPath => !isQueued(relPath));
  }, limit);
  if (waiting === 0) nothingPendingAt = state;
  return frames;
}

let lastTick: { at: string; measured: number; failed: number; skippedBecause: AutoMeasureTick['skippedBecause'] } | null = null;

/** What the background pass did last, for the status line. Null until it has run in this process. */
export function lastAutoMeasureTick() {
  return lastTick;
}

export async function tickAutoMeasure(now: number = Date.now()): Promise<AutoMeasureTick> {
  const none = { measured: 0, failed: 0 };
  const record = (tick: AutoMeasureTick): AutoMeasureTick => {
    lastTick = { at: new Date().toISOString(), measured: tick.measured, failed: tick.failed, skippedBecause: tick.skippedBecause };
    return tick;
  };
  if (!isAutoMeasureEnabled()) return record({ ...none, skippedBecause: 'disabled' });
  if (running) return record({ ...none, skippedBecause: 'already-running' });
  if (currentLibraryWork() !== null) return record({ ...none, skippedBecause: 'library-busy' });

  running = true;
  let measured = 0;
  let failed = 0;
  try {
    for (const relPath of await pendingFrames(MAX_PER_TICK)) {
      // Stop for anything that needs the library, for the switch being turned off, and for an over-long run.
      if (currentLibraryWork() !== null || !isAutoMeasureEnabled() || Date.now() - now > TICK_BUDGET_MS) break;
      try {
        await measureLibraryFile(relPath);
        clearFrameFailure(relPath);
        measured++;
      } catch (err) {
        recordFrameFailure(relPath, err instanceof Error ? err.message : 'Could not read');
        failed++;
      }
      await new Promise<void>(resolve => setImmediate(resolve));
    }
  } finally {
    running = false;
  }
  if (measured || failed) log.info({ measured, failed }, '[frame-analysis] background analysis finished');
  return record({ measured, failed, skippedBecause: null });
}

export function startAutoMeasureScheduler(): void {
  stopAutoMeasureScheduler();
  const run = () => tickAutoMeasure().catch(err => log.warn({ err }, '[frame-analysis] background analysis failed'));
  timer = setInterval(() => void run(), TICK_MS);
  timer.unref();
  setTimeout(() => void run(), BOOT_DELAY_MS).unref();
}

export function stopAutoMeasureScheduler(): void {
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}

const countGivenUp = db.prepare<[number], { n: number }>(
  'SELECT COUNT(*) AS n FROM frameMeasureFailures WHERE attempts >= ?',
);

interface FrameCount { total: number; measured: number }
let lastCount: { state: string; until: number; count: FrameCount } | null = null;
let counting: Promise<FrameCount> | null = null;

/**
 * Raw frames, and how many have a current measurement. Goes through every file row, so the answer is kept until a file
 * or a measurement changes. While frames are being measured that is all the time, so a count that took long is also
 * kept for twenty times as long as it took.
 */
async function countFrames(): Promise<FrameCount> {
  const state = `${libraryChangeNumber()}|${frameAnalysisGeneration()}`;
  if (lastCount && (lastCount.state === state || Date.now() < lastCount.until)) return lastCount.count;
  counting ??= (async () => {
    const startedAt = Date.now();
    const count: FrameCount = { total: 0, measured: 0 };
    for await (const { above, upTo } of fileWindows()) {
      const part = stmts.count.get(FRAME_METRICS_VERSION, above, upTo);
      count.total += part?.total ?? 0;
      count.measured += part?.measured ?? 0;
    }
    const took = Date.now() - startedAt;
    lastCount = { state, until: took > 250 ? Date.now() + took * 20 : 0, count };
    return count;
  })().finally(() => { counting = null; });
  return counting;
}

export interface FrameAnalysisStatus {
  enabled: boolean;
  /** The background pass is measuring something right now. */
  running: boolean;
  /** Raw frames in the library, and how many of them have a current measurement. */
  total: number;
  measured: number;
  /** Frames still to measure, whether or not this setting is on. */
  remaining: number;
  /** Frames that used every attempt and are left alone until asked. */
  givenUp: number;
  /** The worst failures, for a status line that can name them. */
  failures: FrameMeasureFailure[];
  lastRun: ReturnType<typeof lastAutoMeasureTick>;
}

/**
 * The whole library's analysis in one read. The Settings card and the review list both use it, so
 * "measuring" means the same thing in both places.
 */
export async function frameAnalysisStatus(): Promise<FrameAnalysisStatus> {
  const { total, measured } = await countFrames();
  const givenUp = countGivenUp.get(MAX_FRAME_MEASURE_ATTEMPTS)?.n ?? 0;
  const { sample } = frameMeasureFailureSummary();
  return {
    enabled: isAutoMeasureEnabled(),
    running,
    total,
    measured,
    remaining: Math.max(0, total - measured),
    givenUp,
    failures: sample.slice(0, 20),
    lastRun: lastAutoMeasureTick(),
  };
}
