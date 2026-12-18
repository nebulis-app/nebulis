import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getLibrarySessions } from '../lib/api/library';

/** The nights of an object that have sub-frames, newest first, and which of them are ticked. Stack and Export for stacking share it. */
export function useStackableNights(objectId: string, initialNights?: string[]) {
  // null = every night (the default); a set once the user unticks one.
  const [picked, setPicked] = useState<Set<string> | null>(() => (initialNights && initialNights.length > 0 ? new Set(initialNights) : null));
  const { data: sessions } = useQuery({
    queryKey: ['library-sessions', objectId],
    queryFn: () => getLibrarySessions(objectId),
  });
  const nights = useMemo(
    () => (sessions ?? [])
      .filter(s => s.subFrameCount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(s.date))
      .sort((a, b) => b.date.localeCompare(a.date)),
    [sessions],
  );
  const dates = useMemo(
    () => nights.map(s => s.date).filter(d => picked === null || picked.has(d)).sort(),
    [nights, picked],
  );
  const allPicked = dates.length === nights.length;
  return {
    loaded: !!sessions,
    nights,
    /** The ticked nights, oldest first. */
    dates,
    toggle: (date: string) => setPicked(prev => {
      const next = new Set(prev ?? nights.map(s => s.date));
      if (next.has(date)) next.delete(date); else next.add(date);
      return next;
    }),
    allPicked,
    toggleAll: () => setPicked(allPicked ? new Set() : null),
  };
}
