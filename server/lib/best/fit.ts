/** How well an object fills a telescope's field, from `FIT_FLOOR` (lost in it, or many panels) to 1. */
import type { FovDeg } from '../explore/fit.js';
import { FIT_FLOOR, KEPT_SMALL } from './constants.js';
import { clamp } from './goodHours.js';
import type { BestSettings } from './types.js';

/** For an object with no size on record, or a telescope with no known field: neither the best fit nor the worst. */
const UNKNOWN = 0.7;
/** Shares of the field's long side: under `min` the object is a speck, from `full` it fills enough, past 1 it needs panels. */
const LIMITS = { normal: { min: 0.03, full: 0.12, mosaic: 3 }, strict: { min: 0.05, full: 0.18, mosaic: 1.5 } } as const;

/** Object length over the field's long side, or null when either is unknown. */
export function fillRatio(majorAxisArcmin: number | null | undefined, fov: FovDeg | null): number | null {
  if (!fov || majorAxisArcmin == null || !(majorAxisArcmin > 0)) return null;
  const long = Math.max(fov.widthDeg, fov.heightDeg) * 60;
  return long > 0 ? majorAxisArcmin / long : null;
}

export function fitPart(majorAxisArcmin: number | null | undefined, fov: FovDeg | null, framing: BestSettings['framing'], id: string): number {
  const ratio = fillRatio(majorAxisArcmin, fov);
  const { min, full, mosaic } = framing === 'strict' ? LIMITS.strict : LIMITS.normal;
  let share: number;
  if (ratio === null) share = UNKNOWN;
  else if (ratio < full) share = clamp((ratio - min) / (full - min), 0, 1);
  else if (ratio <= 1 || framing === 'mosaics') share = 1;
  else share = clamp(1 - (ratio - 1) / (mosaic - 1), 0, 1);
  const speck = ratio !== null && ratio < full && !KEPT_SMALL.includes(id);
  const floor = speck ? FIT_FLOOR.speck : FIT_FLOOR.other;
  return floor + (1 - floor) * share;
}
