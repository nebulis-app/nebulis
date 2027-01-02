import type { CropBox } from './cropBox';
import { isWholeFrame, type BookFrame, type BookTurn } from './bookDesign';

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const round = (v: number, places: number) => {
  const f = 10 ** places;
  return Math.round(v * f) / f;
};

/** A picture's aspect ratio as it is shown after a turn (90 and 270 swap width and height). */
export function shownAspect(naturalAspect: number, turn: BookTurn): number {
  return turn === 90 || turn === 270 ? 1 / naturalAspect : naturalAspect;
}

/** How much a picture of `imageAspect` overflows a box of `targetAspect` when it fills it (cover), by width and height. */
function overflow(imageAspect: number, targetAspect: number) {
  return {
    x: Math.max(1, imageAspect / targetAspect),
    y: Math.max(1, targetAspect / imageAspect),
  };
}

/**
 * The crop box, in shares of the picture as shown, that a saved frame prints: the part of the picture inside the
 * page's box. The frame holds the point of the picture fixed in the box (x, y) and the zoom around it.
 */
export function boxOfFrame(frame: BookFrame, targetAspect: number, imageAspect: number): CropBox {
  const over = overflow(imageAspect, targetAspect);
  const zoom = Math.max(1, frame.zoom);
  const wVis = Math.min(1, 1 / (zoom * over.x));
  const hVis = Math.min(1, 1 / (zoom * over.y));
  const fx = clamp01(frame.x / 100);
  const fy = clamp01(frame.y / 100);
  const cx = fx * (1 - wVis) + wVis / 2;
  const cy = fy * (1 - hVis) + hVis / 2;
  return { x1: clamp01(cx - wVis / 2), y1: clamp01(cy - hVis / 2), x2: clamp01(cx + wVis / 2), y2: clamp01(cy + hVis / 2) };
}

/** The frame that prints `box` (in shares of the shown picture) in a box of `targetAspect`, turned by `turn`. */
export function frameFromBox(box: CropBox, turn: BookTurn, targetAspect: number, imageAspect: number): BookFrame {
  const over = overflow(imageAspect, targetAspect);
  const x1 = Math.min(box.x1, box.x2), x2 = Math.max(box.x1, box.x2);
  const y1 = Math.min(box.y1, box.y2), y2 = Math.max(box.y1, box.y2);
  const cropW = Math.max(1e-6, x2 - x1);
  const zoom = Math.max(1, 1 / (cropW * over.x));
  const wVis = Math.min(1, 1 / (zoom * over.x));
  const hVis = Math.min(1, 1 / (zoom * over.y));
  const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
  const fx = wVis >= 1 - 1e-9 ? 0.5 : clamp01((cx - wVis / 2) / (1 - wVis));
  const fy = hVis >= 1 - 1e-9 ? 0.5 : clamp01((cy - hVis / 2) / (1 - hVis));
  const frame: BookFrame = {
    x: round(fx * 100, 2),
    y: round(fy * 100, 2),
    zoom: round(zoom, 3),
    turn,
  };
  return isWholeFrame(frame) ? { x: 50, y: 50, zoom: 1, turn: 0 } : frame;
}

/** The same crop box after turning the picture 90 degrees clockwise (x, y) becomes (1 - y, x). */
export function rotateBoxClockwise(box: CropBox): CropBox {
  const x1 = Math.min(box.x1, box.x2), x2 = Math.max(box.x1, box.x2);
  const y1 = Math.min(box.y1, box.y2), y2 = Math.max(box.y1, box.y2);
  return { x1: 1 - y2, y1: x1, x2: 1 - y1, y2: x2 };
}

/**
 * The box after a quarter turn, kept at the page's shape (`targetAspect`) around the same framed composition. The
 * picture's shown aspect flips, so a plain box rotation would have the inverse shape.
 */
export function turnedBox(box: CropBox, turn: BookTurn, targetAspect: number, naturalAspect: number): CropBox {
  const nextTurn = ((turn + 90) % 360) as BookTurn;
  const placed = frameFromBox(box, turn, targetAspect, shownAspect(naturalAspect, turn));
  return boxOfFrame({ ...placed, turn: nextTurn }, targetAspect, shownAspect(naturalAspect, nextTurn));
}
