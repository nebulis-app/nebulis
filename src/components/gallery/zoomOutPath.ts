// The Zoom out motion: open close on the object, turned counter-clockwise, then pull out while turning clockwise to
// level. Pure geometry, in the pixels of the picture drawn at "cover" size.

export interface Size { w: number; h: number }
/** x, y: 0..1 from the top left. size: the object's long axis over the picture's width, null when unknown. */
export interface FocusPoint { x: number; y: number; size: number | null }
/** cx, cy: the cover-sized picture pixel shown at the screen center. */
export interface PathStep { scale: number; rotateDeg: number; cx: number; cy: number }

const START_DEG = -15;
/** How much of the object the screen's short side shows at the start, so a ring does not open on its dark middle. */
const SHOWN_FRACTION = 0.6;
const MIN_ZOOM = 1.4;
const MAX_ZOOM = 2.5;
const UNKNOWN_SIZE_ZOOM = 2;
/** A small picture is not enlarged past this to zoom in. */
const MAX_UPSCALE = 3;

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

export function coverSize(screen: Size, picture: Size): Size {
  const cover = Math.max(screen.w / picture.w, screen.h / picture.h);
  return { w: picture.w * cover, h: picture.h * cover };
}

/** Where the focus lands when the picture is turned 90 degrees counter-clockwise. */
export function rotateFocusCCW(focus: FocusPoint, picture: Size): FocusPoint {
  return { x: focus.y, y: 1 - focus.x, size: focus.size == null ? null : (focus.size * picture.w) / picture.h };
}

export function zoomOutPath(screen: Size, picture: Size, focus: FocusPoint, steps = 60): PathStep[] {
  const base = coverSize(screen, picture);
  const cover = base.w / picture.w;
  const maxZoom = clamp(MAX_UPSCALE / cover, MIN_ZOOM, MAX_ZOOM);
  const wanted = focus.size == null
    ? UNKNOWN_SIZE_ZOOM
    : Math.min(screen.w, screen.h) / (SHOWN_FRACTION * focus.size * base.w);
  const startZoom = clamp(wanted, MIN_ZOOM, maxZoom);

  const from = { x: focus.x * base.w, y: focus.y * base.h };
  const to = { x: clamp(from.x, screen.w / 2, base.w - screen.w / 2), y: clamp(from.y, screen.h / 2, base.h - screen.h / 2) };

  return Array.from({ length: steps + 1 }, (_, i) => {
    const e = i === steps ? 1 : (1 - Math.cos((Math.PI * i) / steps)) / 2;
    const rotateDeg = e === 1 ? 0 : START_DEG * (1 - e);
    const c = Math.cos((rotateDeg * Math.PI) / 180);
    const s = Math.abs(Math.sin((rotateDeg * Math.PI) / 180));
    // The screen's bounding box once turned into the picture's frame. It has to fit inside the picture.
    const boxW = screen.w * c + screen.h * s;
    const boxH = screen.w * s + screen.h * c;
    const scale = Math.max(startZoom ** (1 - e), boxW / base.w, boxH / base.h);
    return {
      scale,
      rotateDeg,
      cx: clamp(from.x + (to.x - from.x) * e, boxW / (2 * scale), base.w - boxW / (2 * scale)),
      cy: clamp(from.y + (to.y - from.y) * e, boxH / (2 * scale), base.h - boxH / (2 * scale)),
    };
  });
}

/** Keyframes for an element of cover size at the top left of the screen, with transform-origin 0 0. */
export function toKeyframes(screen: Size, path: PathStep[]): Keyframe[] {
  return path.map(({ scale, rotateDeg, cx, cy }) => ({
    transform: `translate(${screen.w / 2}px, ${screen.h / 2}px) rotate(${rotateDeg}deg) scale(${scale}) translate(${-cx}px, ${-cy}px)`,
  }));
}
