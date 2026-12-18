import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { clampZoom, FIT, zoomAt, type Frame, type Zoom } from '../../lib/zoom';

/** Safari's own pinch event, which is not in the DOM types. */
interface GestureEvent extends UIEvent { scale: number; clientX: number; clientY: number }

/**
 * The zoom of a picture `width` by `height` pixels on a stage. Pinching a trackpad zooms (so does a wheel with Cmd or Ctrl),
 * and scrolling moves a zoomed picture. Fingers on a touch screen are handled by the stage itself.
 */
export function useZoom(width: number, height: number, locked: boolean) {
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const [room, setRoom] = useState({ width: 800, height: 600 });
  const [asked, setZoom] = useState<Zoom>(FIT);
  /** Set while Safari reports a pinch, and by the stage while fingers are on it. */
  const gesture = useRef(1);
  const touching = useRef(false);

  useLayoutEffect(() => {
    if (!stage || typeof ResizeObserver !== 'function') return;
    const watch = new ResizeObserver(() => { if (stage.clientWidth && stage.clientHeight) setRoom({ width: stage.clientWidth, height: stage.clientHeight }); });
    watch.observe(stage);
    return () => watch.disconnect();
  }, [stage]);

  const boxWidth = Math.min(room.width, room.height * width / height);
  const frame: Frame = { ...room, boxWidth, boxHeight: boxWidth * height / width };
  /** The scale at which one pixel of the picture is one on screen. */
  const actual = Math.max(1, width / boxWidth);
  const max = Math.max(4, actual * 4);
  const zoom = locked ? FIT : clampZoom(asked, frame, max);

  /** A point of the window, from the middle of the stage. */
  const from = (clientX: number, clientY: number) => {
    const rect = stage?.getBoundingClientRect();
    return rect ? { px: clientX - rect.left - rect.width / 2, py: clientY - rect.top - rect.height / 2 } : { px: 0, py: 0 };
  };
  const by = (factor: number, px = 0, py = 0) => setZoom(z => zoomAt(clampZoom(z, frame, max), factor, px, py, frame, max));
  const pan = (dx: number, dy: number) => setZoom(z => clampZoom({ ...z, x: z.x + dx, y: z.y + dy }, frame, max));
  const fit = () => setZoom(FIT);
  const full = (px = 0, py = 0) => setZoom(z => zoomAt(clampZoom(z, frame, max), actual / Math.max(1, z.scale), px, py, frame, max));

  // Attached by hand: React's wheel handler cannot stop the browser from zooming the whole page.
  useEffect(() => {
    if (!stage || locked) return;
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const { px, py } = from(e.clientX, e.clientY);
        by(Math.exp(-Math.min(50, Math.max(-50, e.deltaY)) / 100), px, py);
      } else if (zoom.scale > 1) {
        e.preventDefault();
        pan(-e.deltaX, -e.deltaY);
      }
    };
    const pinch = (event: Event) => {
      event.preventDefault();
      const e = event as GestureEvent;
      if (e.type === 'gesturestart') { gesture.current = 1; return; }
      if (touching.current) return;
      const { px, py } = from(e.clientX, e.clientY);
      by(e.scale / gesture.current, px, py);
      gesture.current = e.scale;
    };
    stage.addEventListener('wheel', wheel, { passive: false });
    stage.addEventListener('gesturestart', pinch);
    stage.addEventListener('gesturechange', pinch);
    return () => {
      stage.removeEventListener('wheel', wheel);
      stage.removeEventListener('gesturestart', pinch);
      stage.removeEventListener('gesturechange', pinch);
    };
  });

  return {
    attach: setStage, zoom, frame, actual, from, by, pan, fit, full,
    /** While fingers are on the stage, Safari's pinch event is left to them. */
    touch: (on: boolean) => { touching.current = on; },
    /** How large the picture shows, where 100 is one pixel for one. */
    percent: Math.round(100 * zoom.scale / (width / boxWidth)),
  };
}

export type Zoomer = ReturnType<typeof useZoom>;
