/**
 * Which library object stands for each catalog number on the catalog boards and the "My Catalog" wall.
 */
import { resolveCanonicalId } from './catalogAliases.js';

interface LibraryListing {
  id: string;
  catalogId?: unknown;
  galleryImage?: unknown;
  sessionCount: number;
}

export function buildLibraryMap(objects: readonly LibraryListing[]): Map<string, { objectId: string; sessionCount: number }> {
  const chosen = new Map<string, LibraryListing>();
  // Several objects can carry one catalog number (M42 and its mosaic). One with a picture beats one without, then the object
  // named for that number beats a variant of it, then the one with more nights.
  const rank = (o: LibraryListing, key: string): number[] => [o.galleryImage ? 1 : 0, o.id.toUpperCase() === key ? 1 : 0, o.sessionCount];
  const offer = (key: string, o: LibraryListing): void => {
    const held = chosen.get(key);
    if (held) {
      const a = rank(o, key);
      const b = rank(held, key);
      const first = a.findIndex((value, i) => value !== b[i]);
      if (first === -1 || a[first] < b[first]) return;
    }
    chosen.set(key, o);
  };
  for (const o of objects) {
    if (typeof o.catalogId !== 'string' || !o.catalogId) continue;
    const key = o.catalogId.toUpperCase().replace(/\s+/g, '');
    offer(key, o);
    // Also index under the canonical ID so catalog boards that iterate by one designation (M82, C61) find library entries stored
    // under another (NGC3034, NGC4039) and vice-versa.
    const canonical = resolveCanonicalId(key);
    if (canonical !== key) offer(canonical, o);
  }
  return new Map([...chosen].map(([key, o]) => [key, { objectId: o.id, sessionCount: o.sessionCount }]));
}
