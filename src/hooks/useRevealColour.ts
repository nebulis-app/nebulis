/**
 * The escape hatch for red-light mode.
 *
 * Night mode deliberately collapses every photograph into the red ladder.
 * That is right beside a telescope and wrong when the photograph itself is the
 * thing being examined, so the object page can temporarily lift the filter.
 * The state lives on <html> (`.reveal-colour`) rather than in a component, so
 * the CSS rule that dims images is the one place that decides; it is removed on
 * unmount, which means leaving the object page restores red light without the
 * next page having to know anything happened.
 */
import { useCallback, useEffect, useState } from 'react';

export function useRevealColour() {
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('reveal-colour', revealed);
    return () => root.classList.remove('reveal-colour');
  }, [revealed]);

  const toggle = useCallback(() => setRevealed(v => !v), []);
  return [revealed, toggle] as const;
}
