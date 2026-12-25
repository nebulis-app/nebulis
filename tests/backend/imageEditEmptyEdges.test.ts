import { describe, expect, it } from 'vitest';
import { emptyEdgeCrop } from '../../server/lib/imageEdit/emptyEdges.js';
import type { LinearImage } from '../../server/lib/imageEdit/pipeline.js';

/** A picture of sky (0.2) with `empty(x, y)` left at 0 where no frame reached. */
function picture(width: number, height: number, empty: (x: number, y: number) => boolean): LinearImage {
  const plane = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) plane[y * width + x] = empty(x, y) ? 0 : 0.2;
  return { width, height, planes: [plane, plane, plane] };
}

describe('emptyEdgeCrop', () => {
  it('leaves a picture with no empty edges alone', () => {
    expect(emptyEdgeCrop(picture(400, 300, () => false))).toBeNull();
  });

  it('cuts the empty strips off the sides that have them', () => {
    const crop = emptyEdgeCrop(picture(400, 300, (x, y) => x < 40 || y >= 270));
    expect(crop).not.toBeNull();
    expect(crop!.left).toBeGreaterThanOrEqual(0.1);
    expect(crop!.bottom).toBeGreaterThanOrEqual(0.1);
    expect(crop!.right).toBe(0);
    expect(crop!.top).toBe(0);
  });

  it('keeps every filled pixel clear of a tilted edge', () => {
    // The right edge leans in toward the bottom, like a rotated panel.
    const width = 400, height = 300;
    const edge = (y: number) => width - 30 - (y / height) * 40;
    const crop = emptyEdgeCrop(picture(width, height, (x, y) => x > edge(y)));
    expect(crop).not.toBeNull();
    expect(width * (1 - crop!.right)).toBeLessThanOrEqual(edge(height - 1) + 1);
  });

  it('gives no crop when too little of the picture is filled', () => {
    expect(emptyEdgeCrop(picture(400, 300, (x, y) => x > 60 || y > 50))).toBeNull();
  });
});
