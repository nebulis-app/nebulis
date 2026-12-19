import { describe, expect, it } from 'vitest';
import { alignmentLimit } from '../../../server/lib/stacking/engine.js';

describe('alignmentLimit', () => {
  it('keeps the setting for sharp stars, where every frame lines up to about half a pixel', () => {
    expect(alignmentLimit([0.4, 0.45, 0.5, 0.5, 0.55], 1)).toBe(1);
  });
  it('widens for soft stars, where every frame is off by about the same larger amount', () => {
    expect(alignmentLimit([1.5, 1.6, 1.6, 1.7, 1.95], 1)).toBeCloseTo(3.2);
  });
  it('still rejects a frame far worse than its neighbors', () => {
    const limit = alignmentLimit([0.4, 0.45, 0.5, 0.5, 0.55], 1);
    expect(2.5).toBeGreaterThan(limit);
  });
  it('uses the setting when nothing lined up', () => {
    expect(alignmentLimit([], 1)).toBe(1);
  });
});
