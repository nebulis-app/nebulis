/**
 * Good hours: what an hour of a night is worth to one object. An hour straight overhead with no Moon is one good hour;
 * lower down, or with the Moon up, it is less. Good hours can be added over nights and compared between objects.
 */
import SunCalc from 'suncalc';
import { altAz } from '../astroCalc.js';
import { minMoonDistance, moonAltAz, separationFromAltAz } from '../moonProximity.js';
import { twilightAt } from '../moonTimes.js';
import { bandForObjectType } from '../filterBands.js';
import { isPointVisible, type VisibleSkyMap } from '../visibilityCheck.js';
import {
  BORTLE_SQM, EXTINCTION, HEIGHT_POWER, MOON_POWER, MOONLESS_MAX, PLAN, REFERENCE_BORTLE, STEP_MINUTES,
} from './constants.js';
import type { SkyClass } from './types.js';

const DEG = Math.PI / 180;
export const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

export function heightFactor(altDeg: number): number {
  return altDeg <= 0 ? 0 : Math.sin(Math.min(altDeg, 90) * DEG) ** HEIGHT_POWER;
}

export function skyClassOf(type: string): SkyClass {
  const t = (type ?? '').toLowerCase();
  if (t.includes('galaxy') || t.includes('dark')) return 'dust';
  if (t.includes('reflection') && !t.includes('emission')) return 'dust';
  if (t.includes('nebula') || t.includes('supernova')) return 'glow';
  if (t.includes('cluster') || t.includes('star cloud') || t.includes('star association') || t.includes('double star')) return 'cluster';
  return 'glow';
}

/** Whether a telescope would shoot this kind of object through a narrowband filter. */
export function usesNarrowband(type: string, narrowbandCapable: boolean): boolean {
  return narrowbandCapable && skyClassOf(type) === 'glow' && bandForObjectType(type) === 'narrowband';
}

export function bortleClass(bortle: number | null | undefined): number {
  return bortle == null || !Number.isFinite(bortle) ? REFERENCE_BORTLE : clamp(Math.round(bortle), 1, 9);
}

interface MoonView { altDeg: number; moonAltDeg: number; separationDeg: number; illumination: number }

/** Moonlight in the sky at the object, in nanolamberts: Krisciunas and Schaefer, PASP 103, 1033 (1991). */
function moonlight({ altDeg, moonAltDeg, separationDeg, illumination }: MoonView): number {
  const phaseAngle = Math.acos(clamp(2 * illumination / 100 - 1, -1, 1)) / DEG;
  const brightness = 10 ** (-0.4 * (3.84 + 0.026 * phaseAngle + 4e-9 * phaseAngle ** 4));
  const rho = Math.max(0.1, separationDeg);
  const scattering = 10 ** 5.36 * (1.06 + Math.cos(rho * DEG) ** 2) + (rho < 10 ? 6.2e7 / (rho * rho) : 10 ** (6.15 - rho / 40));
  const airmass = (alt: number) => (1 - 0.96 * Math.cos(clamp(alt, 0, 90) * DEG) ** 2) ** -0.5;
  return scattering * brightness * 10 ** (-0.4 * EXTINCTION * airmass(moonAltDeg)) * (1 - 10 ** (-0.4 * EXTINCTION * airmass(altDeg)));
}

/** 0 to 1: how much of an hour the Moon leaves. */
export function moonFactor(i: MoonView & { cls: SkyClass; narrowband: boolean; bortle: number }): number {
  if (i.moonAltDeg <= 0 || i.illumination <= 0) return 1;
  const sky = 34.08 * Math.exp(20.7233 - 0.92104 * BORTLE_SQM[bortleClass(i.bortle)]!);
  const power = i.cls === 'glow' ? (i.narrowband ? MOON_POWER.glowNarrowband : MOON_POWER.glowBroadband) : MOON_POWER[i.cls];
  return (sky / (sky + moonlight(i))) ** power;
}

/** 0 to 1: how much of an hour twilight leaves, on the night score's scale. A narrowband filter keeps most of it out. */
export function twilightFactor(twilight: number, narrowband: boolean): number {
  return Math.max(0, 1 - (narrowband ? 0.1 : 0.35) * twilight);
}

/** What a moment already spent on an object was worth: no lowest altitude and no distance from the Moon, since it was shot. */
export function rateAt(
  site: { lat: number; lon: number; bortle: number | null }, target: { ra: number; dec: number; type: string }, at: Date, narrowband: boolean,
): number {
  const { alt, az } = altAz(target.ra, target.dec, site.lat, site.lon, at);
  if (alt <= 0) return 0;
  const moon = moonAltAz(at, site.lat, site.lon);
  return heightFactor(alt) * twilightFactor(twilightAt(at, site.lat, site.lon), narrowband) * moonFactor({
    cls: skyClassOf(target.type), narrowband, bortle: bortleClass(site.bortle), altDeg: alt, moonAltDeg: moon.alt,
    separationDeg: separationFromAltAz(alt, az, moon.alt, moon.az), illumination: SunCalc.getMoonIllumination(at).fraction * 100,
  });
}

export interface NightGrid {
  lat: number;
  lon: number;
  bortle: number;
  /** One per STEP_MINUTES, each standing for the step that starts at `t`. */
  samples: { t: number; moonAlt: number; moonAz: number; illumination: number; twilight?: number }[];
}

export const STEP_MS = STEP_MINUTES * 60_000;
export const STEP_HOURS = STEP_MINUTES / 60;

export function buildNightGrid(site: { lat: number; lon: number; bortle: number | null }, start: Date, end: Date): NightGrid {
  const samples: NightGrid['samples'] = [];
  for (let t = start.getTime(); t + STEP_MS <= end.getTime(); t += STEP_MS) {
    const at = new Date(t);
    const moon = moonAltAz(at, site.lat, site.lon);
    samples.push({
      t, moonAlt: moon.alt, moonAz: moon.az, illumination: SunCalc.getMoonIllumination(at).fraction * 100,
      twilight: twilightAt(at, site.lat, site.lon),
    });
  }
  return { lat: site.lat, lon: site.lon, bortle: bortleClass(site.bortle), samples };
}

/** Little or no Moon over the dark hours. */
export function isMoonless(grid: NightGrid): boolean {
  if (grid.samples.length === 0) return false;
  const lit = grid.samples.reduce((sum, s) => sum + (s.moonAlt > 0 ? s.illumination / 100 : 0), 0);
  return lit / grid.samples.length <= MOONLESS_MAX;
}

export interface GoodRates {
  /** What each step's time is worth, 0 to 1. */
  rates: Float64Array;
  goodHours: number;
  /** The same hours with no Moon in the sky. */
  darkHours: number;
}

export function goodRates(
  grid: NightGrid,
  target: { ra: number; dec: number; type: string },
  o: { narrowband: boolean; minAlt: number; horizonProfile?: number[]; skyMap?: VisibleSkyMap | null },
): GoodRates {
  const rates = new Float64Array(grid.samples.length);
  const cls = skyClassOf(target.type);
  let good = 0;
  let dark = 0;
  for (let i = 0; i < rates.length; i++) {
    const s = grid.samples[i]!;
    const { alt, az } = altAz(target.ra, target.dec, grid.lat, grid.lon, new Date(s.t));
    if (alt <= 0 || alt < o.minAlt) continue;
    if (o.horizonProfile && alt < (o.horizonProfile[Math.floor((((az % 360) + 360) % 360) / 10) % 36] ?? 0)) continue;
    if (o.skyMap && !isPointVisible(o.skyMap, az, alt)) continue;
    const separationDeg = separationFromAltAz(alt, az, s.moonAlt, s.moonAz);
    if (s.moonAlt > 0 && separationDeg < minMoonDistance(s.illumination)) continue;
    const height = heightFactor(alt) * twilightFactor(s.twilight ?? 0, o.narrowband);
    rates[i] = height * moonFactor({
      cls, narrowband: o.narrowband, bortle: grid.bortle, altDeg: alt, moonAltDeg: s.moonAlt, separationDeg, illumination: s.illumination,
    });
    dark += height;
    good += rates[i]!;
  }
  return { rates, goodHours: good * STEP_HOURS, darkHours: dark * STEP_HOURS };
}

/** The average rate of an object's best two hours in a row, leaving out steps that are cloudy. */
export function bestTwoHourRate(rates: Float64Array, cloudy?: readonly boolean[]): number {
  const width = Math.min(Math.round(PLAN.bestWindowMinutes / STEP_MINUTES), rates.length);
  let best = 0;
  for (let s = 0; s + width <= rates.length; s++) {
    let sum = 0;
    let count = 0;
    for (let k = s; k < s + width; k++) {
      if (cloudy?.[k]) continue;
      sum += rates[k]!;
      count++;
    }
    if (count > 0) best = Math.max(best, sum / count);
  }
  return best;
}

/** Hours on the clock in which an object is close enough to its best to be shot. */
export function usableClockHours(rates: Float64Array, stepMinutes: number = STEP_MINUTES): number {
  const floor = PLAN.rateFloor * bestTwoHourRate(rates);
  return floor > 0 ? rates.reduce((n, r) => n + (r >= floor ? 1 : 0), 0) * stepMinutes / 60 : 0;
}

export { minMoonDistance };
