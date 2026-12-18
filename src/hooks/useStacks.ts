import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { listStacks, type StackRun } from '../lib/api/stacks';

const isActive = (run: StackRun) => run.state === 'queued' || run.state === 'running';

export const stacksKey = (objectId: string) => ['stacks', objectId];

/** An object's stacks, newest first. Asks the server every 2 seconds while one is waiting or running, and not otherwise. */
export function useStacks(objectId: string): { runs: StackRun[]; active: StackRun[] } {
  const { data } = useQuery({
    queryKey: stacksKey(objectId),
    queryFn: () => listStacks(objectId),
    enabled: !!objectId,
    refetchInterval: query => (query.state.data?.some(isActive) ? 2000 : false),
  });
  return useMemo(() => ({ runs: data ?? [], active: (data ?? []).filter(isActive) }), [data]);
}
