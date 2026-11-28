/**
 * Objects the telescope has imaged, read from its session log. The library only knows an object once its files have been synced, so
 * a night shot on the scope and not yet copied would still read as "not imaged". The log has the evidence the moment the scope starts
 * stacking, so the planner counts it too.
 */
import db from '../db.js';
import { getCatalogEntry, findCatalogEntryByExactName } from '../catalogLookup.js';
import { resolveCanonicalId } from '../catalogAliases.js';

/** Samples are 15 s apart, so this is ten minutes of the scope viewing a target. Anything shorter is a slew, a test or a failed start. */
export const MIN_IMAGED_SAMPLES = 40;

/** The catalog id a logged target name stands for ("M 81", "M81" and "Bode's Galaxy" all give "M81"), or null when it is not a catalog object. */
export function catalogIdForLoggedTarget(target: string): string | null {
  const name = target.trim();
  if (!name) return null;
  const compact = name.replace(/\s+/g, '');
  const entry = getCatalogEntry(compact) ?? getCatalogEntry(name) ?? findCatalogEntryByExactName(name);
  return entry ? resolveCanonicalId(entry.id) : null;
}

/** Catalog ids of every object the scope spent at least ten minutes on while it was viewing or stacking. Hand recordings do not count. */
export function loadScopeImagedIds(): Set<string> {
  const rows = db.prepare<[number], { target: string }>(
    `SELECT DISTINCT x.target AS target
       FROM scopeLogSessions x
      WHERE x.target IS NOT NULL
        AND x.reason != 'manual'
        AND (SELECT COUNT(*) FROM scopeLogSamples s WHERE s.sessionId = x.id AND s.working LIKE '%View%') >= ?`,
  ).all(MIN_IMAGED_SAMPLES);
  const ids = new Set<string>();
  for (const { target } of rows) {
    const id = catalogIdForLoggedTarget(target);
    if (id) ids.add(id);
  }
  return ids;
}
