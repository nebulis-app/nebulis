/**
 * Helpers for the site climatology (GET /forecast/climate): week labels, the clearest stretch of the year, and the
 * cloud limit a person picked for a site.
 */
import type { ClimateMonth, ClimateWeek } from './api/planner';
import { formatDate } from './formatLocale';
import { setUiSetting, uiSettingsStore } from './uiSettings';

/** Cloud limits offered for a clear hour, %. 30 is the outlook's. */
export const CLIMATE_CLOUD_CHOICES = [20, 30, 40, 50] as const;
export const DEFAULT_CLIMATE_CLOUD = 30;

const STORAGE_KEY = 'nebulis-climate-max-cloud';

function storedChoices(): Record<string, number> {
  try {
    const raw: unknown = JSON.parse(uiSettingsStore.getItem(STORAGE_KEY) ?? '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/** The cloud limit chosen for a site. A user setting, so it follows the person to another browser. */
export function storedClimateCloud(siteId: string | null): number {
  const v = siteId ? storedChoices()[siteId] : undefined;
  return (CLIMATE_CLOUD_CHOICES as readonly number[]).includes(v as number) ? (v as number) : DEFAULT_CLIMATE_CLOUD;
}

export function storeClimateCloud(siteId: string, value: number): void {
  setUiSetting(STORAGE_KEY, JSON.stringify({ ...storedChoices(), [siteId]: value }));
}

/** A week's first day (`MM-DD`) as a date in a fixed non-leap year, noon UTC, so it formats as that day anywhere. */
function weekDate(start: string, plusDays = 0): Date {
  const [m, d] = start.split('-').map(Number);
  return new Date(Date.UTC(2025, m - 1, d + plusDays, 12));
}

/** "12 Mar" in the reader's language. */
export function weekLabel(start: string, plusDays = 0): string {
  return formatDate(weekDate(start, plusDays), { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

/** Month initials for a 52-column axis: the week a month starts in gets its short name. */
export function monthTicks(weeks: ClimateWeek[]): { week: number; label: string }[] {
  const out: { week: number; label: string }[] = [];
  let last = -1;
  for (const w of weeks) {
    const month = Number(w.start.slice(0, 2));
    if (month !== last) {
      out.push({ week: w.week, label: formatDate(weekDate(w.start), { month: 'short', timeZone: 'UTC' }) });
      last = month;
    }
  }
  return out;
}

/** "12 Nov – 27 Jan": from the first day of `startWeek` to the last day of `endWeek` (wrapping past the year's end). */
export function periodLabel(weeks: ClimateWeek[], startWeek: number, endWeek: number): string {
  const end = weeks[endWeek];
  return `${weekLabel(weeks[startWeek].start)} – ${weekLabel(end.start, end.week === weeks.length - 1 ? 7 : 6)}`;
}

/** A month's name ("Aug" or "August") in the reader's language. */
export function monthName(month: number, style: 'short' | 'long' = 'short'): string {
  return formatDate(new Date(Date.UTC(2025, month - 1, 15, 12)), { month: style, timeZone: 'UTC' });
}

/**
 * The `length` consecutive months (wrapping past December) with the most clear nights, and their mean; null when a
 * month in every such run has no data. For "Best months here: July to September".
 */
export function bestMonths(months: ClimateMonth[], length = 3): { start: number; end: number; mean: number } | null {
  const n = months.length;
  let best: { start: number; end: number; mean: number } | null = null;
  for (let s = 0; s < n; s++) {
    const run = Array.from({ length }, (_, k) => months[(s + k) % n].clearNightsMean);
    if (run.some(v => v === null)) continue;
    const mean = (run as number[]).reduce((a, b) => a + b, 0) / length;
    if (!best || mean > best.mean) best = { start: s, end: (s + length - 1) % n, mean };
  }
  return best;
}

/** The month with the fewest clear nights, or null without data. */
export function weakestMonth(months: ClimateMonth[]): ClimateMonth | null {
  return months.reduce<ClimateMonth | null>(
    (lo, m) => (m.clearNightsMean !== null && (lo === null || m.clearNightsMean < lo.clearNightsMean!) ? m : lo),
    null,
  );
}

/**
 * Clear nights in the `days` days from `today` in a usual year, from the weekly shares, and how that compares with
 * the year as a whole: within 15% of the yearly rate is "average". Null when most of those weeks have no data.
 */
export function nextWeeks(
  weeks: ClimateWeek[],
  clearNightsPerYear: number | null,
  today: Date,
  days = 28,
): { nights: number; days: number; compared: 'better' | 'average' | 'worse' } | null {
  if (weeks.length === 0 || clearNightsPerYear === null) return null;
  let sum = 0;
  let known = 0;
  for (let d = 0; d < days; d++) {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + d);
    const dayOfYear = Math.round((date.getTime() - new Date(date.getFullYear(), 0, 1).getTime()) / 86_400_000);
    const p = weeks[Math.min(weeks.length - 1, Math.floor(dayOfYear / 7))]?.clearProbability;
    if (p === null || p === undefined) continue;
    sum += p;
    known++;
  }
  if (known < days * 0.75) return null;
  const nights = Math.round((sum / known) * days);
  const usual = (clearNightsPerYear / 365) * days;
  const ratio = usual > 0 ? nights / usual : 1;
  return { nights, days, compared: ratio >= 1.15 ? 'better' : ratio <= 0.85 ? 'worse' : 'average' };
}
