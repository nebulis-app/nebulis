/**
 * The most good hours each object gets in one night at a place, over a year. It is what makes a night "one of its best".
 * One night a week is looked at: 52 nights for 5,500 objects is about a second of work, done in the background in small
 * pieces, once per place, and kept until the place's position, limits, imaging window or sky change.
 */
import crypto from 'crypto';
import db from '../db.js';
import { getPlannerCatalog } from '../dsoCatalog.js';
import { getNightWindow } from '../astroCalc.js';
import { resolvePlannerDarkWindow } from '../plannerNight.js';
import type { ExploreSiteContext } from '../explore/visibility.js';
import { log } from '../logger.js';
import { buildNightGrid, goodRates, usesNarrowband } from './goodHours.js';

export type RankSite = ExploreSiteContext & { bortle: number | null };

const getStmt = db.prepare<[string, number], { good: string }>('SELECT good FROM bestYear WHERE siteKey = ? AND narrowband = ?');
const putStmt = db.prepare<[string, number, string, string]>(
  'INSERT INTO bestYear (siteKey, narrowband, good, computedAt) VALUES (?, ?, ?, ?) ON CONFLICT(siteKey, narrowband) DO UPDATE SET good = excluded.good, computedAt = excluded.computedAt',
);
/** Raise when good hours are worked out differently, so every place is looked at again. */
const VERSION = 1;
/** Any year does: the Sun comes back to the same place. A fixed one keeps the answer the same from year to year. */
const YEAR = 2026;
const KEEP_IN_MEMORY = 6;
const BATCH = 100;
/** Year calculations waiting or running. A place asked about while it is full is worked out the next time. */
const MAX_PENDING = 4;
/** Coordinates that are not a saved site share an answer this many degrees wide: the best night barely changes over it. */
const PASSING_GRID_DEG = 0.5;

const memory = new Map<string, Map<string, number>>();
const running = new Map<string, Promise<void>>();
let last: Promise<void> = Promise.resolve();

function placeOf(site: RankSite): RankSite {
  if (!site.siteKey.startsWith('transient')) return site;
  const round = (n: number) => Math.round(n / PASSING_GRID_DEG) * PASSING_GRID_DEG;
  return { ...site, lat: round(site.lat), lon: round(site.lon) };
}

const keyOf = (s: RankSite) => crypto.createHash('sha1')
  .update(JSON.stringify([VERSION, s.lat, s.lon, s.minAlt, s.horizonProfile ?? null, s.window ?? null, s.bortle])).digest('hex');

/** Each entry's best night of the year at a place. Exported for the golden answers the standalone apps are held to. */
export async function workOut(site: RankSite, narrowbandCapable: boolean, catalog = getPlannerCatalog()): Promise<Map<string, number>> {
  const best = new Map<string, number>();
  for (let week = 0; week < 52; week++) {
    const noon = new Date(Date.UTC(YEAR, 0, 1 + 7 * week, 12) - site.lon / 15 * 3_600_000);
    const dark = resolvePlannerDarkWindow(getNightWindow(noon, site.lat, site.lon, site.window));
    if (!dark) continue;
    const grid = buildNightGrid(site, dark.start, dark.end);
    for (let i = 0; i < catalog.length; i++) {
      if (i % BATCH === 0) await new Promise<void>(r => setImmediate(r));
      const e = catalog[i]!;
      const { goodHours } = goodRates(grid, e, { narrowband: usesNarrowband(e.type, narrowbandCapable), minAlt: site.minAlt, horizonProfile: site.horizonProfile });
      if (goodHours > (best.get(e.id) ?? 0)) best.set(e.id, goodHours);
    }
  }
  return best;
}

function remember(key: string, value: Map<string, number>): Map<string, number> {
  if (memory.size >= KEEP_IN_MEMORY) memory.delete(memory.keys().next().value!);
  memory.set(key, value);
  return value;
}

/** Null until it has been worked out; asking starts that. `yearBestReady` waits for it. */
export function yearBestFor(asked: RankSite, narrowbandCapable: boolean): Map<string, number> | null {
  const site = placeOf(asked);
  const siteKey = keyOf(site);
  const key = `${siteKey}|${narrowbandCapable}`;
  const known = memory.get(key);
  if (known) return known;
  const row = getStmt.get(siteKey, narrowbandCapable ? 1 : 0);
  if (row) return remember(key, new Map(Object.entries(JSON.parse(row.good) as Record<string, number>)));
  if (!running.has(key) && running.size < MAX_PENDING) {
    const work = last.then(() => workOut(site, narrowbandCapable)).then(best => {
      const rounded = new Map([...best].map(([id, h]) => [id, Math.round(h * 100) / 100]));
      // A phone's own position is asked about a few times and never again; only a saved place is worth keeping.
      if (!site.siteKey.startsWith('transient')) putStmt.run(siteKey, narrowbandCapable ? 1 : 0, JSON.stringify(Object.fromEntries(rounded)), new Date().toISOString());
      remember(key, rounded);
    }).catch((err: unknown) => {
      log.warn({ err: err instanceof Error ? err.message : String(err) }, '[best] best nights of the year failed');
    }).finally(() => { running.delete(key); });
    last = work;
    running.set(key, work);
  }
  return null;
}

export async function yearBestReady(): Promise<void> {
  await Promise.all(running.values());
}
