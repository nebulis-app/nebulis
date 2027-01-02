/**
 * Smart albums: an album defined by rules instead of a list. Its pictures are worked out when the album is read, from
 * the same pictures an album can hold by hand, so there is nothing to keep in sync after an import or a delete.
 *
 * The Mac app works out its own albums with a copy of these rules (`SmartAlbums.swift` in nebulis-apple). Change both,
 * then run `npx tsx scripts/gen-smart-album-golden.ts`: `smartAlbumGolden.test.ts` and the Mac's `SmartAlbumGoldenTests` compare against it.
 */
import db from '../db.js';
import { CALDWELL_TO_NGC } from '../caldwellCatalog.js';
import { classOfType } from '../objectCategories.js';
import { framesInName, objectSharePictures } from './pictures.js';
import { ALBUM_MAX_IMAGES, type AlbumRules } from './schemas.js';

/** One picture, with what the rules look at. */
export interface SmartCandidate {
  id: string;
  objectId: string;
  type: string;
  catalogId: string;
  processed: boolean;
  favorite: boolean;
  /** Frames in a telescope's stack, 0 for a processed picture or a stack that does not say. */
  frames: number;
  /** `YYYY-MM-DD`: the observing night, else the day it was added. */
  taken: string;
}

type ObjectFacts = Pick<SmartCandidate, 'type' | 'catalogId'>;

const GROUPS = { galaxies: 'galaxy', nebulae: 'nebula', clusters: 'cluster' } as const;
const compact = (id: string) => id.replace(/\s+/g, '').toUpperCase();
const caldwellIds = new Set(Object.values(CALDWELL_TO_NGC).map(compact));

const IN_CATALOG: Record<Exclude<AlbumRules['catalog'], 'any'>, (id: string) => boolean> = {
  messier: id => /^M\d+$/.test(id),
  caldwell: id => /^C\d+$/.test(id) || caldwellIds.has(id),
  ngc: id => /^NGC\d/.test(id),
  ic: id => /^IC\d/.test(id),
  sharpless: id => /^SH2/.test(id),
};

function objectMatches(object: ObjectFacts, rules: AlbumRules): boolean {
  if (rules.type !== 'any') {
    const family = classOfType(object.type);
    if (rules.type === 'other' ? family !== null : family !== GROUPS[rules.type]) return false;
  }
  return rules.catalog === 'any' || IN_CATALOG[rules.catalog](compact(object.catalogId));
}

/** Higher is the better picture of an object: a favorite, then a processed one. */
const rank = (c: SmartCandidate) => (c.favorite ? 2 : 0) + (c.processed ? 1 : 0);
const newestFirst = (a: SmartCandidate, b: SmartCandidate) => b.taken.localeCompare(a.taken) || a.id.localeCompare(b.id);

/** Whether `a` stands for its object before `b`: the higher rank, then the stack with more frames, then the newer. */
const isBetter = (a: SmartCandidate, b: SmartCandidate) =>
  (rank(a) - rank(b) || a.frames - b.frames || newestFirst(b, a)) > 0;

/** The ids of the pictures the rules hold, newest first, at most an album's worth. */
export function matchSmartPictures(candidates: SmartCandidate[], rules: AlbumRules): string[] {
  let matches = candidates.filter(c =>
    objectMatches(c, rules)
    && (rules.year === null || c.taken.startsWith(`${rules.year}-`))
    && (!rules.favorites || c.favorite)
    && (!rules.processed || c.processed));
  if (rules.bestPerObject) {
    const best = new Map<string, SmartCandidate>();
    for (const c of matches) {
      const held = best.get(c.objectId);
      if (!held || isBetter(c, held)) best.set(c.objectId, c);
    }
    matches = [...best.values()];
  }
  return matches.sort(newestFirst).slice(0, ALBUM_MAX_IMAGES).map(c => c.id);
}

/** The pictures a set of rules holds in this library, now. */
export function resolveSmartAlbum(rules: AlbumRules): string[] {
  const objects = db.prepare<[], { objectId: string; catalogId: string | null; objectType: string | null }>(
    'SELECT objectId, catalogId, objectType FROM libraryObjects WHERE deleted = 0',
  ).all();
  // An album has no owner, so a picture anyone here has starred is a favorite.
  const favorites = new Set(
    db.prepare<[], { imagePath: string }>('SELECT DISTINCT imagePath FROM imageFavorites').all().map(r => r.imagePath),
  );
  const candidates: SmartCandidate[] = [];
  for (const row of objects) {
    const object = { type: row.objectType ?? '', catalogId: row.catalogId || row.objectId };
    // Before its files are listed: that is the part that costs.
    if (!objectMatches(object, rules)) continue;
    for (const picture of objectSharePictures(row.objectId)) {
      candidates.push({
        ...object,
        id: picture.id,
        objectId: row.objectId,
        processed: picture.kind === 'processed',
        favorite: favorites.has(picture.path),
        frames: picture.kind === 'stacked' ? framesInName(picture.filename) : 0,
        taken: picture.date ?? picture.uploadedAt.slice(0, 10),
      });
    }
  }
  return matchSmartPictures(candidates, rules);
}
