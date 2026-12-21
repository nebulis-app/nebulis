/**
 * The ranges the Planner's outlook shows: a week, a month or a year of nights, as site dates (YYYY-MM-DD). Pure, so
 * the views, the URL and the tests agree.
 */
export type OutlookScale = 'week' | 'month' | 'year';
export type OutlookShow = 'targets' | 'planned';

export const OUTLOOK_SCALES: OutlookScale[] = ['week', 'month', 'year'];

export function parseScale(v: string | null): OutlookScale | null {
  return v === 'week' || v === 'month' || v === 'year' ? v : null;
}

export function parseShow(v: string | null): OutlookShow {
  return v === 'planned' ? 'planned' : 'targets';
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

export function isDateKey(v: string | null): v is string {
  if (!v || !DATE_KEY.test(v)) return false;
  return keyOf(parseKey(v)) === v;
}

function parseKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12));
}

function keyOf(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function addDays(key: string, days: number): string {
  const d = parseKey(key);
  d.setUTCDate(d.getUTCDate() + days);
  return keyOf(d);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(key: string): number {
  return parseKey(key).getUTCDay();
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * The nights a scale shows around `anchor`: the week holding it (starting on the locale's first day), its calendar
 * month, or its calendar year.
 */
export function rangeFor(scale: OutlookScale, anchor: string, weekStart: number): { from: string; to: string } {
  const [y, m] = anchor.split('-').map(Number);
  if (scale === 'week') {
    const from = addDays(anchor, -((weekday(anchor) - weekStart + 7) % 7));
    return { from, to: addDays(from, 6) };
  }
  if (scale === 'month') {
    const mm = String(m).padStart(2, '0');
    return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(daysInMonth(y, m)).padStart(2, '0')}` };
  }
  return { from: `${y}-01-01`, to: `${y}-12-31` };
}

/** The anchor one scale step before or after: a week, a month (kept on a day the month has) or a year. */
export function stepAnchor(scale: OutlookScale, anchor: string, dir: -1 | 1): string {
  if (scale === 'week') return addDays(anchor, 7 * dir);
  const [y, m, d] = anchor.split('-').map(Number);
  if (scale === 'year') {
    const ny = y + dir;
    return `${ny}-${String(m).padStart(2, '0')}-${String(Math.min(d, daysInMonth(ny, m))).padStart(2, '0')}`;
  }
  const idx = y * 12 + (m - 1) + dir;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, daysInMonth(ny, nm))).padStart(2, '0')}`;
}

/** The nights of a range, inclusive. */
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Usable-hours bins, for colour and the legend: none, under 1 h, 1-2 h, 2-4 h, 4-6 h, 6 h and more. */
export const HOUR_BINS = [1, 2, 4, 6] as const;

export function hoursBin(hours: number): number {
  if (hours <= 0) return 0;
  let bin = 1;
  for (const edge of HOUR_BINS) if (hours >= edge) bin++;
  return bin;
}
