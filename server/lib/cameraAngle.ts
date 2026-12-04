/**
 * Camera angle on a rotator, read from what a frame says about itself. Shared by the stacking export, which matches
 * flats to lights on it, and the frame list, which shows it.
 */
import type { HeaderValues } from './library/fitsHeaderCache.js';

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : Number.parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : null;
};

// Kept to a tenth of a degree: the ASIAIR stores ROTATOR as a float (16. comes back as 15.8000001907349), and the
// angle is shown in the export dialog, the frame list and flat folder names.
const tenth = (v: number) => Math.round(v * 10) / 10;

/** The ASIAIR name's `_<angle>deg` token (`_16.0deg_`, or `_15_9deg_` on firmware writing a decimal point as an
 *  underscore). Null when the name has none. */
export function cameraAngleFromName(fileName: string): number | null {
  const m = /_(-?\d+(?:[._]\d+)?)deg(?:_|\.)/i.exec(fileName);
  return m ? tenth(Number.parseFloat(m[1].replace('_', '.'))) : null;
}

/** Camera angle on a rotator: ROTATOR in the header (a ZWO CAA on an ASIAIR,
 *  NINA), else the ASIAIR name's `_<angle>deg` token. Null without a rotator. */
export function cameraAngleOf(values: HeaderValues, fileName: string): number | null {
  const fromHeader = num(values['ROTATOR']);
  if (fromHeader !== null) return tenth(fromHeader);
  return cameraAngleFromName(fileName);
}
