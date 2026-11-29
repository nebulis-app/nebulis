/**
 * The image editor opens out of the viewer it was launched from and closes back into it, so the two read as one panel
 * changing shape rather than a second app opening over the first. This reads what the viewer looks like at that moment
 * (its panel and its picture) so the editor can start from there; the motion itself lives in `ImageEditorModal`.
 */

export interface Box { left: number; top: number; width: number; height: number }

export interface ViewerHandoff {
  panel: Box;
  /** Where the viewer's picture is drawn right now, and the file it is drawn from. Null when there is none to follow. */
  picture: Box | null;
  src: string | null;
  /** The picture's own width over height. */
  aspect: number | null;
}

export const HANDOFF_MS = 300;
export const HANDOFF_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

const box = (r: DOMRect): Box => ({ left: r.left, top: r.top, width: r.width, height: r.height });

/** The viewer under the editor, or null when the editor was opened over nothing (or the viewer is not on screen). */
export function snapshotViewer(): ViewerHandoff | null {
  if (typeof document === 'undefined') return null;
  const panes = document.querySelectorAll<HTMLElement>('[data-lightbox-pane]');
  const pane = panes[panes.length - 1];
  const panel = pane?.closest<HTMLElement>('[role="dialog"]');
  if (!pane || !panel) return null;
  const panelRect = panel.getBoundingClientRect();
  if (panelRect.width < 1 || panelRect.height < 1) return null;

  // The full-size picture, not the blurred thumbnail drawn behind it while it loads.
  const img = pane.querySelector<HTMLImageElement>('img[draggable="false"]');
  const imgRect = img?.getBoundingClientRect();
  const loaded = !!img && img.complete && img.naturalWidth > 0;
  const hasPicture = loaded && !!imgRect && imgRect.width > 1 && imgRect.height > 1;
  return {
    panel: box(panelRect),
    picture: hasPicture ? box(imgRect) : null,
    src: hasPicture ? img.currentSrc || img.src : null,
    aspect: hasPicture ? img.naturalWidth / img.naturalHeight : null,
  };
}

/** The largest box of the given shape that fits inside `inner`, centered in it. */
export function fitBox(inner: Box, aspect: number): Box {
  let width = inner.width;
  let height = width / aspect;
  if (height > inner.height) { height = inner.height; width = height * aspect; }
  return { left: inner.left + (inner.width - width) / 2, top: inner.top + (inner.height - height) / 2, width, height };
}

/** The transform that makes an element drawn at `to` look as if it were at `from` (the start of a FLIP animation). */
export function flipFrom(from: Box, to: Box): string {
  const dx = from.left - to.left;
  const dy = from.top - to.top;
  const sx = from.width / to.width;
  const sy = from.height / to.height;
  return `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
}
