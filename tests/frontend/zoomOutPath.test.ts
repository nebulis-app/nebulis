import { describe, it, expect } from 'vitest';
import { coverSize, rotateFocusCCW, toKeyframes, zoomOutPath, type PathStep, type Size } from '../../src/components/gallery/zoomOutPath';

const SCREENS: Size[] = [{ w: 1920, h: 1080 }, { w: 1080, h: 1920 }, { w: 390, h: 844 }];
const PICTURES: Size[] = [{ w: 1080, h: 1920 }, { w: 3000, h: 2000 }, { w: 1000, h: 1000 }];
const SQUARE: Size = { w: 1000, h: 1000 };
const HD: Size = { w: 1920, h: 1080 };

/** The four screen corners, mapped back into the cover-sized picture. */
function cornersInPicture(screen: Size, step: PathStep) {
  const a = (-step.rotateDeg * Math.PI) / 180;
  return [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sy]) => {
    const x = (sx! * screen.w) / 2 / step.scale;
    const y = (sy! * screen.h) / 2 / step.scale;
    return { x: step.cx + x * Math.cos(a) - y * Math.sin(a), y: step.cy + x * Math.sin(a) + y * Math.cos(a) };
  });
}

describe('zoomOutPath', () => {
  it('never uncovers a corner', () => {
    const bad: string[] = [];
    for (const screen of SCREENS) for (const picture of PICTURES) {
      const base = coverSize(screen, picture);
      for (const x of [0.02, 0.5, 0.98]) for (const y of [0.02, 0.5, 0.98]) for (const size of [0.05, 0.4, null]) {
        for (const step of zoomOutPath(screen, picture, { x, y, size })) {
          for (const c of cornersInPicture(screen, step)) {
            if (c.x < -0.5 || c.y < -0.5 || c.x > base.w + 0.5 || c.y > base.h + 0.5) {
              bad.push(`${screen.w}x${screen.h} ${picture.w}x${picture.h} ${x},${y},${size}`);
            }
          }
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('ends level at normal fill', () => {
    const last = zoomOutPath(HD, HD, { x: 0.3, y: 0.7, size: 0.2 }).at(-1)!;
    expect(last.rotateDeg).toBe(0);
    expect(last.scale).toBe(1);
  });

  it('starts turned counter-clockwise and only turns clockwise', () => {
    const path = zoomOutPath(HD, HD, { x: 0.5, y: 0.5, size: null });
    expect(path).toHaveLength(61);
    expect(path[0]!.rotateDeg).toBe(-15);
    expect(path.every((s, i) => i === 0 || s.rotateDeg >= path[i - 1]!.rotateDeg)).toBe(true);
  });

  it('opens centered on a central object', () => {
    const first = zoomOutPath(HD, HD, { x: 0.5, y: 0.5, size: 0.3 })[0]!;
    expect(first.cx).toBeCloseTo(960);
    expect(first.cy).toBeCloseTo(540);
  });

  it('ends as near the object as the edges allow', () => {
    const last = zoomOutPath(HD, { w: 1080, h: 1920 }, { x: 0.5, y: 0.05, size: 0.2 }).at(-1)!;
    expect(last.cy).toBeCloseTo(540);
  });

  it('keeps the opening zoom within its limits', () => {
    const opening = (size: number | null) => zoomOutPath(SQUARE, SQUARE, { x: 0.5, y: 0.5, size })[0]!.scale;
    expect(opening(0.05)).toBeCloseTo(2.5);
    expect(opening(1.5)).toBeCloseTo(1.4);
    expect(opening(null)).toBeCloseTo(2);
  });

  it('does not upscale a small picture past 3x', () => {
    const first = zoomOutPath(HD, { w: 640, h: 480 }, { x: 0.5, y: 0.5, size: 0.05 })[0]!;
    expect(first.scale).toBeCloseTo(1.4);
  });

  it('rotates the focus with the picture', () => {
    const turned = rotateFocusCCW({ x: 0.2, y: 0.3, size: 0.1 }, { w: 200, h: 100 });
    expect(turned.x).toBeCloseTo(0.3);
    expect(turned.y).toBeCloseTo(0.8);
    expect(turned.size).toBeCloseTo(0.2);
  });

  it('writes keyframes that put the path point at the screen center', () => {
    const frames = toKeyframes(HD, [{ scale: 2, rotateDeg: -20, cx: 100, cy: 200 }]);
    expect(frames[0]!.transform).toBe('translate(960px, 540px) rotate(-20deg) scale(2) translate(-100px, -200px)');
  });
});
