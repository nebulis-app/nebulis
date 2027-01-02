import { describe, it, expect } from 'vitest';
import { cropHandleAt, dragCrop, dragCropRatio } from '../../src/lib/cropBox';

const box = { x1: 0.2, y1: 0.2, x2: 0.8, y2: 0.6 };
const at = (px: number, py: number) => cropHandleAt(px, py, box, 100, 100, 5);

describe('crop box', () => {
  it('tells a corner, an edge, the inside and outside apart', () => {
    expect([at(20, 20), at(80, 40), at(50, 60), at(50, 40), at(95, 95)]).toEqual(['nw', 'e', 's', 'move', 'new']);
  });

  it('draws from the press in any direction, and stays on the picture', () => {
    const press = { x1: 0.5, y1: 0.5, x2: 0.5, y2: 0.5 };
    expect(dragCrop(press, 'new', -0.9, 0.2)).toEqual({ x1: 0.5, y1: 0.5, x2: 0, y2: 0.7 });
  });

  it('moves the box without changing its size', () => {
    const moved = dragCrop(box, 'move', 0.5, -0.5);
    expect(moved.x2).toBe(1);
    expect(moved.y1).toBe(0);
    expect(moved.x2 - moved.x1).toBeCloseTo(0.6);
    expect(moved.y2 - moved.y1).toBeCloseTo(0.4);
  });

  it('starts a new box from inside one that covers the whole picture', () => {
    const whole = { x1: 0, y1: 0, x2: 1, y2: 1 };
    expect(cropHandleAt(50, 50, whole, 100, 100, 5)).toBe('new');
    expect(cropHandleAt(0, 0, whole, 100, 100, 5)).toBe('nw');
    expect(cropHandleAt(100, 50, whole, 100, 100, 5)).toBe('e');
  });

  it('keeps a fixed shape while drawing, moving and resizing', () => {
    const press = { x1: 0.5, y1: 0.5, x2: 0.5, y2: 0.5 };
    expect(dragCropRatio(press, 'new', 0.2, 0.1, 1)).toEqual({ x1: 0.5, y1: 0.5, x2: 0.7, y2: 0.7 });
    expect(dragCropRatio(press, 'new', 0.5, 0.5, 1)).toEqual({ x1: 0.5, y1: 0.5, x2: 1, y2: 1 });
    expect(dragCropRatio(press, 'new', 0.2, 0.1, 0.5)).toEqual({ x1: 0.5, y1: 0.5, x2: 0.7, y2: 0.9 });

    const moved = dragCropRatio(box, 'move', 0.5, 0.5, 0.6 / 0.4);
    expect(moved.x2).toBeCloseTo(1);
    expect(moved.y2).toBeCloseTo(1);
    expect(moved.x2 - moved.x1).toBeCloseTo(0.6);
    expect(moved.y2 - moved.y1).toBeCloseTo(0.4);

    const square = { x1: 0.2, y1: 0.2, x2: 0.6, y2: 0.6 };
    const corner = dragCropRatio(square, 'se', 0.2, 0, 1);
    expect(corner).toEqual({ x1: 0.2, y1: 0.2, x2: 0.8, y2: 0.8 });
    const edge = dragCropRatio(square, 'e', 0.2, 0, 1);
    expect(edge.x1).toBeCloseTo(0.2);
    expect(edge.x2).toBeCloseTo(0.8);
    expect(edge.y2 - edge.y1).toBeCloseTo(0.6);
    expect((edge.y1 + edge.y2) / 2).toBeCloseTo(0.4);
  });
});
