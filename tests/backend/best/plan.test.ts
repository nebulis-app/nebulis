import { describe, expect, it } from 'vitest';
import { planNight, type PlanTarget } from '../../../server/lib/best/plan';
import type { NightGrid } from '../../../server/lib/best/goodHours';

// Eight hours in quarter hours. The rates are given, so only the planning is under test.
const STEPS = 32;
const grid: NightGrid = {
  lat: 45, lon: 0, bortle: 4,
  samples: Array.from({ length: STEPS }, (_, i) => ({ t: Date.UTC(2026, 11, 8, 20) + i * 900_000, moonAlt: -10, moonAz: 0, illumination: 0 })),
};
const flat = (rate: number, from = 0, to = STEPS) => Float64Array.from({ length: STEPS }, (_, i) => (i >= from && i < to ? rate : 0));
const target = (id: string, o: Partial<PlanTarget> = {}): PlanTarget =>
  ({ id, ra: 5, dec: 30, rates: flat(1), raw: 80, neededHours: 5, leftHours: 5, leftBasis: 'good', finished: false, ...o });
const settings = { nightStyle: 'deeper' as const, avoidMeridian: false };
const hours = (b: { from: number; to: number }) => (b.to - b.from) / 4;

describe('planning a night', () => {
  it('gives an object the time it needs, not an equal slice', () => {
    const plan = planNight({ grid, targets: [target('A'), target('B', { raw: 60, neededHours: 3, leftHours: 3 })], settings });
    expect(plan.blocks.map(b => [b.id, hours(b)])).toEqual(expect.arrayContaining([['A', 5], ['B', 3]]));
    expect(plan.blocks).toHaveLength(2);
  });

  it('plans only what is left, and leaves out what is finished', () => {
    const plan = planNight({
      grid, settings,
      targets: [target('done', { finished: true, leftHours: 0 }), target('A', { neededHours: 7.5, leftHours: 2.25, raw: 90 }), target('B', { raw: 50, neededHours: 20, leftHours: 20 })],
    });
    expect(plan.stepsAside).toEqual(['done']);
    expect(hours(plan.blocks.find(b => b.id === 'A')!)).toBe(2.25);
    expect(plan.blocks.map(b => b.id)).not.toContain('done');
  });

  it('keeps out of cloud', () => {
    const cloudy = Array.from({ length: STEPS }, (_, i) => i >= 12 && i < 20);
    const plan = planNight({ grid, targets: [target('A'), target('B')], settings, cloudy });
    expect(plan.blocks.length).toBeGreaterThan(0);
    for (const b of plan.blocks) expect(b.to <= 12 || b.from >= 20).toBe(true);
  });

  it('ends a block once the object is far below its best', () => {
    const rates = Float64Array.from({ length: STEPS }, (_, i) => (i < 16 ? 1 : 0.3));
    const plan = planNight({ grid, targets: [target('A', { rates, leftHours: 20, neededHours: 20 })], settings });
    expect(plan.blocks).toEqual([{ id: 'A', from: 0, to: 16, goodHours: 4 }]);
  });

  it('says a night with under one good hour is not worth it', () => {
    const plan = planNight({ grid, targets: [target('A', { rates: flat(0.2, 0, 16) })], settings });
    expect(plan).toMatchObject({ notWorthIt: true, blocks: [] });
  });

  it('keeps blocks short for someone who wants more of the sky', () => {
    const plan = planNight({
      grid, settings: { nightStyle: 'lighter', avoidMeridian: false },
      targets: ['A', 'B', 'C', 'D', 'E', 'F'].map(id => target(id, { neededHours: 2, leftHours: 2 })),
    });
    expect(plan.blocks.length).toBeGreaterThan(3);
    for (const b of plan.blocks) expect(hours(b)).toBeLessThanOrEqual(1);
  });

  it('makes no block under 45 minutes, none over another, and respects the longest block and the count asked for', () => {
    const plan = planNight({ grid, targets: ['A', 'B', 'C'].map(id => target(id)), settings, maxBlockMinutes: 90, maxObjects: 2 });
    expect(plan.blocks).toHaveLength(2);
    plan.blocks.forEach((b, i) => {
      expect(hours(b)).toBeGreaterThanOrEqual(0.75);
      expect(hours(b)).toBeLessThanOrEqual(1.5);
      if (i > 0) expect(b.from).toBeGreaterThanOrEqual(plan.blocks[i - 1]!.to);
    });
  });
});
