import { useLayoutEffect, useRef, useState } from 'react';

/**
 * The width of an element in CSS pixels, kept current as it resizes; 0 before the first measurement.
 * Pass `ready` when the element only appears later (after its data has loaded), so it is measured then.
 */
export function useMeasuredWidth<T extends HTMLElement>(ready = true) {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(entries => setWidth(Math.round(entries[0]?.contentRect.width ?? 0)));
    ro.observe(el);
    setWidth(Math.round(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, [ready]);

  return [ref, width] as const;
}
