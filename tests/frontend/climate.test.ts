// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import type { ClimateMonth, ClimateWeek } from '../../src/lib/api/planner';
import { bestMonths, monthName, monthTicks, nextWeeks, periodLabel, storeClimateCloud, storedClimateCloud, weakestMonth, weekLabel } from '../../src/lib/climate';
import { __resetUiSettingsForTests } from '../../src/lib/uiSettings';

const weeks = (probs: (number | null)[]): ClimateWeek[] => probs.map((p, week) => {
  const d = new Date(Date.UTC(2025, 0, 1 + week * 7));
  return {
    week,
    start: `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`,
    nights: 70, clearProbability: p, clearHoursMean: null, darkHoursMean: null, humidityMean: null, byYear: [],
  };
});

const months = (means: (number | null)[]): ClimateMonth[] => means.map((v, i) => ({
  month: i + 1, clearNightsMean: v, clearNightsMin: v, clearNightsMax: v, minYear: v === null ? null : 2016, maxYear: v === null ? null : 2025, byYear: [],
}));

describe('bestMonths and weakestMonth', () => {
  it('finds the three clearest months in a row, wrapping past December', () => {
    const m = months([16, 15, 9, 10, 10, 10, 10, 10, 10, 10, 10, 14]);
    expect(bestMonths(m)).toMatchObject({ start: 11, end: 1, mean: 15 });
    expect(weakestMonth(m)?.month).toBe(3);
  });

  it('skips runs with a month missing, and gives nothing without data', () => {
    const m = months([10, 10, 10, 10, 10, 10, 18, null, 18, 12, 12, 12]);
    expect(bestMonths(m)).toMatchObject({ start: 8, end: 10 });
    expect(bestMonths(months(Array(12).fill(null)))).toBeNull();
    expect(weakestMonth(months(Array(12).fill(null)))).toBeNull();
  });
});

describe('nextWeeks', () => {
  it('adds up the weekly shares of the next 28 days and compares them with the year', () => {
    const p = Array(52).fill(0.25);
    p[0] = 0.75; p[1] = 0.75; p[2] = 0.75; p[3] = 0.75;
    // From 1 January: 28 days in weeks 0-3, three clear nights in four.
    expect(nextWeeks(weeks(p), 120, new Date(2027, 0, 1))).toEqual({ nights: 21, days: 28, compared: 'better' });
    expect(nextWeeks(weeks(Array(52).fill(0.25)), 91, new Date(2027, 5, 1))).toMatchObject({ nights: 7, compared: 'average' });
    expect(nextWeeks(weeks(Array(52).fill(0.1)), 200, new Date(2027, 5, 1))).toMatchObject({ compared: 'worse' });
  });

  it('says nothing when most of those weeks have no data', () => {
    const p: (number | null)[] = Array(52).fill(0.5);
    p[0] = null; p[1] = null;
    expect(nextWeeks(weeks(p), 180, new Date(2027, 0, 1))).toBeNull();
    expect(nextWeeks(weeks(p), null, new Date(2027, 5, 1))).toBeNull();
  });
});

describe('labels', () => {
  it('names a week by its first day, and a period to the last day of its last week', () => {
    const w = weeks(Array(52).fill(0.5));
    expect(weekLabel('03-12')).toMatch(/12/);
    expect(periodLabel(w, 0, 3)).toMatch(/1.*–.*28/);
    // Week 51 runs to 31 December.
    expect(periodLabel(w, 50, 51)).toMatch(/–.*31/);
  });

  it('names a month in the reader\'s language', () => {
    expect(monthName(8)).toMatch(/Aug/);
    expect(monthName(8, 'long')).toMatch(/August/);
  });

  it('puts one month name where each month starts', () => {
    const ticks = monthTicks(weeks(Array(52).fill(0.5)));
    expect(ticks).toHaveLength(12);
    expect(ticks[0].week).toBe(0);
    expect(ticks[1].week).toBe(5); // 5 February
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
    expect(storedClimateCloud(null)).toBe(30);
    localStorage.setItem('nebulis-climate-max-cloud', JSON.stringify({ a: 37 }));
    expect(storedClimateCloud('a')).toBe(30);
    localStorage.setItem('nebulis-climate-max-cloud', 'not json');
    expect(storedClimateCloud('a')).toBe(30);
  });
});
