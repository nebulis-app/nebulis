/**
 * The sky right now at the observing site, for the control page: cloud, humidity and dew, wind, seeing and the Moon, and how far the Moon is
 * from where the telescope points. Everything comes from the forecast the app already keeps for the active site (the hour nearest now), so
 * it needs no request of its own beyond what the forecast page makes.
 */
import SunCalc from 'suncalc';
import { forecastHours } from '../forecastHours.js';
import { checkMoonProximity, moonThresholdForIllumination, type MoonVerdict } from '../moonProximity.js';
import { getSettingsData } from '../telescopes.js';
import { getActiveSite } from '../observingSites.js';
import type { ForecastHour } from '../forecastCache.js';

export type DewRisk = 'none' | 'possible' | 'likely';

export interface SkyConditions {
  siteName: string | null;
  /** The forecast hour these figures are for. */
  hourAt: string;
  cloudCover: number;
  humidity: number;
  temperatureC: number;
  dewPointC: number;
  /** Air temperature minus dew point: the closer to zero, the nearer the dew. */
  dewMarginC: number;
  dewRisk: DewRisk;
  /** km/h. */
  windKmh: number;
  /** 1 (best) to 5, when the forecast has it. */
  seeing: number | null;
  moon: {
    /** 0 to 100. */
    illumination: number;
    altitudeDeg: number;
    up: boolean;
    /** Degrees from where the telescope points, when it points somewhere and the Moon is up. */
    separationDeg: number | null;
    verdict: MoonVerdict | null;
  };
  /** How the person asked to see temperature and wind. */
  units: { temperature: string; wind: string };
}

/** Within about 1.5 degrees of the dew point is "likely" and within about 3 "possible", as in the dew warning. */
export function dewRiskFor(marginC: number): DewRisk {
  return marginC <= 1.5 ? 'likely' : marginC <= 3 ? 'possible' : 'none';
}

/** The forecast hour closest to `now`. */
export function nearestHour(hours: ForecastHour[], now: number): ForecastHour | null {
  let best: ForecastHour | null = null;
  let bestGap = Infinity;
  for (const h of hours) {
    const gap = Math.abs(Date.parse(h.time) - now);
    if (Number.isFinite(gap) && gap < bestGap) { best = h; bestGap = gap; }
  }
  return best;
}

export interface SkyRequest {
  /** Where the telescope points, J2000 (hours and degrees), when known. */
  pointing: { raHours: number; decDeg: number } | null;
  now?: number;
}

/** Null when the site has no position or no forecast could be had. */
export async function getSkyConditions({ pointing, now = Date.now() }: SkyRequest): Promise<SkyConditions | null> {
  const site = getActiveSite();
  if (site.latitude == null || site.longitude == null) return null;
  const hours = await forecastHours(site.latitude, site.longitude);
  const hour = hours ? nearestHour(hours, now) : null;
  if (!hour) return null;

  const when = new Date(now);
  const illumination = Math.round(SunCalc.getMoonIllumination(when).fraction * 100);
  const moonPos = SunCalc.getMoonPosition(when, site.latitude, site.longitude);
  const altitudeDeg = (moonPos.altitude * 180) / Math.PI;
  const up = altitudeDeg > 0;

  let separationDeg: number | null = null;
  let verdict: MoonVerdict | null = null;
  if (pointing && up) {
    const result = checkMoonProximity(pointing.raHours, pointing.decDeg, site.latitude, site.longitude, when, when, illumination, 1, site.timezone);
    if (Number.isFinite(result.minSeparation)) {
      separationDeg = result.minSeparation;
      verdict = result.verdict;
    }
  }

  const settings = getSettingsData();
  const margin = hour.temperature - hour.dewPoint;
  return {
    siteName: site.name ?? null,
    hourAt: hour.time,
    cloudCover: hour.cloudCover,
    humidity: hour.humidity,
    temperatureC: hour.temperature,
    dewPointC: hour.dewPoint,
    dewMarginC: margin,
    dewRisk: dewRiskFor(margin),
    windKmh: hour.wind,
    seeing: hour.seeing,
    moon: { illumination, altitudeDeg, up, separationDeg, verdict },
    units: { temperature: String(settings.temperatureUnit ?? 'fahrenheit'), wind: String(settings.windSpeedUnit ?? 'mph') },
  };
}

export { moonThresholdForIllumination };
