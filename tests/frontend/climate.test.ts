// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import type { ClimateDay, ClimateMonth, ClimateWeek } from '../../src/lib/api/planner';
import {
  bestMonths, bestStretch, comingNights, monthName, onRing, periodLabel, storeClimateCloud, storedClimateCloud, usualClearNights, weakestMonth, weekLabel,
} from '../../src/lib/climate';
import { addDaysToDateKey } from '../../src/lib/forecastNights';
import { __resetUiSettingsForTests } from '../../src/lib/uiSettings';

const months = (means: (number | null)[]): ClimateMonth[] => means.map((v, i) => ({
  month: i + 1, clearNightsMean: v, clearNightsMin: v, clearNightsMax: v, minYear: v === null ? null : 2016, maxYear: v === null ? null : 2025,
}));

describe('bestMonths and weakestMonth', () => {
  it('finds the three clearest months in a row, past December if need be', () => {
    const m = months([16, 15, 9, 10, 10, 10, 10, 10, 10, 10, 10, 14]);
    const best = bestMonths(m)!;
    expect(best).toEqual({ start: 11, end: 1, mean: 15 });
    expect([10, 11, 0, 1, 2].map(i => onRing(i, best.start, best.end))).toEqual([false, true, true, true, false]);
    expect(weakestMonth(m)).toEqual({ month: 3, nights: 9 });
  });

  it('skips runs with a month missing, and gives nothing without data', () => {
    expect(bestMonths(months([10, 10, 10, 10, 10, 10, 18, null, 18, 12, 12, 12]))).toMatchObject({ start: 8, end: 10 });
    expect(bestMonths(months(Array(12).fill(null)))).toBeNull();
    expect(weakestMonth(months(Array(12).fill(null)))).toBeNull();
  });
});

describe('labels', () => {
  const weeks: ClimateWeek[] = Array.from({ length: 52 }, (_, week) => ({
    week, start: addDaysToDateKey('2025-01-01', week * 7).slice(5), nights: 70, clearProbability: 0.5, clearHoursMean: null, darkHoursMean: null,
  }));

  it('names a week by its first day, and a period to the last day of its last week, in any zone', () => {
    const zone = process.env.TZ;
    for (const tz of ['UTC', 'America/Chicago', 'Pacific/Auckland']) {
      process.env.TZ = tz;
      expect(weekLabel(weeks[10])).toBe('Mar 12');
      expect(periodLabel(weeks, 0, 3)).toBe('Jan 1 – Jan 28');
      expect(periodLabel(weeks, 50, 51)).toBe('Dec 17 – Dec 31');
      expect(monthName(8, 'long')).toBe('August');
    }
    process.env.TZ = zone;
  });
});

describe('the cloud limit per site', () => {
  beforeEach(() => { localStorage.clear(); __resetUiSettingsForTests(); });

  it('defaults to 30%, remembers a choice per site, and ignores a value it does not offer', () => {
    expect(storedClimateCloud('a')).toBe(30);
    storeClimateCloud('a', 40);
    storeClimateCloud('b', 20);
    expect(storedClimateCloud('a')).toBe(40);
    expect(storedClimateCloud('b')).toBe(20);
    for (const bad of [JSON.stringify({ a: 37 }), 'not json', '[]']) {
      localStorage.setItem('nebulis-climate-max-cloud', bad);
      expect(storedClimateCloud('a')).toBe(30);
    }
  });
});

describe('the coming nights', () => {
  // Clear half the time, and always from 10 to 20 January.
  const days: ClimateDay[] = Array.from({ length: 365 }, (_, i) => {
    const day = addDaysToDateKey('2025-01-01', i).slice(5);
    return { day, nights: 70, clearProbability: day >= '01-10' && day <= '01-20' ? 1 : 0.5 };
  });
  const noMoon = () => ({ fraction: 0, phase: 0 });
  const nights = (today: string, count: number, moon = noMoon as (day: string) => { fraction: number; phase: number }, from = days) =>
    comingNights(from, today, 'Europe/Paris', count, moon);

  it('gives each night its date\'s share, 29 February the 28th\'s, and crosses the year\'s end', () => {
    const january = nights('2026-01-01', 30);
    expect([january[0], january[29]].map(n => n.day)).toEqual(['2026-01-01', '2026-01-30']);
    expect([january[0], january[9]].map(n => n.probability)).toEqual([0.5, 1]);
    expect(january[0].phase).toBe('New Moon');
    const leap = days.map(d => (d.day === '02-28' ? { ...d, clearProbability: 0.9 } : d));
    expect(nights('2028-02-29', 1, noMoon, leap)[0].probability).toBe(0.9);
    expect(nights('2026-12-30', 4).map(n => n.day.slice(5))).toEqual(['12-30', '12-31', '01-01', '01-02']);
  });

  it('finds the clearest dark stretch, and weighs the Moon in', () => {
    expect(bestStretch(nights('2026-01-01', 30), 5)).toEqual({ start: 9, end: 13, probability: 1, moonMax: 0 });
    const fullOverIt = (day: string) => ({ fraction: day >= '2026-01-08' && day <= '2026-01-22' ? 1 : 0, phase: 0.5 });
    expect(bestStretch(nights('2026-01-01', 30, fullOverIt), 5)).toMatchObject({ probability: 0.5, moonMax: 0 });
    expect(bestStretch(nights('2026-01-01', 30, noMoon, []), 5)).toBeNull();
  });

  it('compares the coming weeks with the year', () => {
    const four = nights('2026-01-01', 28);
    expect(usualClearNights(four, 120)).toEqual({ nights: 20, compared: 'better' });
    expect(usualClearNights(four, 255)).toMatchObject({ compared: 'average' });
    expect(usualClearNights(four, 330)).toMatchObject({ compared: 'worse' });
    expect(usualClearNights(four, null)).toBeNull();
    expect(usualClearNights(nights('2026-01-01', 28, noMoon, days.slice(0, 15)), 120)).toBeNull();
  });

  it('takes the Moon at eleven in the evening at the site, wherever the reader is', () => {
    // Full on 3 January 2026 at 10:03 UTC. In Auckland 23:00 on the 3rd is exactly 10:00 UTC.
    const [night] = comingNights(days, '2026-01-03', 'Pacific/Auckland', 1);
    expect(night.moon).toBeGreaterThan(0.99);
    expect(night.phase).toBe('Full Moon');
  });
});
