/**
 * The filter a night was shot through, set by hand (nebulis-app/nebulis#216).
 *
 * A one-shot-color camera with a clip-in or drawer filter (an Optolong L-eNhance, an L-Synergy) writes no FILTER
 * card, or the same generic one whatever is in front of the sensor, so Nebulis files those nights under "no filter"
 * and cannot tell two filters apart. The user can say which filter a night used. It then replaces the files' filter
 * for every light of that night, wherever Nebulis groups by filter: the integration per filter and the goals, the
 * stacking plan (flats are matched by it), and the FILTER card of the copies an export or the PixInsight connector
 * hands out, so WBPP groups the frames by it. The library's files are never changed.
 *
 * Stored on `librarySessions.filterOverride`; NULL means the files decide.
 */
import { z } from 'zod';
import db from '../db.js';

/** The longest filter name accepted, as for goals and aliases. */
export const MAX_NIGHT_FILTER_LENGTH = 64;

/** PUT /library/objects/:objectId/night-filter. */
export const NightFilterBodySchema = z.object({
  /** The object's nights to set, as YYYY-MM-DD (its night keys). */
  dates: z.array(z.string().min(1).max(32)).min(1).max(1000),
  /** The filter the nights were shot through, or null to let the files decide again. Omitted changes nothing. */
  filter: z.string().max(MAX_NIGHT_FILTER_LENGTH).nullable().optional(),
});

const stmts = {
  forObject: db.prepare<[string], { date: string; filterOverride: string }>(
    'SELECT date, filterOverride FROM librarySessions WHERE objectId = ? AND filterOverride IS NOT NULL',
  ),
  one: db.prepare<[string, string], { filterOverride: string | null }>(
    'SELECT filterOverride FROM librarySessions WHERE objectId = ? AND date = ?',
  ),
  set: db.prepare<[string | null, string, string]>(
    'UPDATE librarySessions SET filterOverride = ? WHERE objectId = ? AND date = ?',
  ),
};

/** A filter name as stored: whitespace collapsed and trimmed; empty is no choice. */
export function cleanNightFilter(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  return cleaned === '' ? null : cleaned.slice(0, MAX_NIGHT_FILTER_LENGTH);
}

/** Every night of the object with a filter set by hand: night → filter. */
export function nightFilterOverrides(objectId: string): Map<string, string> {
  return new Map(stmts.forObject.all(objectId).map(r => [r.date, r.filterOverride]));
}

/** The filter set by hand for one night: a name, null when the files decide, undefined when there is no such night. */
export function getNightFilter(objectId: string, date: string): string | null | undefined {
  const row = stmts.one.get(objectId, date);
  return row === undefined ? undefined : row.filterOverride;
}

/**
 * Sets (or with null clears) the filter of several nights of one object at once. Returns the nights it changed,
 * leaving out a date the object has no night for.
 */
export function setNightFilters(objectId: string, dates: readonly string[], filter: string | null): string[] {
  const value = cleanNightFilter(filter);
  const changed: string[] = [];
  db.transaction(() => {
    for (const date of new Set(dates)) {
      if (stmts.set.run(value, objectId, date).changes > 0) changed.push(date);
    }
  })();
  return changed;
}
