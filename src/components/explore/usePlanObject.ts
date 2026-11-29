import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getPlannerTargets } from '../../lib/api/planner';
import { createPlannedSession, listPlannedSessions } from '../../lib/api/plannedSessions';
import { blockMinutesFor, findDefaultBlock } from '../planner/planSlot';

export interface PlanTarget {
  objectId: string;
  name: string;
  /** Decimal hours. */
  ra: number;
  /** Decimal degrees. */
  dec: number;
  /** An explicit block length. Wins over the goal. */
  durationMinutes?: number;
  /** What the object's integration goal still needs; sets the length when no explicit one is given. */
  goalRemainingSec?: number | null;
}

export type PlanResult =
  | { ok: true; start: Date; end: Date; timeZone?: string }
  | { ok: false; reason: 'noWindow' | 'noRoom' | 'failed' };

/**
 * Drops one default-length block for an object into the best free spot of a
 * night's dark window: tonight when `date` is omitted, otherwise that evening
 * (YYYY-MM-DD, as returned by /explore/next-good-nights).
 *
 * Non-destructive by construction: the slot search treats every session
 * already on that night as busy, so an existing plan is worked around rather
 * than replaced, and no Replace/Add/Cancel prompt is needed. Mirrors the
 * Wishlist page's quick-add, which this lets Explore share.
 */
export function usePlanObject(siteId: string | null) {
  const queryClient = useQueryClient();

  return useCallback(async (target: PlanTarget, date?: string): Promise<PlanResult> => {
    try {
      const planner = await queryClient.fetchQuery({
        queryKey: ['planner-targets', 'explore-plan', siteId, date ?? 'tonight'],
        queryFn: () => getPlannerTargets({ ...(siteId ? { siteId } : {}), ...(date ? { date } : {}) }),
        staleTime: 60_000,
      });
      const { nightStart, nightEnd, observerLat, observerLon } = planner;
      if (!nightStart || !nightEnd || observerLat == null || observerLon == null) return { ok: false, reason: 'noWindow' };

      const existing = await listPlannedSessions({ from: nightStart, to: nightEnd });
      const busy = existing.map(x => ({ start: new Date(x.startTime).getTime(), end: new Date(x.endTime).getTime() }));
      const block = findDefaultBlock({
        ra: target.ra, dec: target.dec, lat: observerLat, lon: observerLon,
        nightStart, nightEnd, busy, moonIllumination: planner.moonIllumination,
        durationMinutes: target.durationMinutes
          ?? blockMinutesFor(target.goalRemainingSec, (new Date(nightEnd).getTime() - new Date(nightStart).getTime()) / 60_000),
      });
      if (!block) return { ok: false, reason: 'noRoom' };
      const { start, end } = block;

      await createPlannedSession({
        objectId: target.objectId,
        objectName: target.name,
        ra: target.ra,
        dec: target.dec,
        startTime: start.toISOString(),
        endTime: end.toISOString(),
      });
      await queryClient.invalidateQueries({ queryKey: ['planned-sessions'] });
      return { ok: true, start, end, timeZone: planner.observerTimezone ?? undefined };
    } catch {
      return { ok: false, reason: 'failed' };
    }
  }, [queryClient, siteId]);
}
