import { useCallback, useRef } from 'react';

interface Mutation<V> {
  mutate: (variables: V, options?: { onSettled?: () => void }) => void;
}

/**
 * `mutate` that ignores a second call until the first has its answer. For anything that makes a new thing: `isPending`
 * only disables the button after the next render, so a double click or a held Enter key sent the request twice and made
 * two. A ref is set in the same moment as the first press.
 */
export function useMutateOnce<V = void>({ mutate }: Mutation<V>): (variables: V) => void {
  const running = useRef(false);
  return useCallback((variables: V) => {
    if (running.current) return;
    running.current = true;
    mutate(variables, { onSettled: () => { running.current = false; } });
  }, [mutate]);
}
