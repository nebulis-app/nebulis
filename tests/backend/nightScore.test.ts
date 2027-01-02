import { describe, it, expect } from 'vitest';
import {
  hourScore,
  moonLight,
  scoreLabel,
  scoreNightHours,
  type NightScoreInput,
} from '../../server/lib/nightScore';
import type { ForecastHour } from '../../server/lib/forecastCache';

// Chicago, CDT (UTC-5): local 03:00 is 08:00Z, local 15:00 is 20:00Z.
const TZ = 'America/Chicago';
const NIGHT_START = Date.parse('2026-10-28T00:42:00Z');
const NIGHT_END = Date.parse('2026-10-28T11:01:00Z');
const DARK = { start: NIGHT_START, end: NIGHT_END };

function hour(over: Partial<ForecastHour> = {}): ForecastHour {
  return {
    time: '2026-10-28T06:00:00.000Z', cloudCover: 0, cloudCoverLow: 0, cloudCoverMid: 0, cloudCoverHigh: 0,
    seeing: 1, transparency: null, humidity: 40, temperature: 10, dewPoint: 0, wind: 5,
    visibility: null, precipProb: 0, jetStream: null, cape: null, ...over,
  };
}

const input = (over: Partial<NightScoreInput> = {}): NightScoreInput => ({
  moonIllumination: 0, darkWindow: DARK, timeZone: TZ, ...over,
});

describe('hourScore', () => {
  it('is the share of clear sky on a dark, clean night', () => {
    expect(hourScore(hour(), 0, true)).toBe(100);
    expect(hourScore(hour({ cloudCover: 30 }), 0, true)).toBe(70);
    expect(hourScore(hour({ cloudCover: 70 }), 0, true)).toBe(30);
    expect(hourScore(hour({ cloudCover: 100 }), 0, true)).toBe(0);
  });

  it('charges for moonlight, not for the lit percentage', () => {
    expect(moonLight(100)).toBe(1);
    expect(moonLight(50)).toBeCloseTo(0.091, 3);
    expect(hourScore(hour(), 50, true)).toBe(97);
    expect(hourScore(hour(), 100, true)).toBe(65);
    // A narrowband filter keeps most of it out.
    expect(hourScore(hour(), 100, true, true)).toBe(90);
  });

  it('charges for the moon only while it is dark and the Moon is up', () => {
    expect(hourScore(hour(), 100, false)).toBe(100);
    expect(hourScore(hour({ moonUp: false }), 100, true)).toBe(100);
    expect(hourScore(hour({ moonUp: true }), 100, true)).toBe(65);
  });

  it('takes up to 10 for haze and 5 for fast upper wind, and nothing when neither is known', () => {
    expect(hourScore(hour({ aerosol: 0.6, upperWind: 200 }), 0, true)).toBe(85);
    expect(hourScore(hour({ aerosol: 3, upperWind: 400 }), 0, true)).toBe(85);
    expect(hourScore(hour({ aerosol: 0.15, upperWind: 100 }), 0, true)).toBe(100);
    expect(hourScore(hour({ aerosol: null, upperWind: null }), 0, true)).toBe(100);
  });

  it('leaves out what cannot be forecast well or the clouds already say', () => {
    const rest = { seeing: 5, humidity: 100, cape: 3000, jetStream: 200, precipProb: 100, wind: 90 };
    expect(hourScore(hour({ cloudCover: 30, ...rest }), 40, true)).toBe(hourScore(hour({ cloudCover: 30 }), 40, true));
  });
});

describe('score bands', () => {
  it.each([
    [100, 'Ideal'], [85, 'Ideal'], [84, 'Great'], [70, 'Great'], [69, 'Good'], [55, 'Good'],
    [54, 'Fair'], [40, 'Fair'], [39, 'Poor'], [25, 'Poor'], [24, 'Bad'], [0, 'Bad'],
  ])('labels %d as %s', (score, label) => {
    expect(scoreLabel(score)).toBe(label);
  });
});

describe('scoreNightHours', () => {
  it('returns null for no hours', () => {
    expect(scoreNightHours([], input())).toBeNull();
  });

  it('averages the hourly scores', () => {
    const hours = [
      hour({ time: '2026-10-28T03:00:00.000Z', cloudCover: 0 }),
      hour({ time: '2026-10-28T04:00:00.000Z', cloudCover: 100 }),
    ];
    const r = scoreNightHours(hours, input())!;
    expect(r.score).toBe(50);
    expect(r.rating).toBe('Fair');
    expect(r.avgCloudCover).toBe(50);
  });

  it('rates only the hours inside the dark window', () => {
    const hours = [
      hour({ time: '2026-10-27T22:00:00.000Z', cloudCover: 100 }), // afternoon, before dark
      hour({ time: '2026-10-28T03:00:00.000Z', cloudCover: 0 }),
      hour({ time: '2026-10-28T04:00:00.000Z', cloudCover: 0 }),
    ];
    expect(scoreNightHours(hours, input())!.score).toBe(100);
  });

  it('falls back to every hour given when none is inside the window', () => {
    const hours = [hour({ time: '2026-10-27T18:00:00.000Z', cloudCover: 0 })];
    expect(scoreNightHours(hours, input())!.score).toBe(100);
  });

  it('applies the moon to a moonlit night, so it scores below the same night with a new moon', () => {
    const hours = [3, 4, 5, 6].map((h) => hour({ time: `2026-10-28T0${h}:00:00.000Z`, cloudCover: 20, seeing: 3 }));
    const dark = scoreNightHours(hours, input({ moonIllumination: 0 }))!.score;
    const full = scoreNightHours(hours, input({ moonIllumination: 96 }))!.score;
    // 80% clear, and 96% lit is 0.57 of a full Moon's light: 80 x (1 - 0.35 x 0.57).
    expect([dark, full]).toEqual([80, 64]);
  });

  it('uses a 19:00-05:00 local band for the moon when no dark window exists', () => {
    const afternoon = hour({ time: '2026-10-28T20:00:00.000Z' }); // 15:00 CDT
    const night = hour({ time: '2026-10-28T08:00:00.000Z' });     // 03:00 CDT
    const full = input({ darkWindow: null, moonIllumination: 100 });
    expect(scoreNightHours([afternoon], full)!.score).toBe(100);
    expect(scoreNightHours([night], full)!.score).toBe(65);
  });

  it('labels the night from the same band table as the score', () => {
    for (const cloudCover of [0, 30, 60, 90, 100]) {
      const r = scoreNightHours([hour({ cloudCover })], input({ moonIllumination: 50 }))!;
      expect(r.rating).toBe(scoreLabel(r.score));
    }
  });

  it('reports the weather the card shows beside the score', () => {
    const hours = [
      hour({ time: '2026-10-28T03:00:00.000Z', cloudCover: 10, humidity: 50, wind: 4, precipProb: 0 }),
      hour({ time: '2026-10-28T04:00:00.000Z', cloudCover: 30, humidity: 70, wind: 9, precipProb: 20 }),
    ];
    const r = scoreNightHours(hours, input())!;
    expect(r).toMatchObject({ avgCloudCover: 20, avgHumidity: 60, avgWind: 6.5, precipChance: 10 });
  });
});
