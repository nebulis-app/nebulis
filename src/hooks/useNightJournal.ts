import { useQuery } from '@tanstack/react-query';
import { listJournal } from '../lib/api/journal';
import { JOURNAL_QUERY_KEY } from '../lib/logbook';

/** A night's journal entries: the night page's Logbook tab and its count read the same query. */
export function useNightJournal(night: string) {
  return useQuery({
    queryKey: [...JOURNAL_QUERY_KEY, 'night', night],
    queryFn: () => listJournal({ night }),
    enabled: !!night,
    staleTime: 30_000,
  });
}
