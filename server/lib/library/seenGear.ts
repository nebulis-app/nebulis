/**
 * The cameras and filters a telescope's frames name, so an optical configuration can offer them to link to gear
 * instead of asking the owner to type what the files already say. Read from what the library has already cached: the
 * camera each night's FITS named (librarySessions.fileCamera, with its focal length) and the filter of each sub-frame
 * (subFrameHeaderCache). No file is opened here.
 */
import db from '../db.js';
import { getFilterAliasMap, normalizeFilterName } from './integration.js';

export interface SeenCamera {
  /** INSTRUME as the frames give it. */
  name: string;
  /** The focal length those nights recorded, rounded, or null. */
  focalMm: number | null;
  nights: number;
}

export interface SeenFilter {
  /** The filter as the library shows it (after aliases), e.g. "Ha". */
  name: string;
  frames: number;
}

/**
 * One batch of a telescope's files in path order, each with the filter its cached header names. Both indexes hold every
 * column read here and are in path order. Without them SQLite read every file's row and looked up each header at random,
 * which stopped the whole server for about a minute on a cold disk.
 */
export const SEEN_FILTERS_SQL = `
  SELECT f.relPath AS relPath, h.relPath AS cached, h.rawFilter AS rawFilter
    FROM libraryFiles f INDEXED BY idx_libraryFiles_telescope
    LEFT JOIN subFrameHeaderCache h INDEXED BY idx_subFrameHeaderCache_filter ON h.relPath = f.relPath
   WHERE f.telescopeId = ? AND f.relPath > ?
   ORDER BY f.relPath LIMIT ?`;

const stmts = {
  cameras: db.prepare<[string], { name: string; focalMm: number | null; nights: number }>(
    `SELECT fileCamera AS name, ROUND(fileFocalMm) AS focalMm, COUNT(*) AS nights
       FROM librarySessions
      WHERE telescopeId = ? AND fileCamera IS NOT NULL AND fileCamera <> ''
      GROUP BY fileCamera, ROUND(fileFocalMm)
      ORDER BY nights DESC
      LIMIT 20`,
  ),
  filters: db.prepare<[string, string, number], { relPath: string; cached: string | null; rawFilter: string | null }>(SEEN_FILTERS_SQL),
};

/** Frames read between two turns of the event loop, so a large library does not hold up every other request. */
const FRAMES_PER_TURN = 2000;
const yieldTurn = (): Promise<void> => new Promise(resolve => setImmediate(resolve));

/** Frames per filter as the files name it, for the telescope's frames whose header is cached. */
async function countRawFilters(telescopeId: string): Promise<Map<string | null, number>> {
  const counts = new Map<string | null, number>();
  let after = '';
  for (;;) {
    const rows = stmts.filters.all(telescopeId, after, FRAMES_PER_TURN);
    for (const row of rows) {
      if (row.cached !== null) counts.set(row.rawFilter, (counts.get(row.rawFilter) ?? 0) + 1);
    }
    const last = rows.at(-1);
    if (!last || rows.length < FRAMES_PER_TURN) return counts;
    after = last.relPath;
    await yieldTurn();
  }
}

export async function seenGearForTelescope(telescopeId: string): Promise<{ cameras: SeenCamera[]; filters: SeenFilter[] }> {
  const rawFilters = await countRawFilters(telescopeId);
  const aliases = getFilterAliasMap();
  const filters = new Map<string, number>();
  for (const [raw, frames] of rawFilters) {
    const name = normalizeFilterName(raw, aliases);
    if (!name) continue;
    filters.set(name, (filters.get(name) ?? 0) + frames);
  }
  return {
    cameras: stmts.cameras.all(telescopeId),
    filters: [...filters].map(([name, frames]) => ({ name, frames })).sort((a, b) => b.frames - a.frames).slice(0, 20),
  };
}
