import { useQuery } from '@tanstack/react-query';
import { getStorageForecast, type StorageForecast } from '../lib/api/seestarScope';

/** The forecast is about where the telescope's storage is heading, so once a minute is plenty. */
const FORECAST_POLL_MS = 60_000;

/**
 * Minutes of imaging left on the telescope's storage, for an exposure. Asked once a minute while the page is open; null until the
 * server answers (and when the telescope cannot be read, which the page already says in its own way).
 */
export function useStorageForecast(id: string, exposureS: number, enabled: boolean): StorageForecast | null {
  const query = useQuery({
    queryKey: ['seestar-storage-forecast', id, exposureS],
    queryFn: () => getStorageForecast(id, exposureS),
    enabled,
    refetchInterval: FORECAST_POLL_MS,
    staleTime: 30_000,
    retry: false,
  });
  return query.data ?? null;
}
