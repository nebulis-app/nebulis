/**
 * The one writer of an `importHistory` row.
 *
 * `runImport` and `commitFolderImport` each carried a byte-identical
 * 17-positional-arg `stmts.insertHistory.run(...)` call plus a
 * `logSyncHistoryEvent(...)` call; the two sub-frame sync paths carried
 * neither, so a user who pulled 400 sub-frames saw nothing in Sync History.
 * This module owns both, and all four import entry points call it.
 */
import { logEvent } from '../systemLog.js';
import { emitAlert } from '../alerts/delivery.js';
import { noteAutomaticImport, noteQuietCheck } from '../alerts/importDigest.js';
import type { ImportAlertData } from '../alerts/types.js';
import { stmts } from './objects.js';
import { refreshSessionFocals } from './sessionOptics.js';
import type { ImportStatus, TouchedObject, TouchedSession } from './importTypes.js';

export type ImportHistorySource = 'telescope' | 'folder' | 'subframe';

export interface ImportHistoryAccumulators {
  /** Files added this run, in the order they landed. */
  newFiles: Array<{ name: string; size: number }>;
  bytesNew: number;
  objectsTouched: Map<string, TouchedObject>;
  sessionsTouched: Map<string, TouchedSession>;
  source: ImportHistorySource;
}

/**
 * System-log summary of a finished run. Only surfaces runs worth an admin's
 * attention — the same "worth surfacing" rule as `stmts.getHistory` (new
 * files, an error, or the user explicitly asked for it) so a routine
 * scheduled tick that finds nothing new stays silent.
 */
function logSyncHistoryEvent(source: ImportHistorySource, status: ImportStatus, newFilesCount: number): void {
  const worthSurfacing = newFilesCount > 0 || status.error !== null || status.manual;
  if (!worthSurfacing) return;

  const level: 'info' | 'warning' | 'error' = status.cancelled ? 'warning' : status.error ? 'error' : 'info';
  const originLabel = source === 'folder'
    ? 'a local folder'
    : source === 'subframe'
      ? `${status.telescopeName ?? 'a telescope'} (sub-frames)`
      : (status.telescopeName ?? 'a telescope');
  const trigger = status.manual ? 'Manual' : 'Scheduled';

  let message: string;
  if (status.cancelled) {
    message = `${trigger} sync from ${originLabel} was canceled.`;
  } else if (status.error) {
    message = `${trigger} sync from ${originLabel} failed: ${status.error}`;
  } else {
    message = `${trigger} sync from ${originLabel} completed: ${newFilesCount} new file${newFilesCount !== 1 ? 's' : ''}.`;
  }

  logEvent({
    category: 'sync',
    event: source === 'folder' ? 'folder_import_finished' : 'sync_finished',
    level,
    message,
    metadata: {
      source,
      telescopeId: status.telescopeId,
      telescopeName: status.telescopeName,
      transportKind: status.transportKind,
      newFiles: newFilesCount,
      objectsTotal: status.objectsTotal,
      filesTotal: status.filesTotal,
      manual: status.manual,
      cancelled: status.cancelled,
      error: status.error,
    },
  });
}

/**
 * Insert the `importHistory` row for a finished run and emit its system-log
 * summary. Swallows its own failure with a warning, as both call sites did.
 */
export function writeImportHistory(status: ImportStatus, acc: ImportHistoryAccumulators): Promise<void> {
  const newFilesCount = acc.newFiles.length;
  try {
    stmts.insertHistory.run(
      status.startedAt,
      new Date().toISOString(),
      status.objectsTotal,
      status.filesTotal,
      newFilesCount,
      status.bytesTotal,
      acc.bytesNew,
      status.error || null,
      newFilesCount > 0 ? JSON.stringify(acc.newFiles.map(f => f.name)) : null,
      status.telescopeId,
      status.telescopeName,
      status.transportKind,
      status.skipped.length > 0 ? JSON.stringify(status.skipped) : null,
      status.manual ? 1 : 0,
      status.cancelled ? 1 : 0,
      acc.objectsTouched.size > 0 ? JSON.stringify(Array.from(acc.objectsTouched.values())) : null,
      acc.sessionsTouched.size > 0 ? JSON.stringify(Array.from(acc.sessionsTouched.values())) : null,
      acc.source,
      status.filesErrored ? JSON.stringify({ count: status.filesErrored, files: status.failedFiles ?? [] }) : null,
    );
  } catch (err) {
    console.warn('[import] insertHistory failed:', err instanceof Error ? err.message : err);
  }
  try {
    logSyncHistoryEvent(acc.source, status, newFilesCount);
  } catch (err) {
    console.warn('[import] sync-history log failed:', err instanceof Error ? err.message : err);
  }
  try {
    alertImport(acc, status, newFilesCount);
  } catch (err) {
    console.warn('[import] alert failed:', err instanceof Error ? err.message : err);
  }
  // Nights that received files may now carry a FOCALLEN and a camera they did not before: re-read them (one header
  // per night touched) so the run still ends with its sessions' optical train known, as it did before. The reads are
  // awaited, so a network share delays this promise, not the event loop; callers await it, and a night it cannot
  // read is left to the background fill.
  if (newFilesCount === 0 || acc.sessionsTouched.size === 0) return Promise.resolve();
  return refreshSessionFocals(acc.sessionsTouched.values()).catch(err => {
    console.warn('[import] optics refresh failed:', err instanceof Error ? err.message : err);
  });
}

/**
 * `import.finished` when a run brought new files, `import.failed` when it
 * ended on an error. A canceled run, or a scheduled tick that found nothing,
 * sends nothing: alerts are for things worth a look.
 *
 * An import Nebulis started itself goes to webhooks at once, and to people in
 * one summary with the others of that night (alerts/importDigest.ts).
 */
function alertImport(acc: ImportHistoryAccumulators, status: ImportStatus, newFilesCount: number): void {
  if (newFilesCount === 0 && (status.cancelled || !status.error)) {
    if (!status.manual && !status.cancelled) noteQuietCheck(status.telescopeName);
    return;
  }
  const now = new Date();
  const data: ImportAlertData = {
    source: acc.source,
    telescopeName: status.telescopeName,
    newFiles: newFilesCount,
    objects: Array.from(acc.objectsTouched.values()).map(o => ({ objectId: o.objectId, name: o.name, isNew: o.isNew })),
    sessions: Array.from(acc.sessionsTouched.values()).map(s => ({ objectId: s.objectId, objectName: s.objectName, date: s.date })),
    manual: status.manual,
    error: status.error || null,
  };
  // An automatic run that stopped part way still copied these files, and the next run skips them, so they are counted now.
  if (!status.manual && newFilesCount > 0) noteAutomaticImport({ ...data, error: null }, now);
  if (status.cancelled) return;
  const event = { type: status.error ? 'import.failed' as const : 'import.finished' as const, occurredAt: now.toISOString(), data };
  if (status.error || status.manual) {
    emitAlert(event);
    return;
  }
  emitAlert(event, 'webhooks');
}
