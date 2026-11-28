import { useEffect } from 'react';

/**
 * Stops the page behind a dialog from scrolling. Locks <html>, which owns the window's scrollbar. Not <body>: overflow
 * there makes it a scroll container, which would unstick the nav and every other sticky element behind the backdrop
 * while the dialog is open.
 *
 * Locks are counted. A dialog opened from another dialog (a picture viewer inside an object card, a confirmation inside
 * a form) takes a second lock, and the page only scrolls again when the last one is released. Without the count the
 * inner dialog's close would unlock the page under the outer one.
 */
let locks = 0;
let saved: { html: string } | null = null;

/** Take one lock. Returns the function that releases it; releasing twice is harmless. */
export function lockBodyScroll(): () => void {
  const { documentElement: html } = document;
  if (locks === 0) {
    saved = { html: html.style.overflow };
    html.style.overflow = 'hidden';
  }
  locks++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    locks--;
    if (locks === 0 && saved) {
      html.style.overflow = saved.html;
      saved = null;
    }
  };
}

export function useBodyScrollLock(active = true): void {
  useEffect(() => {
    if (!active) return undefined;
    return lockBodyScroll();
  }, [active]);
}
