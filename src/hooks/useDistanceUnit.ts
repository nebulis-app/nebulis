import { distanceUnitFor, type DistanceUnit } from '../lib/distance';
import { useWindUnit } from './useWindUnit';

/** Miles or kilometers, following the wind speed unit chosen in Settings. */
export function useDistanceUnit(): DistanceUnit {
  return distanceUnitFor(useWindUnit());
}
