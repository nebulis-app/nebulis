/** Bright nights: the level between nautical dark and no window, and the twilight that the score takes off. */
import { describe, expect, it } from 'vitest';
import { getNightWindow } from '../../server/lib/astroCalc';
import { noWindowReason, twilightLight, windowPrefsOf } from '../../server/lib/imagingWindow';
import { hourScore, scoreNightHours } from '../../server/lib/nightScore';
import { nightFacts, scoreObservingNight } from '../../server/lib/nightConditions';
import { darkWindow } from '../../server/lib/alerts/clearNight';
import { buildNightGrid, goodRates } from '../../server/lib/best/goodHours';
import type { ForecastHour } from '../../server/lib/forecastCache';

const EDINBURGH = { lat: 55.95, lon: -3.2, tz: 'Europe/London' };
const OSLO = { lat: 59.91, lon: 10.75, tz: 'Europe/Oslo' };
const LONDON = { lat: 51.51, lon: -0.13 };
const noon = (date: string) => new Date(`${date}T12:00:00Z`);
const clearNight = (date: string): ForecastHour[] => Array.from({ length: 14 }, (_, i) => ({
  time: new Date(Date.parse(`${date}T18:00:00Z`) + i * 3_600_000).toISOString(),
  cloudCover: 0, cloudCoverLow: 0, cloudCoverMid: 0, cloudCoverHigh: 0, seeing: null, transparency: null, humidity: 50,
  temperature: 12, dewPoint: 2, wind: 5, visibility: null, precipProb: 0, jetStream: null, cape: null,
}));

describe('the level', () => {
  it('uses the nautical window when full dark lasts under two hours', () => {
    expect(getNightWindow(noon('2027-05-23'), LONDON.lat, LONDON.lon).imaging?.darkness).toBe('nautical');
    expect(getNightWindow(noon('2027-05-10'), LONDON.lat, LONDON.lon).imaging?.darkness).toBe('astronomical');
  });

  it('has no night in London from May 18 to 31 that changes by 10 minutes from the one before', () => {
    const length = (day: number) => {
      const w = getNightWindow(noon(`2027-05-${day}`), LONDON.lat, LONDON.lon).imaging!;
      return (w.end.getTime() - w.start.getTime()) / 60_000;
    };
    for (let day = 19; day <= 31; day++) expect(Math.abs(length(day) - length(day - 1)), `May ${day}`).toBeLessThan(10);
  });

  it('is bright where nautical dark never comes, also for a site set to nautical, and nothing where it is brighter still', () => {
    for (const darkness of ['astronomical', 'nautical']) {
      expect(getNightWindow(noon('2027-06-21'), EDINBURGH.lat, EDINBURGH.lon, windowPrefsOf({ darkness })).imaging?.darkness).toBe('bright');
    }
    const oslo = getNightWindow(noon('2027-06-21'), OSLO.lat, OSLO.lon);
    expect(oslo.imaging).toBeNull();
    expect(noWindowReason(oslo, windowPrefsOf(null), false)).toBe('twilight');
  });

  it('says the settings emptied a bright window, not the twilight', () => {
    const night = getNightWindow(noon('2027-06-21'), EDINBURGH.lat, EDINBURGH.lon);
    expect(noWindowReason(night, windowPrefsOf({ windowStartOffsetMin: 180, windowEndOffsetMin: 180 }), false)).toBe('settings');
  });

  it('knows how far down the Sun gets and when nautical dark returns', () => {
    const facts = nightFacts('2027-06-21', OSLO.lat, OSLO.lon, OSLO.tz)!;
    expect(facts.sunDepth).toBeCloseTo(6.7, 0);
    expect(facts.nextDarkDate!.slice(0, 7)).toBe('2027-08');
  });
});

describe('twilight in the score', () => {
  it('is nothing from 15.5 degrees down, a full Moon around 11, and everything near the horizon', () => {
    expect(twilightLight(18)).toBe(0);
    expect(twilightLight(15.5)).toBe(0);
    expect(twilightLight(12)).toBeGreaterThan(0.4);
    expect(twilightLight(12)).toBeLessThan(0.6);
    expect(twilightLight(11)).toBeGreaterThan(0.9);
    expect(twilightLight(11)).toBeLessThan(1.2);
    expect(twilightLight(4)).toBe(99);
  });

  it('leaves an hour without the field, or outside the dark, as it was, and never goes below zero', () => {
    const [hour] = clearNight('2027-06-21');
    expect(hourScore(hour!, 0, true)).toBe(100);
    expect(hourScore({ ...hour!, twilight: 2.6 }, 0, false)).toBe(100);
    expect(hourScore({ ...hour!, twilight: 2.6 }, 0, true)).toBe(9);
    expect(hourScore({ ...hour!, twilight: 2.6 }, 0, true, true)).toBe(74);
    expect(hourScore({ ...hour!, twilight: 99 }, 0, true)).toBe(0);
  });

  it('weighs no twilight where there is no window', () => {
    const hours = clearNight('2027-06-21').map((h) => ({ ...h, twilight: 5 }));
    expect(scoreNightHours(hours, { moonIllumination: 0, darkWindow: null, timeZone: 'UTC' })!.score).toBe(100);
  });

  it('rates a bright night low for broadband and higher for narrowband, and a brighter one not at all', () => {
    const bright = scoreObservingNight(clearNight('2027-06-21'), '2027-06-21', EDINBURGH.lat, EDINBURGH.lon, EDINBURGH.tz)!;
    expect(bright.level).toBe('bright');
    expect(bright.narrowbandScore!).toBeGreaterThan(bright.score + 30);
    expect(scoreObservingNight(clearNight('2027-06-21'), '2027-06-21', OSLO.lat, OSLO.lon, OSLO.tz)).toBeNull();
    const dark = scoreObservingNight(clearNight('2027-03-09'), '2027-03-09', EDINBURGH.lat, EDINBURGH.lon, EDINBURGH.tz)!;
    expect(dark.level).toBeUndefined();
    expect(dark.narrowbandScore).toBeUndefined();
  });
});

describe('planning a bright night', () => {
  it('has a window the alerts can recognize', () => {
    expect(darkWindow('2027-06-21', EDINBURGH.lat, EDINBURGH.lon, EDINBURGH.tz)?.darkness).toBe('bright');
  });

  it('keeps a narrowband nebula far above the same one through no filter', () => {
    const w = getNightWindow(noon('2027-06-21'), EDINBURGH.lat, EDINBURGH.lon).imaging!;
    const grid = buildNightGrid({ ...EDINBURGH, bortle: 4 }, w.start, w.end);
    const veil = { ra: 20.76, dec: 30.7, type: 'Supernova Remnant' };
    const broad = goodRates(grid, veil, { narrowband: false, minAlt: 0 }).goodHours;
    const narrow = goodRates(grid, veil, { narrowband: true, minAlt: 0 }).goodHours;
    expect(narrow).toBeGreaterThan(broad * 2);
  });
});
