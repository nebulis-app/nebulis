/**
 * Live figures for a running telescope sync, shared by the backup page's header and the
 * progress strip on the telescope row that is syncing.
 */
import type { ImportHistoryEntry, ImportStatus } from './api/library';
import { localDateKeyOfTimestamp } from './nightWindow';

export interface RunFigures {
  percent: number;
  elapsed: number;
  /** Bytes per second, 0 until there are two seconds of samples. */
  rate: number;
  /** Milliseconds left, 0 when unknown. */
  eta: number;
  /** Every object and file is accounted for but the run has not ended: the library is
   *  being updated (catalog, thumbnails). Shown as "Finishing up" rather than a 100% bar
   *  that still says "Copying". */
  finishing: boolean;
}

/**
 * Progress, elapsed time, throughput and remaining time for the active run.
 *
 * Reads the clock, so it is called during render of a page that re-renders once a second
 * from the status poll while a sync runs; the numbers stay live without a timer of their own.
 */
export function deriveRun(status: ImportStatus | undefined, now: number = Date.now()): RunFigures {
  if (!status) return { percent: 0, elapsed: 0, rate: 0, eta: 0, finishing: false };
  const warming = status.warmingThumbnails;

  // Objects carry wildly different file counts, so object progress alone jumps.
  // Weighting the in-flight object by its own file progress keeps the bar moving
  // during a long object instead of sitting still and then leaping.
  const percent = warming
    ? Math.round((warming.done / Math.max(1, warming.total)) * 100)
    : status.objectsTotal > 0
      ? Math.min(100, Math.round(
          ((status.objectsDone
            + (status.currentObjectFilesTotal > 0
              ? status.currentObjectFilesDone / status.currentObjectFilesTotal
              : 0))
            / status.objectsTotal) * 100,
        ))
      : 0;

  const started = status.startedAt ? new Date(status.startedAt).getTime() : NaN;
  const elapsed = Number.isNaN(started) ? 0 : now - started;
  // Two seconds of samples before quoting a rate: the first poll of a run has a
  // near-zero denominator and produces numbers like "412 MB/s".
  const rate = status.running && elapsed > 2000 && status.bytesDone > 0
    ? status.bytesDone / (elapsed / 1000)
    : 0;
  const bytesLeft = Math.max(0, status.bytesTotal - status.bytesDone);
  const eta = rate > 0 && bytesLeft > 0 && !warming ? (bytesLeft / rate) * 1000 : 0;

  const finishing = status.running && !warming && status.objectsTotal > 0
    && status.objectsDone >= status.objectsTotal;

  return { percent, elapsed, rate, eta, finishing };
}

/** One day of sync history, newest first, with the runs that found nothing folded together. */
export interface HistoryDay {
  /** YYYY-MM-DD in the viewer's zone. */
  key: string;
  /** Any run's finish time on that day, for formatting the heading. */
  sample: string;
  newFiles: number;
  bytesNew: number;
  failures: number;
  items: HistoryItem[];
}

export type HistoryItem =
  | { kind: 'run'; entry: ImportHistoryEntry }
  /** Consecutive runs that ended cleanly and brought nothing in. */
  | { kind: 'quiet'; entries: ImportHistoryEntry[] };

/** A run worth a row of its own: it brought files in, or it did not end cleanly. */
export function isEventfulRun(e: ImportHistoryEntry): boolean {
  return e.newFiles > 0 || !!e.error;
}

/**
 * Groups runs (newest first, as the server sends them) by the viewer's day, and folds each
 * stretch of runs that found nothing into one item. A scheduler that checks every ten minutes
 * writes a row each time, and a list of "0 new files" hides the nights that mattered.
 */
export function groupHistoryByDay(entries: ImportHistoryEntry[]): HistoryDay[] {
  const days: HistoryDay[] = [];
  for (const entry of entries) {
    const key = localDateKeyOfTimestamp(entry.finishedAt) ?? entry.finishedAt.slice(0, 10);
    let day = days[days.length - 1];
    if (!day || day.key !== key) {
      day = { key, sample: entry.finishedAt, newFiles: 0, bytesNew: 0, failures: 0, items: [] };
      days.push(day);
    }
    day.newFiles += entry.newFiles;
    day.bytesNew += entry.bytesNew;
    if (entry.error && !entry.canceled) day.failures += 1;

    if (isEventfulRun(entry)) {
      day.items.push({ kind: 'run', entry });
    } else {
      const last = day.items[day.items.length - 1];
      if (last?.kind === 'quiet') last.entries.push(entry);
      else day.items.push({ kind: 'quiet', entries: [entry] });
    }
  }
  return days;
}
