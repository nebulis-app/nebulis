/**
 * The Seestar's native mosaic is a field multiplier from 1.0 (one frame) to 2.0 in steps of 0.1. The telescope lays out
 * and overlaps the panels itself. Any value above 1 is a mosaic; 1 is an ordinary frame.
 */
export const MOSAIC_SCALE_MIN = 1;
export const MOSAIC_SCALE_MAX = 2;
export const MOSAIC_SCALE_STEP = 0.1;

/** Snaps a number to the telescope's 0.1 steps inside 1.0 to 2.0. */
export function snapMosaicScale(value: number): number {
  if (!Number.isFinite(value)) return MOSAIC_SCALE_MIN;
  const clamped = Math.min(MOSAIC_SCALE_MAX, Math.max(MOSAIC_SCALE_MIN, value));
  return Math.round(clamped * 10) / 10;
}

/** The scale of a saved or received value when it is a real mosaic (above 1.0), otherwise null. */
export function mosaicScaleOf(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const snapped = snapMosaicScale(value);
  return snapped > MOSAIC_SCALE_MIN ? snapped : null;
}

/** "1.4×", with a whole number kept as "2×". */
export function formatMosaicScale(scale: number): string {
  return `${Number.isInteger(scale) ? scale : scale.toFixed(1)}×`;
}

/**
 * The field the telescope covers at this scale: the single frame's width and height times the scale. The Seestar app draws a native
 * mosaic as this one larger frame; how the telescope splits it into panels is its own business.
 */
export function scaledFieldDeg<T extends { widthDeg: number; heightDeg: number }>(fov: T, scale: number): T {
  return { ...fov, widthDeg: fov.widthDeg * scale, heightDeg: fov.heightDeg * scale };
}
