import { describe, expect, it } from 'vitest';
import { drawMarks, hitTestMark, newMark, MARK_COLORS, MARK_DEFAULT_COLOR, type EditMark } from '../../src/lib/editMarks';

/** Records the strokes and text, and measures a character as 10px. */
function fakeCtx() {
  const calls: string[] = [];
  const ctx = {
    save: () => calls.push('save'), restore: () => calls.push('restore'),
    beginPath: () => calls.push('begin'), moveTo: () => {}, lineTo: () => {},
    stroke: () => calls.push('stroke'), strokeRect: () => calls.push('box'), setLineDash: () => {},
    fillText: (t: string) => calls.push(`text:${t}`),
    measureText: (t: string) => ({ width: t.length * 10 }),
    font: '', fillStyle: '', strokeStyle: '', lineWidth: 0, lineCap: '', textBaseline: '', textAlign: '', shadowColor: '', shadowBlur: 0,
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

const mark = (over: Partial<EditMark> = {}): EditMark => ({ ...newMark(), x: 0.5, y: 0.5, ...over });

describe('editMarks', () => {
  it('starts in the middle, yellow, and copies the style of the mark it follows', () => {
    const first = newMark();
    expect([first.x, first.y, first.color, first.style, first.text]).toEqual([0.5, 0.5, MARK_DEFAULT_COLOR, 'cross', '']);
    const next = newMark({ style: 'corner', size: 0.03, color: MARK_COLORS[0].hex });
    expect([next.style, next.size, next.color]).toEqual(['corner', 0.03, '#ff4040']);
  });

  it('draws a halo and a color stroke per mark, a label only when there is text, and a box only when selected', () => {
    const plain = fakeCtx();
    drawMarks(plain.ctx, [mark()], 1000, 1000);
    expect(plain.calls.filter(c => c === 'stroke')).toHaveLength(2);
    expect(plain.calls.some(c => c.startsWith('text:'))).toBe(false);
    expect(plain.calls).not.toContain('box');

    const labeled = fakeCtx();
    const m = mark({ text: '  Wolf  ' });
    drawMarks(labeled.ctx, [m], 1000, 1000, m.id);
    expect(labeled.calls).toContain('text:Wolf');
    expect(labeled.calls).toContain('box');
  });

  it('hits a mark on its arms and on its label, and misses empty picture', () => {
    const { ctx } = fakeCtx();
    const m = mark({ text: 'Wolf' }); // 1000px tall: arm length 20, reach 26
    expect(hitTestMark(ctx, [m], 500, 500, 1000, 1000)).toBe(m);
    expect(hitTestMark(ctx, [m], 520, 500, 1000, 1000)).toBe(m);
    // The label starts just past the arms (about x=534) and is 40px wide here.
    expect(hitTestMark(ctx, [m], 560, 500, 1000, 1000)).toBe(m);
    expect(hitTestMark(ctx, [m], 700, 500, 1000, 1000)).toBeNull();
    expect(hitTestMark(ctx, [m], 500, 700, 1000, 1000)).toBeNull();
  });

  it('picks the one drawn last when two overlap', () => {
    const { ctx } = fakeCtx();
    const under = mark(), over = mark();
    expect(hitTestMark(ctx, [under, over], 500, 500, 1000, 1000)).toBe(over);
  });
});
