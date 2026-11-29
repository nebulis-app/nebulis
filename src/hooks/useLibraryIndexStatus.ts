import { useQuery } from '@tanstack/react-query';
import { getLibraryIndexStatus, type LibraryIndexStatus } from '../lib/api/library';

/** True while the server is still building the index for some folders. */
export function isIndexing(status: LibraryIndexStatus | undefined): boolean {
  return !!status && (status.running || (status.objectsTotal > 0 && status.objectsIndexed < status.objectsTotal));
}

/**
 * The library index's state. Polls every few seconds while a pass runs or folders are still being indexed, and
 * stays quiet otherwise. Failing to load it is not an error worth showing: the pages read fine without it.
 */
export function useLibraryIndexStatus() {
  return useQuery({
    queryKey: ['library-index-status'],
    queryFn: getLibraryIndexStatus,
    staleTime: 10_000,
    retry: false,
    refetchInterval: query => (isIndexing(query.state.data) ? 3000 : false),
  });
}
