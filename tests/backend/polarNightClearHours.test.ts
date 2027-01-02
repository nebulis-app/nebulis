import { describe, expect, it } from 'vitest';
import { scoreObservingNight } from '../../server/lib/nightConditions';
import type { ForecastHour } from '../../server/lib/forecastCache';

/** A cloudless week's worth of hours around one night. */
const hours = (from: string): ForecastHour[] => Array.from({ length: 48 }, (_, i) => ({
  time: new Date(Date.parse(from) + i * 3_600_000).toISOString(),
  cloudCover: 0, cloudCoverLow: 0, cloudCoverMid: 0, cloudCoverHigh: 0, cloudSpread: 5,
  humidity: 50, temperature: 0, dewPoint: -8, wind: 5, visibility: 24_000, precipProb: 0,
  seeing: null, transparency: null, jetStream: null, cape: null,
}));

describe('clear hours where the Sun does not rise or set', () => {
  it('counts them in the polar night, which is dark', () => {
    const night = scoreObservingNight(hours('2026-12-21T00:00:00Z'), '2026-12-21', 69.6492, 18.9553, 'Europe/Oslo');
    expect(night?.clearHours).toBeGreaterThan(10);
    expect(night?.clearStart).not.toBeNull();
    expect(night?.agreement).toBe('agree');
  });

  it('gives no night at all under the midnight sun', () => {
    expect(scoreObservingNight(hours('2026-06-21T00:00:00Z'), '2026-06-21', 69.6492, 18.9553, 'Europe/Oslo')).toBeNull();
  });
});
