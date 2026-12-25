import { formatClock } from './formatLocale';
import { wallTimeToUtc } from './altaz';

/**
 * The instant of a capture stamp, or null when it is not one. A telescope writes "20260330-201431", the wall clock where
 * it stands, so the stamp means nothing without that place's zone: read in the viewer's own, a night opened from another
 * time zone had the object and the Moon in the wrong part of the sky. Without a zone (an older server) it is read in the
 * viewer's. Anything else is an ISO timestamp.
 */
export function parseCaptureTime(timestamp: string, timeZone?: string): Date | null {
  const m = timestamp.match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})?/);
  const [y, mo, d, h, mi, s] = m ? m.slice(1).map(v => Number(v ?? 0)) : [];
  const at = !m ? new Date(timestamp)
    : timeZone ? wallTimeToUtc(y, mo, d, h, timeZone, mi, s)
      : new Date(y, mo - 1, d, h, mi, s);
  return Number.isNaN(at.getTime()) ? null : at;
}

/** A capture stamp as a time of day where it was taken. */
export function captureClock(timestamp: string, timeZone?: string): string {
  const m = timestamp.match(/^\d{8}-(\d{2})(\d{2})/);
  // Already that place's wall clock: built as a local date, so it is shown as written.
  if (m) return formatClock(new Date(2000, 0, 1, Number(m[1]), Number(m[2])));
  const at = new Date(timestamp);
  return Number.isNaN(at.getTime()) ? timestamp : formatClock(at, timeZone);
}
