import { useQuery } from '@tanstack/react-query';
import { getAllTelescopeStatus } from '../../lib/api/telescopes';
import { hasControlScope } from './homeDashboards';

/**
 * Whether a configured Seestar is set up, or `undefined` until the telescopes load (or if they can't be read). It shares the
 * app shell's query, so it costs no extra request, and it asks even when no widget on the board does.
 */
export function useControlScope(): boolean | undefined {
  const query = useQuery({
    queryKey: ['telescope-status-all'],
    queryFn: getAllTelescopeStatus,
    staleTime: 25_000,
    refetchInterval: 30_000,
  });
  return query.data ? hasControlScope(query.data) : undefined;
}
