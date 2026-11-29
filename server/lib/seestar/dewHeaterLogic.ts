/**
 * When the dew heater should be on. Pure: the forecast goes in, a decision comes out, so the rules can be tested without a telescope.
 * The rules and their numbers are in the dew heater design notes.
 *
 * The forecast is for the air. Glass facing a clear sky cools below the air by radiation, so the margin to the dew point is the air
 * temperature minus a cooling offset (largest on a clear, calm night) minus the dew point. A small margin means dew.
 */
import type { ForecastHour } from '../forecastCache.js';

export interface DewWeather {
  temperatureC: number;
  dewPointC: number;
  humidityPercent: number;
  cloudPercent: number;
  windKmh: number;
}

export interface DewThresholds {
  /** The heater goes on when the margin is this many degrees or less. */
  onMarginC: number;
  /** It goes off only when the margin is at least this many, so it does not flap. */
  offMarginC: number;
  /** Minutes ahead the forecast is also checked for the margin closing. */
  lookAheadMin: number;
  /** Least minutes the heater stays on once the guard has switched it on. */
  minOnMin: number;
}

export type DewReason = 'margin' | 'humidity' | 'lookAhead' | 'dry' | 'minOn' | 'hold';

export interface DewDecision {
  action: 'on' | 'off' | 'hold';
  power: 100 | 75 | 50;
  marginC: number;
  reason: DewReason;
}

const MIN_MS = 60_000;
/** Radiative cooling of the optics below the air on a clear, calm night. A rule of thumb, not a measurement. */
const MAX_COOLING_C = 3;
const HUMID_ON_PERCENT = 90;
const HUMID_OFF_BELOW_PERCENT = 85;

const lerp = (a: number, b: number, f: number): number => a + (b - a) * f;

function weatherOf(h: ForecastHour): DewWeather {
  return { temperatureC: h.temperature, dewPointC: h.dewPoint, humidityPercent: h.humidity, cloudPercent: h.cloudCover, windKmh: h.wind };
}

/** The forecast at a moment, interpolated between the two hourly points around it. Null outside the forecast. */
export function weatherAtTime(hours: ForecastHour[], at: number): DewWeather | null {
  for (let i = 0; i < hours.length - 1; i++) {
    const start = Date.parse(hours[i].time);
    const end = Date.parse(hours[i + 1].time);
    if (!Number.isFinite(start) || !Number.isFinite(end) || at < start || at > end) continue;
    const f = end === start ? 0 : (at - start) / (end - start);
    const a = weatherOf(hours[i]);
    const b = weatherOf(hours[i + 1]);
    return {
      temperatureC: lerp(a.temperatureC, b.temperatureC, f),
      dewPointC: lerp(a.dewPointC, b.dewPointC, f),
      humidityPercent: lerp(a.humidityPercent, b.humidityPercent, f),
      cloudPercent: lerp(a.cloudPercent, b.cloudPercent, f),
      windKmh: lerp(a.windKmh, b.windKmh, f),
    };
  }
  // A single point, or exactly the last hour: use it only when it is that hour.
  const last = hours[hours.length - 1];
  if (last && at >= Date.parse(last.time) && at < Date.parse(last.time) + 1) return weatherOf(last);
  return null;
}

/** Degrees between the optics and the dew point. Wind mixes the air (factor 1 at 8 km/h or less, 0.33 at 20 or more); cloud returns heat. */
export function surfaceMarginC(w: DewWeather): number {
  const windFactor = w.windKmh <= 8 ? 1 : w.windKmh >= 20 ? 0.33 : lerp(1, 0.33, (w.windKmh - 8) / 12);
  const cooling = MAX_COOLING_C * (1 - w.cloudPercent / 100) * windFactor;
  return w.temperatureC - cooling - w.dewPointC;
}

export function powerForMargin(marginC: number): 100 | 75 | 50 {
  return marginC <= 0 ? 100 : marginC <= 1.5 ? 75 : 50;
}

export interface DecideInput {
  now: number;
  hours: ForecastHour[];
  heaterOn: boolean;
  /** When the guard switched the heater on, ms. Null when it is off or was not the guard's doing. */
  onSince: number | null;
  thresholds: DewThresholds;
}

/** Null when the forecast has nothing for this moment. */
export function decideHeater({ now, hours, heaterOn, onSince, thresholds }: DecideInput): DewDecision | null {
  const here = weatherAtTime(hours, now);
  if (!here) return null;
  const marginC = surfaceMarginC(here);
  const power = powerForMargin(marginC);
  const ahead = weatherAtTime(hours, now + thresholds.lookAheadMin * MIN_MS);
  const aheadMargin = ahead ? surfaceMarginC(ahead) : marginC;

  if (marginC <= thresholds.onMarginC) return { action: heaterOn ? 'hold' : 'on', power, marginC, reason: 'margin' };
  if (here.humidityPercent >= HUMID_ON_PERCENT) return { action: heaterOn ? 'hold' : 'on', power, marginC, reason: 'humidity' };
  if (aheadMargin <= thresholds.onMarginC) return { action: heaterOn ? 'hold' : 'on', power, marginC, reason: 'lookAhead' };

  if (!heaterOn) return { action: 'hold', power, marginC, reason: 'hold' };
  const dry = marginC >= thresholds.offMarginC && aheadMargin >= thresholds.offMarginC && here.humidityPercent < HUMID_OFF_BELOW_PERCENT;
  if (!dry) return { action: 'hold', power, marginC, reason: 'hold' };
  if (onSince !== null && now - onSince < thresholds.minOnMin * MIN_MS) return { action: 'hold', power, marginC, reason: 'minOn' };
  return { action: 'off', power, marginC, reason: 'dry' };
}
