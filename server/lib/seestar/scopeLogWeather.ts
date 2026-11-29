/**
 * The weather for a logged reading, taken from the forecast Nebulis already keeps for the active site. It is the forecast for that
 * hour, not something the telescope measured, and it needs no new request: when the forecast is not cached the reading simply has none.
 */
import { getActiveSite } from '../observingSites.js';
import { getForecastCacheEntry, type ForecastHour } from '../forecastCache.js';
import type { SampleWeather } from './scopeLogStore.js';

const HOUR_MS = 3_600_000;

/** The hour of `hourly` that contains `at`, as the few figures the log keeps. Metric: Open-Meteo is fetched that way. */
export function weatherAt(hourly: ForecastHour[] | undefined, at: Date): SampleWeather | null {
  if (!hourly) return null;
  const t = at.getTime();
  const hour = hourly.find(h => {
    const start = Date.parse(h.time);
    return t >= start && t < start + HOUR_MS;
  });
  if (!hour) return null;
  return { cloudPercent: hour.cloudCover, humidityPercent: hour.humidity, dewPointC: hour.dewPoint, windKmh: hour.wind };
}

export function activeSiteWeather(at: Date): SampleWeather | null {
  const site = getActiveSite();
  if (site.latitude == null || site.longitude == null) return null;
  const data = getForecastCacheEntry(site.latitude, site.longitude)?.data as { hourly?: ForecastHour[] } | undefined;
  return weatherAt(data?.hourly, at);
}
