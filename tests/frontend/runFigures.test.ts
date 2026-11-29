import { describe, expect, it } from 'vitest';
import { batteryVerdict, dropShare, goalProgress, runEndsAt } from '../../src/lib/runFigures';

describe('dropShare', () => {
  it('says nothing until there are enough frames for a rate', () => {
    expect(dropShare(5, 3)).toBeNull();
    expect(dropShare(null, 4)).toBeNull();
    expect(dropShare(8, null)).toBeNull();
  });
  it('reads ok below 15%, watch from 15%, bad from 40%', () => {
    expect(dropShare(97, 3)).toMatchObject({ percent: 3, tone: 'ok' });
    expect(dropShare(85, 15)).toMatchObject({ percent: 15, tone: 'watch' });
    expect(dropShare(61, 39)).toMatchObject({ percent: 39, tone: 'watch' });
    expect(dropShare(60, 40)).toMatchObject({ percent: 40, tone: 'bad' });
  });
  it('is the IC447 night: 101 kept and 131 thrown away is bad', () => {
    expect(dropShare(101, 131)).toMatchObject({ dropped: 131, total: 232, percent: 56, tone: 'bad' });
  });
});

describe('goalProgress', () => {
  const f = (goalSec: number, remainingSec: number) => ({ filter: null, goalSec, exposureSec: 10, remainingSec });
  it('adds up the filters and never counts more than a goal asks for', () => {
    expect(goalProgress([f(3600, 1800), f(7200, 0)])).toEqual({ doneSec: 1800 + 7200, goalSec: 10_800, fraction: 9000 / 10_800 });
    expect(goalProgress([f(3600, -600)])).toMatchObject({ doneSec: 3600, fraction: 1 });
  });
  it('is null with no goal', () => {
    expect(goalProgress(undefined)).toBeNull();
    expect(goalProgress([])).toBeNull();
    expect(goalProgress([f(0, 0)])).toBeNull();
  });
});

describe('runEndsAt', () => {
  it('is the earlier of the target setting and the end of the night', () => {
    expect(runEndsAt(5000, 9000)).toBe(5000);
    expect(runEndsAt(9000, 5000)).toBe(5000);
    expect(runEndsAt(null, 9000)).toBe(9000);
    expect(runEndsAt(5000, null)).toBe(5000);
    expect(runEndsAt(null, null)).toBeNull();
  });
});

describe('batteryVerdict', () => {
  const now = 1_000_000;
  it('lasts when it outlasts the run, and says when it does not', () => {
    expect(batteryVerdict({ charging: false, minutesLeft: 300, readAtMs: now, endsAtMs: now + 120 * 60_000 })).toEqual({ kind: 'outlasts' });
    expect(batteryVerdict({ charging: false, minutesLeft: 60, readAtMs: now, endsAtMs: now + 120 * 60_000 })).toEqual({ kind: 'short', at: now + 60 * 60_000, shortMin: 60 });
  });
  it('says nothing when charging, and unknown without a reading or an end', () => {
    expect(batteryVerdict({ charging: true, minutesLeft: 10, readAtMs: now, endsAtMs: now + 1 })).toEqual({ kind: 'charging' });
    expect(batteryVerdict({ charging: false, minutesLeft: null, readAtMs: now, endsAtMs: now + 1000 })).toEqual({ kind: 'unknown' });
    expect(batteryVerdict({ charging: false, minutesLeft: 60, readAtMs: now, endsAtMs: null })).toEqual({ kind: 'unknown' });
  });
});
