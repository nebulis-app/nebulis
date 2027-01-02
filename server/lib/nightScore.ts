/**
 * The night score: how good one night is for imaging, 0-100.
 *
 * This is the server half of ONE formula. The browser half is
 * `calculateVisibilityScore` (src/lib/forecastScore.ts) and `scoreNight`
 * (src/lib/plannerNight.ts). The two cannot share a source file, so
 * tests/backend/nightScoreParity.test.ts runs them side by side and fails the
 * moment they disagree. Change the formula in both places, never in one.
 *
 * Every number a user sees for a night comes from here or from its twin: the
 * Planner strip, the Sky Forecast hero, and the outlook cards. See
 * the private night-score notes for the weights, the bands and a worked example.
 *
 * Pure on purpose: no database, no network, no clock. Callers pass the moon
 * and the dark window in.
 */
import { localParts } from './timezone.js';
import type { ForecastHour } from './forecastCache.js';

/** Score bands, high to low. Mirrors SCORE_BANDS in src/lib/forecastScore.ts. */
export const SCORE_BANDS = [
  { min: 85, label: 'Ideal' },
  { min: 70, label: 'Great' },
  { min: 55, label: 'Good' },
  { min: 40, label: 'Fair' },
  { min: 25, label: 'Poor' },
  { min: 0, label: 'Bad' },
] as const;

export type ScoreLabel = (typeof SCORE_BANDS)[number]['label'];

export function scoreLabel(score: number): ScoreLabel {
  return (SCORE_BANDS.find((b) => score >= b.min) ?? SCORE_BANDS[SCORE_BANDS.length - 1]).label;
}

export interface DarkWindow {
  /** Epoch ms. */
  start: number;
  end: number;
}

export interface NightScoreInput {
  /** 0-100, the moon's lit fraction for the night. */
  moonIllumination: number;
  /** Astronomical (else nautical) dark. `null` when neither occurs. */
  darkWindow: DarkWindow | null;
  /** The site's zone, for the fixed 19:00-05:00 band used when there is no dark window. */
  timeZone: string;
}

export interface NightScore {
  score: number;
  rating: ScoreLabel;
  avgCloudCover: number;
  avgHumidity: number;
  avgWind: number;
  precipChance: number;
}

/**
 * Moonlight relative to a full Moon, from the lit percentage (Krisciunas and Schaefer 1991). A half Moon gives 0.09 of the
 * light, not 0.5, which is why the lit percentage itself is no use here.
 */
export function moonLight(litPercent: number): number {
  const phase = (Math.acos(Math.min(1, Math.max(-1, (2 * litPercent) / 100 - 1))) * 180) / Math.PI;
  return 10 ** (-0.4 * (0.026 * phase + 4e-9 * phase ** 4));
}

/** 0 at `from`, 1 at `to`, straight in between. An unknown value takes nothing away. */
const ramp = (v: number | null | undefined, from: number, to: number): number =>
  v == null ? 0 : Math.min(1, Math.max(0, (v - from) / (to - from)));

/**
 * One hour, 0-100: the share of clear sky, less what moonlight (up to 35%), haze (10%) and fast upper wind (5%) take from
 * it. Clouds multiply everything else, so an overcast hour is 0 whatever the Moon does. The Moon only counts while it is
 * dark and the Moon is above the horizon (`hour.moonUp`; an hour that does not say counts as up). `narrowband` scores the
 * hour for a filter that keeps most moonlight out.
 *
 * Seeing, humidity, rain and ground wind are not in it: nothing we can fetch forecasts seeing well enough, and the clouds
 * already say whether it will be clear.
 */
export function hourScore(hour: ForecastHour, moonIllumination: number, isDark: boolean, narrowband = false): number {
  const clear = 1 - Math.min(100, Math.max(0, hour.cloudCover)) / 100;
  const moon = isDark && hour.moonUp !== false ? moonLight(moonIllumination) : 0;
  // Twilight is light in the sky too, on the same scale as the Moon (lib/imagingWindow.ts `twilightLight`). It is
  // nothing from 15.5 degrees down, so a full dark night scores as it always has.
  const sky = moon + (isDark ? hour.twilight ?? 0 : 0);
  const quality = 1 - (narrowband ? 0.1 : 0.35) * sky - 0.1 * ramp(hour.aerosol, 0.15, 0.6) - 0.05 * ramp(hour.upperWind, 100, 200);
  return Math.round(100 * clear * Math.max(0, quality));
}

function isDarkHour(time: string, input: NightScoreInput): boolean {
  const t = new Date(time).getTime();
  if (input.darkWindow) return t >= input.darkWindow.start && t <= input.darkWindow.end;
  const hour = localParts(new Date(time), input.timeZone).hour;
  return hour >= 19 || hour <= 5;
}

/**
 * Roll a night's hours into one score: the mean of the hourly scores over the
 * dark window (all the hours given when none fall inside it). Cloud cover is
 * used as forecast, with no smoothing. Averaging eleven hours smooths it
 * already. With no window there is no twilight to weigh either: what is left is the weather and the Moon. Returns
 * null for an empty list.
 */
export function scoreNightHours(hours: ForecastHour[], input: NightScoreInput): NightScore | null {
  if (hours.length === 0) return null;
  const scored = hours.map((hour) => ({
    hour, score: hourScore(input.darkWindow ? hour : { ...hour, twilight: 0 }, input.moonIllumination, isDarkHour(hour.time, input)),
  }));

  const inWindow = input.darkWindow
    ? scored.filter(({ hour }) => {
        const t = new Date(hour.time).getTime();
        return t >= input.darkWindow!.start && t <= input.darkWindow!.end;
      })
    : scored;
  const rated = inWindow.length > 0 ? inWindow : scored;

  const mean = (pick: (h: ForecastHour) => number) => rated.reduce((sum, r) => sum + pick(r.hour), 0) / rated.length;
  const score = Math.round(rated.reduce((sum, r) => sum + r.score, 0) / rated.length);
  return {
    score,
    rating: scoreLabel(score),
    avgCloudCover: Math.round(mean((h) => h.cloudCover)),
    avgHumidity: Math.round(mean((h) => h.humidity)),
    avgWind: Math.round(mean((h) => h.wind) * 10) / 10,
    precipChance: Math.round(mean((h) => h.precipProb)),
  };
}
