/**
 * A cached forecast, made right for one site.
 *
 * The forecast is cached per grid cell and built with the default window, so two sites in one cell can share it.
 * Their imaging windows (lib/imagingWindow.ts) can differ, and the night scores depend on the window, so both are
 * settled here per request and never written back to the cache.
 *
 * A caller that asks for `smooth` (the web app) also gets the cloud cover smoothed here, once, with the night scores and
 * the Moon worked out from those same hours, so every page that shows the night shows the same numbers. The iPhone,
 * iPad, Mac and Android apps smooth on the device, so they do not ask.
 */
import SunCalc from 'suncalc';
import type { ObservingSite } from './observingSites.js';
import { isDefaultWindow, resolveWindowFromIso, windowPrefsOf } from './imagingWindow.js';
import { scoreObservingNight } from './nightConditions.js';
import type { ForecastHour } from './forecastCache.js';
import { isRecord } from './typeGuards.js';

/**
 * Each hour's cloud cover averaged with the hour either side. Raw model output can swing 50% between adjacent hours
 * under partial cloud.
 */
export function smoothHours(hours: ForecastHour[]): ForecastHour[] {
  return hours.map((h, i) => {
    const values = [hours[i - 1]?.cloudCover, h.cloudCover, hours[i + 1]?.cloudCover]
      .filter((v): v is number => v !== undefined);
    return { ...h, cloudCover: Math.round(values.reduce((a, b) => a + b, 0) / values.length) };
  });
}

/**
 * Adds `tonight.imagingWindow` (the site's window for tonight, null when its settings leave none) and, for a site off
 * the default window, scores `nightRatings` again over that window's hours. With `smooth`, `hourly` is smoothed first,
 * `nightRatings` are scored from it, and `tonight.moonIllumination` is taken at the middle of the window, as the
 * Planner takes it. Returns `data` untouched when it is not a forecast.
 */
export function forecastForSite<T>(data: T, site: ObservingSite, { smooth = false } = {}): T {
  if (!isRecord(data) || !isRecord(data.tonight)) return data;
  const prefs = windowPrefsOf(site);
  const tonight = data.tonight;
  const str = (k: string) => (typeof tonight[k] === 'string' ? tonight[k] : null);
  const win = resolveWindowFromIso({
    astronomicalTwilightEnd: str('astronomicalTwilightEnd'),
    astronomicalTwilightStart: str('astronomicalTwilightStart'),
    nauticalTwilightEnd: str('nauticalTwilightEnd'),
    nauticalTwilightStart: str('nauticalTwilightStart'),
  }, prefs);

  const hourly = smooth && Array.isArray(data.hourly) ? smoothHours(data.hourly as ForecastHour[]) : data.hourly;
  let nightRatings = data.nightRatings;
  // The coordinates the cached forecast was built for, so these scores match the default ones in every way but the window.
  const lat = isRecord(data.location) && typeof data.location.lat === 'number' ? data.location.lat : null;
  const lon = isRecord(data.location) && typeof data.location.lon === 'number' ? data.location.lon : null;
  if ((smooth || !isDefaultWindow(prefs)) && Array.isArray(nightRatings) && Array.isArray(hourly) && lat !== null && lon !== null) {
    const hours = hourly as ForecastHour[];
    const tz = typeof data.timezone === 'string' ? data.timezone : '';
    nightRatings = nightRatings.flatMap((r: unknown) => {
      if (!isRecord(r) || typeof r.date !== 'string') return [];
      const score = scoreObservingNight(hours, r.date, lat, lon, tz, prefs);
      return score ? [{ ...r, ...score }] : [];
    });
  }

  return {
    ...data,
    ...(hourly !== undefined ? { hourly } : {}),
    ...(nightRatings !== undefined ? { nightRatings } : {}),
    tonight: {
      ...tonight,
      ...(smooth && win
        ? { moonIllumination: Math.round(SunCalc.getMoonIllumination(new Date((win.start.getTime() + win.end.getTime()) / 2)).fraction * 100) }
        : {}),
      imagingWindow: win
        ? { start: win.start.toISOString(), end: win.end.toISOString(), darkness: win.darkness, startOffsetMin: prefs.startOffsetMin, endOffsetMin: prefs.endOffsetMin }
        : null,
    },
  };
}
