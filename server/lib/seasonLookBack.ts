/**
 * What turns the Retrospective's totals into a look back: what to compare them with, the moments the library can prove,
 * and the pictures to put first. Pure functions; season.ts reads the data.
 */
import { addDaysToDateKey } from './timezone.js';

const dayNumber = (key: string) => Date.parse(`${key}T00:00:00Z`) / 86_400_000;

/** The same date a year earlier. 29 February becomes the 28th. */
function yearBefore(key: string): string {
  const [y, m, d] = key.split('-');
  return `${Number(y) - 1}-${m}-${m === '02' && d === '29' ? '28' : d}`;
}

export interface PreviousRange {
  from: string;
  to: string;
  /** The calendar year compared with, when the range is one. */
  year: number | null;
  /** The range is a year still running, so the one before is cut at the same date. */
  partial: boolean;
}

/** The period to compare [from, to] with: the year before for a calendar year, else the same length just before. */
export function previousRange(from: string, to: string, today: string): PreviousRange | null {
  if (from > today) return null;
  const end = to < today ? to : today;
  const y = from.slice(0, 4);
  if (from === `${y}-01-01` && to === `${y}-12-31`) {
    const partial = end < to;
    return { from: `${Number(y) - 1}-01-01`, to: partial ? yearBefore(end) : `${Number(y) - 1}-12-31`, year: Number(y) - 1, partial };
  }
  const nights = dayNumber(end) - dayNumber(from) + 1;
  return { from: addDaysToDateKey(from, -nights), to: addDaysToDateKey(from, -1), year: null, partial: false };
}

/** One imaged night of the whole library. `objectId` is the one with the most time that night. */
export interface NightTotal { night: string; exposureSec: number; telescopeIds: string[]; objectId: string }

export type Moment = { night: string; objectId: string } & (
  | { kind: 'longestNight'; exposureSec: number }
  | { kind: 'firstLight'; telescopeName: string }
  | { kind: 'hours'; hours: number }
);

const HOURS_STEP = 100;

/** The moments inside [from, to], oldest first. `nights` is every imaged night on record, not only the period's. */
export function momentsOf(nights: NightTotal[], from: string, to: string, telescopeName: (id: string) => string | undefined): Moment[] {
  const ordered = [...nights].sort((a, b) => a.night.localeCompare(b.night));
  const within = (n: NightTotal) => n.night >= from && n.night <= to;
  const moments: Moment[] = [];

  const inRange = ordered.filter(within);
  if (inRange.length > 1) {
    const longest = inRange.reduce((a, b) => (b.exposureSec > a.exposureSec ? b : a));
    if (longest.exposureSec > 0) {
      moments.push({ kind: 'longestNight', night: longest.night, objectId: longest.objectId, exposureSec: Math.round(longest.exposureSec) });
    }
  }

  const seen = new Set<string>();
  let total = 0;
  for (const n of ordered) {
    for (const id of n.telescopeIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      const name = telescopeName(id);
      if (name && within(n)) moments.push({ kind: 'firstLight', night: n.night, objectId: n.objectId, telescopeName: name });
    }
    const before = Math.floor(total / (HOURS_STEP * 3600));
    total += n.exposureSec;
    const after = Math.floor(total / (HOURS_STEP * 3600));
    if (after > before && within(n)) moments.push({ kind: 'hours', night: n.night, objectId: n.objectId, hours: after * HOURS_STEP });
  }
  return moments.sort((a, b) => a.night.localeCompare(b.night));
}

export interface HighlightInput {
  /** The period's imaged objects. */
  objects: { objectId: string; name: string; exposureSec: number; nights: number; thumbnailUrl: string; previewUrl: string; isReference: boolean }[];
  /** The processed pictures added in the period. */
  images: { objectId: string; objectName: string; path: string; addedAt: string; url: string | null; previewUrl: string | null }[];
  bestNights: { night: string; score: number | null; objects: { objectId: string; name: string }[] }[];
  favorites: ReadonlySet<string>;
}

export type Highlight = { objectId: string; objectName: string; url: string; previewUrl: string; favorite: boolean; isReference: boolean } & (
  | { kind: 'mostTime'; exposureSec: number }
  | { kind: 'mostNights'; nights: number }
  | { kind: 'favorite' }
  | { kind: 'bestNight'; night: string; score: number }
  | { kind: 'latest' }
);

/**
 * The pictures at the top of the page, each there for a stated reason and no object twice: the most time, the most
 * nights, the user's favorite, and the best-scoring night. A reason with nothing to show is left out.
 */
export function highlightsOf({ objects, images, bestNights, favorites }: HighlightInput): Highlight[] {
  const shown = images
    .flatMap(i => (i.url !== null && i.previewUrl !== null ? [{ ...i, url: i.url, previewUrl: i.previewUrl }] : []))
    .sort((a, b) => b.addedAt.localeCompare(a.addedAt));
  const used = new Set<string>();
  const tiles: Highlight[] = [];

  /** A favorite picture of the object, else its newest of the period, else the object's own picture. */
  const pictureOf = (objectId: string) => {
    const own = shown.filter(i => i.objectId === objectId);
    const pick = own.find(i => favorites.has(i.path)) ?? own[0];
    if (pick) return { url: pick.url, previewUrl: pick.previewUrl, favorite: favorites.has(pick.path), isReference: false };
    const object = objects.find(o => o.objectId === objectId);
    return object ? { url: object.thumbnailUrl, previewUrl: object.previewUrl, favorite: false, isReference: object.isReference } : null;
  };
  const add = (objectId: string, objectName: string, reason: { kind: 'mostTime'; exposureSec: number } | { kind: 'mostNights'; nights: number } | { kind: 'bestNight'; night: string; score: number }) => {
    const picture = pictureOf(objectId);
    if (!picture) return;
    used.add(objectId);
    tiles.push({ objectId, objectName, ...picture, ...reason });
  };

  const byTime = [...objects].sort((a, b) => b.exposureSec - a.exposureSec)[0];
  if (byTime && byTime.exposureSec > 0) add(byTime.objectId, byTime.name, { kind: 'mostTime', exposureSec: byTime.exposureSec });

  const byNights = [...objects].filter(o => !used.has(o.objectId) && o.nights > 1).sort((a, b) => b.nights - a.nights || b.exposureSec - a.exposureSec)[0];
  if (byNights) add(byNights.objectId, byNights.name, { kind: 'mostNights', nights: byNights.nights });

  const loved = shown.find(i => favorites.has(i.path) && !used.has(i.objectId));
  if (loved) {
    used.add(loved.objectId);
    tiles.push({ kind: 'favorite', objectId: loved.objectId, objectName: loved.objectName, url: loved.url, previewUrl: loved.previewUrl, favorite: true, isReference: false });
  }

  const best = bestNights.reduce<HighlightInput['bestNights'][number] | null>((top, n) => (n.score !== null && (top === null || n.score > (top.score ?? -1)) ? n : top), null);
  const onBest = best?.objects.find(o => !used.has(o.objectId));
  if (best && best.score !== null && onBest) add(onBest.objectId, onBest.name, { kind: 'bestNight', night: best.night, score: best.score });

  if (tiles.length === 0 && shown[0]) {
    const { objectId, objectName, url, previewUrl, path } = shown[0];
    tiles.push({ kind: 'latest', objectId, objectName, url, previewUrl, favorite: favorites.has(path), isReference: false });
  }
  return tiles;
}
