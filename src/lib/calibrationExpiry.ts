/**
 * How long a dark or bias set stays valid, from the server's `expiresAt` (capture date + Settings → Library →
 * Dark/bias validity). Mirrors server/lib/library/calibrationScan.ts's `calibrationExpiresAt`.
 */

/** A set expiring within this many days shows amber ("Expires in 9 days"): calibrationScan.ts's CALIBRATION_EXPIRY_SOON_DAYS. */
export const CALIBRATION_EXPIRY_SOON_DAYS = 14;

const DAY_MS = 86_400_000;

export type CalibrationExpiry =
  | { state: 'valid' | 'soon'; daysLeft: number; expiresAt: Date }
  | { state: 'expired'; daysAgo: number; expiresAt: Date };

/** Days left (rounded up: a set expiring tonight has 1 day left) or days since it expired (0 the day it does).
 *  `null` without a date: flats, flat-darks, an unknown capture date, or an older server. */
export function calibrationExpiry(expiresAt: string | null | undefined, now: number = Date.now()): CalibrationExpiry | null {
  if (!expiresAt) return null;
  const at = new Date(expiresAt);
  const ms = at.getTime();
  if (Number.isNaN(ms)) return null;
  if (ms <= now) return { state: 'expired', daysAgo: Math.floor((now - ms) / DAY_MS), expiresAt: at };
  const daysLeft = Math.ceil((ms - now) / DAY_MS);
  return { state: daysLeft <= CALIBRATION_EXPIRY_SOON_DAYS ? 'soon' : 'valid', daysLeft, expiresAt: at };
}
