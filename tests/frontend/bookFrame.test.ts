import { describe, it, expect } from 'vitest';
import { boxOfFrame, frameFromBox, rotateBoxClockwise, shownAspect, turnedBox } from '../../src/lib/bookFrame';

describe('book picture frame', () => {
  it('swaps the shown aspect for a quarter turn', () => {
    expect(shownAspect(1.5, 0)).toBe(1.5);
    expect(shownAspect(1.5, 180)).toBe(1.5);
    expect(shownAspect(1.5, 90)).toBeCloseTo(2 / 3);
    expect(shownAspect(1.5, 270)).toBeCloseTo(2 / 3);
  });

  it('shows the part of the picture the frame covers', () => {
    expect(boxOfFrame({ x: 50, y: 50, zoom: 1, turn: 0 }, 0.75, 1.5)).toEqual({ x1: 0.25, y1: 0, x2: 0.75, y2: 1 });
    const box = boxOfFrame({ x: 20, y: 30, zoom: 2, turn: 0 }, 0.75, 1.5);
    expect(box.x1).toBeCloseTo(0.15);
    expect(box.y1).toBeCloseTo(0.15);
    expect(box.x2).toBeCloseTo(0.4);
    expect(box.y2).toBeCloseTo(0.65);
    expect(boxOfFrame({ x: 50, y: 50, zoom: 1, turn: 0 }, 1.5, 1.5)).toEqual({ x1: 0, y1: 0, x2: 1, y2: 1 });
  });

  it('turns a crop box back into the same printed frame', () => {
    const frame = { x: 20, y: 30, zoom: 2, turn: 0 as const };
    const box = boxOfFrame(frame, 0.75, 1.5);
    expect(frameFromBox(box, 0, 0.75, 1.5)).toEqual(frame);
    expect(frameFromBox({ x1: 0, y1: 0, x2: 1, y2: 1 }, 0, 1.5, 1.5)).toEqual({ x: 50, y: 50, zoom: 1, turn: 0 });
    expect(frameFromBox({ x1: 0, y1: 0, x2: 1, y2: 1 }, 90, 2 / 3, 2 / 3)).toEqual({ x: 50, y: 50, zoom: 1, turn: 90 });
  });

  it('turns a crop box with the picture', () => {
    expect(rotateBoxClockwise({ x1: 0.1, y1: 0.2, x2: 0.4, y2: 0.6 })).toEqual({ x1: 0.4, y1: 0.1, x2: 0.8, y2: 0.4 });
    let box = { x1: 0.1, y1: 0.2, x2: 0.4, y2: 0.6 };
    for (let i = 0; i < 4; i++) box = rotateBoxClockwise(box);
    expect(box.x1).toBeCloseTo(0.1);
    expect(box.y1).toBeCloseTo(0.2);
    expect(box.x2).toBeCloseTo(0.4);
    expect(box.y2).toBeCloseTo(0.6);
  });

  it('keeps the page shape after turning a crop box', () => {
    const target = 210 / 297;
    const natural = 1.5;
    const box = { x1: 0.2, y1: 0.1, x2: 0.6, y2: 0.84 };
    const turned = turnedBox(box, 0, target, natural);
    const pixelAspect = ((turned.x2 - turned.x1) * shownAspect(natural, 90)) / (turned.y2 - turned.y1);
    expect(pixelAspect).toBeCloseTo(target, 4);
    expect(turned.x1).toBeGreaterThanOrEqual(0);
    expect(turned.x2).toBeLessThanOrEqual(1);
    expect(turned.y1).toBeGreaterThanOrEqual(0);
    expect(turned.y2).toBeLessThanOrEqual(1);
  });
});
