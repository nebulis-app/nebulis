/**
 * The hourly forecast for a place, from the shared forecast cache, fetched when the cached copy is
 * missing or old. Used by the alerts (clear night, dew warning, the run checks) and by the Seestar
 * control code (sky conditions, the plan preflight, the dew heater). It lived in alerts/clearNight.ts,
 * which made the telescope code depend on the alerts; it is a forecast read, so it lives here.
 */
import {
  buildForecast,
  CACHE_TTL_MS,
  getForecastCacheEntry,
  isUsableForecast,
  setForecastCacheEntry,
  type ForecastHour,
} from './forecastCache.js';
import { log } from './logger.js';

export async function forecastHours(lat: number, lon: number): Promise<ForecastHour[] | null> {
  const cached = getForecastCacheEntry(lat, lon);
  const hoursOf = (data: unknown) => (data as { hourly: ForecastHour[] }).hourly;
  if (cached && isUsableForecast(cached.data) && Date.now() - cached.fetchedAt < CACHE_TTL_MS) return hoursOf(cached.data);
  try {
    const data = await buildForecast(lat, lon);
    if (isUsableForecast(data)) {
      setForecastCacheEntry({ data, fetchedAt: Date.now(), lat, lon });
      return hoursOf(data);
    }
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[forecast] hourly forecast unavailable, using the cached copy if there is one');
  }
  return cached && isUsableForecast(cached.data) ? hoursOf(cached.data) : null;
}
