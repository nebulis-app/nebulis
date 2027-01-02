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

const ordered = (box: CropBox): CropBox => ({
  x1: Math.min(box.x1, box.x2), y1: Math.min(box.y1, box.y2),
  x2: Math.max(box.x1, box.x2), y2: Math.max(box.y1, box.y2),
});

/** A box with the given width/height share `ratio`, growing from (ax, ay) by the signed drag, kept on the picture. */
function anchoredBox(ax: number, ay: number, dx: number, dy: number, ratio: number, drive: 'width' | 'height' | 'either'): CropBox {
  const signX = dx < 0 ? -1 : 1;
  const signY = dy < 0 ? -1 : 1;
  let w: number;
  let h: number;
  if (drive === 'width') {
    w = Math.abs(dx); h = w / ratio;
  } else if (drive === 'height') {
    h = Math.abs(dy); w = h * ratio;
  } else if (Math.abs(dx) >= Math.abs(dy) * ratio) {
    w = Math.abs(dx); h = w / ratio;
  } else {
    h = Math.abs(dy); w = h * ratio;
  }
  if (w <= 0 || h <= 0) return { x1: ax, y1: ay, x2: ax, y2: ay };
  const maxW = signX > 0 ? 1 - ax : ax;
  const maxH = signY > 0 ? 1 - ay : ay;
  const scale = Math.min(1, maxW / w, maxH / h);
  w *= scale; h *= scale;
  return ordered({ x1: ax, y1: ay, x2: ax + signX * w, y2: ay + signY * h });
}

/**
 * The box after dragging `handle`, kept at `ratio` (its width over its height, in shares of the picture). Used where
 * the shape of the printed box is fixed, so every crop has that shape.
 */
export function dragCropRatio(from: CropBox, handle: CropHandle, dx: number, dy: number, ratio: number): CropBox {
  const n = ordered(from);
  if (handle === 'move') return dragCrop(n, 'move', dx, dy);
  if (handle === 'new') return anchoredBox(n.x1, n.y1, dx, dy, ratio, 'either');
  const w0 = n.x2 - n.x1, h0 = n.y2 - n.y1;
  const cx = (n.x1 + n.x2) / 2, cy = (n.y1 + n.y2) / 2;

  if (handle === 'n' || handle === 's') {
    const anchorY = handle === 's' ? n.y1 : n.y2;
    const targetY = (handle === 's' ? n.y2 : n.y1) + dy;
    const rawH = Math.abs(targetY - anchorY);
    const rawW = rawH * ratio;
    if (rawH <= 0 || rawW <= 0) return { x1: cx, y1: anchorY, x2: cx, y2: anchorY };
    const signY = targetY < anchorY ? -1 : 1;
    const maxH = signY > 0 ? 1 - anchorY : anchorY;
    const maxW = 2 * Math.min(cx, 1 - cx);
    const scale = Math.min(1, maxH / rawH, maxW / rawW);
    const h = rawH * scale, w = rawW * scale;
    return ordered({ x1: cx - w / 2, y1: anchorY, x2: cx + w / 2, y2: anchorY + signY * h });
  }
  if (handle === 'e' || handle === 'w') {
    const anchorX = handle === 'e' ? n.x1 : n.x2;
    const targetX = (handle === 'e' ? n.x2 : n.x1) + dx;
    const rawW = Math.abs(targetX - anchorX);
    const rawH = rawW / ratio;
    if (rawW <= 0 || rawH <= 0) return { x1: anchorX, y1: cy, x2: anchorX, y2: cy };
    const signX = targetX < anchorX ? -1 : 1;
    const maxW = signX > 0 ? 1 - anchorX : anchorX;
    const maxH = 2 * Math.min(cy, 1 - cy);
    const scale = Math.min(1, maxW / rawW, maxH / rawH);
    const w = rawW * scale, h = rawH * scale;
    return ordered({ x1: anchorX, y1: cy - h / 2, x2: anchorX + signX * w, y2: cy + h / 2 });
  }

  // A corner: the opposite corner stays put.
  const anchor = handle === 'se' ? [n.x1, n.y1] : handle === 'nw' ? [n.x2, n.y2] : handle === 'ne' ? [n.x1, n.y2] : [n.x2, n.y1];
  const target = handle === 'se' || handle === 'ne' ? n.x2 + dx : n.x1 + dx;
  const targetY = handle === 'se' || handle === 'sw' ? n.y2 + dy : n.y1 + dy;
  const dxp = target - anchor[0], dyp = targetY - anchor[1];
  const relW = Math.abs(Math.abs(dxp) - w0) / Math.max(w0, 1e-9);
  const relH = Math.abs(Math.abs(dyp) - h0) / Math.max(h0, 1e-9);
  return anchoredBox(anchor[0], anchor[1], dxp, dyp, ratio, relW >= relH ? 'width' : 'height');
}
