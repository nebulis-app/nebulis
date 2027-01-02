import { describe, it, expect } from 'vitest';
import { calendarYearOf, isDateKey, newestOfEachObject, rangeProblem, presetOf, presetRange } from '../../src/lib/season';

describe('the pictures shown first', () => {
  it('are the newest of each object, newest first', () => {
    const images = [
      { id: 'a', objectId: 'M31', addedAt: '2026-11-13T10:00:00Z' },
      { id: 'b', objectId: 'M42', addedAt: '2026-11-20T10:00:00Z' },
      { id: 'c', objectId: 'M31', addedAt: '2026-12-20T10:00:00Z' },
    ];
    expect(newestOfEachObject(images).map(i => i.id)).toEqual(['c', 'b']);
  });
});

describe('season presets', () => {
  const today = new Date(2026, 11, 4, 21, 0);

  it('maps each preset to its nights', () => {
    expect(presetRange('thisYear', today)).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(presetRange('lastYear', today)).toEqual({ from: '2025-01-01', to: '2025-12-31' });
    expect(presetRange('last12', today)).toEqual({ from: '2025-12-05', to: '2026-12-04' });
  });

  it('recognises a preset from its range, and anything else as custom', () => {
    expect(presetOf('2026-01-01', '2026-12-31', today)).toBe('thisYear');
    expect(presetOf('2025-12-05', '2026-12-04', today)).toBe('last12');
    expect(presetOf('2025-09-01', '2026-04-30', today)).toBe('custom');
  });

  it('titles a range by its year only when it is exactly one calendar year', () => {
    expect(calendarYearOf('2026-01-01', '2026-12-31')).toBe(2026);
    expect(calendarYearOf('2025-12-05', '2026-12-04')).toBeNull();
    expect(calendarYearOf('2026-01-01', '2026-06-30')).toBeNull();
  });
});

describe('what the page will ask for', () => {
  it('starts the last 12 months on 1 March when today is 29 February', () => {
    expect(presetRange('last12', new Date(2028, 1, 29))).toEqual({ from: '2027-03-01', to: '2028-02-29' });
  });

  it('takes only whole, real dates', () => {
    expect(isDateKey('2026-02-28')).toBe(true);
    // A year still being typed, a day that does not exist, and a link with nonsense in it.
    expect(['0002-01-01', '2026-02-31', '2026-1-1', 'abc'].some(isDateKey)).toBe(false);
  });

  it('names what is wrong with a range instead of asking the server', () => {
    expect(rangeProblem('2026-01-01', '2026-12-31')).toBeNull();
    expect(rangeProblem('abc', '2026-12-31')).toBe('invalid');
    expect(rangeProblem('2026-12-31', '2026-01-01')).toBe('order');
    expect(rangeProblem('2010-01-01', '2026-12-31')).toBe('tooLong');
  });
});
