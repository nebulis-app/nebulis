import { useQuery, skipToken } from '@tanstack/react-query';
import { getSiteClimate, type SiteClimate } from '../lib/api/planner';
import { storedClimateCloud } from '../lib/climate';

/** The climate for one object at one site; shared by the facts and the bars so they make one request. */
export function useObjectClimate(siteId: string | null | undefined, ra: number | null | undefined, dec: number | null | undefined) {
  const cloud = storedClimateCloud(siteId ?? null);
  return useQuery({
    queryKey: ['forecast-climate', siteId, cloud, ra, dec],
    queryFn: siteId && ra != null && dec != null ? () => getSiteClimate(siteId, { maxCloudCover: cloud, ra, dec }) : skipToken,
    staleTime: 6 * 60 * 60_000,
    retry: 1,
    refetchInterval: q => ((q.state.data as SiteClimate | undefined)?.loading ? 4000 : false),
  });
}
