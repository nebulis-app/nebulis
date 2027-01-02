import { describe, it, expect } from 'vitest';
import { getNightWindow, sunStaysUp } from '../../server/lib/astroCalc';
import { noWindowReason, DEFAULT_WINDOW_PREFS } from '../../server/lib/imagingWindow';
import { scoreObservingNight } from '../../server/lib/nightConditions';
import { forecastForSite } from '../../server/lib/forecastForSite';
import type { ForecastHour } from '../../server/lib/forecastCache';
import { timelineWindowFor } from '../../src/lib/nightWindow';

const noon = (date: string) => new Date(`${date}T12:00:00Z`);
const reasonAt = (date: string, lat: number, lon: number, prefs = DEFAULT_WINDOW_PREFS) =>
  noWindowReason(getNightWindow(noon(date), lat, lon, prefs), prefs, sunStaysUp(noon(date), lat, lon));

const clearHours = (date: string): ForecastHour[] => Array.from({ length: 30 }, (_, i) => ({
  time: new Date(noon(date).getTime() + i * 3_600_000).toISOString(),
  cloudCover: 0, humidity: 50, temperature: 10, dewPoint: 0, wind: 5, visibility: 20,
} as ForecastHour));

describe('why a night has no imaging window', () => {
  it('names the reason from London to Svalbard', () => {
    expect(reasonAt('2027-06-21', 51.5, -0.1)).toBeNull(); // nautical
    expect(reasonAt('2027-06-21', 59.9, 10.8)).toBe('twilight'); // Oslo
    expect(reasonAt('2027-06-21', 69.6, 18.9)).toBe('sun_up'); // Tromsø
    expect(reasonAt('2027-12-21', 69.6, 18.9)).toBeNull(); // polar night is dark
  });

  it('blames the site settings when the offsets are what leave nothing', () => {
    expect(reasonAt('2027-12-21', 51.5, -0.1, { darkness: 'astronomical', startOffsetMin: 360, endOffsetMin: 360 })).toBeNull();
    expect(reasonAt('2027-06-01', 45, 0, { darkness: 'astronomical', startOffsetMin: 360, endOffsetMin: 360 })).toBe('settings');
  });

  it('rates no night on which the Sun never sets, and still rates the polar night', () => {
    expect(scoreObservingNight(clearHours('2027-06-21'), '2027-06-21', 69.6, 18.9, 'Europe/Oslo')).toBeNull();
    expect(scoreObservingNight(clearHours('2027-12-21'), '2027-12-21', 69.6, 18.9, 'Europe/Oslo')?.score).toBeGreaterThan(0);
  });

  it('tells the apps the reason on every forecast', () => {
    const out = forecastForSite(
      { tonight: { sunset: 'x', astronomicalTwilightEnd: '', astronomicalTwilightStart: '', nauticalTwilightEnd: '', nauticalTwilightStart: '' } },
      { latitude: 59.9, longitude: 10.8 } as never,
    ) as { tonight: { night: { reason: string | null }; imagingWindow: unknown } };
    expect(out.tonight.night.reason).toBe('twilight');
    expect(out.tonight.imagingWindow).toBeNull();
  });

  it('says the Sun does not set when the forecast was built for such a night', () => {
    const out = forecastForSite(
      { tonight: { sunUp: true, sunset: '', astronomicalTwilightEnd: '', astronomicalTwilightStart: '', nauticalTwilightEnd: '', nauticalTwilightStart: '' } },
      { latitude: 69.6, longitude: 18.9 } as never,
    ) as { tonight: { night: { reason: string | null } } };
    expect(out.tonight.night.reason).toBe('sun_up');
  });
});

describe('the web timeline window where the Sun does not rise', () => {
  it('falls back to civil dusk and dawn', () => {
    const w = timelineWindowFor(new Date(2027, 11, 21), 69.6, 18.9, 0);
    expect(w).not.toBeNull();
    expect(Number.isNaN(w!.start.getTime())).toBe(false);
  });
});
