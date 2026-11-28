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
import { isDiscTarget } from '../discTargets.js';
import { log } from '../logger.js';

const TICK_MS = 2 * 60_000;
const BOOT_DELAY_MS = 3 * 60_000;
const MAX_PER_TICK = 300;
const TICK_BUDGET_MS = 10 * 60_000;
/** The nightly pass stops after this long and carries on the next night, so it never holds the library all morning. */
const NIGHTLY_BUDGET_MS = 3 * 60 * 60_000;

/**
 * The Sun, Moon and planets are never graded (`discTargets.ts`). They are left out inside each query, before its limit:
 * filtered afterward they would fill every batch and nothing behind them would ever be measured.
 */
db.function('isDiscTarget', { deterministic: true }, (objectId: unknown) => (typeof objectId === 'string' && isDiscTarget(objectId) ? 1 : 0));

const stmts = {
  pending: db.prepare<[number, string, number], { relPath: string }>(
    `SELECT f.relPath FROM libraryFiles f
     WHERE f.role = 'sub' AND f.missingSince IS NULL AND NOT isDiscTarget(f.objectId)
       AND (lower(f.fileName) LIKE '%.fit' OR lower(f.fileName) LIKE '%.fits' OR lower(f.fileName) LIKE '%.fts')
       AND NOT EXISTS (SELECT 1 FROM frameMetrics m WHERE m.relPath = f.relPath AND m.version = ?)
       AND f.relPath NOT IN (SELECT value FROM json_each(?))
     ORDER BY f.importedAt DESC, f.id DESC LIMIT ?`,
  ),
};

/** Raw frames of linked folders switched to "analyze at night" that still have no current measurement. */
const pendingLinkedStmt = db.prepare<[number, string, number], { relPath: string }>(
  `SELECT f.relPath FROM libraryFiles f
   JOIN librarySources s ON s.id = f.sourceId
   WHERE s.enabled = 1 AND json_extract(s.importOptions, '$.analyzeFrames') = 1
     AND f.role = 'sub' AND f.missingSince IS NULL AND NOT isDiscTarget(f.objectId)
     AND (lower(f.fileName) LIKE '%.fit' OR lower(f.fileName) LIKE '%.fits' OR lower(f.fileName) LIKE '%.fts')
     AND NOT EXISTS (SELECT 1 FROM frameMetrics m WHERE m.relPath = f.relPath AND m.version = ?)
     AND f.relPath NOT IN (SELECT value FROM json_each(?))
   ORDER BY f.importedAt DESC, f.id DESC LIMIT ?`,
);

export function pendingLinkedFrames(limit: number): string[] {
  return pendingLinkedStmt.all(FRAME_METRICS_VERSION, JSON.stringify(blockedFramePaths()), limit).map(r => r.relPath);
}

/** The managed library's unmeasured frames, oldest first: the backlog, not the newest import. */
const nightlyStmt = db.prepare<[number, string, number], { relPath: string }>(
  `SELECT f.relPath FROM libraryFiles f
   WHERE f.role = 'sub' AND f.missingSince IS NULL AND NOT isDiscTarget(f.objectId)
     AND (lower(f.fileName) LIKE '%.fit' OR lower(f.fileName) LIKE '%.fits' OR lower(f.fileName) LIKE '%.fts')
     AND NOT EXISTS (SELECT 1 FROM frameMetrics m WHERE m.relPath = f.relPath AND m.version = ?)
     AND f.relPath NOT IN (SELECT value FROM json_each(?))
   ORDER BY f.importedAt ASC, f.id ASC LIMIT ?`,
);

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
    for (;;) {
      const batch = measureAll ? nightlyPendingFrames(MAX_PER_TICK) : pendingLinkedFrames(MAX_PER_TICK);
      if (batch.length === 0) break;
      for (const relPath of batch) {
        if (currentLibraryWork() !== null) return { ...result, stoppedFor: 'library-busy' };
        if (Date.now() - startedAt > budgetMs) return { ...result, stoppedFor: 'time-budget' };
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

/**
 * Everything in the library still without a current measurement, oldest import first, so a backlog
 * drains in the order it arrived rather than starving the frames that have waited longest.
 */
function nightlyPendingFrames(limit: number): string[] {
  return nightlyStmt.all(FRAME_METRICS_VERSION, JSON.stringify(blockedFramePaths()), limit)
    .map(r => r.relPath)
    .filter(relPath => !isQueued(relPath));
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

/** The newest raw frames still waiting for a measurement. Exported for tests. */
export function pendingFrames(limit: number): string[] {
  // `isQueued` keeps the tick off a frame the on-open queue is already measuring: two runs of the same
  // path would race one success against one failure on the same row.
  return stmts.pending.all(FRAME_METRICS_VERSION, JSON.stringify(blockedFramePaths()), limit)
    .map(r => r.relPath)
    .filter(relPath => !isQueued(relPath));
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
    for (const relPath of pendingFrames(MAX_PER_TICK)) {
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

const statusStmts = {
  total: db.prepare<[], { n: number }>(
    `SELECT COUNT(*) AS n FROM libraryFiles f
     WHERE f.role = 'sub' AND f.missingSince IS NULL AND NOT isDiscTarget(f.objectId)
       AND (lower(f.fileName) LIKE '%.fit' OR lower(f.fileName) LIKE '%.fits' OR lower(f.fileName) LIKE '%.fts')`,
  ),
  // The same population `total` counts, so the two cannot drift: a measurement for a path that is not
  // a sub-frame, or for a file that is gone, is not part of this library's frame count.
  measured: db.prepare<[number], { n: number }>(
    `SELECT COUNT(*) AS n FROM frameMetrics m
     JOIN libraryFiles f ON f.relPath = m.relPath
     WHERE m.version = ? AND f.role = 'sub' AND f.missingSince IS NULL AND NOT isDiscTarget(f.objectId)
       AND (lower(f.fileName) LIKE '%.fit' OR lower(f.fileName) LIKE '%.fits' OR lower(f.fileName) LIKE '%.fts')`,
  ),
};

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
export function frameAnalysisStatus(): FrameAnalysisStatus {
  const total = statusStmts.total.get()?.n ?? 0;
  const measured = statusStmts.measured.get(FRAME_METRICS_VERSION)?.n ?? 0;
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
