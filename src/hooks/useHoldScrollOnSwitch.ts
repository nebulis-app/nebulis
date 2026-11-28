import { useCallback, useRef, useState } from 'react';

/**
 * Keeps the page where it is when tabs swap in a panel of a different height. Changing tab from further down the page
 * can leave the page shorter than the scroll position (a tab with little in it, or one still loading), and the browser
 * then clamps scrollY. So `hold` is called just before the switch: while the page is scrolled, the panel is held tall
 * enough to keep that position. At the top of the page nothing is held, so a short tab has no dead space. The hold is
 * worked out again on every switch, and dropped when `key` changes (another night, another object).
 */
export function useHoldScrollOnSwitch(key = '') {
  const panel = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState({ key, min: 0 });
  const hold = useCallback(() => {
    const el = panel.current;
    const y = window.scrollY;
    const rest = el ? document.documentElement.scrollHeight - el.offsetHeight : 0;
    setHeld({ key, min: el && y > 0 ? Math.max(0, Math.ceil(y + window.innerHeight - rest)) : 0 });
  }, [key]);
  const holdStyle = held.key === key && held.min ? { minHeight: held.min } : undefined;
  return { panel, holdStyle, hold };
}
