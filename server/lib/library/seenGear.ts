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

const stmts = {
  cameras: db.prepare<[string], { name: string; focalMm: number | null; nights: number }>(
    `SELECT fileCamera AS name, ROUND(fileFocalMm) AS focalMm, COUNT(*) AS nights
       FROM librarySessions
      WHERE telescopeId = ? AND fileCamera IS NOT NULL AND fileCamera <> ''
      GROUP BY fileCamera, ROUND(fileFocalMm)
      ORDER BY nights DESC
      LIMIT 20`,
  ),
  filters: db.prepare<[string], { rawFilter: string | null; frames: number }>(
    `SELECT h.rawFilter AS rawFilter, COUNT(*) AS frames
       FROM subFrameHeaderCache h
       JOIN libraryFiles f ON f.relPath = h.relPath
      WHERE f.telescopeId = ?
      GROUP BY h.rawFilter`,
  ),
};

export function seenGearForTelescope(telescopeId: string): { cameras: SeenCamera[]; filters: SeenFilter[] } {
  const aliases = getFilterAliasMap();
  const filters = new Map<string, number>();
  for (const row of stmts.filters.all(telescopeId)) {
    const name = normalizeFilterName(row.rawFilter, aliases);
    if (!name) continue;
    filters.set(name, (filters.get(name) ?? 0) + row.frames);
  }
  return {
    cameras: stmts.cameras.all(telescopeId),
    filters: [...filters].map(([name, frames]) => ({ name, frames })).sort((a, b) => b.frames - a.frames).slice(0, 20),
  };
}
