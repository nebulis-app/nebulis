import { describe, it, expect } from 'vitest';
import { finishedAdjust } from '../../src/lib/finishedAdjust';

/** A sky of one gray with color grain of `grain` levels, and a twentieth of the pixels an object of the given color. */
function picture(object: [number, number, number], grain = 0): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(4000 * 4);
  for (let i = 0; i < 4000; i++) {
    const tint = i % 2 ? grain : -grain;
    const [r, g, b] = i % 20 === 0 ? object : [25 + tint, 25, 25 - tint];
    rgba.set([r, g, b, 255], i * 4);
  }
  return rgba;
}
describe('auto adjust on a finished picture', () => {
  it('adds only as much contrast as a dark sky can spare, and leaves brightness alone', () => {
    const adjust = finishedAdjust(picture([90, 85, 80]), true);
    expect(adjust.brightness).toBe(0);
    expect(adjust.contrast).toBeGreaterThan(0);
    // Under server/lib/imageEdit/pipeline.ts the sky keeps at least four fifths of its brightness.
    const sky = 25 / 255;
    expect((sky - 0.5) * (1 + 0.8 * adjust.contrast) + 0.5).toBeGreaterThan(0.78 * sky);
  });

  it('lifts a pale object, but not past what the sky grain allows', () => {
    const clean = finishedAdjust(picture([90, 80, 74]), true).saturation;
    const grainy = finishedAdjust(picture([90, 80, 74], 14), true).saturation;
    expect(clean).toBe(1.3);
    expect(grainy).toBeLessThan(1.3);
    expect(grainy).toBeGreaterThanOrEqual(1);
  });

  it('leaves the color of a colorful object, and of a mono picture, alone', () => {
    expect(finishedAdjust(picture([200, 80, 60]), true).saturation).toBe(1);
    expect(finishedAdjust(picture([90, 80, 74]), false).saturation).toBe(1);
  });
});
