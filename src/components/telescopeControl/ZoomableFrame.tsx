import { Tip } from '../ui/Tip';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

/**
 * A box that lets the person pinch into whatever is inside it: the live picture, small and enlarged.
 *
 * The inside is laid out `scale` times bigger than the box and moved with a translate, rather than shrunk and grown with a CSS scale.
 * That way everything inside measures its own real size, so the annotation rings and their labels stay sharp and on their stars with
 * no extra maths. The box clips what runs past its edges.
 *
 * What zooms it:
 * - a trackpad pinch (Chrome, Edge and Firefox send it as a wheel event with Ctrl held, Safari as its own gesture events),
 * - two fingers on a touch screen, which also move the picture,
 * - the mouse wheel, only where `wheelZoom` is set (the enlarged picture); in the small panel a plain wheel still scrolls the page.
 *
 * Once zoomed in, a mouse or one finger drags it. A drag never counts as a click, so panning the small picture does not open it.
 */

const MIN_SCALE = 1;
const MAX_SCALE = 8;
/** How far a press may move and still count as a click. */
const CLICK_SLOP_PX = 5;
/** Where a double click zooms to. */
const DOUBLE_CLICK_SCALE = 3;

interface View {
  scale: number;
  /** Where the zoomed content's top left sits in the box, in pixels. Zero or negative. */
  x: number;
  y: number;
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** Keeps the content covering the box: it can be moved until its edge meets the box's edge, no further. */
function clampOffset(view: View, width: number, height: number): View {
  if (view.scale <= MIN_SCALE) return { scale: MIN_SCALE, x: 0, y: 0 };
  return {
    scale: view.scale,
    x: clamp(view.x, width - width * view.scale, 0),
    y: clamp(view.y, height - height * view.scale, 0),
  };
}

export interface ZoomView {
  scale: number;
  pan: { x: number; y: number };
  /** The box itself, for anything that must stay put while the picture moves (labels, cards). Null until it mounts. */
  host: HTMLElement | null;
}

interface Props {
  /** Classes for the box. It must be positioned (`relative` or `absolute`) and have a size, such as `absolute inset-0`. The positioning is the
   *  caller's, because two position classes on one element are settled by stylesheet order, not by which was written last. */
  className?: string;
  /** Inline size, for a box whose shape is worked out (the enlarged picture). */
  style?: CSSProperties;
  /** The mouse wheel zooms, not just a pinch. For the enlarged picture, where there is nothing to scroll. */
  wheelZoom?: boolean;
  /** A double click zooms in and out. Off in the small panel, where a click opens the enlarged picture. */
  doubleClickZoom?: boolean;
  /** Name for the button that goes back to the whole picture. */
  resetLabel: string;
  /** Where that button sits, as Tailwind position classes. */
  resetPosition?: string;
  children: (view: ZoomView) => ReactNode;
}

export function ZoomableFrame({ className = '', style, wheelZoom = false, doubleClickZoom = false, resetLabel, resetPosition = 'bottom-2 left-2', children }: Props) {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [view, setView] = useState<View>({ scale: MIN_SCALE, x: 0, y: 0 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  // The latest view, readable from event handlers without re-subscribing them on every zoom step.
  const viewRef = useRef(view);

  useEffect(() => {
    if (!node) return;
    const measure = () => setSize({ w: node.clientWidth, h: node.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);

  const apply = useCallback((next: View) => {
    if (!node) return;
    const clamped = clampOffset({ ...next, scale: clamp(next.scale, MIN_SCALE, MAX_SCALE) }, node.clientWidth, node.clientHeight);
    viewRef.current = clamped;
    setView(clamped);
  }, [node]);

  /** Sets the scale, keeping the picture point under (clientX, clientY) where it is on screen. */
  const zoomTo = useCallback((scale: number, clientX: number, clientY: number) => {
    if (!node) return;
    const rect = node.getBoundingClientRect();
    const ax = clientX - rect.left;
    const ay = clientY - rect.top;
    const current = viewRef.current;
    const next = clamp(scale, MIN_SCALE, MAX_SCALE);
    const ux = (ax - current.x) / current.scale;
    const uy = (ay - current.y) / current.scale;
    apply({ scale: next, x: ax - ux * next, y: ay - uy * next });
  }, [node, apply]);

  const reset = useCallback(() => apply({ scale: MIN_SCALE, x: 0, y: 0 }), [apply]);

  // Trackpad pinch and the wheel. Native and non-passive, because it calls preventDefault.
  useEffect(() => {
    if (!node) return;
    const onWheel = (e: WheelEvent) => {
      // A card laid over the picture scrolls on its own.
      if (e.target instanceof Element && e.target.closest('[role="dialog"]') && node.contains(e.target.closest('[role="dialog"]'))) return;
      if (!e.ctrlKey && !wheelZoom) return;
      e.preventDefault();
      zoomTo(viewRef.current.scale * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), e.clientX, e.clientY);
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, [node, wheelZoom, zoomTo]);

  // Safari's trackpad pinch: its `scale` counts from the start of the gesture, so the starting scale is kept.
  useEffect(() => {
    if (!node) return;
    let startScale = 1;
    const fields = (e: Event) => {
      const { scale, clientX, clientY } = e as Event & { scale?: unknown; clientX?: unknown; clientY?: unknown };
      return typeof scale === 'number' && Number.isFinite(scale) && scale > 0 && typeof clientX === 'number' && typeof clientY === 'number'
        ? { scale, clientX, clientY }
        : null;
    };
    const onStart = (e: Event) => { e.preventDefault(); startScale = viewRef.current.scale; };
    const onChange = (e: Event) => {
      e.preventDefault();
      const g = fields(e);
      if (g) zoomTo(startScale * g.scale, g.clientX, g.clientY);
    };
    node.addEventListener('gesturestart', onStart);
    node.addEventListener('gesturechange', onChange);
    return () => {
      node.removeEventListener('gesturestart', onStart);
      node.removeEventListener('gesturechange', onChange);
    };
  }, [node, zoomTo]);

  // Fingers and the mouse. Moves are followed on the document, so a drag that leaves the box is not dropped. A press only counts here
  // (in `pointers`) if it began on the box, so the document listeners ignore everything else.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ x: number; y: number; view: View } | null>(null);
  const pinch = useRef<{ dist: number; mid: { x: number; y: number }; view: View } | null>(null);
  const traveled = useRef(0);
  const dragged = useRef(false);

  const startGesture = useCallback(() => {
    const points = Array.from(pointers.current.values());
    drag.current = null;
    pinch.current = null;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    if (points.length === 2) {
      const [a, b] = points;
      pinch.current = {
        dist: Math.hypot(a.x - b.x, a.y - b.y),
        mid: { x: (a.x + b.x) / 2 - rect.left, y: (a.y + b.y) / 2 - rect.top },
        view: viewRef.current,
      };
      dragged.current = true;
    } else if (points.length === 1) {
      drag.current = { x: points[0].x, y: points[0].y, view: viewRef.current };
    }
  }, [node]);

  useEffect(() => {
    if (!node) return;
    const onMove = (e: PointerEvent) => {
      if (!pointers.current.has(e.pointerId)) return;
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const points = Array.from(pointers.current.values());
      const rect = node.getBoundingClientRect();
      if (points.length === 2 && pinch.current && pinch.current.dist > 0) {
        const [a, b] = points;
        const start = pinch.current;
        const scale = clamp(start.view.scale * (Math.hypot(a.x - b.x, a.y - b.y) / start.dist), MIN_SCALE, MAX_SCALE);
        const mid = { x: (a.x + b.x) / 2 - rect.left, y: (a.y + b.y) / 2 - rect.top };
        // The point that was under the fingers when they landed stays under them, which also moves the picture with the fingers.
        const ux = (start.mid.x - start.view.x) / start.view.scale;
        const uy = (start.mid.y - start.view.y) / start.view.scale;
        apply({ scale, x: mid.x - ux * scale, y: mid.y - uy * scale });
      } else if (points.length === 1 && drag.current) {
        const dx = e.clientX - drag.current.x;
        const dy = e.clientY - drag.current.y;
        traveled.current = Math.max(traveled.current, Math.hypot(dx, dy));
        if (traveled.current > CLICK_SLOP_PX) dragged.current = true;
        if (viewRef.current.scale > MIN_SCALE && dragged.current) {
          apply({ scale: drag.current.view.scale, x: drag.current.view.x + dx, y: drag.current.view.y + dy });
        }
      }
    };
    const onUp = (e: PointerEvent) => {
      if (!pointers.current.delete(e.pointerId)) return;
      if (pointers.current.size === 0) {
        drag.current = null;
        pinch.current = null;
      } else {
        // One finger of two lifted: carry on from where the other one is, with no jump.
        startGesture();
      }
    };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onUp);
    return () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onUp);
    };
  }, [node, apply, startGesture]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (pointers.current.size === 0) { traveled.current = 0; dragged.current = false; }
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    startGesture();
  };

  // The release of a drag or a pinch is not a click on whatever is underneath.
  const onClickCapture = (e: React.MouseEvent) => {
    if (dragged.current) {
      e.stopPropagation();
      e.preventDefault();
      dragged.current = false;
    }
  };

  const shown = clampOffset(view, size.w, size.h);
  const zoomed = shown.scale > MIN_SCALE;

  return (
    <div
      ref={setNode}
      className={`overflow-hidden ${className}`}
      // Zoomed in, a finger moves the picture. Zoomed out, it still scrolls the page, but a pinch is ours rather than the browser's.
      style={{ ...style, touchAction: zoomed ? 'none' : 'pan-x pan-y', cursor: zoomed ? 'grab' : undefined }}
      onPointerDown={onPointerDown}
      onClickCapture={onClickCapture}
      onDragStart={e => e.preventDefault()}
      onDoubleClick={doubleClickZoom ? e => { if (zoomed) reset(); else zoomTo(DOUBLE_CLICK_SCALE, e.clientX, e.clientY); } : undefined}
    >
      <div
        className="absolute left-0 top-0"
        style={{ width: `${shown.scale * 100}%`, height: `${shown.scale * 100}%`, transform: `translate3d(${shown.x}px, ${shown.y}px, 0)` }}
      >
        {children({ scale: shown.scale, pan: { x: shown.x, y: shown.y }, host: node })}
      </div>
      {zoomed && (
        <Tip text={resetLabel} describe={false} className={`absolute z-20 inline-flex ${resetPosition}`}>
          <button
            type="button"
            onClick={reset}
            onPointerDown={e => e.stopPropagation()}
            onDoubleClick={e => e.stopPropagation()}
            aria-label={resetLabel}
            className="rounded-full bg-black/65 px-2.5 py-1 text-xs font-semibold tabular-nums text-white ring-1 ring-inset ring-white/20 backdrop-blur-sm transition hover:bg-black/80"
          >
            {shown.scale.toFixed(1)}&times;
          </button>
        </Tip>
      )}
    </div>
  );
}
