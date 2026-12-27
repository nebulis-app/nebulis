/**
 * Library import: reading Sync History back out of the database. Split out of import.ts;
 * behavior unchanged. (`importHistory.ts` is the writer.)
 */
import { isRecord } from '../typeGuards.js';
import type { TransportKind } from '../telescopeTransports.js';
import { stmts, type HistoryFilter } from './objects.js';
import {
  countSkip,
  summarizeSkips,
  isImportSkipReason,
  type ImportSkipSummary,
  type SkipTally,
} from './importFilter.js';
import { isFailureCode, type FailedFile, type TouchedObject, type TouchedSession } from './importTypes.js';
import type { ImportHistorySource } from './importHistory.js';

const HISTORY_SOURCES: readonly ImportHistorySource[] = ['telescope', 'subframe', 'folder'];

export interface ImportHistoryEntry {
  id: number;
  startedAt: string;
  finishedAt: string;
  objectsTotal: number;
  filesTotal: number;
  newFiles: number;
  bytesTotal: number;
  bytesNew: number;
  error: string | null;
  /** True when `error` describes a user-requested cancellation rather than a
   *  genuine failure. False (including for rows written before this column
   *  existed) otherwise. */
  cancelled: boolean;
  files: string[] | null; // parsed from JSON
  /** Telescope these files came from (null for folder/upload imports). */
  telescopeId: string | null;
  /** Name snapshotted at the moment of the run so a profile rename later
   *  doesn't rewrite history. */
  telescopeName: string | null;
  /** 'smb' | 'local' | 'ftp' | null — which transport ran the import. */
  transportKind: TransportKind | null;
  /** What the run left behind and why. Null for rows written before this was
   *  recorded, and for runs that skipped nothing. */
  skipped: ImportSkipSummary[] | null;
  /** True when the user explicitly triggered this run. False (including for
   *  rows written before this column existed) for a scheduled auto-import tick. */
  manual: boolean;
  /** Catalog objects that received at least one new file this run, deduped,
   *  each flagged for whether the object itself was brand-new. Null for rows
   *  written before this was tracked, and for runs that added no files. */
  objectsTouched: TouchedObject[] | null;
  /** Observation nights (object + date) that received at least one new file
   *  this run, deduped, each flagged for whether the night itself was new.
   *  Null under the same conditions as `objectsTouched`. */
  sessionsTouched: TouchedSession[] | null;
  /** Which import path wrote the row. Null on rows written before this was recorded. */
  source: ImportHistorySource | null;
  /** Files the run could not copy. 0 and null when none, and on older rows. */
  filesErrored: number;
  failedFiles: FailedFile[] | null;
}

export interface ImportHistoryOptions {
  filter?: HistoryFilter;
  /** Only runs from this telescope. */
  telescopeId?: string | null;
}

/** One telescope as a backup source, worked out from every run it has had. */
export interface TelescopeSyncSummary {
  telescopeId: string;
  /** Last run that finished without an error, new files or not. */
  lastSuccessAt: string | null;
  /** Last run that brought new files in. */
  lastNewFilesAt: string | null;
  /** Last run that failed (cancellations do not count). */
  lastFailureAt: string | null;
}

export interface ImportSummary {
  /** Last run from any source that finished without an error. */
  lastSuccessAt: string | null;
  telescopes: TelescopeSyncSummary[];
  window: { days: number; files: number; bytes: number; failures: number };
}

/** How far back the Backup page's "recent" figures look. */
export const SUMMARY_WINDOW_DAYS = 30;

/**
 * Figures for the Backup page, over the whole history rather than one page of
 * it. The page used to work these out from the newest 50 visible rows, so a
 * telescope that synced less often than its neighbors fell off the end and
 * read "Never synced".
 */
export function getImportSummary(now = Date.now()): ImportSummary {
  const cutoff = new Date(now - SUMMARY_WINDOW_DAYS * 86_400_000).toISOString();
  const window = stmts.getHistoryWindow.get(cutoff) ?? { files: 0, bytes: 0, failures: 0 };
  return {
    lastSuccessAt: stmts.getLastSuccess.get()?.finishedAt ?? null,
    telescopes: stmts.getHistorySummaryByTelescope.all(),
    window: { days: SUMMARY_WINDOW_DAYS, ...window },
  };
}

export function getImportHistory(
  limit = 10,
  offset = 0,
  options: ImportHistoryOptions = {},
): { entries: ImportHistoryEntry[]; total: number } {
  const where = { filter: options.filter ?? 'all', telescopeId: options.telescopeId ?? null };
  const rows = stmts.getHistory.all({ ...where, limit, offset });
  const count = stmts.getHistoryCount.get(where)?.count ?? 0;
  // `r.files` is a JSON-serialized string[] (we wrote it via JSON.stringify).
  // Narrow it back to string[] at this boundary instead of casting via `any`.
  const parseFiles = (raw: string | null): string[] | null => {
    if (raw === null) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return null;
      return parsed.filter((s): s is string => typeof s === 'string');
    } catch {
      return null;
    }
  };
  // Same narrowing as parseFiles: the column holds what a past version of this
  // code serialized, so validate the shape rather than trusting it. `label` is
  // re-read from SKIP_LABELS instead of the stored copy so a reworded label
  // applies to old rows too, and a reason code we no longer recognize (a
  // downgrade, a hand-edited DB) is dropped rather than rendered blank.
  const parseSkipped = (raw: string | null): ImportSkipSummary[] | null => {
    if (raw === null) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return null;
      const tally: SkipTally = new Map();
      for (const entry of parsed) {
        if (!isRecord(entry)) continue;
        const { reason, count, bytes, samples } = entry;
        if (typeof reason !== 'string' || typeof count !== 'number') continue;
        if (!isImportSkipReason(reason)) continue;
        // History rows written before sizes were tallied have no `bytes`; 0 reads
        // as "not measured" and the UI omits the size rather than showing "0 B".
        // `samples` is absent on rows written before this field existed.
        const sampleNames = Array.isArray(samples)
          ? samples.filter((s): s is string => typeof s === 'string')
          : undefined;
        countSkip(tally, reason, count, typeof bytes === 'number' ? bytes : 0, sampleNames);
      }
      const summary = summarizeSkips(tally);
      return summary.length > 0 ? summary : null;
    } catch {
      return null;
    }
  };
  // Same narrowing pattern: validate shape field-by-field instead of trusting
  // what a past version of this code (or a hand-edited DB) put in the column.
  const parseObjectsTouched = (raw: string | null): TouchedObject[] | null => {
    if (raw === null) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return null;
      const result: TouchedObject[] = [];
      for (const entry of parsed) {
        if (!isRecord(entry)) continue;
        const { objectId, name, isNew } = entry;
        if (typeof objectId !== 'string' || typeof name !== 'string' || typeof isNew !== 'boolean') continue;
        result.push({ objectId, name, isNew });
      }
      return result.length > 0 ? result : null;
    } catch {
      return null;
    }
  };
  const parseSessionsTouched = (raw: string | null): TouchedSession[] | null => {
    if (raw === null) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return null;
      const result: TouchedSession[] = [];
      for (const entry of parsed) {
        if (!isRecord(entry)) continue;
        const { objectId, objectName, date, isNew } = entry;
        if (typeof objectId !== 'string' || typeof objectName !== 'string' || typeof date !== 'string' || typeof isNew !== 'boolean') continue;
        result.push({ objectId, objectName, date, isNew });
      }
      return result.length > 0 ? result : null;
    } catch {
      return null;
    }
  };
  const parseFailures = (raw: string | null): { filesErrored: number; failedFiles: FailedFile[] | null } => {
    const none = { filesErrored: 0, failedFiles: null };
    if (raw === null) return none;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed) || typeof parsed.count !== 'number' || !Array.isArray(parsed.files)) return none;
      const files: FailedFile[] = [];
      for (const entry of parsed.files) {
        if (!isRecord(entry)) continue;
        const { name, reason, code } = entry;
        if (typeof name !== 'string' || typeof reason !== 'string') continue;
        files.push({ name, reason, ...(isFailureCode(code) ? { code } : {}) });
      }
      return { filesErrored: parsed.count, failedFiles: files };
    } catch {
      return none;
    }
  };
  return {
    entries: rows.map(({ failures, ...r }) => ({
      ...r,
      ...parseFailures(failures),
      files: parseFiles(r.files),
      skipped: parseSkipped(r.skipped),
      manual: r.manual === 1,
      cancelled: r.cancelled === 1,
      objectsTouched: parseObjectsTouched(r.objectsTouched),
      sessionsTouched: parseSessionsTouched(r.sessionsTouched),
      source: HISTORY_SOURCES.find(s => s === r.source) ?? null,
    })),
    total: count,
  };
}
