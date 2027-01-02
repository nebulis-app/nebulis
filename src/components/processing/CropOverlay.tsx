import { useRef, useState } from 'react';
import { CROP_CURSORS, cropHandleAt, dragCrop, dragCropRatio, type CropBox, type CropHandle } from '../../lib/cropBox';

/** How near a handle a press must be, in pixels: wide enough for a finger. */
const REACH = 14;
/** A drag smaller than this share of the picture is a click, and changes nothing. */
const SMALLEST = 0.05;

const HANDLES = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]] as const;

/**
 * The crop box drawn over the picture. It fills its parent, which must be exactly the picture. With no box, the picture
 * shows plain until one is drawn. `ratio`, when given, keeps the box's width over height at that share of the picture
 * (for a page whose printed shape is fixed).
 */
export function CropOverlay({ box, onChange, label, ratio }: { box: CropBox | null; onChange: (box: CropBox | null) => void; label: string; ratio?: number }) {
  const drag = useRef<{ handle: CropHandle; x: number; y: number; from: CropBox; before: CropBox | null } | null>(null);
  const [cursor, setCursor] = useState('crosshair');

  const at = (e: React.PointerEvent) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { px: e.clientX - rect.left, py: e.clientY - rect.top, width: rect.width || 1, height: rect.height || 1 };
  };
  const down = (e: React.PointerEvent) => {
    const { px, py, width, height } = at(e);
    const handle = box ? cropHandleAt(px, py, box, width, height, REACH) : 'new';
    const x = px / width, y = py / height;
    drag.current = { handle, x, y, from: box && handle !== 'new' ? box : { x1: x, y1: y, x2: x, y2: y }, before: box };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const { px, py, width, height } = at(e);
    const held = drag.current;
    if (!held) { setCursor(CROP_CURSORS[box ? cropHandleAt(px, py, box, width, height, REACH) : 'new']); return; }
    const dx = px / width - held.x, dy = py / height - held.y;
    onChange(ratio ? dragCropRatio(held.from, held.handle, dx, dy, ratio) : dragCrop(held.from, held.handle, dx, dy));
  };
  const up = () => {
    const held = drag.current;
    drag.current = null;
    if (held && box && (Math.abs(box.x2 - box.x1) < SMALLEST || Math.abs(box.y2 - box.y1) < SMALLEST)) onChange(held.before);
  };

  const left = box ? Math.min(box.x1, box.x2) * 100 : 0, top = box ? Math.min(box.y1, box.y2) * 100 : 0;
  const width = box ? Math.abs(box.x2 - box.x1) * 100 : 0, height = box ? Math.abs(box.y2 - box.y1) * 100 : 0;
  return (
    <div role="application" aria-label={label} className="absolute inset-0 touch-none" style={{ cursor }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {box && <div className="absolute inset-0 overflow-hidden">
        <div className="absolute border-2 border-accent-500 shadow-[0_0_0_9999px_rgba(0,0,0,0.6)]" style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }}>
          {['33.33%', '66.66%'].map(p => <span key={`v${p}`} className="absolute inset-y-0 w-px bg-on-dark/25" style={{ left: p }} />)}
          {['33.33%', '66.66%'].map(p => <span key={`h${p}`} className="absolute inset-x-0 h-px bg-on-dark/25" style={{ top: p }} />)}
        </div>
      </div>}
      {box && HANDLES.map(([x, y]) => (
        <span key={`${x}-${y}`} className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 border-2 border-accent-500 bg-on-dark" style={{ left: `${left + width * x}%`, top: `${top + height * y}%` }} />
      ))}
    </div>
  );
}
