import { describe, it, expect } from 'vitest';
import { clampZoom, FIT, visiblePart, zoomAt } from '../../src/lib/zoom';

// A tall picture on a wide stage, so there is room at the sides until it is zoomed well in.
const frame = { width: 800, height: 600, boxWidth: 300, boxHeight: 600 };

describe('picture zoom', () => {
  it('keeps the spot under the pointer where it is', () => {
    const z = zoomAt(FIT, 4, 50, -150, frame, 8);
    // The picture point that was at (50, -150) is still there: offset + point * scale.
    expect([z.x + 50 * z.scale, z.y + -150 * z.scale]).toEqual([50, -150]);
  });

  it('does not go below fit, past the maximum, or off the stage', () => {
    expect(zoomAt(FIT, 0.2, 50, 50, frame, 8)).toEqual(FIT);
    expect(zoomAt(FIT, 100, 0, 0, frame, 8).scale).toBe(8);
    // Zoomed, a side shorter than the stage moves inside it; fitted, it stays centered.
    expect(clampZoom({ scale: 1, x: 500, y: 500 }, frame, 8)).toEqual(FIT);
    expect(clampZoom({ scale: 2, x: 500, y: 500 }, frame, 8)).toEqual({ scale: 2, x: 100, y: 300 });
  });

  it('says which part is on the stage', () => {
    expect(visiblePart(FIT, frame)).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect(visiblePart({ scale: 2, x: 0, y: 300 }, frame)).toEqual({ x: 0, y: 0, width: 1, height: 0.5 });
  });
});
