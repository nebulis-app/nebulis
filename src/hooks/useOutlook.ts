import { useQuery, skipToken } from '@tanstack/react-query';
import { getForecastOutlook } from '../lib/api/planner';

/** The 15-night ensemble outlook for a site, shared by the night list and the header. A response of another shape (an older
 *  server, a proxy page) counts as unavailable, never as a crash. */
export function useOutlook(siteId: string | null) {
  const query = useQuery({
    queryKey: ['forecast-outlook', siteId],
    queryFn: siteId ? () => getForecastOutlook(siteId) : skipToken,
    staleTime: 30 * 60_000,
    retry: 1,
  });
  const data = query.data && Array.isArray(query.data.nights) && Array.isArray(query.data.models) ? query.data : null;
  return { data, isLoading: query.isLoading, isError: query.isError };
}
