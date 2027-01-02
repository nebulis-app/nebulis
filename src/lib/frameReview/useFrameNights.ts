import { queryOptions, useQuery } from '@tanstack/react-query';
import { getFrameNights, type NightQueueReport } from '../api/frameAnalysis';
import { queueOf, type NightQueue } from './logic';

type NightAnswer = NightQueueReport | { date: string; error: string };

const isPending = (night: NightAnswer): boolean => !('error' in night) && night.pending > 0;

/**
 * The review queue of some nights of an object, in one request. Under the `frame-analysis` key of the object, so
 * anything that invalidates the object's reports (a decision, a delete) refreshes it too, and every caller that asks
 * for the same nights (the nights list, the banner's next step) shares one request. Cheap on the server, so it is read
 * fresh on every visit rather than kept for half a minute.
 */
export function useFrameNights(objectId: string, dates: string[], enabled = true, includeVariants = true) {
  return useQuery(frameNightsQuery(objectId, dates, enabled, includeVariants));
}

/** The query behind `useFrameNights`, for a caller that asks about several objects at once. */
export function frameNightsQuery(objectId: string, dates: string[], enabled = true, includeVariants = true) {
  return queryOptions({
    // A night page asks about its own folder only, under its own key so the two answers never mix.
    queryKey: includeVariants ? ['frame-analysis', objectId, 'nights', dates] : ['frame-analysis', objectId, 'nights', dates, 'own'],
    queryFn: ({ signal }) => getFrameNights(objectId, dates, { includeVariants, signal }),
    enabled: enabled && dates.length > 0,
    staleTime: 0,
    // A night the worker is still measuring keeps moving while the page is open; without this the
    // row would say "Measuring 3 of 20" until the next visit.
    // `nights` can be missing from an answer that is not the server's (a proxy's page, a mock): treat it as idle.
    refetchInterval: query => (query.state.data?.nights?.some(isPending) ? 1500 : false),
  });
}

/** One object's whole queue: what is left to decide and where to start. */
export interface ObjectReviewState {
  /** Frames carrying a finding with no decision, over every night asked. */
  toDecide: number;
  /** The night with the most left (the newest on a tie), or null when nothing is. */
  nextNight: string | null;
  /** Every night measured, every finding answered, and at least one frame measured (or the night is one that is never
   *  graded): ready to stack. */
  allDecided: boolean;
  /** Every night has answered, one way or the other. */
  settled: boolean;
}

export function reviewStateOf(nights: readonly NightAnswer[] | undefined, expected: number): ObjectReviewState {
  const queues = new Map<string, NightQueue>();
  let failed = 0;
  for (const night of nights ?? []) {
    if ('error' in night) failed += 1;
    else queues.set(night.date, queueOf(night));
  }
  const list = [...queues.entries()];
  const toDecide = list.reduce((sum, [, q]) => sum + q.toDecide, 0);
  let nextNight: string | null = null;
  let most = 0;
  for (const [date, q] of list) {
    if (q.toDecide > most) { most = q.toDecide; nextNight = date; }
  }
  const settled = queues.size + failed >= expected && expected > 0;
  const allDecided = settled && failed === 0 && toDecide === 0 && list.every(([, q]) => q.complete && (q.measured > 0 || !q.graded));
  return { toDecide, nextNight, allDecided, settled };
}
