import { useQuery } from '@tanstack/react-query';
import { getImportStatus } from '../../lib/api/library';

/** The import status, shared with the header's sync indicator; polled faster only while a sync from here is under way. */
export function useImportStatus(fast: boolean) {
  return useQuery({ queryKey: ['import-status'], queryFn: getImportStatus, refetchInterval: fast ? 2000 : 15_000 });
}
