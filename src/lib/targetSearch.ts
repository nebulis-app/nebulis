/**
 * What the Reclassify and Move observation pickers offer: the catalog's results plus the user's own library objects.
 *
 * The catalog has no comets, asteroids or custom targets, so searching it alone hid objects that are already in the
 * library, such as the comet a star-named folder really belongs to.
 */
import type { AstroObject } from '../types';
import type { DsoEntry } from './api/planner';
import { matchesSearch, searchKey } from './dsoSearch';
import { DWARF_STARTRAILS_OBJECT_TYPE } from './dwarfStartrails';
import { DWARF_VIDEOS_OBJECT_TYPE } from './dwarfVideos';
import { rankTargets } from './plannerSearch';

export type SearchTarget = Pick<DsoEntry, 'id' | 'ngcName' | 'name' | 'type' | 'constellation' | 'commonNames' | 'aliases'>;

/**
 * Collections of captures (star trails, videos...), not targets in the sky. The server writes their types;
 * tests/backend/collectionTypes.test.ts fails if it writes one that is missing here.
 */
export const COLLECTION_TYPES: ReadonlySet<string> = new Set([
  DWARF_STARTRAILS_OBJECT_TYPE, DWARF_VIDEOS_OBJECT_TYPE, 'Milky Way', 'Meteors',
]);
const MAX_LIBRARY_RESULTS = 8;

/** A comet or asteroid: it moves, so the name of a fixed object it was shot under belongs to it for that night only. */
export const isMovingTarget = (t: Pick<SearchTarget, 'type'>) => t.type === 'Comet' || t.type === 'Asteroid';

function fromLibrary(o: AstroObject): SearchTarget {
  return {
    id: o.id,
    ngcName: o.catalogId || o.id,
    name: o.name || o.id,
    type: o.type,
    constellation: o.constellation && o.constellation !== 'Unknown' ? o.constellation : null,
    commonNames: o.nicknames ?? [],
    aliases: o.aliases ?? [],
  };
}

/** Matches for `query`, without `currentId`. An object in both sources is listed once, as the catalog has it. */
export function searchTargets(
  query: string,
  currentId: string,
  catalog: readonly SearchTarget[],
  library: readonly AstroObject[],
): SearchTarget[] {
  if (!searchKey(query)) return [];
  const listed = new Set(catalog.map(r => r.id));
  const own = library
    .filter(o => !listed.has(o.id) && !COLLECTION_TYPES.has(o.type))
    .map(fromLibrary)
    .filter(o => o.id !== currentId && matchesSearch(o, query));
  return rankTargets(
    [...rankTargets(own, query).slice(0, MAX_LIBRARY_RESULTS), ...catalog.filter(r => r.id !== currentId)],
    query,
  );
}
