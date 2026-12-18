/**
 * Server-side port of `classifyFit` / `autoMosaicForObject` in
 * src/lib/telescopeFov.ts, so "Fits my scope" can filter a whole category
 * before paging. The field of view itself is resolved in the browser (saved
 * Framing setup, or the configured telescope) and sent with the request; this
 * only does the geometry. tests/frontend/exploreFitParity.test.ts pins the two
 * copies to the same answers.
 */
export interface FovDeg {
  widthDeg: number;
  heightDeg: number;
}

export type FitTag = 'tiny' | 'fits' | 'tight' | 'mosaic';

export interface FitAssessment {
  tag: FitTag;
  fillRatio: number;
  mosaicCols?: number;
  mosaicRows?: number;
}

const MOSAIC_OVERLAP = 0.1;
const MAX_TILES_PER_AXIS = 6;

function tilesNeeded(objDeg: number, fovDeg: number): number {
  if (objDeg <= fovDeg) return 1;
  const step = fovDeg * (1 - MOSAIC_OVERLAP);
  return Math.min(MAX_TILES_PER_AXIS, Math.ceil((objDeg - fovDeg) / step) + 1);
}

/** The object's long side is laid along the frame's long side. With no short axis it is treated as a circle. "Tiny" goes
 *  by its length against the frame's short side. Null when the size is unknown, so the caller leaves the badge off. */
export function classifyFit(fov: FovDeg, majorAxisArcmin: number | null, minorAxisArcmin?: number | null): FitAssessment | null {
  if (majorAxisArcmin == null || !Number.isFinite(majorAxisArcmin) || majorAxisArcmin <= 0) return null;
  const longDeg = majorAxisArcmin / 60;
  const shortDeg = minorAxisArcmin != null && minorAxisArcmin > 0 && minorAxisArcmin < majorAxisArcmin ? minorAxisArcmin / 60 : longDeg;
  const landscape = fov.widthDeg >= fov.heightDeg;
  const acrossDeg = landscape ? longDeg : shortDeg;
  const downDeg = landscape ? shortDeg : longDeg;
  const fillRatio = Math.max(acrossDeg / fov.widthDeg, downDeg / fov.heightDeg);
  const cols = tilesNeeded(acrossDeg, fov.widthDeg);
  const rows = tilesNeeded(downDeg, fov.heightDeg);
  if (cols > 1 || rows > 1) return { tag: 'mosaic', fillRatio, mosaicCols: cols, mosaicRows: rows };
  if (fillRatio >= 0.75) return { tag: 'tight', fillRatio };
  if (longDeg / Math.min(fov.widthDeg, fov.heightDeg) < 0.15) return { tag: 'tiny', fillRatio };
  return { tag: 'fits', fillRatio };
}

/** "Fits my scope": one frame holds it without it being lost in the frame.
 *  Mosaic targets and specks are both out; a tight crop is still in. */
export function fitsScope(fit: FitAssessment | null): boolean {
  return fit !== null && (fit.tag === 'fits' || fit.tag === 'tight');
}

/** Field of view (degrees) from a focal length and a sensor's sides, all in mm. Same formula as `fovFromOptics` in
 *  src/lib/telescopeFov.ts. */
export function fovFromOptics(focalMm: number, sensorWidthMm: number, sensorHeightMm: number): FovDeg {
  const toDeg = (mm: number) => (2 * Math.atan(mm / (2 * focalMm)) * 180) / Math.PI;
  return { widthDeg: toDeg(sensorWidthMm), heightDeg: toDeg(sensorHeightMm) };
}
