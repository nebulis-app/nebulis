/**
 * Between a logged session and the library: which library object a session is about, whether the library has it, and syncing that
 * object from the telescope through the importer's own paths (`runImport`, then `syncObjectSubFrames` when sub-frames are asked for).
 * Nothing here copies a file itself, so every file still goes through the post-import pipeline.
 */
import db from '../db.js';
import { log } from '../logger.js';
import { objectIdForTarget } from './sessionFigures.js';
import { claimImportLock, runImport, syncObjectSubFrames } from '../library/import.js';
import { libraryHasObject } from '../library/observations.js';
import type { LogSessionSummary } from './scopeLogStore.js';

export { objectIdForTarget } from './sessionFigures.js';

export interface SessionWithLibrary extends LogSessionSummary {
  objectId: string | null;
  /** Whether the library has the object at all, from any night. */
  inLibrary: boolean;
  /** Whether files of the object have come in since this session ended, so its final picture is among them. A sync that
   *  ran while imaging copied only what the telescope had saved by then. */
  syncedSince: boolean;
  /** Where the page loads the session's picture from, or null when it has none. */
  pictureUrl: string | null;
}

const newestImportStmt = db.prepare<[string, string], { at: string | null }>(
  'SELECT MAX(importedAt) AS at FROM libraryFiles WHERE objectId = ? AND missingSince IS NULL AND (telescopeId = ? OR telescopeId IS NULL)',
);

/** When the library last took in a file of an object from a telescope (or from no telescope: a linked folder carries none). Null for never. */
function newestImport(objectId: string, telescopeId: string): string | null {
  return newestImportStmt.get(objectId, telescopeId)?.at ?? null;
}

/** `newestImport` that asks once per object, for a whole list: a long history has many sessions of a few objects. */
export function newestImportOnce(): typeof newestImport {
  const known = new Map<string, string | null>();
  return (objectId, telescopeId) => {
    const key = `${telescopeId}\n${objectId}`;
    const at = known.has(key) ? known.get(key) ?? null : newestImport(objectId, telescopeId);
    known.set(key, at);
    return at;
  };
}

export function withLibrary(
  session: LogSessionSummary,
  has: (objectId: string) => boolean = libraryHasObject,
  newest: typeof newestImport = newestImport,
): SessionWithLibrary {
  const objectId = objectIdForTarget(session.target);
  const inLibrary = objectId !== null && has(objectId);
  const last = inLibrary ? newest(objectId, session.telescopeId) : null;
  return {
    ...session,
    objectId,
    inLibrary,
    syncedSince: last !== null && session.endedAt !== null && Date.parse(last) >= Date.parse(session.endedAt),
    pictureUrl: session.picture
      ? `/api/telescopes/${encodeURIComponent(session.telescopeId)}/scope/log/${encodeURIComponent(session.id)}/picture.jpg`
      : null,
  };
}

export interface SyncDeps {
  claim: () => boolean;
  runImport: (objectId: string, date: undefined, options: { telescopeId: string; manual: true }) => Promise<void>;
  syncSubFrames: (objectId: string, options: { telescopeId: string; manual: true }) => Promise<void>;
}

const productionDeps: SyncDeps = {
  claim: claimImportLock,
  runImport: (objectId, date, options) => runImport(objectId, date, options),
  syncSubFrames: (objectId, options) => syncObjectSubFrames(objectId, options),
};

/**
 * Starts syncing one object from one telescope, in the background. Returns false, having started nothing, when another import holds
 * the lock. The telescope is passed explicitly: a session that just finished is not in the library yet, so the library's own lookup
 * would fall back to the active telescope. Sub-frames run after, under the lock again, and are skipped if another import took it.
 */
export function startObjectSync(
  request: { telescopeId: string; objectId: string; includeSubFrames: boolean },
  deps: SyncDeps = productionDeps,
): { started: boolean; done: Promise<void> } {
  if (!deps.claim()) return { started: false, done: Promise.resolve() };
  const { telescopeId, objectId, includeSubFrames } = request;
  const done = (async () => {
    try {
      await deps.runImport(objectId, undefined, { telescopeId, manual: true });
    } catch (err) {
      log.error({ telescopeId, objectId, err: err instanceof Error ? err.message : err }, '[session-sync] object sync failed');
      return;
    }
    if (!includeSubFrames) return;
    if (!deps.claim()) {
      log.warn({ telescopeId, objectId }, '[session-sync] sub-frames skipped: another sync started first');
      return;
    }
    try {
      await deps.syncSubFrames(objectId, { telescopeId, manual: true });
    } catch (err) {
      log.error({ telescopeId, objectId, err: err instanceof Error ? err.message : err }, '[session-sync] sub-frame sync failed');
    }
  })();
  return { started: true, done };
}
