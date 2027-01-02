// Apart from telescopeFiles.ts so request schemas can use it without loading the database.

/**
 * True when `YYYY-MM-DD` is a real calendar date: month 1-12, day 1-31, and the
 * day actually exists in that month and year (2024-02-29 passes, 2023-02-29 and
 * 2024-02-30 do not). Round-trips the components through `Date`, so anything
 * Date has to roll over was never a real date.
 *
 * Shared with the folder-name date hint in library/dateDerivation.ts, which
 * needs the same rule for the same reason.
 */
export function isPlausibleCalendarDate(date: string): boolean {
  const m = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}
