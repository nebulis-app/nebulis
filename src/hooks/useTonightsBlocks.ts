import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getPlannerTargets } from '../lib/api/planner';
import { listPlannedSessions, type PlannedSession } from '../lib/api/plannedSessions';
import { failedQueries, heldFailure, type QueryLike } from '../lib/failedQuery';

/**
 * The Planner's blocks for tonight at the active site, the same window and the same query key the Planner page uses, so the two share
 * one cache and a block added there shows here within the poll. Skipped blocks are left out: they are not sent to the telescope.
 */
export function useTonightsBlocks(enabled: boolean): { blocks: PlannedSession[]; timeZone: string | undefined; nightStart: string | null; isPending: boolean; readAt: number; failed: boolean; queries: QueryLike[] } {
  // Only the night's window is wanted from the planner call, so it asks the server to leave the targets out.
  const planner = useQuery({
    queryKey: ['control-night-window'],
    queryFn: () => getPlannerTargets({ windowOnly: true }),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const from = planner.data?.timelineStart ?? planner.data?.nightStart ?? null;
  const to = planner.data?.timelineEnd ?? planner.data?.nightEnd ?? null;
  const sessions = useQuery({
    queryKey: ['planned-sessions', from, to],
    queryFn: () => listPlannedSessions({ from: from as string, to: to as string }),
    enabled: enabled && from !== null && to !== null,
    refetchInterval: 30_000,
    retry: false,
  });
  const blocks = useMemo(
    () => (sessions.data ?? []).filter(s => !s.skipped).sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [sessions.data],
  );
  const queries = [heldFailure(planner), heldFailure(sessions)];
  // Without the plan, `blocks` is `[]` without meaning "nothing planned".
  const failed = failedQueries(queries).length > 0;
  return { failed, queries, blocks, timeZone: planner.data?.observerTimezone ?? undefined, nightStart: planner.data?.nightStart ?? null, isPending: planner.isPending || sessions.isPending, readAt: sessions.dataUpdatedAt };
}
