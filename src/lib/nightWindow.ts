/**
 * Client-side dark-window calculation for a given local date.
 *
 * Astronomy convention: "the night of May 17" is the dark window that begins
 * on the evening of May 17 and ends in the early morning of May 18. We use
 * astronomical twilight (sun ≥ 18° below horizon) as the start/end markers,
 * since that's when DSO imaging actually pays off.
 */
import SunCalc from 'suncalc';
import { BRIGHT_SUN_DEPTH, DEFAULT_WINDOW_PREFS, resolveWindow, type ImagingWindowPrefs, type WindowDarkness } from './imagingWindow';
import { formatDate } from './formatLocale';

// The end of the darkest level a window can use. SunCalc only ships 6, 12 and 18 degrees.
SunCalc.addTime(-BRIGHT_SUN_DEPTH, 'brightDawn', 'brightDusk');

/** SunCalc's answer with the two times added above, which its types do not know. */
export function brightTimes(times: unknown): { brightDawn?: Date; brightDusk?: Date } {
  return times as { brightDawn?: Date; brightDusk?: Date };
}

/**
 * The hour (local time) the observing-night calendar date rolls over. 07:00
 * (not noon) because a planner is forward-looking — after dawn, "tonight"
 * means the coming evening. 07:00 (not 06:00) so midwinter sessions that
 * image until a late dawn aren't yanked to the next night mid-capture.
 *
 * Duplicated (not imported) because this is browser code and the backend's
 * copy — `OBSERVING_NIGHT_ROLLOVER_HOUR` in server/lib/telescopeFiles.ts —
 * lives in a server-only module. Also duplicated in NightDate.swift (iOS)
 * and PlannerTime.kt (Android). A test in tests/backend asserts this copy
 * matches the backend's; the native clients aren't covered by that test and
 * need checking by hand if this ever changes.
 */
export const NIGHT_ROLLOVER_HOUR = 7;

/**
 * Astronomer's "today" — the calendar date whose evening starts the most
 * relevant upcoming or current dark window.
 *
 * Until the rollover hour local, default to yesterday's calendar date: a
 * session running at 02:00 belongs to the prior evening's plan, not the new
 * day.
 */
export function plannerToday(now: Date = new Date(), timeZone?: string): Date {
  const todayKey = timeZone ? localDateKeyInTimeZone(now, timeZone) : localDateKey(now);
  const hour = timeZone ? localHourInTimeZone(now, timeZone) : now.getHours();
  const key = hour < NIGHT_ROLLOVER_HOUR ? addDaysToDateKey(todayKey, -1) : todayKey;
  return dateFromKey(key);
}

/**
 * Astronomical twilight start and end for the night that begins on `date`'s
 * evening. Returns null at observatories where the sun never sets enough
 * (polar summer / high latitudes mid-summer).
 */
/**
 * Mean solar noon at the observer's longitude for the calendar day encoded in
 * `date`'s local Y/M/D (the planner convention: `date` names the observer's
 * day, not an instant). SunCalc snaps to the transit nearest the instant it is
 * given, so anchoring at the browser's noon picks the wrong day whenever the
 * browser's timezone is far from the observer's. Longitude needs no tz lookup.
 */
export function observerNoonAnchor(date: Date, lon: number, dayOffset: number): Date {
  const utcNoon = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate() + dayOffset, 12, 0, 0);
  return new Date(utcNoon - (lon / 15) * 3_600_000);
}

/**
 * The site's imaging window for the night that begins on `date`'s evening (src/lib/imagingWindow.ts): the astronomical
 * night by default, nautical where it never gets that dark, moved as the site's settings say. `prefs` is required so
 * a caller cannot forget the site and quietly get the default. Null when there is no window.
 *
 * SunCalc returns Invalid Date when an event doesn't occur (astronomical twilight never reaches at high summer
 * latitudes), which `validDate` turns into null so the resolver can fall back.
 */
export function nightWindowFor(date: Date, lat: number, lon: number, prefs: ImagingWindowPrefs): { start: Date; end: Date; darkness: WindowDarkness } | null {
  const evening = SunCalc.getTimes(observerNoonAnchor(date, lon, 0), lat, lon);
  const morning = SunCalc.getTimes(observerNoonAnchor(date, lon, 1), lat, lon);
  const validDate = (d: Date | undefined): Date | null => (d instanceof Date && !isNaN(d.getTime()) ? d : null);
  const w = resolveWindow({
    astronomicalDusk: validDate(evening.night), astronomicalDawn: validDate(morning.nightEnd),
    nauticalDusk: validDate(evening.nauticalDusk), nauticalDawn: validDate(morning.nauticalDawn),
    brightDusk: validDate(brightTimes(evening).brightDusk), brightDawn: validDate(brightTimes(morning).brightDawn),
  }, prefs);
  return w ? { start: w.start, end: w.end, darkness: w.darkness } : null;
}

/** The first night after `date`'s with nautical dark or better, within 250 days, as yyyy-MM-dd. */
export function nextDarkDate(date: Date, lat: number, lon: number): string | null {
  for (let d = 1; d <= 250; d++) {
    const night = new Date(date.getFullYear(), date.getMonth(), date.getDate() + d, 12);
    const w = nightWindowFor(night, lat, lon, DEFAULT_WINDOW_PREFS);
    if (w && w.darkness !== 'bright') return localDateKey(night);
  }
  return null;
}

/** When the Sun is lowest in the night that begins on `date`'s evening, and how many degrees down it is then. */
export function darkestMoment(date: Date, lat: number, lon: number): { at: Date; sunDepth: number } {
  const at = SunCalc.getTimes(observerNoonAnchor(date, lon, 1), lat, lon).nadir;
  return { at, sunDepth: Math.round((-SunCalc.getPosition(at, lat, lon).altitude * 1800) / Math.PI) / 10 };
}

/**
 * Sunset-to-sunrise planning window (plus a buffer) for the night that begins
 * on `date`'s evening — the same wider window the planner's droppable
 * timeline uses (see resolvePlannerTimelineWindow in server/routes/planner.ts),
 * as opposed to nightWindowFor's narrower astronomical-darkness window. Use
 * this whenever you need "everything the user could have scheduled that
 * night", including twilight blocks, e.g. when copying a night's plan.
 * Falls back to dusk/dawn if sunset/sunrise don't occur (high-latitude
 * summer); returns null if neither pair occurs.
 */
export function timelineWindowFor(
  date: Date,
  lat: number,
  lon: number,
  bufferMs = 30 * 60_000,
): { start: Date; end: Date } | null {
  const evening = SunCalc.getTimes(observerNoonAnchor(date, lon, 0), lat, lon);
  const morning = SunCalc.getTimes(observerNoonAnchor(date, lon, 1), lat, lon);

  // SunCalc gives an Invalid Date, not null, for an event that does not happen, so `??` alone never falls through.
  const happens = (d: Date) => !Number.isNaN(d.getTime());
  const rawStart = happens(evening.sunset) ? evening.sunset : evening.dusk;
  const rawEnd = happens(morning.sunrise) ? morning.sunrise : morning.dawn;

  const validStart = rawStart instanceof Date && !isNaN(rawStart.getTime());
  const validEnd = rawEnd instanceof Date && !isNaN(rawEnd.getTime());
  if (!validStart || !validEnd) return null;

  return { start: new Date(rawStart.getTime() - bufferMs), end: new Date(rawEnd.getTime() + bufferMs) };
}

/** Format as YYYY-MM-DD using local date parts (no UTC drift). */
export function localDateKey(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/** Format as YYYY-MM-DD in a specific IANA timezone. */
function localDateKeyInTimeZone(d: Date, timeZone: string): string {
  try {
    // 'en-US' here is locale-invariant PARSING (formatToParts pulls a
    // YYYY-MM-DD sort key), not display — see formatLocale.ts's header comment.
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(d);
    const get = (type: string) => parts.find(p => p.type === type)?.value ?? '00';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return localDateKey(d);
  }
}

/**
 * Planner calendar key for an instant. Times after midnight but before the
 * morning rollover still belong to the previous evening's plan.
 */
export function plannerDateKeyForInstant(d: Date, timeZone?: string): string {
  const key = timeZone ? localDateKeyInTimeZone(d, timeZone) : localDateKey(d);
  const hour = timeZone ? localHourInTimeZone(d, timeZone) : d.getHours();
  return hour < NIGHT_ROLLOVER_HOUR ? addDaysToDateKey(key, -1) : key;
}

export function dateFromKey(key: string): Date {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1, 12, 0, 0);
}

function localHourInTimeZone(d: Date, timeZone: string): number {
  try {
    // 'en-US' here is locale-invariant PARSING — see formatLocale.ts's header comment.
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(d);
    return parseInt(parts.find(p => p.type === 'hour')?.value ?? '0', 10);
  } catch {
    return d.getHours();
  }
}

function addDaysToDateKey(key: string, days: number): string {
  const [year, month, day] = key.split('-').map(Number);
  const shifted = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + days, 12, 0, 0));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`;
}

/** "Sat, May 17, 2026" */
export function formatPlannerDate(d: Date): string {
  return formatDate(d, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

/** Two Date instances refer to the same local calendar day. */
export function sameLocalDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/**
 * Local YYYY-MM-DD for a timestamp string. A zoned ISO instant ("...Z" or
 * "...+02:00") is converted to the viewer's zone first: slicing its first ten
 * characters gives the UTC date, a day ahead every evening west of Greenwich.
 * A naive "YYYY-MM-DD..." string is already a local wall-clock value and keeps
 * its own date. Null when the string carries no date.
 */
export function localDateKeyOfTimestamp(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/i.test(value)) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : localDateKey(d);
  }
  const dashed = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (dashed) return `${dashed[1]}-${dashed[2]}-${dashed[3]}`;
  const compact = value.match(/^(\d{4})(\d{2})(\d{2})/);
  return compact ? `${compact[1]}-${compact[2]}-${compact[3]}` : null;
}
