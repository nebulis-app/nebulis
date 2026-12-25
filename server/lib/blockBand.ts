/**
 * The filter type a planned block will most likely be shot through, when nobody picked one. The planner suggests an
 * object by the band its type is usually shot in (`tonightMoon.ts`, `autoPlan.ts`), so the block has to be judged by the
 * same one: judging it as broadband marked good nebula blocks red on every moonlit night.
 */
import { bandForObjectType } from './filterBands.js';
import { getCatalogEntry } from './catalogLookup.js';
import { canShootNarrowband } from './trainRate.js';
import type { FilterBand } from './moonProximity.js';

/** Answers for one request: what a telescope can shoot is looked up once per telescope. `forced` is the person's own answer. */
export function createBlockBandResolver(forced?: boolean): (block: { band?: FilterBand | null; objectId?: string | null; telescopeId?: string | null }) => FilterBand {
  const capable = new Map<string, boolean>();
  const shootsNarrowband = (telescopeId: string | null): boolean => {
    if (forced !== undefined) return forced;
    const key = telescopeId ?? '';
    let answer = capable.get(key);
    if (answer === undefined) {
      answer = canShootNarrowband(telescopeId);
      capable.set(key, answer);
    }
    return answer;
  };
  return ({ band, objectId, telescopeId }) => {
    if (band) return band;
    if (!objectId || bandForObjectType(getCatalogEntry(objectId)?.type) === 'broadband') return 'broadband';
    return shootsNarrowband(telescopeId ?? null) ? 'narrowband' : 'broadband';
  };
}
