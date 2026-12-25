import { beforeEach, describe, expect, it, vi } from 'vitest';

const forecastHours = vi.hoisted(() => vi.fn());
const getActiveSite = vi.hoisted(() => vi.fn());
vi.mock('../../server/lib/forecastHours.js', () => ({ forecastHours }));
vi.mock('../../server/lib/observingSites.js', () => ({ getActiveSite }));

import { dewRiskFor, getSkyConditions, nearestHour } from '../../server/lib/seestar/skyConditions';
import type { ForecastHour } from '../../server/lib/forecastCache';

const hour = (time: string, over: Partial<ForecastHour> = {}): ForecastHour => ({
  time, cloudCover: 10, cloudCoverLow: 0, cloudCoverMid: 0, cloudCoverHigh: 10, seeing: 3, transparency: 5, humidity: 60,
  temperature: 12, dewPoint: 6, wind: 8, visibility: null, precipProb: 0, jetStream: null, cape: null, ...over,
});

describe('dew risk', () => {
  it('uses the same bands as the dew warning: within 1.5 is likely, within 3 possible', () => {
    expect(dewRiskFor(0.5)).toBe('likely');
    expect(dewRiskFor(1.5)).toBe('likely');
    expect(dewRiskFor(2.4)).toBe('possible');
    expect(dewRiskFor(3.1)).toBe('none');
    expect(dewRiskFor(-0.5)).toBe('likely');
  });
});

describe('the forecast hour for now', () => {
  it('picks the closest one', () => {
    const hours = [hour('2026-10-29T01:00:00Z'), hour('2026-10-29T02:00:00Z', { cloudCover: 55 }), hour('2026-10-29T03:00:00Z')];
    expect(nearestHour(hours, Date.parse('2026-10-29T02:20:00Z'))?.cloudCover).toBe(55);
    expect(nearestHour(hours, Date.parse('2026-10-29T02:40:00Z'))?.time).toBe('2026-10-29T03:00:00Z');
    expect(nearestHour([], Date.now())).toBeNull();
  });
});

describe('the sky now', () => {
  // Prairie View, Oklahoma, late evening on 28 October 2026: the Moon is about 89% lit and low in the east.
  const NOW = Date.parse('2026-10-29T02:00:00Z');
  beforeEach(() => {
    forecastHours.mockReset(); getActiveSite.mockReset();
    getActiveSite.mockReturnValue({ name: 'Prairie View, OK', latitude: 36.1, longitude: -97.9, timezone: 'America/Chicago' });
    forecastHours.mockResolvedValue([hour('2026-10-29T02:00:00Z', { cloudCover: 5, humidity: 57, temperature: 14.8, dewPoint: 6.3, wind: 7, seeing: 4 })]);
  });

  it('reports the hour\'s weather with the dew margin and risk', async () => {
    const c = await getSkyConditions({ pointing: null, now: NOW });
    expect(c).toMatchObject({ siteName: 'Prairie View, OK', cloudCover: 5, humidity: 57, windKmh: 7, seeing: 4, dewRisk: 'none' });
    expect(c!.dewMarginC).toBeCloseTo(8.5, 5);
  });

  it('flags the Moon being close to where the telescope points', async () => {
    // Pointing at NGC 925 (2.455 h, +33.58 deg), about 30 degrees from the Moon at that moment.
    const c = await getSkyConditions({ pointing: { raHours: 2.4547, decDeg: 33.579 }, now: NOW });
    expect(c!.moon.illumination).toBeGreaterThan(80);
    expect(c!.moon.up).toBe(true);
    expect(c!.moon.separationDeg).not.toBeNull();
    expect(c!.moon.separationDeg!).toBeGreaterThan(5);
    expect(c!.moon.separationDeg!).toBeLessThan(90);
    expect(['caution', 'warning']).toContain(c!.moon.verdict);
  });

  it('gives no separation when nothing is pointed at, and none when the Moon is down', async () => {
    expect((await getSkyConditions({ pointing: null, now: NOW }))!.moon.separationDeg).toBeNull();
    // Noon: the Moon is below the horizon.
    const noon = Date.parse('2026-10-29T17:00:00Z');
    forecastHours.mockResolvedValue([hour('2026-10-29T17:00:00Z')]);
    const c = await getSkyConditions({ pointing: { raHours: 2.45, decDeg: 33.5 }, now: noon });
    expect(c!.moon.up).toBe(false);
    expect(c!.moon.separationDeg).toBeNull();
    expect(c!.moon.verdict).toBeNull();
  });

  it('is null without a site position or a forecast', async () => {
    getActiveSite.mockReturnValue({ name: 'x', latitude: null, longitude: null, timezone: 'UTC' });
    expect(await getSkyConditions({ pointing: null, now: NOW })).toBeNull();
    getActiveSite.mockReturnValue({ name: 'x', latitude: 35, longitude: -86, timezone: 'UTC' });
    forecastHours.mockResolvedValue(null);
    expect(await getSkyConditions({ pointing: null, now: NOW })).toBeNull();
  });
});
