/**
 * The objects the sky map draws (GET /catalog/skydome): the catalog down to a magnitude limit, plus every object
 * the user has imaged or put on the wishlist whatever its magnitude, each with its status.
 *
 * Positions only. The map turns RA/Dec into the local sky itself, for any moment the time scrubber picks, so one
 * response serves the whole night and every site; nothing here depends on where or when the user is looking.
 *
 * The catalog list is the planner's (getPlannerCatalog), so an object the planner offers is an object the map can
 * draw, under the same id. Library objects are matched to it by canonical designation, the way the planner's
 * "already imaged" flag is, and their variants (M31 and M31_Mosaic) fold into one point.
 */
import { getPlannerCatalog, getById as getDsoById, type DsoEntry } from './dsoCatalog.js';
import { getAll as getWishlistAll } from './wishlist.js';
import { getLocalObjects } from './localLibrary.js';
import { isMovingObject } from './library/movingObject.js';
import { isSolarBodyId } from './solarSystem.js';
import { loadScopeImagedIds } from './seestar/scopeImagedTargets.js';
import { resolveCanonicalId } from './catalogAliases.js';
import { raToHours, decToDegs } from './astroCalc.js';
import { getCuratedRecord } from './catalogStore.js';
import { z } from 'zod';
import db from './db.js';

export const SKY_DOME_DEFAULT_MAGNITUDE = 11.5;

/**
 * `GET /catalog/skydome` query. An empty `magLimit` means the default (a bare coerce would read it as 0), and the
 * limit is rounded to half a magnitude so stray decimals cannot fill the cache with near-identical domes.
 */
export const SkyDomeQuerySchema = z.object({
  magLimit: z.preprocess(
    v => (v === '' || v === undefined ? undefined : v),
    z.coerce.number().min(0).max(16).default(SKY_DOME_DEFAULT_MAGNITUDE),
  ).transform(v => Math.round(v * 2) / 2),
});

/**
 * A catalog object with no magnitude is still drawn when it is at least this big. Many of the nebulae people
 * image (most of Sharpless, the Veil's pieces, dark nebulae) carry no integrated magnitude at all, and leaving
 * them off would leave holes exactly where an astrophotographer looks.
 */
export const SKY_DOME_MIN_SIZE_WITHOUT_MAGNITUDE = 10;

export type SkyDomeStatus = 'imaged' | 'wishlist' | 'catalog';

export interface SkyDomeObject {
  /** The catalog id (the object page and the planner key it by this). */
  id: string;
  name: string;
  type: string;
  typeCode: string;
  constellation: string | null;
  /** Hours, J2000. */
  ra: number;
  /** Degrees, J2000. */
  dec: number;
  magnitude: number | null;
  sizeArcmin: number | null;
  minorSizeArcmin: number | null;
  status: SkyDomeStatus;
  /** The library object to open, when the user has one for it. */
  libraryObjectId: string | null;
  /** Small picture of the user's own capture, for imaged objects in the library. */
  thumbnailUrl: string | null;
  /** Distance from the Sun in light-years, when the library or the curated catalog knows it (the Universe view). */
  distanceLy: number | null;
}

export interface SkyDomePayload {
  magnitudeLimit: number;
  counts: Record<SkyDomeStatus, number>;
  objects: SkyDomeObject[];
}

/** The parts of a library object the dome reads (a narrow view of getLocalObjects' rows, so tests can build one). */
export interface SkyDomeLibraryObject {
  id: string;
  catalogId: string;
  name: string;
  type: string;
  constellation?: string | null;
  magnitude?: number | null;
  ra?: string | null;
  dec?: string | null;
  hasThumbnail?: boolean;
}

export interface SkyDomeInputs {
  catalog: readonly DsoEntry[];
  library: readonly SkyDomeLibraryObject[];
  wishlist: readonly { objectId: string; name: string; type: string }[];
  /** Catalog ids the telescope's own log shows as imaged but not synced yet (the planner counts them too). */
  scopeImaged: ReadonlySet<string>;
  magnitudeLimit: number;
  /** Looks up an object the planner catalog does not list (a curated extra, a faint NGC). */
  lookup?: (id: string) => DsoEntry | undefined;
  /** An object's distance in light-years, or null when unknown. */
  distanceOf?: (id: string) => number | null;
}

/** The key two spellings of one object share: "NGC224", "ngc 224" and "M31" all give the same one. */
function canon(id: string): string {
  return resolveCanonicalId(id).toUpperCase().replace(/\s+/g, '');
}

function thumbnailFor(objectId: string): string {
  // 96 px is twice the badge's largest size, enough for a sharp badge on a phone's dense screen.
  return `/api/library/objects/${encodeURIComponent(objectId)}/thumbnail?w=96&h=96`;
}

/** Whether an object can be placed on the sky at all: comets, asteroids and planets move, and have no fixed RA/Dec. */
function isFixed(o: SkyDomeLibraryObject): boolean {
  return !isMovingObject(o.id, o.type) && !isSolarBodyId(o.id.toLowerCase()) && !isSolarBodyId(o.catalogId.toLowerCase());
}

/** Library rows that are one object (the primary and its Mosaic or Hα variants), keyed by canonical designation. */
function groupLibrary(library: readonly SkyDomeLibraryObject[]): Map<string, { primary: SkyDomeLibraryObject }> {
  const groups = new Map<string, SkyDomeLibraryObject[]>();
  for (const o of library) {
    if (!isFixed(o)) continue;
    const key = canon(o.catalogId || o.id);
    const list = groups.get(key);
    if (list) list.push(o);
    else groups.set(key, [o]);
  }
  const out = new Map<string, { primary: SkyDomeLibraryObject }>();
  for (const [key, list] of groups) {
    // The same pick as the library's variant grouping: the row named like its catalog id, else the shortest id.
    const primary = list.find(o => o.id === o.catalogId) ?? [...list].sort((a, b) => a.id.length - b.id.length)[0];
    out.set(key, { primary });
  }
  return out;
}

function brightEnough(e: Pick<DsoEntry, 'magnitude' | 'majorAxisArcmin'>, limit: number): boolean {
  if (e.magnitude != null) return e.magnitude <= limit;
  return (e.majorAxisArcmin ?? 0) >= SKY_DOME_MIN_SIZE_WITHOUT_MAGNITUDE;
}

export function buildSkyDome(input: SkyDomeInputs): SkyDomePayload {
  const library = groupLibrary(input.library);
  const wishlist = new Map(input.wishlist.map(w => [canon(w.objectId), w]));
  const scopeImaged = new Set([...input.scopeImaged].map(canon));
  const lookup = input.lookup ?? (() => undefined);
  const distanceOf = input.distanceOf ?? (() => null);

  const objects: SkyDomeObject[] = [];
  const placed = new Set<string>();

  // Imaged wins over wishlisted: a target stays on the wishlist after its first night, and the map's question is
  // what has been captured. Presence in the library counts as imaged, as the planner's flag does.
  const statusOf = (key: string): SkyDomeStatus => {
    if (library.has(key) || scopeImaged.has(key)) return 'imaged';
    if (wishlist.has(key)) return 'wishlist';
    return 'catalog';
  };

  const push = (e: DsoEntry, key: string, status: SkyDomeStatus) => {
    const lib = library.get(key)?.primary ?? null;
    objects.push({
      id: e.id,
      name: e.name || e.id,
      type: e.type,
      typeCode: e.typeCode,
      constellation: e.constellation,
      ra: e.ra,
      dec: e.dec,
      magnitude: e.magnitude,
      sizeArcmin: e.majorAxisArcmin,
      minorSizeArcmin: e.minorAxisArcmin ?? null,
      status,
      libraryObjectId: lib?.id ?? null,
      thumbnailUrl: lib && status === 'imaged' && lib.hasThumbnail !== false ? thumbnailFor(lib.id) : null,
      distanceLy: (lib ? distanceOf(lib.id) : null) ?? distanceOf(e.id),
    });
    placed.add(key);
  };

  for (const e of input.catalog) {
    const key = canon(e.id);
    if (placed.has(key)) continue;
    const status = statusOf(key);
    if (status === 'catalog' && !brightEnough(e, input.magnitudeLimit)) continue;
    push(e, key, status);
  }

  // The user's own objects the planner catalog does not list: a curated extra, a faint galaxy, an object the
  // user named by hand with coordinates of their own. They are always drawn; that is the point of the map.
  for (const [key, { primary }] of library) {
    if (placed.has(key)) continue;
    const known = lookup(primary.catalogId || primary.id);
    if (known) {
      push(known, key, statusOf(key));
      continue;
    }
    if (!primary.ra || !primary.dec) continue;
    const ra = raToHours(primary.ra);
    const dec = decToDegs(primary.dec);
    if (!Number.isFinite(ra) || !Number.isFinite(dec)) continue;
    push({
      id: primary.catalogId || primary.id,
      ngcName: primary.id,
      name: primary.name,
      type: primary.type,
      typeCode: '',
      constellation: primary.constellation && primary.constellation !== 'Unknown' ? primary.constellation : null,
      ra,
      dec,
      magnitude: primary.magnitude ?? null,
      majorAxisArcmin: null,
      commonNames: [],
      messier: null,
    }, key, statusOf(key));
  }
  for (const [key, w] of wishlist) {
    if (placed.has(key)) continue;
    const known = lookup(w.objectId);
    if (known) push(known, key, statusOf(key));
  }

  const counts: Record<SkyDomeStatus, number> = { imaged: 0, wishlist: 0, catalog: 0 };
  for (const o of objects) counts[o.status]++;
  return { magnitudeLimit: input.magnitudeLimit, counts, objects };
}

/**
 * Distances, from the library's own objects first (what their pages show), then the curated catalog. Positive and
 * finite only: a zero or a missing value means unknown, never "here".
 */
function distanceLookup(): (id: string) => number | null {
  const library = new Map<string, number>();
  for (const r of db.prepare<[], { objectId: string; distanceLy: number }>('SELECT objectId, distanceLy FROM libraryObjects WHERE distanceLy > 0').all()) {
    library.set(r.objectId, r.distanceLy);
  }
  return id => {
    const own = library.get(id);
    if (own && Number.isFinite(own)) return own;
    const curated = getCuratedRecord(id)?.distanceLy ?? null;
    return curated && curated > 0 && Number.isFinite(curated) ? curated : null;
  };
}

// A minute is short enough that a capture or a wishlist change shows on the next visit, and long enough that
// opening the map on several devices, or reloading it, does not rebuild the library listing each time.
const CACHE_TTL_MS = 60_000;
const cache = new Map<number, { at: number; payload: SkyDomePayload }>();

/** Drops the cached dome, for a change the map should show at once (and for tests). */
export function clearSkyDomeCache(): void {
  cache.clear();
}

export function getSkyDome(magnitudeLimit = SKY_DOME_DEFAULT_MAGNITUDE): SkyDomePayload {
  const hit = cache.get(magnitudeLimit);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.payload;
  const payload = buildSkyDome({
    catalog: getPlannerCatalog(),
    library: getLocalObjects(),
    wishlist: getWishlistAll(),
    scopeImaged: loadScopeImagedIds(),
    magnitudeLimit,
    lookup: getDsoById,
    distanceOf: distanceLookup(),
  });
  // A few limits at most are ever asked for; the map itself always sends the default.
  if (cache.size > 8) cache.clear();
  cache.set(magnitudeLimit, { at: Date.now(), payload });
  return payload;
}
