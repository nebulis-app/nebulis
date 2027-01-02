import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Keeps the page where it is when tabs swap in a panel of a different height. Changing tab from further down the page
 * can leave the page shorter than the scroll position (a tab with little in it, or one still loading), and the browser
 * then clamps scrollY. So `hold` is called just before the switch: while the page is scrolled, the panel is held tall
 * enough to keep that position. At the top of the page nothing is held, so a short tab has no dead space. The hold is
 * worked out again on every switch, and dropped when `key` changes (another night, another object).
 *
 * The hold is only there for the switch itself. Once the page scrolls, it shrinks to what the new position needs and
 * never grows back, so scrolling up takes the empty space under a short tab away instead of leaving it for good.
 */
export function useHoldScrollOnSwitch(key = '') {
  const panel = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState({ key, min: 0 });

  /** The panel height that keeps the window where it is now: the window's bottom, less everything but the panel. */
  const needed = useCallback(() => {
    const el = panel.current;
    if (!el) return 0;
    const rest = document.documentElement.scrollHeight - el.offsetHeight;
    return window.scrollY > 0 ? Math.max(0, Math.ceil(window.scrollY + window.innerHeight - rest)) : 0;
  }, []);

  const hold = useCallback(() => {
    setHeld({ key, min: needed() });
  }, [key, needed]);

  const holding = held.key === key && held.min > 0;
  useEffect(() => {
    if (!holding) return;
    const onScroll = () => {
      // Content taller than the hold needs none of it, so there is nothing to shrink and no reason to re-render. The
      // hold is left in place, not dropped: while a tab loads, the previous tab's long content is still on screen.
      const el = panel.current;
      if (!el || el.offsetHeight > parseFloat(el.style.minHeight)) return;
      const min = needed();
      setHeld(h => (h.key === key && min < h.min ? { key, min } : h));
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [holding, key, needed]);

  const holdStyle = holding ? { minHeight: held.min } : undefined;
  return { panel, holdStyle, hold };
}
