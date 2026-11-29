import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getSites, getActiveSite, setActiveSite } from '../lib/api/sites';

interface Options {
  /** How long the site list and active site may be reused. */
  staleTime?: number;
  /** Pages that watch for edits from another tab (Planner, Forecast) pass an
   *  interval and get a fresh read every time. */
  refetchInterval?: number;
}

/**
 * The observing location the forward-looking pages compute for: the Planner,
 * the Sky Forecast, Explore's visibility and the telescope's "best now".
 *
 * This is a view of `appSettings.activeSiteId`, not a preference owned by any
 * one page. The top-nav picker is the only writer; every page reads the same
 * query so switching there updates all of them together. A recorded session
 * never consults this value — `sessionLocation()` on the server resolves a
 * session from its own `siteId`, then its FITS coordinates, then the default
 * site, so changing where you are tonight cannot move a past capture.
 */
export function useActiveSite({ staleTime = 60_000, refetchInterval }: Options = {}) {
  const queryClient = useQueryClient();

  const sitesQuery = useQuery({
    queryKey: ['sites'],
    queryFn: getSites,
    staleTime: refetchInterval == null ? staleTime : 0,
    ...(refetchInterval == null ? {} : { refetchInterval }),
  });
  const activeQuery = useQuery({
    queryKey: ['active-site'],
    queryFn: getActiveSite,
    staleTime: refetchInterval == null ? staleTime : 0,
    ...(refetchInterval == null ? {} : { refetchInterval }),
  });

  const switchMutation = useMutation({
    mutationFn: (siteId: string) => setActiveSite(siteId),
    onSuccess: (site) => {
      // Show the new pick at once, then confirm it from the server. Pages key
      // their requests by this id, so the swap re-runs their queries.
      queryClient.setQueryData(['active-site'], site);
      queryClient.invalidateQueries({ queryKey: ['active-site'] });
      queryClient.invalidateQueries({ queryKey: ['sites'] });
      queryClient.invalidateQueries({ queryKey: ['settings'] });
    },
  });

  const sites = sitesQuery.data ?? [];
  const site = sites.find(s => s.id === activeQuery.data?.id) ?? activeQuery.data ?? null;
  const ready = sitesQuery.isSuccess && activeQuery.isSuccess;

  return {
    sites,
    site,
    siteId: site?.id ?? null,
    ready,
    /** True only while the first read is in flight, so a caller can hold its
     *  own queries without treating a failed read as "still loading". */
    loading: sitesQuery.isLoading || activeQuery.isLoading,
    /** Neither read has settled: the location is not known yet, so no page
     *  should claim that none is set. */
    pending: !ready && !(sitesQuery.isError || activeQuery.isError),
    switchSite: (siteId: string) => switchMutation.mutate(siteId),
    switching: switchMutation.isPending,
  };
}
