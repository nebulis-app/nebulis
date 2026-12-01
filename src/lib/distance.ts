/**
 * Distances in the unit the person reads. There is no separate distance setting: it follows Settings → General → Wind
 * speed, so someone who reads mph reads miles and someone who reads km/h reads kilometers. Stored values and the API
 * stay in kilometers.
 */
export type DistanceUnit = 'mi' | 'km';

export const KM_PER_MILE = 1.609344;

export const distanceUnitFor = (windSpeedUnit: 'mph' | 'kmh'): DistanceUnit => (windSpeedUnit === 'kmh' ? 'km' : 'mi');

export const fromKm = (km: number, unit: DistanceUnit): number => (unit === 'mi' ? km / KM_PER_MILE : km);

export const toKm = (value: number, unit: DistanceUnit): number => (unit === 'mi' ? value * KM_PER_MILE : value);

/** "17.5 mi", "28.2 km". */
export const formatDistance = (km: number, unit: DistanceUnit, digits = 1): string => `${fromKm(km, unit).toFixed(digits)} ${unit}`;

/** "How far from the site" for ISS transits, in round numbers of each unit. */
const RADIUS_STEPS: Record<DistanceUnit, readonly number[]> = { km: [10, 25, 50, 100, 200], mi: [5, 15, 30, 60, 120] };

/**
 * The radius choices, as whole kilometers with their labels. The value in use is always one of them: when it is close
 * to a step (the 50 km default reads as 31 mi) it takes that step's place, so the list never shows two near twins.
 */
export function radiusChoices(currentKm: number, unit: DistanceUnit): { km: number; label: string }[] {
  const steps = RADIUS_STEPS[unit].map(v => Math.round(toKm(v, unit)));
  if (!steps.includes(currentKm)) {
    const near = steps.findIndex(km => Math.abs(km - currentKm) <= km * 0.1);
    if (near >= 0) steps[near] = currentKm;
    else steps.push(currentKm);
  }
  return steps.sort((a, b) => a - b).map(km => ({ km, label: formatDistance(km, unit, 0) }));
}
