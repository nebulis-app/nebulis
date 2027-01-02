/**
 * Finds files already in the library that are damaged: empty, cut short, or not really FITS.
 *
 * Imports refuse such files (fitsIntegrity.ts), but nothing looked at the ones that were there before. Opening every
 * file takes about 40 minutes for 7,000 frames on a network share, so this opens only the ones the stored sizes make
 * suspicious: the frames of one night share a size, and a file cut short is smaller than the rest. A damaged file that
 * still has the usual size is not found.
 *
 * Runs in the background, one at a time, because even that takes about a minute on a network share. Changes nothing.
 */
import path from 'path';
import fs from 'fs';
import db from '../db.js';
import { log } from '../logger.js';
import { getLibraryDir } from '../libraryPath.js';
import { fitsProblem, isFitsFileName, type FitsProblem } from '../fitsIntegrity.js';
import { fileWindows } from './fileWindows.js';
import { deleteLocalFilesByRelPath } from './observations.js';
import { getFolderName } from './objects.js';

export interface DamagedFile { objectId: string; path: string; problem: FitsProblem }

export interface DamagedCheck {
  running: boolean;
  done: number;
  total: number;
  /** Exact; `files` is capped. */
  count: number;
  files: DamagedFile[];
  error: string | null;
  finishedAt: string | null;
}

const LIST_CAP = 500;
const CONCURRENCY = 8;
/** This many files of one size in one night did not all stop short at the same byte. */
const USUAL_SIZE_MIN = 3;
const OTHER_MEDIA = /\.(?:jpe?g|png|tiff?|mp4|avi|mov)$/i;

export interface SizedFile { objectId: string; relPath: string; role: string; bytes: number; mtimeMs: number | null }

/** The files worth opening. `bytes` is trusted only when `mtimeMs` says the index has read it. */
export function suspiciousFiles(rows: SizedFile[]): SizedFile[] {
  const groups = new Map<string, SizedFile[]>();
  const out: SizedFile[] = [];
  for (const row of rows) {
    if (!isFitsFileName(row.relPath)) {
      if (row.mtimeMs !== null && row.bytes === 0 && OTHER_MEDIA.test(row.relPath)) out.push(row);
      continue;
    }
    if (row.mtimeMs === null || row.bytes === 0) { out.push(row); continue; }
    const key = `${path.posix.dirname(row.relPath)}\u0000${row.role}`;
    const group = groups.get(key);
    if (group) group.push(row); else groups.set(key, [row]);
  }
  for (const group of groups.values()) {
    const bySize = new Map<number, number>();
    for (const { bytes } of group) bySize.set(bytes, (bySize.get(bytes) ?? 0) + 1);
    const [usual] = [...bySize].reduce((a, b) => (b[1] > a[1] || (b[1] === a[1] && b[0] > a[0]) ? b : a));
    // A larger size that repeats is another camera in the same folder; a smaller one could be a file cut short.
    for (const row of group) {
      if (row.bytes < usual || (bySize.get(row.bytes) ?? 0) < USUAL_SIZE_MIN) out.push(row);
    }
  }
  return out;
}

const rowsStmt = db.prepare<[number, number], SizedFile>(
  `SELECT objectId, relPath, role, bytes, mtimeMs FROM libraryFiles NOT INDEXED
    WHERE id > ? AND id <= ? AND sourceId IS NULL AND missingSince IS NULL`,
);

async function problemOf(relPath: string, root: string): Promise<FitsProblem | null> {
  const file = path.join(root, relPath);
  if (isFitsFileName(relPath)) return fitsProblem(file);
  return fs.promises.stat(file).then(st => (st.size === 0 ? 'empty' : null), () => null);
}

const idle = (): DamagedCheck => ({ running: false, done: 0, total: 0, count: 0, files: [], error: null, finishedAt: null });
let state = idle();
/** Everything the last completed check found, past the list cap too. */
let foundFiles: DamagedFile[] = [];

export const getDamagedCheck = (): DamagedCheck => state;

export class DamagedCheckNotReadyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DamagedCheckNotReadyError';
  }
}

async function run(check: DamagedCheck): Promise<void> {
  const rows: SizedFile[] = [];
  for await (const { above, upTo } of fileWindows('oldest')) {
    for (const row of rowsStmt.all(above, upTo)) if (isFitsFileName(row.relPath) || row.bytes === 0) rows.push(row);
  }
  const suspects = suspiciousFiles(rows);
  check.total = suspects.length;
  const root = getLibraryDir();
  const found: DamagedFile[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (let row = suspects[next++]; row; row = suspects[next++]) {
      const problem = await problemOf(row.relPath, root);
      if (problem) found.push({ objectId: row.objectId, path: row.relPath, problem });
      check.done++;
    }
  }));
  found.sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }));
  foundFiles = found;
  check.count = found.length;
  check.files = found.slice(0, LIST_CAP);
}

/** Start a check, or return the one that is running. */
export function startDamagedCheck(): DamagedCheck {
  if (state.running) return state;
  foundFiles = [];
  const check: DamagedCheck = { ...idle(), running: true };
  state = check;
  void run(check)
    .catch((err: unknown) => {
      check.error = err instanceof Error ? err.message : String(err);
      log.warn({ err: check.error }, '[library-health] damaged files check failed');
    })
    .finally(() => {
      check.running = false;
      check.finishedAt = new Date().toISOString();
    });
  return check;
}

/**
 * Delete the files the last completed check found still damaged, after checking each one again just before unlinking.
 * Only managed library rows are touched, and each goes through `deleteLocalFilesByRelPath` so its record, file count and
 * manifest stay in step. Files skipped are ones that disappeared, changed, or could not be removed.
 */
export async function deleteDamagedFiles(): Promise<{ removed: number; freedBytes: number; skipped: number }> {
  if (state.running) throw new DamagedCheckNotReadyError('The check is still running. Wait for it to finish, then try again.');
  if (!state.finishedAt) throw new DamagedCheckNotReadyError('Run the damaged files check first.');
  if (state.error) throw new DamagedCheckNotReadyError('The damaged files check did not finish. Analyze again to retry.');

  const root = getLibraryDir();
  const rowStmt = db.prepare<[string], { objectId: string; sourceId: string | null }>(
    'SELECT objectId, sourceId FROM libraryFiles WHERE relPath = ?',
  );
  const byObject = new Map<string, Array<{ file: DamagedFile; rel: string; size: number }>>();
  let skipped = 0;
  for (const file of foundFiles) {
    const row = rowStmt.get(file.path);
    if (!row || row.objectId !== file.objectId || row.sourceId !== null) { skipped++; continue; }
    const prefix = `${getFolderName(file.objectId)}/`;
    if (!file.path.startsWith(prefix)) { skipped++; continue; }
    if (!(await problemOf(file.path, root))) { skipped++; continue; }
    let size = 0;
    try {
      const st = await fs.promises.lstat(path.join(root, file.path));
      if (!st.isFile()) { skipped++; continue; }
      size = st.size;
    } catch { skipped++; continue; }
    const list = byObject.get(file.objectId) ?? [];
    list.push({ file, rel: file.path.slice(prefix.length), size });
    byObject.set(file.objectId, list);
  }

  const gone: DamagedFile[] = [];
  let freedBytes = 0;
  for (const [objectId, items] of byObject) {
    await deleteLocalFilesByRelPath(objectId, items.map(i => i.rel));
    for (const item of items) {
      // The helper drops a row only after the file was unlinked, so a vanished row is the honest sign it worked.
      if (rowStmt.get(item.file.path)) { skipped++; continue; }
      gone.push(item.file);
      freedBytes += item.size;
    }
  }

  if (gone.length > 0) {
    const removed = new Set(gone.map(f => `${f.objectId}\u0000${f.path}`));
    foundFiles = foundFiles.filter(f => !removed.has(`${f.objectId}\u0000${f.path}`));
    state.count = foundFiles.length;
    state.files = foundFiles.slice(0, LIST_CAP);
  }
  return { removed: gone.length, freedBytes, skipped };
}
