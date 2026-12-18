import { useState } from 'react';
import { setUiSetting } from '../../lib/uiSettings';

/**
 * How large Home's panels are drawn, on top of the app-wide Interface size. Kept
 * in this browser only: the right value depends on the screen, not the account.
 */
export const HOME_SCALE_MIN = 0.8;
export const HOME_SCALE_MAX = 1.5;
export const HOME_SCALE_STEP = 0.1;

/** What the slider's 100% is drawn at. The panels' own sizes read small on a dense screen. */
export const HOME_BASE_ZOOM = 1.15;

const KEY = 'nebulis-home-tile-size';

function clamp(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  return Math.min(HOME_SCALE_MAX, Math.max(HOME_SCALE_MIN, Number(value.toFixed(1))));
}

export function useHomeScale(): [number, (next: number) => void] {
  const [scale, setState] = useState(() => {
    try { return clamp(Number(localStorage.getItem(KEY))); } catch { return 1; }
  });
  const setScale = (next: number) => {
    setState(clamp(next));
    try { setUiSetting(KEY, String(clamp(next))); } catch { /* the choice just won't persist */ }
  };
  return [scale, setScale];
}
