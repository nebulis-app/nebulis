import { useEffect, useState } from 'react';

/** Marks a card the column may leave out. A lower number is more important and goes last. */
export const FIT_ATTR = 'data-fit';
const HIDDEN_ATTR = 'data-fit-hidden';
/**
 * Set on the column when every card it may leave out is gone and the rest still does not fit. A card that must stay whole while there
 * is something else to drop (the mission card) lets itself shrink and scroll only under this attribute.
 */
export const EXHAUSTED_ATTR = 'data-fit-exhausted';

/**
 * Keeps a fixed-height column from scrolling: every child marked `data-fit="<priority>"` is shown while the column has room for it,
 * and when it does not, the least important go first. Unmarked children always show. It acts only while the column is height-capped
 * (a `max-height` other than none); otherwise, as on a narrow screen where the page scrolls anyway, everything shows.
 *
 * It re-checks when the column or anything in it changes size or appears, one frame later, so its own changes do not loop.
 * Returns the ref to put on the column (a callback, so a column that mounts after the first render is still found).
 */
export function useFitColumn() {
  const [column, setColumn] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!column) return;
    let frame = 0;

    const fit = () => {
      frame = 0;
      const cards = Array.from(column.querySelectorAll<HTMLElement>(`[${FIT_ATTR}]`))
        .sort((a, b) => Number(b.getAttribute(FIT_ATTR)) - Number(a.getAttribute(FIT_ATTR)));
      cards.forEach(card => card.removeAttribute(HIDDEN_ATTR));
      // Measured with nothing shrunk, so a card that shrinks once the column is exhausted is whole while it is counted.
      column.removeAttribute(EXHAUSTED_ATTR);
      if (getComputedStyle(column).maxHeight === 'none') return;
      // Least important first, until the column holds what is left. One pixel of slack for rounding.
      for (const card of cards) {
        if (column.scrollHeight <= column.clientHeight + 1) break;
        card.setAttribute(HIDDEN_ATTR, '');
      }
      if (column.scrollHeight > column.clientHeight + 1) column.setAttribute(EXHAUSTED_ATTR, '');
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(fit); };

    const sizes = new ResizeObserver(schedule);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(column);
      Array.from(column.children).forEach(child => sizes.observe(child));
    };
    const children = new MutationObserver(() => { watch(); schedule(); });
    children.observe(column, { childList: true, subtree: true });
    watch();
    schedule();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      sizes.disconnect();
      children.disconnect();
    };
  }, [column]);
  return setColumn;
}
