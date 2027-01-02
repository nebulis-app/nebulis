import { describe, it, expect } from 'vitest';
import { blockMinutesFor, findDefaultBlock, remainingGoalSec } from '../../src/components/planner/planSlot';
import { DEFAULT_BLOCK_MINUTES } from '../../src/components/planner/scheduleGeometry';

// A winter night in Iowa (CST): dark from 18:00 to 06:00 local, which is 00:00Z to 12:00Z. The target is Andromeda
// (RA 0.71h, Dec +41.3), well placed all night from 42N.
const NIGHT = { nightStart: '2027-01-15T00:00:00Z', nightEnd: '2027-01-15T12:00:00Z' };
const BASE = { ra: 0.71, dec: 41.3, lat: 42, lon: -93, ...NIGHT, busy: [], nowMs: Date.parse('2027-01-14T20:00:00Z') };

describe('findDefaultBlock', () => {
  it('returns one default-length block inside the dark window', () => {
    const block = findDefaultBlock(BASE);
    expect(block).not.toBeNull();
    if (!block) return;
    expect(block.end.getTime() - block.start.getTime()).toBe(DEFAULT_BLOCK_MINUTES * 60_000);
    expect(block.start.getTime()).toBeGreaterThanOrEqual(Date.parse(NIGHT.nightStart));
    expect(block.end.getTime()).toBeLessThanOrEqual(Date.parse(NIGHT.nightEnd));
  });

  it('works around a block that is already planned', () => {
    const first = findDefaultBlock(BASE);
    expect(first).not.toBeNull();
    if (!first) return;
    const second = findDefaultBlock({ ...BASE, busy: [{ start: first.start.getTime(), end: first.end.getTime() }] });
    expect(second).not.toBeNull();
    if (!second) return;
    const overlaps = second.start.getTime() < first.end.getTime() && second.end.getTime() > first.start.getTime();
    expect(overlaps).toBe(false);
  });

  it('returns null when the whole night is taken', () => {
    const busy = [{ start: Date.parse(NIGHT.nightStart), end: Date.parse(NIGHT.nightEnd) }];
    expect(findDefaultBlock({ ...BASE, busy })).toBeNull();
  });

  it('starts no earlier than now once the night has begun', () => {
    const nowMs = Date.parse('2027-01-15T10:00:00Z');
    const block = findDefaultBlock({ ...BASE, nowMs });
    if (block) expect(block.start.getTime()).toBeGreaterThanOrEqual(nowMs);
  });
});

describe('block length from a goal', () => {
  it('uses the default 90 minutes with no goal', () => {
    expect(blockMinutesFor(null, 600)).toBe(90);
    expect(blockMinutesFor(0, 600)).toBe(90);
  });

  it('uses what the goal still needs, rounded to 15 minutes', () => {
    expect(blockMinutesFor(3 * 3600, 600)).toBe(180);
    expect(blockMinutesFor(2 * 3600 + 7 * 60, 600)).toBe(120);
  });

  it('never books more than six hours or more than the night has', () => {
    expect(blockMinutesFor(20 * 3600, 900)).toBe(360);
    expect(blockMinutesFor(5 * 3600, 240)).toBe(240);
  });

  it('never goes below the minimum block', () => {
    expect(blockMinutesFor(2 * 60, 600)).toBe(15);
  });

  it('plans a longer block when asked', () => {
    const block = findDefaultBlock({ ...BASE, durationMinutes: 180 });
    expect(block).not.toBeNull();
    if (block) expect(block.end.getTime() - block.start.getTime()).toBe(180 * 60_000);
  });
});

describe('remainingGoalSec', () => {
  it('is the largest remaining filter, and null when nothing is open', () => {
    expect(remainingGoalSec(undefined)).toBeNull();
    expect(remainingGoalSec({ complete: true, filters: [{ remainingSec: 3600 }] })).toBeNull();
    expect(remainingGoalSec({ complete: false, filters: [{ remainingSec: 1800 }, { remainingSec: 7200 }] })).toBe(7200);
    expect(remainingGoalSec({ complete: false, filters: [{ remainingSec: 0 }] })).toBeNull();
    expect(remainingGoalSec({ complete: false, filters: [{ remainingSec: 1800, panels: 4 }, { remainingSec: 3600 }] })).toBe(7200);
  });
});
