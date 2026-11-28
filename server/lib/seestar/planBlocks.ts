/**
 * Turning the planner's session ids into the blocks a plan runs. Pure apart from the session lookup.
 */
import { getById, type PlannedSession } from '../plannedSessions.js';
import { bandForFilterName, bandForObjectType } from '../filterBands.js';
import { getCatalogEntry } from '../catalogLookup.js';
import type { PlanRunBlock } from './controlTypes.js';

const catalogTypeOf = (objectId: string): string | undefined => getCatalogEntry(objectId)?.type;

/**
 * Whether the telescope's LP (dual-band) filter goes in for this block. First answer wins: the band of the block's filter name, then
 * the band stored on the block, then the object's catalog type. An object the catalog does not know gets no filter.
 */
export function wantsLightPollutionFilter(
  s: Pick<PlannedSession, 'filter' | 'filterBand' | 'objectId'>,
  typeOf: (objectId: string) => string | undefined = catalogTypeOf,
): boolean {
  const band = bandForFilterName(s.filter) ?? s.filterBand;
  if (band) return band === 'narrowband';
  const type = typeOf(s.objectId);
  return type !== undefined && bandForObjectType(type) === 'narrowband';
}

/** The blocks to run from the planner's session ids: the ones that exist and were not marked skipped, in time order. */
export function blocksFromSessions(ids: number[], lookup: (id: number) => PlannedSession | undefined = getById, typeOf?: (objectId: string) => string | undefined): PlanRunBlock[] {
  const blocks: PlanRunBlock[] = [];
  for (const id of new Set(ids)) {
    const s = lookup(id);
    if (!s || s.skipped) continue;
    const startMs = Date.parse(s.startTime);
    const endMs = Date.parse(s.endTime);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
    blocks.push({ sessionId: s.id, objectId: s.objectId, objectName: s.objectName, raHours: s.ra, decDeg: s.dec, startMs, endMs, filter: s.filter, band: s.filterBand, framingSetup: s.framingSetup, lightPollutionFilter: wantsLightPollutionFilter(s, typeOf) });
  }
  return blocks.sort((a, b) => a.startMs - b.startMs);
}
