import { describe, expect, it } from 'vitest';
import { nightAgreement, nightVerdict } from '../../src/lib/nightVerdict';
import { nextGoodNight, nightRows } from '../../src/lib/nightRows';
import type { ForecastHour, NightRating, OutlookNight } from '../../src/lib/api/planner';

const START = Date.parse('2026-12-31T00:00:00Z');
const HOUR = 3_600_000;
const dark = { start: START, end: START + 8 * HOUR };
const night = (cloud: number[], cloudSpread?: number): ForecastHour[] => cloud.map((cloudCover, i) => ({
  time: new Date(START + i * HOUR).toISOString(), cloudCover, cloudCoverLow: 0, cloudCoverMid: 0, cloudCoverHigh: 0,
  seeing: null, transparency: null, humidity: 40, temperature: 10, dewPoint: 0, wind: 5, visibility: null, precipProb: 0,
  jetStream: null, cape: null, ...(cloudSpread === undefined ? {} : { cloudSpread }),
}));

describe('what a night comes to in one line', () => {
  it('names each kind', () => {
    expect(nightVerdict(night([0, 0, 0, 0, 0, 0, 0, 0, 0]), dark)).toEqual({ kind: 'clearAll' });
    expect(nightVerdict(night([0, 0, 0, 90, 90, 90, 90, 90, 90]), dark)).toEqual({ kind: 'clearFromTo', from: START, to: START + 2.5 * HOUR });
    expect(nightVerdict(night([0, 0, 0, 90, 90, 0, 0, 90, 90]), dark)).toEqual({ kind: 'clearParts', hours: 5 });
    expect(nightVerdict(night([90, 90, 90, 90, 90, 90, 90, 90, 90]), dark)).toEqual({ kind: 'cloudy' });
    expect(nightVerdict(night([0]), null)).toEqual({ kind: 'noDarkness' });
    expect(nightVerdict([], dark)).toBeNull();
  });
  it('at 2 AM says the clear part is over, or names what is left', () => {
    const early = night([0, 0, 90, 90, 90, 90, 90, 90, 90]);
    expect(nightVerdict(early, dark, START + 2 * HOUR)).toEqual({ kind: 'clearOver', at: START + 1.5 * HOUR });
    const later = night([0, 0, 90, 90, 90, 0, 0, 90, 90]);
    expect(nightVerdict(later, dark, START + 2 * HOUR)).toEqual({ kind: 'clearFromTo', from: START + 4.5 * HOUR, to: START + 6.5 * HOUR });
  });
  it('takes the agreement from the dark hours', () => {
    expect(nightAgreement(night([0, 0], 10), dark)).toBe('agree');
    expect(nightAgreement(night([0, 0], 40), dark)).toBe('disagree');
    expect(nightAgreement(night([0, 0]), dark)).toBeNull();
  });
});

describe('the list of nights', () => {
  const rating = (date: string, score: number, clearHours: number): NightRating => ({
    date, score, rating: 'Good', avgCloudCover: 0, avgHumidity: 0, avgWind: 0, precipChance: 0, clearHours,
  });
  const odds = (date: string, clearProbability: number): OutlookNight => ({
    date, darkStart: '', darkEnd: '', darkHours: 11, members: 100, clearMembers: 0, clearProbability, cloudMedian: null, cloudP25: null,
    cloudP75: null, moonIllumination: 50, moonUpAtMidnight: true, models: [],
  });
  const rows = nightRows(
    [rating('2026-12-30', 84, 9), rating('2026-12-31', 0, 0), rating('2027-01-01', 70, 6)],
    [odds('2026-12-29', 1), odds('2026-12-30', 1), odds('2026-12-31', 0.8), odds('2027-01-01', 0.7), odds('2027-01-02', 0.13)],
    '2026-12-30',
  );
  it('has one row a night from the first one asked for', () => {
    expect(rows.map(r => r.date)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(rows[3].rating).toBeNull();
  });
  it('gives no score where the clear hours and the chance contradict each other', () => {
    // 31 December 2026: 100% cloud in the forecast, 80% chance in the outlook.
    expect(rows.map(r => r.contradicts)).toEqual([false, true, false, false]);
    expect(nextGoodNight(rows, '2026-12-30')?.date).toBe('2027-01-01');
  });
});
