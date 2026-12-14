import { localDateKey } from './nightWindow';

export type SeasonPreset = 'thisYear' | 'lastYear' | 'last12' | 'custom';

/** The range a preset stands for, as observing nights (the evening's date). */
export function presetRange(preset: Exclude<SeasonPreset, 'custom'>, today: Date): { from: string; to: string } {
  const y = today.getFullYear();
  if (preset === 'thisYear') return { from: `${y}-01-01`, to: `${y}-12-31` };
  if (preset === 'lastYear') return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
  const start = new Date(today);
  start.setFullYear(y - 1);
  start.setDate(start.getDate() + 1);
  return { from: localDateKey(start), to: localDateKey(today) };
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
