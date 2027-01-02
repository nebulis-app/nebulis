import { localDateKey } from './nightWindow';

export type SeasonPreset = 'thisYear' | 'lastYear' | 'last12' | 'custom';

/** The range a preset stands for, as observing nights (the evening's date). */
export function presetRange(preset: Exclude<SeasonPreset, 'custom'>, today: Date): { from: string; to: string } {
  const y = today.getFullYear();
  if (preset === 'thisYear') return { from: `${y}-01-01`, to: `${y}-12-31` };
  if (preset === 'lastYear') return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
  // The day after today, a year back. In that order, so 29 February starts on 1 March and not the 2nd.
  const start = new Date(today);
  start.setDate(start.getDate() + 1);
  start.setFullYear(start.getFullYear() - 1);
  return { from: localDateKey(start), to: localDateKey(today) };
}

/** The year the page opens on, before looking at what either holds: in January, the one that just ended. */
export function openingPreset(today: Date): 'thisYear' | 'lastYear' {
  return today.getMonth() === 0 ? 'lastYear' : 'thisYear';
}

export function presetOf(from: string, to: string, today: Date): SeasonPreset {
  for (const p of ['thisYear', 'lastYear', 'last12'] as const) {
    const r = presetRange(p, today);
    if (r.from === from && r.to === to) return p;
  }
  return 'custom';
}

/** The year a range covers exactly (1 January to 31 December), else null: such a range is titled "2026 in Review". */
export function calendarYearOf(from: string, to: string): number | null {
  const y = from.slice(0, 4);
  return from === `${y}-01-01` && to === `${y}-12-31` ? Number(y) : null;
}

/** The server's limit on a range (`SEASON_MAX_DAYS`). */
export const SEASON_MAX_DAYS = 3660;

/** A real calendar date as YYYY-MM-DD, from 1900 on: a year still being typed into a date field is not one yet. */
export function isDateKey(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, month - 1, day);
  return y >= 1900 && date.getFullYear() === y && date.getMonth() === month - 1 && date.getDate() === day;
}

export type RangeProblem = 'invalid' | 'order' | 'tooLong';

/** Why a range cannot be asked for, or null when it can. */
export function rangeProblem(from: string, to: string): RangeProblem | null {
  if (!isDateKey(from) || !isDateKey(to)) return 'invalid';
  if (from > to) return 'order';
  // Both parse as UTC midnight, so the difference is a whole number of days whatever the zone.
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  return days > SEASON_MAX_DAYS ? 'tooLong' : null;
}

/** The newest picture of each object, newest first: several edits of one object would otherwise fill the first rows. */
export function newestOfEachObject<T extends { objectId: string; addedAt: string }>(images: T[]): T[] {
  const seen = new Set<string>();
  return [...images]
    .sort((a, b) => b.addedAt.localeCompare(a.addedAt))
    .filter(i => !seen.has(i.objectId) && seen.add(i.objectId));
}
