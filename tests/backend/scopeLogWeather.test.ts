import { describe, expect, it, vi } from 'vitest';

vi.mock('../../server/lib/observingSites.js', () => ({ getActiveSite: () => ({ latitude: null, longitude: null }) }));
vi.mock('../../server/lib/forecastCache.js', () => ({ getForecastCacheEntry: () => null }));

import { weatherAt } from '../../server/lib/seestar/scopeLogWeather.js';
import type { ForecastHour } from '../../server/lib/forecastCache.js';

const hour = (time: string, cloudCover: number): ForecastHour => ({
  time, cloudCover, cloudCoverLow: 0, cloudCoverMid: 0, cloudCoverHigh: 0, seeing: null, transparency: null,
  humidity: 60, temperature: 10, dewPoint: 4, wind: 12, visibility: null, precipProb: 0, jetStream: null, cape: null,
});

describe('weatherAt', () => {
  const hourly = [hour('2026-10-31T03:00:00.000Z', 10), hour('2026-10-31T04:00:00.000Z', 80)];

  it('gives the forecast for the hour a reading falls in', () => {
    expect(weatherAt(hourly, new Date('2026-10-31T03:59:45Z'))).toEqual({ cloudPercent: 10, humidityPercent: 60, dewPointC: 4, windKmh: 12 });
    expect(weatherAt(hourly, new Date('2026-10-31T04:00:00Z'))?.cloudPercent).toBe(80);
  });

  it('gives nothing when the forecast does not cover the reading, or is not cached', () => {
    expect(weatherAt(hourly, new Date('2026-10-31T06:00:00Z'))).toBeNull();
    expect(weatherAt(undefined, new Date('2026-10-31T03:30:00Z'))).toBeNull();
  });
});
