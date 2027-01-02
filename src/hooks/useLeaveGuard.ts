import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

/**
 * Holds a click on a link to another page of the app while there is unsaved work, so the page can ask first, and has
 * the browser ask before a reload or a closed tab. The router is a BrowserRouter, which has no blocker, so the
 * browser's own Back button is not held, nor is a page opened by code, such as from search.
 *
 * `sameAddressKeeps` is for a page that keeps its unsaved work while only its query changes, as Settings does between
 * its own pages.
 */
export function useLeaveGuard(active: boolean, { sameAddressKeeps = false }: { sameAddressKeeps?: boolean } = {}) {
  const navigate = useNavigate();
  const [target, setTarget] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element | null)?.closest?.('a[href]');
      if (!(link instanceof HTMLAnchorElement) || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && (sameAddressKeeps || (url.search === window.location.search && url.hash))) return;
      e.preventDefault();
      e.stopPropagation();
      setTarget(url.pathname + url.search + url.hash);
    };
    const onUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    // Capture, so this runs before the router's own handler on the link.
    document.addEventListener('click', onClick, true);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [active, sameAddressKeeps]);

  return {
    asking: target !== null,
    stay: () => setTarget(null),
    leave: () => {
      if (target === null) return;
      setTarget(null);
      navigate(target);
    },
  };
}
