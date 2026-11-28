import { describe, expect, it } from 'vitest';
import { computeBestTonightScore, smallObjectFactor } from '../../server/lib/bestTonightScore.js';

describe('smallObjectFactor', () => {
  it('keeps 15% of a speck, all of anything from 5 arcminutes, and leaves an unknown size alone', () => {
    expect(smallObjectFactor(1.9)).toBeCloseTo(0.15);
    expect(smallObjectFactor(2)).toBeCloseTo(0.15);
    expect(smallObjectFactor(3.5)).toBeCloseTo(0.575);
    expect(smallObjectFactor(5)).toBe(1);
    expect(smallObjectFactor(70)).toBe(1);
    expect(smallObjectFactor(null)).toBe(1);
  });

  it('ranks a speck far below a good target with the same sky', () => {
    const night = [new Date('2026-11-20T02:00:00Z'), new Date('2026-11-20T10:00:00Z')] as const;
    const sky = { maxAlt: 85, risesAt: null, setsAt: null, magnitude: 10, maxAltTime: '2026-11-20T06:00:00Z' };
    const speck = computeBestTonightScore({ ...sky, majorAxisArcmin: 1.9 }, ...night).total;
    const good = computeBestTonightScore({ ...sky, majorAxisArcmin: 30 }, ...night).total;
    expect(speck).toBeLessThan(good * 0.25);
  });
});
