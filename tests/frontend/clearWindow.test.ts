import { describe, expect, it } from 'vitest';
import { isClearHour, scoreNight } from '../../src/lib/plannerNight';
import type { ForecastHour } from '../../src/lib/api/planner';

const START = Date.parse('2026-12-23T02:00:00Z');
const dark = { start: START, end: START + 8 * 3_600_000 };
const night = (cloud: number): ForecastHour[] => Array.from({ length: 9 }, (_, i) => ({
  time: new Date(START + i * 3_600_000).toISOString(), cloudCover: cloud, cloudCoverLow: 0, cloudCoverMid: 0, cloudCoverHigh: 0,
  seeing: null, transparency: null, humidity: 40, temperature: 10, dewPoint: 0, wind: 5, visibility: null, precipProb: 0,
  jetStream: null, cape: null,
}));
const score = (cloud: number, moon: number) => scoreNight(night(cloud), moon, 'UTC', dark, (k) => k)!;

describe('a clear hour is 30% cloud or less, whatever the Moon does', () => {
  it('has one limit', () => {
    expect([isClearHour(30), isClearHour(31)]).toEqual([true, false]);
  });

  it('gives a clear full-Moon night its window', () => {
    const r = score(0, 100);
    expect(r.bestWindow).toMatchObject({ start: new Date(dark.start), end: new Date(dark.end), hours: 8 });
    expect([r.score, r.narrowbandScore]).toEqual([65, 90]);
  });

  it('gives a night at 40% none', () => {
    const r = score(40, 0);
    expect(r.bestWindow).toBeNull();
    expect(r.bestHour).toBeNull();
    expect(r.leastBadHour).not.toBeNull();
  });
});
