/**
 * The telescope a linked folder was shot with ("Captured with"), and the stamping of it onto the folder's
 * files and nights. It only fills what is empty, or what it filled itself last time, so a night someone
 * corrected by hand keeps their answer.
 */
import db from '../db.js';
import { getProfileById } from '../telescopes.js';
import { getOpticalConfigById } from '../telescopeOpticalConfigs.js';
import { forgetBorrowedScaleMetrics } from '../frameAnalysis/cache.js';
import { getLibraryFilesForObject, invalidateDominantTelescopeCache, sessionDateForRow } from './libraryFiles.js';

export interface LinkedTelescope {
  telescopeId: string | null;
  opticalConfigId: string | null;
}

export const NO_LINKED_TELESCOPE: LinkedTelescope = { telescopeId: null, opticalConfigId: null };

/** What is wrong with a picked telescope, or null when it can be stored. */
export function linkedTelescopeProblem({ telescopeId, opticalConfigId }: LinkedTelescope): string | null {
  if (telescopeId !== null && !getProfileById(telescopeId)) return 'That telescope no longer exists.';
  if (opticalConfigId !== null && getOpticalConfigById(opticalConfigId)?.profileId !== telescopeId) {
    return 'That optical configuration does not belong to the chosen telescope.';
  }
  return null;
}

/** A stored choice as it can be applied today: a telescope or configuration removed since is left out. */
export function usableLinkedTelescope(stored: LinkedTelescope): LinkedTelescope {
  if (stored.telescopeId === null || !getProfileById(stored.telescopeId)) return NO_LINKED_TELESCOPE;
  const config = stored.opticalConfigId === null ? null : getOpticalConfigById(stored.opticalConfigId);
  return { telescopeId: stored.telescopeId, opticalConfigId: config?.profileId === stored.telescopeId ? config.id : null };
}

const objectsStmt = db.prepare<[string], { objectId: string }>('SELECT DISTINCT objectId FROM libraryFiles WHERE sourceId = ?');
const tagFilesStmt = db.prepare<[string | null, string, string | null]>(
  'UPDATE libraryFiles SET telescopeId = ? WHERE sourceId = ? AND (telescopeId IS NULL OR telescopeId = ?)');
const sessionStmt = db.prepare<[string, string], { telescopeId: string | null; opticalConfigId: string | null }>(
  'SELECT telescopeId, opticalConfigId FROM librarySessions WHERE objectId = ? AND date = ?');
const setSessionStmt = db.prepare<[string | null, string | null, string, string]>(
  'UPDATE librarySessions SET telescopeId = ?, opticalConfigId = ? WHERE objectId = ? AND date = ?');
const primaryStmt = db.prepare<[string], { primaryTelescopeId: string | null }>(
  'SELECT primaryTelescopeId FROM libraryObjects WHERE objectId = ?');
const topTelescopeStmt = db.prepare<[string], { telescopeId: string }>(
  `SELECT telescopeId FROM librarySessions WHERE objectId = ? AND telescopeId IS NOT NULL
     GROUP BY telescopeId ORDER BY COUNT(*) DESC LIMIT 1`);
const setPrimaryStmt = db.prepare<[string | null, string]>('UPDATE libraryObjects SET primaryTelescopeId = ? WHERE objectId = ?');

/** Bring a linked folder's files and nights from `previous` to `next`. Passing the same value twice (a rescan)
 *  fills in whatever is new and touches nothing already settled. */
export function applyLinkedTelescope(sourceId: string, previous: LinkedTelescope, next: LinkedTelescope): void {
  const from = previous.telescopeId;
  const to = next.telescopeId;
  if (from === null && to === null) return;

  db.transaction(() => {
    const objectIds = objectsStmt.all(sourceId).map(r => r.objectId);
    tagFilesStmt.run(to, sourceId, from);
    for (const objectId of objectIds) {
      const files = getLibraryFilesForObject(objectId);
      const nights = new Set(files.filter(f => f.sourceId === sourceId).map(sessionDateForRow));
      let changed = false;
      for (const night of nights) {
        if (!night) continue;
        const session = sessionStmt.get(objectId, night);
        if (!session) continue;
        const current = session.telescopeId;
        if (current !== null && current !== from && current !== to) continue;
        // Files from elsewhere that name the old telescope keep the night on it.
        if (current !== null && current !== to
          && files.some(f => f.sourceId !== sourceId && f.telescopeId === current && sessionDateForRow(f) === night)) continue;
        let optics = session.opticalConfigId;
        if (current !== to) optics = next.opticalConfigId;
        else if (previous.opticalConfigId !== next.opticalConfigId && optics === previous.opticalConfigId) optics = next.opticalConfigId;
        if (current === to && optics === session.opticalConfigId) continue;
        setSessionStmt.run(to, optics, objectId, night);
        changed = true;
      }
      const primary = primaryStmt.get(objectId)?.primaryTelescopeId ?? null;
      if (primary === null || primary === from) setPrimaryStmt.run(topTelescopeStmt.get(objectId)?.telescopeId ?? null, objectId);
      invalidateDominantTelescopeCache(objectId);
      if (changed) forgetBorrowedScaleMetrics(objectId);
    }
  })();
}
