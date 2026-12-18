/** Puts a finished stack in the library: solved, named, and listed under Processed with the nights it was made from. */
import fs from 'fs';
import path from 'path';
import { setTimeout as delay } from 'timers/promises';
import db from '../db.js';
import { solveHintFromFits } from '../annotate/annotateService.js';
import { getSolverStatus, solve, SolveFailedError } from '../annotate/astap.js';
import { acquireLibraryLock } from '../libraryBusy.js';
import { isLibraryMigrating } from '../libraryMaintenance.js';
import { isLibraryAvailable } from '../libraryPath.js';
import { invalidateAllImagesCache } from '../library/gallery.js';
import { getFolderName, resolveContainedObjectDir, stmts } from '../library/objects.js';
import { addProcessedImage, processedImageMimeType, type ProcessedImageRecord } from '../library/processed.js';
import { createProcessingRun } from '../library/processingRuns.js';
import { log } from '../logger.js';
import { writeCards } from './fitsWriter.js';
import { StackingError } from './types.js';

const LOCK_RETRY_MS = 2000;

export interface Stacked { file: string; width: number; height: number }

/** Adds the sky position to the file when the solver is installed and finds it. A stack without one is still a good stack. */
export async function solveStack({ file, width, height }: Stacked, frame: string, objectId: string, signal: AbortSignal): Promise<boolean> {
  if (!getSolverStatus().ready) return false;
  try {
    // The solver cannot be stopped, but a canceled run need not wait for it.
    const wcs = await Promise.race([solve({ kind: 'fits', abs: file, width, height }, solveHintFromFits(frame, objectId)), aborted(signal)]);
    writeCards(file, [
      ['CTYPE1', 'RA---TAN'], ['CTYPE2', 'DEC--TAN'], ['EQUINOX', 2000], ['CRVAL1', wcs.crval1], ['CRVAL2', wcs.crval2],
      ['CRPIX1', wcs.crpix1], ['CRPIX2', wcs.crpix2], ['CD1_1', wcs.cd.cd11], ['CD1_2', wcs.cd.cd12], ['CD2_1', wcs.cd.cd21], ['CD2_2', wcs.cd.cd22],
    ]);
    return true;
  } catch (err) {
    signal.throwIfAborted();
    if (!(err instanceof SolveFailedError)) log.warn({ err }, '[stacking] the stack could not be solved');
    return false;
  }
}

function aborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener('abort', () => { reject(signal.reason); }, { once: true });
  });
}

/** `M42 stack LP 285x30s 2026-12-07.fit`. Parts that are not known are left out. */
export function stackFileName(object: string, s: { filter: string | null; panel: string | null; exposures: (number | null)[]; nights: string[] }): string {
  const lengths = [...new Set(s.exposures)];
  const each = lengths.length > 1 ? 'mixed' : lengths[0] ? `${Number(lengths[0].toFixed(3))}s` : null;
  return `${[object, 'stack', s.filter, s.panel && `panel ${s.panel}`, each ? `${s.exposures.length}x${each}` : `${s.exposures.length}x`, s.nights.at(-1)].filter(Boolean).join(' ')}.fit`;
}

/** Waits for an import or another job to finish, since saving moves a file into an object's folder. */
async function libraryLock(signal: AbortSignal): Promise<() => void> {
  for (;;) {
    signal.throwIfAborted();
    const release = isLibraryMigrating() ? null : acquireLibraryLock('stack-save');
    if (release) return release;
    await delay(LOCK_RETRY_MS, undefined, { signal });
  }
}

/**
 * `objectIdNow` is asked once the library is free: the object can have been renamed, merged or deleted during the run.
 * The file is copied beside its final place first, so another drive never holds up the server and a full one leaves nothing behind.
 */
export async function saveStack(
  file: string, name: (object: string) => string, nights: string[], objectIdNow: () => string | null, signal: AbortSignal,
): Promise<ProcessedImageRecord> {
  const release = await libraryLock(signal);
  let staged: string | null = null;
  try {
    if (!await isLibraryAvailable()) throw new StackingError('libraryUnreachable');
    const objectId = objectIdNow(), row = objectId ? stmts.getObject.get(objectId) : undefined;
    const folder = row && !row.deleted ? resolveContainedObjectDir(row.objectId, 'processed') : null;
    if (!row || !folder) throw new StackingError('objectGone');
    await fs.promises.mkdir(folder, { recursive: true });
    staged = path.join(folder, `.${path.basename(path.dirname(file))}.stack.tmp`);
    await moveAsync(file, staged);
    signal.throwIfAborted();
    const from = staged;
    const saved = db.transaction(() => {
      const run = createProcessingRun(row.objectId, nights, '', '', 'Nebulis');
      return addProcessedImage(row.objectId, nights.at(-1) ?? null, from, name(getFolderName(row.objectId)), processedImageMimeType('x.fit'), '', '', run.id, 'nebulis-stack');
    })();
    invalidateAllImagesCache();
    return saved;
  } catch (err) {
    throw asStackingError(err, signal);
  } finally {
    if (staged) await fs.promises.rm(staged, { force: true });
    release();
  }
}

async function moveAsync(from: string, to: string): Promise<void> {
  try { await fs.promises.rename(from, to); }
  catch (err) {
    if (codeOf(err) !== 'EXDEV') throw err;
    await fs.promises.copyFile(from, to);
    await fs.promises.rm(from, { force: true });
  }
}

const codeOf = (err: unknown): unknown => (err instanceof Error && 'code' in err ? err.code : null);

/** What went wrong in the app's own words. An abort stays what it is. */
export function asStackingError(err: unknown, signal: AbortSignal): unknown {
  if (signal.aborted || err instanceof StackingError) return err;
  const code = codeOf(err), detail = err instanceof Error ? err.message : String(err);
  if (code === 'ENOSPC' || code === 'EDQUOT') return new StackingError('noSpace', detail);
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS' || code === 'EIO') return new StackingError('writeFailed', detail);
  return new StackingError('internal', detail);
}

/**
 * What a failed run tells everyone who may see it: a file name, a system code or a count. A system message can quote a full path
 * on the server, which is for the log.
 */
export function shownDetail({ detail }: StackingError): string | null {
  if (!detail) return null;
  const system = /^(?:([^\\/]+): )?(E[A-Z0-9]+): /.exec(`${detail}: `);
  if (system) return [system[1], system[2]].filter(Boolean).join(': ');
  return /[\\/]/.test(detail) ? null : detail;
}
