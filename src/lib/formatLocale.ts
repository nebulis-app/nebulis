/**
 * Single entry point for locale-aware Intl formatting.
 *
 * Uses the app's active DISPLAY LANGUAGE (Settings -> General -> Language,
 * src/hooks/useLanguage.ts) rather than the browser's raw Accept-Language, so
 * switching the language dropdown actually changes date/number formatting
 * too — which is what the i18n issue asks for ("Localization of Dates,
 * Times, and Units ... using Intl"). A future "regional format independent
 * of UI language" setting is a reasonable follow-up but is not in scope
 * here; nothing below forecloses adding one later.
 *
 * Locale and timezone are kept strictly separate: every helper here takes an
 * OPTIONAL timeZone and never derives one from the locale. Timezone is
 * resolved per observing site elsewhere (server/lib/observerTimezone.ts) and
 * threaded through explicitly, so only one axis changes at a time.
 *
 * What NOT to route through this module: a handful of call sites use
 * `'en-US'`/`'en-CA'` + `Intl` for PARSING, not display — pulling digits out
 * via `formatToParts` or generating a stable YYYY-MM-DD sort key. Those are
 * locale-invariant by design and must keep their hardcoded locale. They are
 * commented individually at each site (src/lib/nightWindow.ts, src/lib/altaz.ts,
 * src/lib/forecastScore.ts, src/lib/timeFormat.ts's secondsIntoHour,
 * src/lib/forecastNights.ts, src/pages/ForecastPage.tsx).
 */
import i18n from '../i18n';

export function activeLocale(): string {
  return i18n.language || 'en';
}

export function formatDate(date: Date, options: Intl.DateTimeFormatOptions = {}): string {
  return date.toLocaleDateString(activeLocale(), options);
}

/** Generic locale-aware time formatting, letting Intl pick 12h vs 24h by
 *  locale default (formatClock below follows the browser instead). */
export function formatTimeAuto(date: Date, options: Intl.DateTimeFormatOptions = {}): string {
  return date.toLocaleTimeString(activeLocale(), options);
}

/**
 * Whether this browser writes times with AM and PM or on a 24 hour clock. Taken from the browser's own locale, not
 * the app's display language, so an English app in a British browser still reads 18:06. Midnight is "h23" (00:00),
 * never "24:00".
 */
export function browserHourCycle(): 'h12' | 'h23' {
  const language = typeof navigator === 'undefined' ? undefined : navigator.language;
  try {
    const cycle = new Intl.DateTimeFormat(language, { hour: 'numeric' }).resolvedOptions().hourCycle;
    return cycle === 'h11' || cycle === 'h12' ? 'h12' : 'h23';
  } catch {
    return 'h23';
  }
}

/** A time of day (hour and minute) in the browser's clock style. Every clock time in the app goes through this. */
export function formatClock(date: Date, timeZone?: string): string {
  const cycle = browserHourCycle();
  const options: Intl.DateTimeFormatOptions = { hour: cycle === 'h12' ? 'numeric' : '2-digit', minute: '2-digit', hourCycle: cycle };
  if (!timeZone) return date.toLocaleTimeString(activeLocale(), options);
  try {
    // timeZone can be a site record or forecast-response value, not a string
    // literal — Intl throws synchronously on one it can't parse, so fall back
    // to the device's own zone rather than crash a render path.
    return date.toLocaleTimeString(activeLocale(), { ...options, timeZone });
  } catch {
    return date.toLocaleTimeString(activeLocale(), options);
  }
}

/** A date with a time, in the browser's clock style like `formatClock`. A zone Intl rejects falls back to the device's own. */
export function formatDateTime(
  date: Date,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' },
  timeZone?: string,
): string {
  const shape: Intl.DateTimeFormatOptions = { ...options, hourCycle: browserHourCycle() };
  if (!timeZone) return date.toLocaleString(activeLocale(), shape);
  try {
    return date.toLocaleString(activeLocale(), { ...shape, timeZone });
  } catch {
    return date.toLocaleString(activeLocale(), shape);
  }
}

export function formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
  return value.toLocaleString(activeLocale(), options);
}

/**
 * "18 minutes ago" / "in 3 days", via Intl.RelativeTimeFormat so pluralization
 * and wording are correct per locale instead of hand-rolled `!== 1 ? 's' : ''`
 * ternaries. `style: 'narrow'` gives the compact form ("18m ago" in English)
 * for tight UI; the default 'long' form suits prose.
 */
export function formatRelativeDuration(
  value: number,
  unit: Intl.RelativeTimeFormatUnit,
  style: Intl.RelativeTimeFormatStyle = 'long',
): string {
  const rtf = new Intl.RelativeTimeFormat(activeLocale(), { numeric: 'auto', style });
  return rtf.format(-value, unit);
}

/**
 * Weekday abbreviations/names for the active locale, Sunday-first (index 0 =
 * Sunday) to match `Date#getDay()`. Does NOT reorder for locales whose week
 * starts Monday — see `weekStartsOn()` for that axis, kept separate since a
 * caller may need one without the other (e.g. a fixed Sun-Sat header row that
 * only needs translated labels, not reordering).
 */
export function weekdayLabels(style: 'narrow' | 'short' | 'long' = 'short'): string[] {
  // 2023-01-01 is a Sunday; walking forward in UTC sidesteps any DST edge.
  const base = Date.UTC(2023, 0, 1);
  const fmt = new Intl.DateTimeFormat(activeLocale(), { weekday: style, timeZone: 'UTC' });
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(base + i * 86_400_000)));
}

/**
 * 0 = Sunday, 1 = Monday: the first day of the week for the active locale.
 * `Intl.Locale#getWeekInfo()` is recent (Chrome/Safari 17+; not yet in
 * Firefox) and not in TypeScript's lib.dom types, hence the feature
 * detection. Falls back
 * to Sunday, today's hardcoded assumption, when unsupported.
 */
export function weekStartsOn(): number {
  try {
    const locale = new Intl.Locale(activeLocale());
    // Feature-detected rather than cast: the method form is current, the
    // `weekInfo` getter is the older shape some engines shipped first.
    let info: unknown = 'getWeekInfo' in locale && typeof locale.getWeekInfo === 'function'
      ? locale.getWeekInfo()
      : undefined;
    if (info == null && 'weekInfo' in locale) info = locale.weekInfo;
    // Intl reports 1-7 for Mon-Sun; Date#getDay()'s scale is 0-6 for Sun-Sat.
    // 7 % 7 === 0 folds Sunday back to 0; 1-6 pass through unchanged.
    if (typeof info === 'object' && info !== null && 'firstDay' in info && typeof info.firstDay === 'number') {
      return info.firstDay % 7;
    }
  } catch {
    // Intl.Locale or weekInfo unsupported in this runtime.
  }
  return 0;
}

/** Month abbreviations/names for the active locale, January-first (index 0).
 *  'narrow' gives the shortest form (a single character in English: J F M...),
 *  though it is not guaranteed unique across months in every locale. */
export function monthLabels(style: 'narrow' | 'short' | 'long' = 'short'): string[] {
  const fmt = new Intl.DateTimeFormat(activeLocale(), { month: style, timeZone: 'UTC' });
  return Array.from({ length: 12 }, (_, i) => fmt.format(new Date(Date.UTC(2023, i, 1))));
}
