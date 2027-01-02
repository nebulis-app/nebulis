import { useQuery } from '@tanstack/react-query';
import { getSiteClimate } from '../lib/api/planner';

/** Ten years of clear nights at a site, and an object's clear hours there when one is given. */
export function useSiteClimate(siteId: string, maxCloudCover: number, object?: { ra: number; dec: number }) {
  return useQuery({
    queryKey: ['forecast-climate', siteId, maxCloudCover, object?.ra ?? null, object?.dec ?? null],
    queryFn: () => getSiteClimate(siteId, maxCloudCover, object),
    staleTime: 6 * 60 * 60_000,
    retry: 1,
    // Every few seconds while the archive is being fetched; now and then when a year is missing, since the server tries again.
    refetchInterval: q => {
      const data = q.state.data;
      if (!data) return false;
      return data.loading ? 4000 : data.yearsWithData < data.years.length ? 10 * 60_000 : false;
    },
  });
}
