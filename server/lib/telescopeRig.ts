/**
 * What a telescope shoots with, for planning how many hours a target needs
 * (`src/lib/integrationSuggestion.ts`).
 *
 * Only a custom rig (`other` / `asiair`) carries saved settings: nothing about
 * its camera or filters can be known. A smart telescope (SeeStar, Dwarf) is a
 * color camera with fixed hardware, so it has no row; the names of the filters
 * it really used are read back from its own frames instead of being written
 * down here, which keeps this file free of per-model hardware claims that would
 * have to be checked against spec sheets.
 */
import db from './db.js';
import { getFilterAliasMap, normalizeFilterName } from './library/integration.js';
import { listGear, type GearItem } from './gear.js';

export type SensorType = 'color' | 'mono';
export type MountType = 'equatorial' | 'altaz';

export interface TelescopeRig {
  /** Null until the owner says; the panel then asks instead of guessing. */
  sensorType: SensorType | null;
  /** Filter names as the owner calls them, e.g. "Ha", "L-eXtreme". */
  filters: string[];
  /** What the rig rides on, for the planner's meridian flip. Null until the owner says (the planner then assumes an
   *  ASIAIR is on an equatorial mount and another rig is not). */
  mount: MountType | null;
  /** Minutes lost at the flip (slew, re-center, guiding restart). Null reads as `DEFAULT_FLIP_PAUSE_MINUTES`. */
  flipPauseMinutes: number | null;
}

export const DEFAULT_FLIP_PAUSE_MINUTES = 10;
export const MAX_FLIP_PAUSE_MINUTES = 60;

export const MAX_RIG_FILTERS = 16;
export const MAX_RIG_FILTER_LENGTH = 64;

const EMPTY_RIG: TelescopeRig = { sensorType: null, filters: [], mount: null, flipPauseMinutes: null };

const stmts = {
  get: db.prepare<[string], { sensorType: string | null; filtersJson: string; mount: string | null; flipPauseMinutes: number | null }>(
    'SELECT sensorType, filtersJson, mount, flipPauseMinutes FROM telescopeRigSettings WHERE profileId = ?',
  ),
  upsert: db.prepare(
    `INSERT INTO telescopeRigSettings (profileId, sensorType, filtersJson, mount, flipPauseMinutes, updatedAt) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(profileId) DO UPDATE SET sensorType = excluded.sensorType, filtersJson = excluded.filtersJson,
       mount = excluded.mount, flipPauseMinutes = excluded.flipPauseMinutes, updatedAt = excluded.updatedAt`,
  ),
  usedFilters: db.prepare<[string], { filter: string; n: number }>(
    `SELECT ci.filter AS filter, COUNT(*) AS n
       FROM captureInfo ci
       JOIN librarySessions ls ON ls.objectId = ci.objectId AND ls.date = ci.sessionDate
      WHERE ls.telescopeId = ? AND ci.filter IS NOT NULL AND TRIM(ci.filter) <> ''
      GROUP BY ci.filter`,
  ),
};

/** Trim, drop blanks and case-insensitive duplicates, and cap the list. Throws RangeError past the limits. */
export function cleanRigFilters(filters: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of filters) {
    const name = raw.replace(/\s+/g, ' ').trim();
    if (!name) continue;
    if (name.length > MAX_RIG_FILTER_LENGTH) {
      throw new RangeError(`Filter names are limited to ${MAX_RIG_FILTER_LENGTH} characters`);
    }
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  if (out.length > MAX_RIG_FILTERS) throw new RangeError(`At most ${MAX_RIG_FILTERS} filters`);
  return out;
}

/** "ZWO ASI585MC Air" is a colour camera, "ASI2600MM Pro" a mono one: ZWO and most makers say so in the model. */
export function sensorTypeOfCamera(camera: Pick<GearItem, 'name' | 'model' | 'specs'>): SensorType | null {
  const said = camera.specs.sensorType;
  if (said === 'color' || said === 'mono') return said;
  const text = `${camera.name} ${camera.model} ${typeof camera.specs.frameName === 'string' ? camera.specs.frameName : ''}`;
  if (/\d+\s?MM\b/i.test(text)) return 'mono';
  if (/\d+\s?MC\b/i.test(text)) return 'color';
  return null;
}

/**
 * The rig as the planner reads it. The telescope's hardware (gear attached to it, lib/gear.ts) answers first: the
 * camera says colour or mono, and the filters are the names the frames give them. What was saved here answers for
 * the rest, and for a telescope with no hardware said, so nothing changes for it.
 */
export function getRig(profileId: string): TelescopeRig {
  const stored = storedRig(profileId);
  const attached = listGear().filter(g => g.telescopeId === profileId);
  const cameraType = attached.filter(g => g.kind === 'camera').map(sensorTypeOfCamera).find(t => t !== null) ?? null;
  const filterNames = [...new Set(attached.filter(g => g.kind === 'filter')
    .map(g => (typeof g.specs.frameName === 'string' && g.specs.frameName.trim() ? g.specs.frameName.trim() : g.name)))];
  return {
    ...stored,
    sensorType: cameraType ?? stored.sensorType,
    filters: filterNames.length > 0 ? filterNames : stored.filters,
  };
}

/** The rig as saved in telescopeRigSettings, without the telescope's hardware. */
function storedRig(profileId: string): TelescopeRig {
  const row = stmts.get.get(profileId);
  if (!row) return { ...EMPTY_RIG, filters: [] };
  const mount = row.mount === 'equatorial' || row.mount === 'altaz' ? row.mount : null;
  const pause = typeof row.flipPauseMinutes === 'number' && Number.isFinite(row.flipPauseMinutes) ? row.flipPauseMinutes : null;
  let filters: string[] = [];
  try {
    const parsed: unknown = JSON.parse(row.filtersJson);
    if (Array.isArray(parsed)) filters = parsed.filter((x): x is string => typeof x === 'string');
  } catch { /* a damaged value reads as no filters */ }
  return { sensorType: row.sensorType === 'color' || row.sensorType === 'mono' ? row.sensorType : null, filters, mount, flipPauseMinutes: pause };
}

/**
 * Saves the rig. Every field is optional so a caller that edits only part of it (the Setup tab's mount block, an
 * older client, or a Swift one, which leaves a nil out) keeps what was saved for the rest. Returns the rig as read,
 * with the telescope's hardware.
 */
export function setRig(
  profileId: string,
  rig: Partial<Pick<TelescopeRig, 'filters' | 'sensorType' | 'mount' | 'flipPauseMinutes'>>,
): TelescopeRig {
  const before = storedRig(profileId);
  const filters = rig.filters !== undefined ? cleanRigFilters(rig.filters) : before.filters;
  const sensorType = rig.sensorType !== undefined ? rig.sensorType : before.sensorType;
  const mount = rig.mount !== undefined ? rig.mount : before.mount;
  const pause = rig.flipPauseMinutes !== undefined ? rig.flipPauseMinutes : before.flipPauseMinutes;
  if (pause !== null && (!Number.isInteger(pause) || pause < 0 || pause > MAX_FLIP_PAUSE_MINUTES)) {
    throw new RangeError(`The flip pause is a whole number of minutes from 0 to ${MAX_FLIP_PAUSE_MINUTES}`);
  }
  stmts.upsert.run(profileId, sensorType, JSON.stringify(filters), mount, pause, new Date().toISOString());
  return getRig(profileId);
}

/**
 * Filter names this telescope has really shot through, most used first,
 * normalized like the library's own filter rows so a goal set on one lands on
 * the other. Read from the sidecar record of each session; empty for a
 * telescope with nothing imported yet.
 */
export function getUsedFilterNames(profileId: string, limit = 6): string[] {
  const aliases = getFilterAliasMap();
  const counts = new Map<string, number>();
  for (const { filter, n } of stmts.usedFilters.all(profileId)) {
    const name = normalizeFilterName(filter, aliases);
    if (!name) continue;
    counts.set(name, (counts.get(name) ?? 0) + n);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([name]) => name);
}
