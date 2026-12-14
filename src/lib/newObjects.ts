/**
 * "New" in the library: an object whose first night is recent.
 *
 * Counted from the first night, not from the import: a library rebuild or an old
 * archive brought in today must not make years-old objects look new, and a night
 * imported at 4 am belongs to the evening before. The night is a local calendar
 * date (YYYY-MM-DD), so the age is whole days between it and today's local date.
 */

/** Default for Settings → Library → "Mark new objects". */
export const DEFAULT_LIBRARY_NEW_DAYS = 7;

const NIGHT = /^(\d{4})-(\d{2})-(\d{2})$/;

function localDayNumber(year: number, month: number, day: number): number {
  return Math.round(Date.UTC(year, month - 1, day) / 86_400_000);
}

/** Whole days from a night (YYYY-MM-DD) to `today`'s local date; null for anything that is not a date. */
export function nightAgeDays(night: string | null | undefined, today: Date = new Date()): number | null {
  const m = night ? NIGHT.exec(night) : null;
  if (!m) return null;
  const then = localDayNumber(Number(m[1]), Number(m[2]), Number(m[3]));
  const now = localDayNumber(today.getFullYear(), today.getMonth() + 1, today.getDate());
  return now - then;
}

/**
 * True while the first night is less than `days` days old. `days` 0 (or less) turns it off.
 * A first night dated after today (a clock or timezone slip) still counts as new.
 */
export function isNewObject(firstNight: string | null | undefined, days: number, today: Date = new Date()): boolean {
  if (!(days > 0)) return false;
  const age = nightAgeDays(firstNight, today);
  return age !== null && age < days;
}
