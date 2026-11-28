import type { AstroObject } from '../types';

export interface LibrarySummary {
  objects: number;
  observations: number;
  favorites: number;
  /** `YYYY-MM-DD` of the most recent session across the objects, or null. */
  lastSessionDate: string | null;
}

/** Totals for the Library header and its Favorites chip. */
export function summarizeLibrary(objects: readonly Pick<AstroObject, 'sessionCount' | 'isFavorite' | 'lastSessionDate'>[]): LibrarySummary {
  let observations = 0;
  let favorites = 0;
  let lastSessionDate: string | null = null;
  for (const o of objects) {
    observations += o.sessionCount ?? 0;
    if (o.isFavorite) favorites += 1;
    // `YYYY-MM-DD` compares lexicographically in date order.
    if (o.lastSessionDate && (lastSessionDate === null || o.lastSessionDate > lastSessionDate)) lastSessionDate = o.lastSessionDate;
  }
  return { objects: objects.length, observations, favorites, lastSessionDate };
}
