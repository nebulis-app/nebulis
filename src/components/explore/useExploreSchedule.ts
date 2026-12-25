/**
 * Tonight's planned blocks, by object, so an Explore card can keep saying an
 * object is on the plan after it was added.
 *
 * The card used to show a five-second note and then go back to "Plan tonight",
 * which read as if the add had been undone (and made a second click an accident
 * rather than a choice). Reading the plan back is the same answer the Wishlist
 * tab has always given, and the query key matches ExploreWishlist's, so the two
 * tabs share one request.
 *
 * The dark window arrives with the category counts (`/explore/categories`); no
 * second planner request is needed just to learn when tonight starts and ends.
 */
import { useMemo } from 'react';
import { skipToken, useQuery } from '@tanstack/react-query';
import { listPlannedSessions } from '../../lib/api/plannedSessions';
import { formatHm } from '../../lib/timeFormat';
import { heldFailure } from '../../lib/failedQuery';

export function useExploreSchedule(
  nightStart?: string | null,
  nightEnd?: string | null,
  observerTimezone?: string,
) {
  const sessionsQuery = useQuery({
    queryKey: ['planned-sessions', nightStart ?? null, nightEnd ?? null],
    queryFn: nightStart && nightEnd
      ? () => listPlannedSessions({ from: nightStart, to: nightEnd })
      : skipToken,
  });
  const sessions = useMemo(() => sessionsQuery.data ?? [], [sessionsQuery.data]);

  /** "22:30–00:00" for an object's first block, plus "+1" for each extra, so a
   *  card can say where its block landed. */
  const scheduledTimes = useMemo(() => {
    const byId = new Map<string, { start: number; end: number }[]>();
    for (const s of sessions) {
      const list = byId.get(s.objectId) ?? [];
      list.push({ start: new Date(s.startTime).getTime(), end: new Date(s.endTime).getTime() });
      byId.set(s.objectId, list);
    }
    const labels = new Map<string, string>();
    for (const [id, list] of byId) {
      list.sort((a, b) => a.start - b.start);
      const range = `${formatHm(new Date(list[0].start), observerTimezone)}–${formatHm(new Date(list[0].end), observerTimezone)}`;
      labels.set(id, list.length > 1 ? `${range} +${list.length - 1}` : range);
    }
    return labels;
  }, [sessions, observerTimezone]);

  return { scheduledTimes, query: heldFailure(sessionsQuery) };
}
