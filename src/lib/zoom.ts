/** Zooming a picture that sits centered on a stage. Points are in screen pixels from the middle of the stage. */

export interface Zoom { scale: number; x: number; y: number }

export interface Frame {
  /** The stage. */
  width: number;
  height: number;
  /** The picture when it is fitted to the stage. */
  boxWidth: number;
  boxHeight: number;
}

export const FIT: Zoom = { scale: 1, x: 0, y: 0 };

const within = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/**
 * Keeps the scale in range, and the picture from being dragged off the stage. Zoomed, a side shorter than the stage can be moved
 * anywhere inside it, so a tall picture still follows the hand sideways. Fitted, it sits centered.
 */
export function clampZoom({ scale, x, y }: Zoom, frame: Frame, max: number): Zoom {
  const s = within(scale, 1, max);
  const room = (box: number, stage: number) => (s > 1 ? Math.abs(box * s - stage) / 2 : 0);
  const roomX = room(frame.boxWidth, frame.width), roomY = room(frame.boxHeight, frame.height);
  return { scale: s, x: within(x, -roomX, roomX), y: within(y, -roomY, roomY) };
}

/** Zoomed by `factor` with the spot under (`px`, `py`) staying where it is. */
export function zoomAt(zoom: Zoom, factor: number, px: number, py: number, frame: Frame, max: number): Zoom {
  const scale = within(zoom.scale * factor, 1, max);
  const by = scale / zoom.scale;
  return clampZoom({ scale, x: px - (px - zoom.x) * by, y: py - (py - zoom.y) * by }, frame, max);
}

/** The part of the picture on the stage, in shares of its width and height. */
export function visiblePart(zoom: Zoom, frame: Frame) {
  const side = (stage: number, box: number, offset: number) => {
    const size = box * zoom.scale;
    const start = (size - stage) / 2 - offset;
    const from = within(start / size, 0, 1);
    return [from, within((start + stage) / size, 0, 1) - from];
  };
  const [x, width] = side(frame.width, frame.boxWidth, zoom.x);
  const [y, height] = side(frame.height, frame.boxHeight, zoom.y);
  return { x, y, width, height };
}
