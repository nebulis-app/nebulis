import { describe, expect, it } from 'vitest';
import { CALIBRATION_EXPIRY_SOON_DAYS, calibrationExpiry } from '../../src/lib/calibrationExpiry';

const now = Date.parse('2026-12-30T12:00:00Z');
const inDays = (d: number) => new Date(now + d * 86_400_000).toISOString();

describe('calibrationExpiry', () => {
  it('counts the days left, rounded up, and turns amber in the last two weeks', () => {
    expect(calibrationExpiry(inDays(40), now)).toMatchObject({ state: 'valid', daysLeft: 40 });
    expect(calibrationExpiry(inDays(CALIBRATION_EXPIRY_SOON_DAYS + 0.5), now)).toMatchObject({ state: 'valid', daysLeft: CALIBRATION_EXPIRY_SOON_DAYS + 1 });
    expect(calibrationExpiry(inDays(CALIBRATION_EXPIRY_SOON_DAYS), now)).toMatchObject({ state: 'soon', daysLeft: CALIBRATION_EXPIRY_SOON_DAYS });
    expect(calibrationExpiry(inDays(0.2), now)).toMatchObject({ state: 'soon', daysLeft: 1 });
  });

  it('counts the days since it expired, 0 on the day', () => {
    expect(calibrationExpiry(inDays(-0.3), now)).toMatchObject({ state: 'expired', daysAgo: 0 });
    expect(calibrationExpiry(inDays(-12.5), now)).toMatchObject({ state: 'expired', daysAgo: 12 });
  });

  it('has nothing to say without a date', () => {
    expect(calibrationExpiry(null, now)).toBeNull();
    expect(calibrationExpiry(undefined, now)).toBeNull();
    expect(calibrationExpiry('not a date', now)).toBeNull();
  });
});
