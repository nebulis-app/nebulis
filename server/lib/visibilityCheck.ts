/**
 * Visibility check against the observer's "visible sky" map.
 *
 * Server-side port of src/lib/visibilityCheck.ts (browser copy retained for
 * client-side chart rendering, which is display-only and not part of any
 * planning decision). Formulas must match exactly.
 *
 * The map is a 288-element boolean array representing 36 azimuth slices
 * (10° wide each, 0° at North, going clockwise) crossed with 8 elevation
 * bands, each 10° tall (centers 5°, 15°, …, 75°):
 *
 *   Band 0: 0°–10°
 *   Band 1: 10°–20°
 *   …
 *   Band 7: 70°–80°
 *
 * Elevations above 80° are treated as zenith and always visible.
 * Elevations below 0° (object below horizon) are always blocked.
 *
 * Index layout: `map[azSlice * SKY_MAP_BANDS + band]`. Index 0 = North horizon
 * band, the first 10° east of North starts at index SKY_MAP_BANDS, and so on.
 */
import { altAz } from './astroCalc.js';
import { SKY_MAP_AZ_SLICES, SKY_MAP_BANDS, SKY_MAP_CELLS } from './skyMapConfig.js';

export { SKY_MAP_AZ_SLICES, SKY_MAP_BANDS, SKY_MAP_CELLS };
const SKY_MAP_AZ_WIDTH_DEG = 360 / SKY_MAP_AZ_SLICES; // 10
export const SKY_MAP_BAND_HEIGHT_DEG = 80 / SKY_MAP_BANDS; // 10 (covers 0-80°)

export type VisibleSkyMap = boolean[];

function isEmptyMap(map: VisibleSkyMap | null | undefined): boolean {
  return !Array.isArray(map) || map.length !== SKY_MAP_CELLS;
}

export function cellIndex(azSlice: number, band: number): number {
  return azSlice * SKY_MAP_BANDS + band;
}

function locateCell(az: number, alt: number): { azSlice: number; band: number } | null {
  if (alt < 0) return null;
  const azNorm = ((az % 360) + 360) % 360;
  const azSlice = Math.min(SKY_MAP_AZ_SLICES - 1, Math.floor(azNorm / SKY_MAP_AZ_WIDTH_DEG));
  if (alt >= 80) return { azSlice, band: SKY_MAP_BANDS - 1 };
  const band = Math.min(SKY_MAP_BANDS - 1, Math.floor(alt / SKY_MAP_BAND_HEIGHT_DEG));
  return { azSlice, band };
}

export function isPointVisible(map: VisibleSkyMap | null | undefined, az: number, alt: number): boolean {
  if (isEmptyMap(map) || !map) return true; // no map set = treat everything as visible
  if (alt < 0) return false; // below horizon
  if (alt >= 80) return true; // zenith always visible
  const cell = locateCell(az, alt);
  if (!cell) return false;
  return map[cellIndex(cell.azSlice, cell.band)];
}

export type VisibilityVerdict = 'all' | 'partial' | 'none';

export interface BlockVisibilityResult {
  verdict: VisibilityVerdict;
  fractionVisible: number;
  firstBlockedAt: Date | null;
  reason: string;
  minAlt: number;
  maxAlt: number;
}

function formatHm(d: Date, timeZone?: string): string {
  if (timeZone) {
    try {
      return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone });
    } catch {
      /* fall through */
    }
  }
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function compassFromAzimuth(az: number): string {
  const az360 = ((az % 360) + 360) % 360;
  const labels = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const i = Math.round(az360 / 22.5) % 16;
  return labels[i];
}

/**
 * Check whether an object is visible across a time range, given the observer's
 * sky map. Samples at `stepMinutes` cadence (5 minutes by default).
 */
export function checkBlockVisibility(
  ra: number,
  dec: number,
  lat: number,
  lon: number,
  start: Date,
  end: Date,
  map: VisibleSkyMap | null | undefined,
  stepMinutes = 5,
  timeZone?: string,
): BlockVisibilityResult {
  const stepMs = Math.max(1, stepMinutes) * 60 * 1000;
  let visible = 0;
  let total = 0;
  let firstBlockedAt: Date | null = null;
  let firstBlockedAz = 0;
  let firstBlockedAlt = 0;
  let minAlt = Infinity;
  let maxAlt = -Infinity;

  for (let t = start.getTime(); t <= end.getTime(); t += stepMs) {
    const when = new Date(t);
    const { alt, az } = altAz(ra, dec, lat, lon, when);
    total += 1;
    if (alt < minAlt) minAlt = alt;
    if (alt > maxAlt) maxAlt = alt;
    if (isPointVisible(map, az, alt)) {
      visible += 1;
    } else if (firstBlockedAt === null) {
      firstBlockedAt = when;
      firstBlockedAz = az;
      firstBlockedAlt = alt;
    }
  }

  if (total === 0) {
    return { verdict: 'all', fractionVisible: 1, firstBlockedAt: null, reason: '', minAlt: 0, maxAlt: 0 };
  }
  if (isEmptyMap(map)) {
    return { verdict: 'all', fractionVisible: 1, firstBlockedAt: null, reason: '', minAlt, maxAlt };
  }
  const fractionVisible = visible / total;
  let verdict: VisibilityVerdict;
  if (visible === total) verdict = 'all';
  else if (visible === 0) verdict = 'none';
  else verdict = 'partial';

  let reason = '';
  if (firstBlockedAt) {
    const compass = compassFromAzimuth(firstBlockedAz);
    const altLabel = firstBlockedAlt < 0 ? 'below horizon' : `${Math.round(firstBlockedAlt)}°`;
    reason = `Outside your viewable sky to the ${compass} (${altLabel}) from ${formatHm(firstBlockedAt, timeZone)}`;
  }
  return { verdict, fractionVisible, firstBlockedAt, reason, minAlt, maxAlt };
}

/** Does the object ever pass through a visible cell across [start, end]? */
export function objectEverVisible(
  ra: number,
  dec: number,
  lat: number,
  lon: number,
  start: Date,
  end: Date,
  map: VisibleSkyMap | null | undefined,
  stepMinutes = 15,
): boolean {
  if (isEmptyMap(map)) return true;
  const stepMs = Math.max(1, stepMinutes) * 60 * 1000;
  for (let t = start.getTime(); t <= end.getTime(); t += stepMs) {
    const { alt, az } = altAz(ra, dec, lat, lon, new Date(t));
    if (isPointVisible(map, az, alt)) return true;
  }
  return false;
}

/**
 * Is the object inside the visible sky at the start, the middle and the end of [start, end]? Used per plan slot: a
 * target that only clears the user's trees at 04:30 must not be scheduled at 02:00. Three samples suffice because a
 * slot is minutes long, and a target that crosses a blocked cell and leaves it again inside one slot is rare.
 */
export function objectVisibleThroughout(
  ra: number,
  dec: number,
  lat: number,
  lon: number,
  start: Date,
  end: Date,
  map: VisibleSkyMap | null | undefined,
): boolean {
  if (isEmptyMap(map)) return true;
  const mid = new Date((start.getTime() + end.getTime()) / 2);
  return [start, mid, end].every(when => {
    const { alt, az } = altAz(ra, dec, lat, lon, when);
    return isPointVisible(map, az, alt);
  });
}
