import { describe, expect, it } from 'vitest';
import { isPartlySynced, neighborNights, nightNextStep } from '../../src/lib/nightNextStep';

const night = { inLibrary: 509, stacked: 509, toReview: 0, canStack: true, telescopeOnline: true };

describe('nightNextStep', () => {
  it('gets the rest of a partly synced night first, while the telescope can be reached', () => {
    expect(nightNextStep({ ...night, inLibrary: 71, toReview: 5 })).toBe('sync');
    expect(nightNextStep({ ...night, inLibrary: 71, toReview: 5, telescopeOnline: false })).toBe('review');
    expect(nightNextStep({ ...night, inLibrary: 71, telescopeOnline: false })).toBe('stack');
  });
  it('does not ask again for a few frames that were deleted on purpose', () => {
    expect(isPartlySynced(490, 509)).toBe(false);
    expect(nightNextStep({ ...night, inLibrary: 490 })).toBe('stack');
  });
  it('reviews before stacking, and offers nothing until the review is known', () => {
    expect(nightNextStep({ ...night, toReview: 3 })).toBe('review');
    expect(nightNextStep({ ...night, toReview: null })).toBeNull();
    expect(nightNextStep(night)).toBe('stack');
  });
  it('offers nothing for a night without sub-frames, or one that cannot be stacked', () => {
    expect(nightNextStep({ ...night, inLibrary: 0 })).toBeNull();
    expect(nightNextStep({ ...night, canStack: false })).toBeNull();
  });
});

describe('neighborNights', () => {
  it('finds the nights beside one, whatever the order, and skips files with no night', () => {
    const dates = ['2026-12-21', 'unknown', '2026-11-02', '2026-12-20', '2026-12-20'];
    expect(neighborNights(dates, '2026-12-20')).toEqual({ previous: '2026-11-02', next: '2026-12-21', index: 2, total: 3 });
    expect(neighborNights(dates, '2026-12-21')).toMatchObject({ next: null, index: 3 });
    expect(neighborNights(dates, '2026-01-01')).toBeNull();
  });
});
