// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import type { ClimateDay, ClimateMonth, ClimateWeek } from '../../src/lib/api/planner';
import { bestMonths, bestStretch, comingNights, moonOfEvening, monthName, monthTicks, nextWeeks, periodLabel, storeClimateCloud, storedClimateCloud, weakestMonth, weekLabel } from '../../src/lib/climate';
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

describe('the coming nights', () => {
  // A non-leap year of days, clear half the time, and fully clear from 10 to 20 January.
  const days: ClimateDay[] = Array.from({ length: 365 }, (_, i) => {
    const d = new Date(Date.UTC(2025, 0, 1 + i));
    const day = `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    return { day, nights: 70, clearProbability: d.getUTCMonth() === 0 && d.getUTCDate() >= 10 && d.getUTCDate() <= 20 ? 1 : 0.5 };
  });
  const noMoon = () => ({ fraction: 0, phase: 0 });

  it('lists the next thirty evenings with their date\'s share of clear nights', () => {
    const nights = comingNights(days, new Date(2026, 0, 1, 15), 30, noMoon);
    expect(nights).toHaveLength(30);
    expect(nights[0].date).toEqual(new Date(2026, 0, 1));
    expect(nights[29].date).toEqual(new Date(2026, 0, 30));
    expect(nights[0].probability).toBe(0.5);
    expect(nights[9].probability).toBe(1);
    expect(nights[0].phase).toBe('New Moon');
    expect(comingNights(undefined, new Date())).toEqual([]);
  });

  it('reads 29 February as the 28th and crosses the year\'s end', () => {
    const leap = days.map(d => (d.day === '02-28' ? { ...d, clearProbability: 0.9 } : d));
    expect(comingNights(leap, new Date(2028, 1, 29), 1, noMoon)[0].probability).toBe(0.9);
    const across = comingNights(days, new Date(2026, 11, 30), 4, noMoon);
    expect(across.map(n => n.date.getDate())).toEqual([30, 31, 1, 2]);
    expect(across.every(n => n.probability === 0.5)).toBe(true);
  });

  it('scales a night down by the moonlight', () => {
    const full = () => ({ fraction: 1, phase: 0.5 });
    const [n] = comingNights(days, new Date(2026, 0, 12), 1, full);
    expect(n).toMatchObject({ probability: 1, moon: 1, phase: 'Full Moon', score: 0 });
  });

  it('finds the clearest dark stretch, and weighs the Moon in', () => {
    const nights = comingNights(days, new Date(2026, 0, 1), 30, noMoon);
    expect(bestStretch(nights)).toEqual({ start: 9, end: 13, probability: 1, moonMax: 0 });
    // A full Moon over the clear days moves the best stretch to dark nights.
    const moonOver = (d: Date) => ({ fraction: d.getDate() >= 8 && d.getDate() <= 22 ? 1 : 0, phase: 0.5 });
    const dark = comingNights(days, new Date(2026, 0, 1), 30, moonOver);
    const best = bestStretch(dark)!;
    expect(best.moonMax).toBe(0);
    expect(best.probability).toBe(0.5);
    expect(bestStretch(comingNights(days.map(d => ({ ...d, clearProbability: null })), new Date(), 30, noMoon))).toBeNull();
  });

  it('takes the Moon at eleven in the evening', () => {
    const m = moonOfEvening(new Date(2026, 0, 3));
    expect(m.fraction).toBeGreaterThan(0.95); // full Moon on 3 January 2026
  });
});
