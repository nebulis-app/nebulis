import { describe, it, expect } from 'vitest';
import { addDays, datesBetween, hoursBin, isDateKey, parseScale, parseShow, rangeFor, stepAnchor, weekday } from '../../src/components/planner/outlook/outlookRange';

describe('the outlook ranges', () => {
  it('reads the URL, and anything else is the night planner or the targets view', () => {
    expect(parseScale('week')).toBe('week');
    expect(parseScale('day')).toBeNull();
    expect(parseScale(null)).toBeNull();
    expect(parseShow('planned')).toBe('planned');
    expect(parseShow('x')).toBe('targets');
    expect(isDateKey('2026-02-28')).toBe(true);
    expect(isDateKey('2026-02-30')).toBe(false);
    expect(isDateKey('2026-2-3')).toBe(false);
  });

  it('a week starts on the locale first day, Monday or Sunday', () => {
    expect(weekday('2026-12-21')).toBe(1);
    expect(rangeFor('week', '2026-12-24', 1)).toEqual({ from: '2026-12-21', to: '2026-12-27' });
    expect(rangeFor('week', '2026-12-24', 0)).toEqual({ from: '2026-12-20', to: '2026-12-26' });
    expect(rangeFor('week', '2026-12-31', 1)).toEqual({ from: '2026-12-28', to: '2027-01-03' });
  });

  it('a month and a year are calendar ones, February included', () => {
    expect(rangeFor('month', '2028-02-10', 1)).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(rangeFor('year', '2027-06-15', 1)).toEqual({ from: '2027-01-01', to: '2027-12-31' });
    expect(datesBetween('2027-01-01', '2027-12-31')).toHaveLength(365);
  });

  it('steps by a week, a month (kept on a day the month has) or a year', () => {
    expect(stepAnchor('week', '2026-12-30', 1)).toBe('2027-01-06');
    expect(stepAnchor('month', '2027-01-31', 1)).toBe('2027-02-28');
    expect(stepAnchor('month', '2027-01-15', -1)).toBe('2026-12-15');
    expect(stepAnchor('year', '2028-02-29', 1)).toBe('2029-02-28');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('bins usable hours for colour: none, under 1, 1-2, 2-4, 4-6, 6 and more', () => {
    expect([0, 0.4, 1, 1.9, 2, 3.9, 4, 5.9, 6, 9].map(hoursBin)).toEqual([0, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
  });
});
