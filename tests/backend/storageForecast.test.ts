import { describe, expect, it } from 'vitest';
import { NO_SPACE_MB, estimateMbPerMinute, forecastStorage, rateFromSessions, type SessionStorageUse } from '../../server/lib/seestar/storageForecast';

const use = (minutes: number, declineMb: number, exposureS: number | null = 10): SessionStorageUse => ({ minutes, declineMb, exposureS });

describe('estimateMbPerMinute', () => {
  it('is one frame per exposure plus the stacks', () => {
    expect(estimateMbPerMinute(10)).toBeCloseTo(16.6 * 6 * 1.15, 5);
    expect(estimateMbPerMinute(60)).toBeCloseTo(16.6 * 1.15, 5);
  });
  it('treats an unknown exposure as 10 s', () => { expect(estimateMbPerMinute(null)).toBe(estimateMbPerMinute(10)); });
});

describe('rateFromSessions', () => {
  it('is null with nothing usable: too short, or space that grew (a cleanup during the run)', () => {
    expect(rateFromSessions([use(5, 500), use(60, -200), use(60, 0)], 10)).toBeNull();
  });
  it('takes the median rate of the sessions that qualify', () => {
    const r = rateFromSessions([use(60, 6000), use(30, 3600), use(120, 9600)], null);
    expect(r?.sessions).toBe(3);
    expect(r?.mbPerMinute).toBeCloseTo(100, 5); // 100, 120 and 80 MB/min: the median is 100
  });
  it('prefers sessions at the same exposure when there are two or more', () => {
    const uses = [use(60, 6000, 10), use(60, 6600, 10), use(60, 1200, 60)];
    expect(rateFromSessions(uses, 10)?.mbPerMinute).toBeCloseTo(105, 5);
    expect(rateFromSessions(uses, 60)?.sessions).toBe(3); // only one at 60 s, so all three are used
  });
});

describe('forecastStorage', () => {
  it('counts the minutes from the floor the telescope stops saving at, not from zero', () => {
    const f = forecastStorage(NO_SPACE_MB + 1000, { mbPerMinute: 100, sessions: 4 }, 10);
    expect(f).toMatchObject({ minutesLeft: 10, basis: 'history', sessions: 4, mbPerMinute: 100 });
  });
  it('says 0 minutes at or under the floor', () => {
    expect(forecastStorage(700, null, 10).minutesLeft).toBe(0);
  });
  it('falls back to the frame size, and says so', () => {
    const f = forecastStorage(NO_SPACE_MB + 11_450, null, 10);
    expect(f.basis).toBe('estimate');
    expect(f.minutesLeft).toBe(Math.floor(11_450 / estimateMbPerMinute(10)));
  });
  it('is all null when the free space is unknown', () => {
    expect(forecastStorage(null, null, 10)).toMatchObject({ freeMb: null, mbPerMinute: null, minutesLeft: null });
  });
});
