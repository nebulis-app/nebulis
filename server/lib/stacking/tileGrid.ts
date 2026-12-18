import type { Rect } from './types.js';

/** Cuts a picture into squares of `side`, smaller at the right and bottom edges. */
export function tilesOf(width: number, height: number, side: number): Rect[] {
  const out: Rect[] = [];
  for (let y = 0; y < height; y += side) {
    for (let x = 0; x < width; x += side) out.push({ x, y, width: Math.min(side, width - x), height: Math.min(side, height - y) });
  }
  return out;
}
