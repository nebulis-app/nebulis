import { describe, it, expect } from 'vitest';
import { isNewObject, nightAgeDays } from '../../src/lib/newObjects';

// Local noon on 13 December 2026, the morning after M45's first night.
const today = new Date(2026, 11, 13, 12, 0, 0);

describe('nightAgeDays', () => {
  it('counts whole local days from the night to today', () => {
    expect(nightAgeDays('2026-12-13', today)).toBe(0);
    expect(nightAgeDays('2026-12-12', today)).toBe(1);
    expect(nightAgeDays('2026-11-13', today)).toBe(30);
  });

  it('crosses month and year ends', () => {
    expect(nightAgeDays('2026-12-31', new Date(2027, 0, 2, 1))).toBe(2);
  });

  it('is null for anything that is not a night', () => {
    for (const v of [null, undefined, '', 'unknown', '2026-12', '13/12/2026']) expect(nightAgeDays(v, today)).toBeNull();
  });
});

describe('isNewObject', () => {
  it('marks a first night less than the set number of days old', () => {
    expect(isNewObject('2026-12-12', 7, today)).toBe(true);
    expect(isNewObject('2026-12-07', 7, today)).toBe(true);
    expect(isNewObject('2026-12-06', 7, today)).toBe(false);
  });

  it('is off at 0 days, and for an object with no dated night', () => {
    expect(isNewObject('2026-12-13', 0, today)).toBe(false);
    expect(isNewObject(null, 7, today)).toBe(false);
  });

  it('still counts a first night dated after today (clock or timezone slip)', () => {
    expect(isNewObject('2026-12-14', 7, today)).toBe(true);
  });

  it('works just after midnight, when the night before is a day old', () => {
    expect(isNewObject('2026-12-12', 1, new Date(2026, 11, 13, 0, 30))).toBe(false);
    expect(isNewObject('2026-12-12', 2, new Date(2026, 11, 13, 0, 30))).toBe(true);
  });
});
