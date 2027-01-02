/**
 * Helpers for the site's ten years of weather (GET /forecast/climate): the coming nights, the clearest stretch and
 * months, and the cloud limit a person picked for a site. Days are `YYYY-MM-DD` keys on the site's calendar.
 */
import SunCalc from 'suncalc';
import type { ClimateDay, ClimateMonth, ClimateWeek } from './api/planner';
import { wallTimeToUtc } from './altaz';
import { addDaysToDateKey } from './forecastNights';
import { formatDate } from './formatLocale';
import { moonPhaseNameFor } from './plannerNight';
import { setUiSetting } from './uiSettings';

/** Cloud limits offered for a clear hour, percent. 30 is the outlook's. */
export const CLIMATE_CLOUD_CHOICES: readonly number[] = [20, 30, 40, 50];
export const DEFAULT_CLIMATE_CLOUD = 30;
const STORAGE_KEY = 'nebulis-climate-max-cloud';

function storedChoices(): Record<string, unknown> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {};
  } catch {
    return {};
  }
}

/** The cloud limit chosen for a site. */
export function storedClimateCloud(siteId: string): number {
  const v = storedChoices()[siteId];
  return typeof v === 'number' && CLIMATE_CLOUD_CHOICES.includes(v) ? v : DEFAULT_CLIMATE_CLOUD;
}

export function storeClimateCloud(siteId: string, value: number): void {
  setUiSetting(STORAGE_KEY, JSON.stringify({ ...storedChoices(), [siteId]: value }));
}

/** A calendar day as a date to format: noon UTC, shown in UTC, is that day in any zone. */
export const dayText = (dateKey: string, options: Intl.DateTimeFormatOptions): string =>
  formatDate(new Date(`${dateKey}T12:00:00Z`), { ...options, timeZone: 'UTC' });

/** A month's name in the reader's language. */
export const monthName = (month: number, style: 'narrow' | 'short' | 'long'): string =>
  dayText(`2025-${String(month).padStart(2, '0')}-15`, { month: style });

/** The day a week starts on, or `plusDays` later, as "Mar 12". The year does not matter; 2025 is not a leap year. */
export const weekLabel = (week: ClimateWeek, plusDays = 0): string =>
  dayText(addDaysToDateKey(`2025-${week.start}`, plusDays), { day: 'numeric', month: 'short' });

/** "Nov 12 – Jan 27": from the first day of one week to the last day of another, past the year's end if need be. */
export const periodLabel = (weeks: ClimateWeek[], start: number, end: number): string =>
  `${weekLabel(weeks[start])} – ${weekLabel(weeks[end], end === weeks.length - 1 ? 7 : 6)}`;

/** The index of the week a day falls in. */
export function weekOf(weeks: readonly ClimateWeek[], day: Date): number {
  const key = `${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  return Math.max(0, weeks.findLastIndex(w => w.start <= key));
}

/** Whether `i` lies between `start` and `end` on a ring (months or weeks), both included. */
export const onRing = (i: number, start: number, end: number): boolean => (start <= end ? i >= start && i <= end : i >= start || i <= end);

/** The `length` months in a row, past December if need be, with the most clear nights. Null without such a run with data. */
export function bestMonths(months: ClimateMonth[], length = 3): { start: number; end: number; mean: number } | null {
  let best: { start: number; end: number; mean: number } | null = null;
  months.forEach((_, start) => {
    const run = Array.from({ length }, (_, k) => months[(start + k) % months.length].clearNightsMean).filter(v => v !== null);
    const mean = run.reduce((a, b) => a + b, 0) / length;
    if (run.length === length && (!best || mean > best.mean)) best = { start, end: (start + length - 1) % months.length, mean };
  });
  return best;
}

/** The month with the fewest clear nights, or null without data. */
export const weakestMonth = (months: ClimateMonth[]): { month: number; nights: number } | null =>
  months.reduce<{ month: number; nights: number } | null>(
    (low, m) => (m.clearNightsMean !== null && (!low || m.clearNightsMean < low.nights) ? { month: m.month, nights: m.clearNightsMean } : low), null);

/** One of the coming nights: how often that date was clear here, and the Moon that evening. */
export interface ComingNight {
  day: string;
  /** 0 to 1, or null without data. */
  probability: number | null;
  /** Lit fraction of the Moon at 23:00 at the site, 0 to 1. */
  moon: number;
  /** As `moonPhaseNameFor` gives it ("Waxing Crescent"). */
  phase: string;
}

function moonOfEvening(day: string, timeZone: string): { fraction: number; phase: number } {
  const [y, m, d] = day.split('-').map(Number);
  return SunCalc.getMoonIllumination(wallTimeToUtc(y, m, d, 23, timeZone));
}

/** The `count` nights from `today`, each with its date's share of clear nights (29 February reads as the 28th) and Moon. */
export function comingNights(days: ClimateDay[], today: string, timeZone: string, count: number, moonOf = moonOfEvening): ComingNight[] {
  const byDay = new Map(days.map(d => [d.day, d.clearProbability]));
  return Array.from({ length: count }, (_, k) => {
    const day = addDaysToDateKey(today, k);
    const date = day.slice(5);
    const moon = moonOf(day, timeZone);
    return { day, probability: byDay.get(date === '02-29' ? '02-28' : date) ?? null, moon: moon.fraction, phase: moonPhaseNameFor(moon.phase) };
  });
}

/** Clear nights these nights usually bring, and how that compares with the whole year: within 15 % is average. */
export function usualClearNights(nights: ComingNight[], clearNightsPerYear: number | null): { nights: number; compared: 'better' | 'average' | 'worse' } | null {
  const known = nights.flatMap(n => n.probability ?? []);
  if (clearNightsPerYear === null || known.length === 0 || known.length < nights.length * 0.75) return null;
  const share = known.reduce((a, b) => a + b, 0) / known.length;
  const ratio = clearNightsPerYear > 0 ? share / (clearNightsPerYear / 365) : 1;
  return { nights: Math.round(share * nights.length), compared: ratio >= 1.15 ? 'better' : ratio <= 0.85 ? 'worse' : 'average' };
}

/** The `length` nights in a row that are most often clear and least lit by the Moon. Null without a run with data. */
export function bestStretch(nights: ComingNight[], length: number): { start: number; end: number; probability: number; moonMax: number } | null {
  let best: { start: number; end: number; probability: number; moonMax: number } | null = null;
  let bestScore = 0;
  for (let start = 0; start + length <= nights.length; start++) {
    const run = nights.slice(start, start + length);
    const known = run.flatMap(n => n.probability ?? []);
    if (known.length < length) continue;
    const score = run.reduce((a, n) => a + (n.probability ?? 0) * (1 - n.moon), 0);
    if (score > bestScore) {
      bestScore = score;
      best = { start, end: start + length - 1, probability: known.reduce((a, b) => a + b, 0) / length, moonMax: Math.max(...run.map(n => n.moon)) };
    }
  }
  return best;
}
