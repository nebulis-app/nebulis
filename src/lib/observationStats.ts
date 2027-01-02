import type { ObservationSummary } from './api/observations';

/**
 * Summary of an observing record, and where in the year the nights actually
 * fall.
 *
 * The second part is the load-bearing one. A month grid can only show one month
 * at a time, so with nights spread thinly across a couple of years the only way
 * to find them was to click the chevron and hope. These buckets let the page
 * draw where the observing happened and jump straight there.
 */

export interface ObservationTotals {
  /** One object on one night with at least one picture: the Library's "Observations". */
  observations: number;
  /** One object on one night that has no picture. Left out of `observations` and `files`; its night still counts. */
  withoutPictures: number;
  /** Distinct dates on record, with or without a picture, as Retrospective counts them. Two objects in a night is one. */
  nights: number;
  /** The Library's objects when `libraryCount` is given, else the observed ones. */
  objects: number;
  /** Objects with an observation, for words like "12 observations across 3 objects". */
  observedObjects: number;
  files: number;
  /** `YYYY-MM-DD` of the first and last night on record, or null when there is none. */
  firstDate: string | null;
  lastDate: string | null;
}

/**
 * `baseId` folds a mosaic folder into its object (lib/variantFamily.ts), so the counts agree with the Library.
 * `libraryCount` is how many objects the Library shows, some of which may have no night at all; leave it out when a
 * filter narrows the list.
 */
export function summarize(
  rows: ObservationSummary[],
  baseId: (id: string) => string = id => id,
  libraryCount?: number,
): ObservationTotals {
  const key = (o: ObservationSummary) => JSON.stringify([baseId(o.objectId), o.date]);
  // A server that predates `hasPicture` counts every night, as before.
  const pictured = new Set(rows.filter(o => o.hasPicture !== false).map(key));
  const without = new Set<string>();
  const nights = new Set<string>();
  const objects = new Set<string>();
  const observed = new Set<string>();
  let files = 0;
  let firstDate: string | null = null;
  let lastDate: string | null = null;

  for (const o of rows) {
    objects.add(baseId(o.objectId));
    nights.add(o.date);
    // `YYYY-MM-DD` compares lexicographically in date order, so no parsing.
    if (firstDate === null || o.date < firstDate) firstDate = o.date;
    if (lastDate === null || o.date > lastDate) lastDate = o.date;
    if (!pictured.has(key(o))) {
      without.add(key(o));
      continue;
    }
    observed.add(baseId(o.objectId));
    files += o.fileCount ?? 0;
  }

  return {
    observations: pictured.size,
    withoutPictures: without.size,
    nights: nights.size,
    objects: libraryCount ?? objects.size,
    observedObjects: observed.size,
    files,
    firstDate,
    lastDate,
  };
}

/**
 * The observed date closest to `from`, for "nothing here, take me to where
 * something is". Ties break towards the past: a night already recorded is a
 * better destination than one that has not happened.
 */
export function nearestObservedDate(dates: string[], from: string): string | null {
  let best: string | null = null;
  let bestDistance = Infinity;
  const target = Date.parse(`${from}T12:00:00`);
  if (Number.isNaN(target)) return null;

  for (const date of dates) {
    const t = Date.parse(`${date}T12:00:00`);
    if (Number.isNaN(t)) continue;
    const distance = Math.abs(t - target);
    if (distance < bestDistance || (distance === bestDistance && t < target)) {
      best = date;
      bestDistance = distance;
    }
  }
  return best;
}
