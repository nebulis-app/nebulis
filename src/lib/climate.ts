/**
 * Helpers for the site climatology (GET /forecast/climate): week labels, the clearest stretch of the year, and the
 * cloud limit a person picked for a site.
 */
import type { ClimateWeek } from './api/planner';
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

/**
 * The `length` consecutive weeks (wrapping) with the most clear nights on average, or null without data. For the site
 * summary: "clearest from 3 Aug to 30 Aug".
 */
export function clearestStretch(weeks: ClimateWeek[], length = 4): { start: number; end: number; probability: number } | null {
  const n = weeks.length;
  if (n === 0 || weeks.every(w => w.clearProbability === null)) return null;
  let best: { start: number; end: number; probability: number } | null = null;
  for (let s = 0; s < n; s++) {
    let sum = 0;
    let count = 0;
    for (let k = 0; k < length; k++) {
      const p = weeks[(s + k) % n].clearProbability;
      if (p !== null) { sum += p; count++; }
    }
    if (count < length) continue;
    const mean = sum / count;
    if (!best || mean > best.probability) best = { start: s, end: (s + length - 1) % n, probability: mean };
  }
  return best;
}
