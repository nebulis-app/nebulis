import { useCallback, useState } from 'react';
import { setUiSetting } from '../lib/uiSettings';

/**
 * Whether a page's hero banner is folded to its slim bar, remembered per page.
 *
 * The key is a short page name ("backup"), stored as
 * `nebulis-<page>-hero-collapsed` so each banner keeps its own state: someone
 * who wants one page's figures out of the way may still want another's open.
 * Storage can be missing or throw (private mode), in which case the
 * choice simply does not persist.
 */
function storageKey(page: string): `nebulis-${string}-hero-collapsed` {
  return `nebulis-${page}-hero-collapsed`;
}

/** Banners start folded until the person opens one. */
const DEFAULT_COLLAPSED = true;

function read(page: string): boolean {
  try {
    const own = localStorage.getItem(storageKey(page));
    if (own !== null) return own === '1';
  } catch { /* fall through to the default */ }
  return DEFAULT_COLLAPSED;
}

export function useCollapsedHero(page: string): [boolean, (next: boolean) => void] {
  const [collapsed, setCollapsedState] = useState(() => read(page));
  const setCollapsed = useCallback((next: boolean) => {
    setCollapsedState(next);
    try { setUiSetting(storageKey(page), next ? '1' : '0'); } catch { /* the choice just won't persist */ }
  }, [page]);
  return [collapsed, setCollapsed];
}
