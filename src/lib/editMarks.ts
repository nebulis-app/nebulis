/**
 * Marks for the image editor: a pointer the person places on the picture, a crosshair or a corner, with a color and a
 * label beside it. The Mac app's editor has the same tool (`EditMark` in `EditRecipe.swift`) and the same numbers, so a
 * mark looks alike wherever it was placed. Change a number here and there together.
 */

export type MarkStyle = 'cross' | 'corner';

export interface EditMark {
  id: string;
  style: MarkStyle;
  /** 0–1 of the picture as it will be saved (after turn and crop), top-left origin, like the text layers. */
  x: number;
  y: number;
  /** `#rrggbb`. */
  color: string;
  text: string;
  /** Arm length as a fraction of the picture's height. Small on purpose: a mark points at something, it does not cover it. */
  size: number;
}

export const MARK_SIZE_MIN = 0.008;
export const MARK_SIZE_MAX = 0.04;
export const MARK_DEFAULT_SIZE = 0.02;

/** A few bright colors that read on a dark sky. Same seven as the Mac app. */
export const MARK_COLORS = [
  { key: 'red', hex: '#ff4040' },
  { key: 'orange', hex: '#ff9926' },
  { key: 'yellow', hex: '#ffe033' },
  { key: 'green', hex: '#4dff66' },
  { key: 'cyan', hex: '#40e6ff' },
  { key: 'magenta', hex: '#ff66e6' },
  { key: 'white', hex: '#ffffff' },
] as const;

export const MARK_DEFAULT_COLOR = '#ffe033';

/** A new mark in the middle of the picture, styled like the one just worked on so a run of the same kind needs no re-styling. */
export function newMark(like?: Pick<EditMark, 'style' | 'size' | 'color'> | null): EditMark {
  return {
    id: crypto.randomUUID(),
    style: like?.style ?? 'cross',
    x: 0.5,
    y: 0.5,
    color: like?.color ?? MARK_DEFAULT_COLOR,
    text: '',
    size: like?.size ?? MARK_DEFAULT_SIZE,
  };
}

/** Pixel geometry of a mark on a canvas of `h` pixels tall. Everything scales with the height. */
function geometry(mark: EditMark, w: number, h: number) {
  const len = Math.max(8, h * mark.size);
  const gap = len * 0.3;
  const lineWidth = Math.max(1.5, h * 0.0016);
  const fontPx = Math.max(9, len * 0.8);
  const reach = mark.style === 'cross' ? gap + len : gap;
  return { len, gap, lineWidth, fontPx, reach, px: w * mark.x, py: h * mark.y, labelX: w * mark.x + reach + len * 0.25 };
}

const HALO = 'rgba(0,0,0,0.7)';
const FONT = 'Inter, system-ui, sans-serif';

/**
 * Draws every mark onto a canvas `w` x `h`: arms with a gap at the point, in the mark's color with a dark halo so it reads on
 * sky and on stars, and the label to the right. `selectedId` adds a dashed box in the preview only; export passes null.
 */
export function drawMarks(ctx: CanvasRenderingContext2D, marks: EditMark[], w: number, h: number, selectedId: string | null = null): void {
  for (const mark of marks) {
    const g = geometry(mark, w, h);
    ctx.save();
    ctx.lineCap = 'butt';

    const arms = () => {
      ctx.beginPath();
      const arm = (dx: number, dy: number) => {
        ctx.moveTo(g.px + dx * g.gap, g.py + dy * g.gap);
        ctx.lineTo(g.px + dx * (g.gap + g.len), g.py + dy * (g.gap + g.len));
      };
      arm(-1, 0); arm(0, -1);
      if (mark.style === 'cross') { arm(1, 0); arm(0, 1); }
    };
    arms();
    ctx.strokeStyle = HALO; ctx.lineWidth = g.lineWidth + 2; ctx.stroke();
    arms();
    ctx.strokeStyle = mark.color; ctx.lineWidth = g.lineWidth; ctx.stroke();

    const label = mark.text.trim();
    if (label) {
      ctx.font = `500 ${g.fontPx}px ${FONT}`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.shadowColor = HALO;
      ctx.shadowBlur = g.fontPx * 0.3;
      ctx.fillStyle = mark.color;
      ctx.fillText(label, g.labelX, g.py);
    }

    if (mark.id === selectedId) {
      ctx.shadowColor = 'transparent';
      const half = g.gap + g.len + Math.max(4, g.len * 0.25);
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.strokeRect(g.px - half, g.py - half, half * 2, half * 2);
    }
    ctx.restore();
  }
}

/**
 * The topmost mark under a point (canvas pixels), or null. A mark is hit on its arms or, when it has one, its label, with a
 * little room around both so a small mark is not a hard target.
 */
export function hitTestMark(
  ctx: CanvasRenderingContext2D, marks: EditMark[], px: number, py: number, w: number, h: number,
): EditMark | null {
  for (let i = marks.length - 1; i >= 0; i--) {
    const mark = marks[i]!;
    const g = geometry(mark, w, h);
    const pad = Math.max(8, g.len * 0.35);
    const half = g.reach + pad;
    if (Math.abs(px - g.px) <= half && Math.abs(py - g.py) <= half) return mark;
    const label = mark.text.trim();
    if (label) {
      ctx.font = `500 ${g.fontPx}px ${FONT}`;
      const width = ctx.measureText(label).width;
      if (px >= g.labelX - pad && px <= g.labelX + width + pad && Math.abs(py - g.py) <= g.fontPx / 2 + pad) return mark;
    }
  }
  return null;
}
