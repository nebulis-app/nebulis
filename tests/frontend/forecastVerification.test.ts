import { describe, it, expect } from 'vitest';
import { nightVerdict } from '../../src/lib/forecastVerification';
import type { ForecastVerification, VerificationModel } from '../../src/lib/api/planner';

/** A night's forecast beside its frames (jjmartres/nebulis#104). */
const model = (id: string, label: string, sameAs: string | null = null): VerificationModel => ({
  model: id, label, hours: 0, nights: 0, hits: 0, correctClear: 0, misses: 0, falseAlarms: 0,
  accuracy: null, skill: null, sameAs, meanCloudWhenCloudy: null, meanCloudWhenClear: null,
});
const hour = (h: string, cloudy: boolean, f: Record<string, number | null>) => ({ hour: h, frames: 10, cloudyFrames: cloudy ? 8 : 0, cloudy, forecasts: f });

const data: ForecastVerification = {
  maxCloudCover: 30,
  models: [model('best_match', 'Best match', 'icon_seamless'), model('ecmwf_ifs025', 'ECMWF'), model('icon_seamless', 'ICON')],
  best: 'ecmwf_ifs025',
  nights: [{ night: '2026-09-05', hours: [
    hour('2026-09-05T21:00Z', true, { best_match: 60, icon_seamless: 60, ecmwf_ifs025: 70 }),
    hour('2026-09-05T22:00Z', false, { best_match: 40, icon_seamless: 40, ecmwf_ifs025: 10 }),
    hour('2026-09-05T23:00Z', false, { best_match: 50, icon_seamless: 50, ecmwf_ifs025: null }),
  ] }],
  nightsBeforeArchive: 0, hours: 3, cloudyHours: 1, loading: null, source: 'open-meteo-previous-runs',
};

describe('nightVerdict', () => {
  it('gives the forecast used here and the best model over the night\'s hours, and what the frames saw', () => {
    expect(nightVerdict(data, '2026-09-05')).toEqual({
      hours: 3, cloudy: 1, limit: 30,
      forecasts: [
        { id: 'icon_seamless', label: 'ICON', cloud: 50, used: true, best: false },
        { id: 'ecmwf_ifs025', label: 'ECMWF', cloud: 40, used: false, best: true },
      ],
    });
  });

  it('names one model once when the one used here is also the best', () => {
    const v = nightVerdict({ ...data, best: 'icon_seamless' }, '2026-09-05');
    expect(v?.forecasts).toEqual([{ id: 'icon_seamless', label: 'ICON', cloud: 50, used: true, best: true }]);
  });

  it('has nothing to say about a night without frames, or without data', () => {
    expect(nightVerdict(data, '2026-09-06')).toBeNull();
    expect(nightVerdict(undefined, '2026-09-05')).toBeNull();
  });
});
