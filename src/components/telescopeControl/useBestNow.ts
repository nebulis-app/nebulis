/**
 * The one reading behind Best right now, the Tonight card and Other good targets: the planner's targets at the active
 * site's own minimum altitude, and whether it is dark enough to offer any of them. The three share one cache entry, so
 * the altitude is part of its key.
 */
import { useQuery } from '@tanstack/react-query';
import { getPlannerTargets } from '../../lib/api/planner';
import { getActiveSite } from '../../lib/api/sites';
import { BEST_NOW_MIN_ALT, bestNowSky, bestNowWindow } from '../../lib/bestNow';
import { formatHm } from '../../lib/timeFormat';

/** The active site's minimum altitude, degrees. */
export function useSiteMinAlt(): number {
  const site = useQuery({ queryKey: ['active-site'], queryFn: getActiveSite, staleTime: 5 * 60_000 });
  return site.data?.minAlt ?? BEST_NOW_MIN_ALT;
}

export function useBestNow({ enabled = true, retry }: { enabled?: boolean; retry?: false } = {}) {
  const minAlt = useSiteMinAlt();
  // Altitudes are as of the reading, so it is read again every minute: what is high now changes while the page stays open.
  const planner = useQuery({
    queryKey: ['control-best-now', minAlt],
    queryFn: () => getPlannerTargets({ minAlt, limit: 60 }),
    enabled,
    refetchInterval: 60_000,
    staleTime: 30_000,
    ...(retry === false ? { retry } : {}),
  });
  const readAt = planner.dataUpdatedAt;
  const { darkStart, darkEnd } = bestNowWindow(planner.data);
  const sky = planner.data ? bestNowSky(readAt, darkStart, darkEnd) : 'dark';
  return {
    planner, minAlt, readAt, darkStart, darkEnd,
    /** The `telescopeControl.best` message that stands in for the list outside the dark window, or null when it is dark. */
    notDark: sky === 'dark' ? null : {
      key: sky === 'beforeDark' ? 'telescopeControl.best.notDarkYet' : 'telescopeControl.best.darkOver',
      values: sky === 'beforeDark' && darkStart ? { time: formatHm(new Date(darkStart), planner.data?.observerTimezone ?? undefined) } : {},
    },
  };
}
