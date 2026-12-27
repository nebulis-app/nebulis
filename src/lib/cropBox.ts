/** Drawing a crop on a picture: a new box, moving one, or pulling one of its eight handles. Used by both image editors. */

/** Two opposite corners, in shares of the picture's width and height. */
export interface CropBox { x1: number; y1: number; x2: number; y2: number }

export type CropHandle = 'new' | 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export const CROP_CURSORS: Record<CropHandle, string> = {
  new: 'crosshair', move: 'move',
  nw: 'nw-resize', n: 'ns-resize', ne: 'ne-resize',
  e: 'ew-resize', se: 'se-resize', s: 'ns-resize',
  sw: 'sw-resize', w: 'ew-resize',
};

const clamp = (v: number): number => Math.min(1, Math.max(0, v));

/** What a press at (`px`, `py`) on a picture `width` by `height` takes hold of. `reach` is how near a handle must be. */
export function cropHandleAt(px: number, py: number, box: CropBox, width: number, height: number, reach: number): CropHandle {
  const x1 = Math.min(box.x1, box.x2) * width, x2 = Math.max(box.x1, box.x2) * width;
  const y1 = Math.min(box.y1, box.y2) * height, y2 = Math.max(box.y1, box.y2) * height;
  const near = (x: number, y: number) => Math.abs(px - x) <= reach && Math.abs(py - y) <= reach;
  const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
  if (near(x1, y1)) return 'nw';
  if (near(cx, y1)) return 'n';
  if (near(x2, y1)) return 'ne';
  if (near(x2, cy)) return 'e';
  if (near(x2, y2)) return 'se';
  if (near(cx, y2)) return 's';
  if (near(x1, y2)) return 'sw';
  if (near(x1, cy)) return 'w';
  // A box around the whole picture cannot move, and there is no outside to draw from, so a press inside it starts a new box.
  const whole = x1 <= 0 && y1 <= 0 && x2 >= width && y2 >= height;
  return !whole && px >= x1 && px <= x2 && py >= y1 && py <= y2 ? 'move' : 'new';
}

/** The box after dragging `handle` by (`dx`, `dy`) from where it was, `from`. A moved box keeps its size. */
export function dragCrop(from: CropBox, handle: CropHandle, dx: number, dy: number): CropBox {
  if (handle === 'move') {
    const x = Math.min(1 - Math.max(from.x1, from.x2), Math.max(-Math.min(from.x1, from.x2), dx));
    const y = Math.min(1 - Math.max(from.y1, from.y2), Math.max(-Math.min(from.y1, from.y2), dy));
    return { x1: from.x1 + x, y1: from.y1 + y, x2: from.x2 + x, y2: from.y2 + y };
  }
  const box = { ...from };
  if (handle === 'new' || handle.includes('e')) box.x2 = clamp(from.x2 + dx);
  if (handle === 'new' || handle.includes('s')) box.y2 = clamp(from.y2 + dy);
  if (handle.includes('w') && handle !== 'new') box.x1 = clamp(from.x1 + dx);
  if (handle.includes('n') && handle !== 'new') box.y1 = clamp(from.y1 + dy);
  return box;
}
