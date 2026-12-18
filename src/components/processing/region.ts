import type { Region } from '../../lib/api/imageEdits';

/** A spot in the picture, in shares of its width and height. */
export interface Spot { x: number; y: number }

export const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v));

/** The part of a picture `width` by `height` that a window `wide` by `high` shows at full size, around `focus`. */
export function regionAt(focus: Spot, wide: number, high: number, width: number, height: number): Region {
  const w = Math.min(1, wide / width), h = Math.min(1, high / height);
  return { x: clamp(focus.x - w / 2, 1 - w), y: clamp(focus.y - h / 2, 1 - h), width: w, height: h };
}
