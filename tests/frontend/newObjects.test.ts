import { describe, it, expect } from 'vitest';
import { isNewObject, nightAgeDays } from '../../src/lib/newObjects';

// The morning after M45's first night.
const today = '2026-12-13';

describe('nightAgeDays', () => {
  it('counts whole days from the night to today', () => {
    expect(nightAgeDays('2026-12-13', today)).toBe(0);
    expect(nightAgeDays('2026-12-12', today)).toBe(1);
    expect(nightAgeDays('2026-11-13', today)).toBe(30);
  });

  it('crosses month and year ends, and a clock change', () => {
    expect(nightAgeDays('2026-12-31', '2027-01-02')).toBe(2);
    expect(nightAgeDays('2026-03-07', '2026-03-09')).toBe(2);
  });

  it('is null for anything that is not a night', () => {
    for (const v of [null, undefined, '', 'unknown', '2026-12', '13/12/2026']) expect(nightAgeDays(v, today)).toBeNull();
  });
});

describe('isNewObject', () => {
  it('marks an object for the set number of days after its first night', () => {
    expect(isNewObject('2026-12-12', 7, today)).toBe(true);
    expect(isNewObject('2026-12-06', 7, today)).toBe(true);
    expect(isNewObject('2026-12-05', 7, today)).toBe(false);
  });

  it('with 1 day, still marks last night this morning', () => {
    expect(isNewObject('2026-12-12', 1, today)).toBe(true);
    expect(isNewObject('2026-12-11', 1, today)).toBe(false);
  });

  it('is off at 0 days, and for an object with no dated night', () => {
    expect(isNewObject('2026-12-13', 0, today)).toBe(false);
    expect(isNewObject(null, 7, today)).toBe(false);
  });

  it('still counts a first night dated after today (clock or timezone slip)', () => {
    expect(isNewObject('2026-12-14', 7, today)).toBe(true);
  });
});
