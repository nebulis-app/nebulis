import type { LinearImage } from './pipeline.js';
import type { Recipe } from './schemas.js';

/** About how many cells the picture's long side is cut into. Fine enough to follow a tilted panel's edge. */
const CELLS = 200;
/** A cell counts as picture when this share of what is sampled in it has any signal. */
const FILLED = 0.9;
/** Never trim more than this from one side. */
const MOST = 0.45;
/** Below this much cut away in all, the edges are clean already. */
const WORTH = 0.01;

/**
 * The crop that leaves out the empty edges of a picture, the black a mosaic or a rotated stack has where no frame reached.
 * It finds the largest rectangle with no empty cells, so the crop is axis-aligned and never cuts into the picture to chase a
 * ragged edge. Null when the edges are clean, or when no rectangle holds a sensible part of the picture.
 */
export function emptyEdgeCrop(image: LinearImage): Recipe['crop'] {
  const { width, height, planes } = image;
  const cell = Math.max(2, Math.ceil(Math.max(width, height) / CELLS));
  const cols = Math.ceil(width / cell), rows = Math.ceil(height / cell);
  const filled = new Uint8Array(cols * rows);
  const stride = Math.max(1, Math.floor(cell / 4));
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      let seen = 0, lit = 0;
      for (let y = row * cell; y < Math.min(height, (row + 1) * cell); y += stride) {
        for (let x = col * cell; x < Math.min(width, (col + 1) * cell); x += stride) {
          seen++;
          const at = y * width + x;
          if (planes.some(p => p[at] > 0)) lit++;
        }
      }
      filled[row * cols + col] = seen > 0 && lit / seen >= FILLED ? 1 : 0;
    }
  }
  const box = largestRectangle(filled, cols, rows);
  if (!box || box.width * box.height < 0.3 * cols * rows) return null;
  // One cell more off each edge that was trimmed, so the ragged line itself is not left in.
  const left = box.x > 0 ? box.x + 1 : 0, top = box.y > 0 ? box.y + 1 : 0;
  const right = box.x + box.width < cols ? cols - (box.x + box.width) + 1 : 0;
  const bottom = box.y + box.height < rows ? rows - (box.y + box.height) + 1 : 0;
  const share = (cells: number, of: number) => Math.min(MOST, Math.ceil((cells / of) * 1000) / 1000);
  const crop = { left: share(left, cols), top: share(top, rows), right: share(right, cols), bottom: share(bottom, rows) };
  const cut = Object.values(crop).reduce((sum, v) => sum + v, 0);
  return cut >= WORTH && 1 - crop.left - crop.right > 0.1 && 1 - crop.top - crop.bottom > 0.1 ? crop : null;
}

/** The biggest block of 1s in a grid, found a row at a time as the tallest bars of a histogram. */
function largestRectangle(grid: Uint8Array, cols: number, rows: number): { x: number; y: number; width: number; height: number } | null {
  const heights = new Int32Array(cols);
  let best: { x: number; y: number; width: number; height: number } | null = null, bestArea = 0;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) heights[col] = grid[row * cols + col] ? heights[col] + 1 : 0;
    const stack: number[] = [];
    for (let col = 0; col <= cols; col++) {
      const h = col === cols ? 0 : heights[col];
      while (stack.length && heights[stack[stack.length - 1]] >= h) {
        const bar = heights[stack.pop() as number];
        const start = stack.length ? stack[stack.length - 1] + 1 : 0;
        const area = bar * (col - start);
        if (area > bestArea) { bestArea = area; best = { x: start, y: row - bar + 1, width: col - start, height: bar }; }
      }
      stack.push(col);
    }
  }
  return best;
}
