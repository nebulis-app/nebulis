/**
 * "New" in the library: an object whose first night is recent.
 *
 * Counted from the first night, not from the import: a library rebuild or an old
 * archive brought in today must not make years-old objects look new, and a night
 * imported at 4 am belongs to the evening before. Both the night and today are
 * local calendar dates (YYYY-MM-DD, today from useLocalToday), so the age is the
 * whole days between them.
 */

/** Default for Settings → Library → "Mark new objects". */
export const DEFAULT_LIBRARY_NEW_DAYS = 7;

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A date key as a count of days, carried through UTC so no clock change can shorten a day. */
function dayNumber(key: string): number | null {
  const m = DATE_KEY.exec(key);
  return m ? Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000) : null;
}

/** Whole days from a night to `today`, both YYYY-MM-DD; null for anything that is not a date. */
export function nightAgeDays(night: string | null | undefined, today: string): number | null {
  const then = night ? dayNumber(night) : null;
  const now = dayNumber(today);
  return then === null || now === null ? null : now - then;
}

/**
 * True for `days` days after the first night: with 1, last night's object is still new today. `days` 0 (or less)
 * turns it off. A first night dated after today (a clock or timezone slip) still counts as new.
 */
export function isNewObject(firstNight: string | null | undefined, days: number, today: string): boolean {
  if (!(days > 0)) return false;
  const age = nightAgeDays(firstNight, today);
  return age !== null && age <= days;
}
