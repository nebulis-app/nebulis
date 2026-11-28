/**
 * Frames the analyzer could not read, and how many times it has tried.
 *
 * Kept in the database, not in memory: a restart used to reset the attempt count, so a file that
 * crashes the decoder was retried from zero on every boot, forever. Five attempts spread over a day,
 * then the frame is left alone and says so until someone asks again or the file changes.
 *
 * One table, one row per path, keyed the same way as `frameMetrics`. The reason is stored so the list
 * can name it without decoding the file again.
 */
import db from '../db.js';
import { isRecord } from '../typeGuards.js';

/** How many rows the sample query may read; the list only ever names a few dozen. */
const SAMPLE_LIMIT = 200;

/** Attempts before a frame is treated as unreadable and left alone. */
export const MAX_FRAME_MEASURE_ATTEMPTS = 5;

/** Wait after the 1st, 2nd, 3rd, 4th failure. The 5th gives up until someone asks again. */
const BACKOFF_MS = [60_000, 10 * 60_000, 60 * 60_000, 6 * 60 * 60_000];

export interface FrameMeasureFailure {
  path: string;
  message: string;
  attempts: number;
  /** ISO instant of the last attempt. */
  lastAt: string;
}

const stmts = {
  upsert: db.prepare(`
    INSERT INTO frameMeasureFailures (relPath, message, attempts, lastAt) VALUES (?, ?, 1, ?)
    ON CONFLICT(relPath) DO UPDATE SET message = excluded.message, attempts = attempts + 1, lastAt = excluded.lastAt
  `),
  clear: db.prepare('DELETE FROM frameMeasureFailures WHERE relPath = ?'),
  one: db.prepare('SELECT relPath, message, attempts, lastAt FROM frameMeasureFailures WHERE relPath = ?'),
  all: db.prepare('SELECT relPath, message, attempts, lastAt FROM frameMeasureFailures ORDER BY attempts DESC, lastAt ASC LIMIT ?'),
  due: db.prepare('SELECT relPath, message, attempts, lastAt FROM frameMeasureFailures'),
};

function toFailure(row: unknown): FrameMeasureFailure | null {
  if (!isRecord(row)) return null;
  if (typeof row.relPath !== 'string' || typeof row.message !== 'string') return null;
  if (typeof row.attempts !== 'number' || typeof row.lastAt !== 'string') return null;
  return { path: row.relPath, message: row.message, attempts: row.attempts, lastAt: row.lastAt };
}

/** Records one failed attempt and returns the new count. */
export function recordFrameFailure(relPath: string, message: string): number {
  // The reason ends up in a tooltip and an aria-label; a decoder's message can carry an absolute path,
  // and it has no business being unbounded there.
  stmts.upsert.run(relPath, message.slice(0, 200), new Date().toISOString());
  return failureFor(relPath)?.attempts ?? 1;
}

export function clearFrameFailure(relPath: string): void {
  stmts.clear.run(relPath);
}

export function failureFor(relPath: string): FrameMeasureFailure | null {
  return toFailure(stmts.one.get(relPath));
}

/** The failures among a night's frames, in one query, from the same source the status counts use. */
export function failuresFor(paths: string[]): Map<string, FrameMeasureFailure> {
  const out = new Map<string, FrameMeasureFailure>();
  if (paths.length === 0) return out;
  const CHUNK = 500;
  const stmt = db.prepare('SELECT relPath, message, attempts, lastAt FROM frameMeasureFailures WHERE relPath IN (SELECT value FROM json_each(?))');
  for (let i = 0; i < paths.length; i += CHUNK) {
    for (const row of stmt.all(JSON.stringify(paths.slice(i, i + CHUNK)))) {
      const failure = toFailure(row);
      if (failure) out.set(failure.path, failure);
    }
  }
  return out;
}

/** True while a frame is either waiting out its backoff or has used every attempt. */
export function failureBlocks(relPath: string, now: number = Date.now()): boolean {
  const failure = failureFor(relPath);
  return failure ? blocksAt(failure, now) : false;
}

function blocksAt(failure: FrameMeasureFailure, now: number): boolean {
  if (failure.attempts >= MAX_FRAME_MEASURE_ATTEMPTS) return true;
  const wait = BACKOFF_MS[failure.attempts - 1] ?? BACKOFF_MS[BACKOFF_MS.length - 1]!;
  // A lastAt in the future or an unparseable one must not decide anything: clamp to zero elapsed, which
  // means "still backing off" rather than "retry at once".
  const at = Date.parse(failure.lastAt);
  const elapsed = Number.isFinite(at) ? Math.max(0, now - at) : 0;
  return elapsed < wait;
}

/**
 * The paths the background pass must skip right now: either still in backoff or out of attempts. One
 * query, because the pending-frames statement takes this as a JSON array.
 */
export function blockedFramePaths(now: number = Date.now()): string[] {
  const out: string[] = [];
  for (const row of stmts.due.all()) {
    const failure = toFailure(row);
    if (failure && blocksAt(failure, now)) out.push(failure.path);
  }
  return out;
}

/** How many frames have used every attempt, and the worst of them, for the list and the status line. */
export function frameMeasureFailureSummary(limit = SAMPLE_LIMIT): { givenUp: number; sample: FrameMeasureFailure[] } {
  const sample: FrameMeasureFailure[] = [];
  let givenUp = 0;
  for (const row of stmts.all.all(limit)) {
    const failure = toFailure(row);
    if (!failure) continue;
    if (failure.attempts >= MAX_FRAME_MEASURE_ATTEMPTS) givenUp++;
    sample.push(failure);
  }
  return { givenUp, sample };
}
