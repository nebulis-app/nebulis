import { describe, it, expect } from 'vitest';
import { forecastForSite, smoothHours } from '../../server/lib/forecastForSite';
import { scoreObservingNight } from '../../server/lib/nightConditions';
import type { ForecastHour } from '../../server/lib/forecastCache';
import type { ObservingSite } from '../../server/lib/observingSites';

const hour = (i: number, cloudCover: number): ForecastHour => ({
  time: new Date(Date.parse('2026-10-09T23:00:00Z') + i * 3_600_000).toISOString(),
  cloudCover, cloudCoverLow: 0, cloudCoverMid: 0, cloudCoverHigh: 0, seeing: 2, transparency: null,
  humidity: 40, temperature: 10, dewPoint: 0, wind: 5, visibility: null, precipProb: 0, jetStream: 20, cape: 0,
});
const site = { latitude: 40, longitude: -100, darkness: 'astronomical', windowStartOffsetMin: 0, windowEndOffsetMin: 0 } as ObservingSite;

describe('smoothHours', () => {
  it('averages each hour with its neighbors and rounds', () => {
    expect(smoothHours([hour(0, 0), hour(1, 100), hour(2, 50)]).map(h => h.cloudCover)).toEqual([50, 50, 75]);
  });

  it('leaves a single hour unchanged and does not change the input', () => {
    const input = [hour(0, 33)];
    expect(smoothHours(input)[0].cloudCover).toBe(33);
    expect(smoothHours([])).toEqual([]);
    expect(input[0].cloudCover).toBe(33);
  });
});

describe('forecastForSite with smooth', () => {
  const hourly = [0, 0, 0, 90, 0, 0, 0, 80, 0, 100, 0, 100, 100, 100].map((c, i) => hour(i, c));
  const data = {
    location: { lat: 40, lon: -100 }, timezone: 'UTC', hourly,
    tonight: {
      moonIllumination: 77,
      astronomicalTwilightEnd: '2026-10-10T01:40:00.000Z', astronomicalTwilightStart: '2026-10-10T11:50:00.000Z',
    },
    nightRatings: [{ date: '2026-10-09', score: 1, confidence: 'normal' }],
  };

  it('scores the nights from the smoothed hours, also for a site with the default window', () => {
    const out = forecastForSite(data, site, { smooth: true });
    expect(out.nightRatings[0]).toMatchObject({ confidence: 'normal', ...scoreObservingNight(smoothHours(hourly), '2026-10-09', 40, -100, 'UTC') });
    // The Moon on Oct 10 is all but new; the 77 above stands for whatever the builder sampled at 8 PM.
    expect(out.tonight.moonIllumination).toBeLessThan(5);
  });

  it('changes nothing for the apps that do not ask', () => {
    const out = forecastForSite(data, site);
    expect(out.hourly).toBe(hourly);
    expect(out.nightRatings).toBe(data.nightRatings);
    expect(out.tonight.moonIllumination).toBe(77);
  });
});
