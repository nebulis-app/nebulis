// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import type { ClimateWeek } from '../../src/lib/api/planner';
import { clearestStretch, monthTicks, periodLabel, storeClimateCloud, storedClimateCloud, weekLabel } from '../../src/lib/climate';
import { __resetUiSettingsForTests } from '../../src/lib/uiSettings';

const weeks = (probs: (number | null)[]): ClimateWeek[] => probs.map((p, week) => {
  const d = new Date(Date.UTC(2025, 0, 1 + week * 7));
  return {
    week,
    start: `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`,
    nights: 70, clearProbability: p, clearHoursMean: null, darkHoursMean: null, humidityMean: null, byYear: [],
  };
});

describe('clearestStretch', () => {
  it('finds the four clearest weeks in a row, wrapping past the end of the year', () => {
    const p = Array(52).fill(0.2);
    p[50] = 0.7; p[51] = 0.8; p[0] = 0.9; p[1] = 0.6;
    const s = clearestStretch(weeks(p))!;
    expect(s).toMatchObject({ start: 50, end: 1 });
    expect(s.probability).toBeCloseTo(0.75);
  });

  it('skips stretches with a week missing, and gives nothing without data', () => {
    const p: (number | null)[] = Array(52).fill(0.3);
    p[10] = 0.9; p[11] = null;
    // The stretch ending on the clear week, since every one holding week 11 is incomplete.
    const s = clearestStretch(weeks(p))!;
    expect(s).toMatchObject({ start: 7, end: 10 });
    expect(s.probability).toBeCloseTo(0.45);
    expect(clearestStretch(weeks(Array(52).fill(null)))).toBeNull();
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
