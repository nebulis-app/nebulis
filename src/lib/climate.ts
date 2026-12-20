/**
 * Helpers for the site climatology (GET /forecast/climate): week labels, the clearest stretch of the year, and the
 * cloud limit a person picked for a site.
 */
import SunCalc from 'suncalc';
import type { ClimateDay, ClimateMonth, ClimateWeek } from './api/planner';
import { moonPhaseNameFor } from './plannerNight';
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

/** One of the coming nights: how often that date was clear here, and the Moon that evening. */
export interface ComingNight {
  /** The evening, local midnight of that day. */
  date: Date;
  /** 0-1 from the day climatology, or null without data. */
  probability: number | null;
  /** Lit fraction of the Moon at 23:00 local, 0-1. */
  moon: number;
  /** Phase name, as `moonPhaseNameFor` gives it ("Waxing Crescent"). */
  phase: string;
  /** Chance of a clear night, scaled down by the moonlight: what a deep-sky night is worth. Null without data. */
  score: number | null;
}

/** The Moon of an evening: lit fraction and phase at 23:00 local. */
export function moonOfEvening(date: Date): { fraction: number; phase: number } {
  const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23);
  const m = SunCalc.getMoonIllumination(at);
  return { fraction: m.fraction, phase: m.phase };
}

/**
 * The `count` nights from `today`, each with its date's share of clear nights over the years (29 February reads as the
 * 28th) and the Moon that evening. Empty when the server sent no day climatology.
 */
export function comingNights(days: ClimateDay[] | undefined, today: Date, count = 30, moonOf = moonOfEvening): ComingNight[] {
  if (!days || days.length === 0) return [];
  const byDay = new Map(days.map(d => [d.day, d.clearProbability]));
  return Array.from({ length: count }, (_, k) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + k);
    const month = date.getMonth() + 1;
    const day = month === 2 && date.getDate() === 29 ? 28 : date.getDate();
    const probability = byDay.get(`${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`) ?? null;
    const moon = moonOf(date);
    return {
      date,
      probability,
      moon: moon.fraction,
      phase: moonPhaseNameFor(moon.phase),
      score: probability === null ? null : probability * (1 - moon.fraction),
    };
  });
}

/**
 * The `length` consecutive nights with the best score (clear and dark), with their mean chance of a clear night and the
 * brightest Moon among them. Null when no run of that length has data for every night.
 */
export function bestStretch(
  nights: ComingNight[],
  length = 5,
): { start: number; end: number; probability: number; moonMax: number } | null {
  let best: { start: number; end: number; probability: number; moonMax: number } | null = null;
  let bestScore = -1;
  for (let s = 0; s + length <= nights.length; s++) {
    const run = nights.slice(s, s + length);
    if (run.some(n => n.score === null)) continue;
    const score = run.reduce((a, n) => a + n.score!, 0) / length;
    if (score > bestScore) {
      bestScore = score;
      best = {
        start: s,
        end: s + length - 1,
        probability: run.reduce((a, n) => a + n.probability!, 0) / length,
        moonMax: Math.max(...run.map(n => n.moon)),
      };
    }
  }
  return best;
}
