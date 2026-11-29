import { useEffect, useState } from 'react';

/**
 * Render a long grid a screenful at a time.
 *
 * A library of several hundred objects, or a gallery of a few thousand pictures, used to mount every card at once:
 * tens of thousands of DOM nodes before the first paint, and again on every filter change. This hands back how many
 * items to render now and a callback ref for a marker placed after the last one; the count grows by `step` whenever the marker
 * comes within a couple of screens of the viewport, so scrolling never reaches an unrendered edge.
 *
 * When the list changes (a filter, a search, a new sort) the count goes back to one step, since the new list starts
 * at the top. "Changes" is judged by length and by the first and last item, not by the array's identity: a caller
 * that rebuilds an equal array on every render (a `useMemo` fed by a `= []` default while a query loads) would
 * otherwise reset on every render, and resetting during render is a loop.
 */
export function useProgressiveList<T>(items: readonly T[], step: number) {
  const [count, setCount] = useState(step);
  // Reset during render (React's "adjust state when a value changes" pattern), not in an effect, so the first
  // render of a new list is already the short one.
  const [shown, setShown] = useState<{ length: number; first: T | undefined; last: T | undefined }>(
    () => ({ length: items.length, first: items[0], last: items[items.length - 1] }),
  );
  if (shown.length !== items.length || shown.first !== items[0] || shown.last !== items[items.length - 1]) {
    setShown({ length: items.length, first: items[0], last: items[items.length - 1] });
    setCount(step);
  }

  // The marker element, held in state (a callback ref) so the effect runs when it mounts.
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null);
  // No observer (an old browser, a test DOM): show everything rather than strand the rest.
  const canObserve = typeof IntersectionObserver !== 'undefined';
  const hasMore = canObserve && count < items.length;
  useEffect(() => {
    const el = sentinel;
    if (!el || !hasMore) return;
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) setCount(c => c + step);
    }, { rootMargin: '1500px 0px' });
    io.observe(el);
    return () => io.disconnect();
    // `count` is a dependency on purpose: after each step the observer is rebuilt, so a marker that is still in
    // range (a tall window, a short step) fires again instead of waiting for a scroll.
  }, [sentinel, hasMore, step, count]);

  return { visible: hasMore ? items.slice(0, count) : items, hasMore, setSentinel };
}
