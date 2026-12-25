/** Where things stand along a chart of nights (components/print/NightsChart.tsx): days, month or year marks, Moon phases. */
import SunCalc from 'suncalc';

const DAY = 86_400_000;

/** A night's place on a line of days, read from its key as written, so no time zone can move it. */
export function dayNumber(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY);
}

export interface AxisMark { day: number; year: number; month: number }
export interface NightsAxis {
  from: number;
  to: number;
  /** A mark at the start of each month, or of each year when the nights span more than two. */
  marks: AxisMark[];
  by: 'month' | 'year';
}

/** The stretch of days that holds every night, with a little room at both ends and at least a month long. */
export function nightsAxis(dates: string[]): NightsAxis | null {
  if (dates.length === 0) return null;
  const days = dates.map(dayNumber);
  let from = Math.min(...days), to = Math.max(...days);
  const spare = Math.max(2, Math.ceil((30 - (to - from)) / 2));
  from -= spare;
  to += spare;
  const span = to - from;
  const by = span > 730 ? 'year' : 'month';
  const every = by === 'year' ? 12 : span > 400 ? 3 : span > 200 ? 2 : 1;
  const start = new Date(from * DAY);
  const marks: AxisMark[] = [];
  for (let i = by === 'year' ? -start.getUTCMonth() : 0; ; i++) {
    const at = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1));
    const day = Math.round(at.getTime() / DAY);
    if (day > to) break;
    if (day >= from && at.getUTCMonth() % every === 0) marks.push({ day, year: at.getUTCFullYear(), month: at.getUTCMonth() });
  }
  return { from, to, marks, by };
}

/** The new and full Moons in the stretch; none when there would be too many to tell apart. */
export function moonPhases({ from, to }: Pick<NightsAxis, 'from' | 'to'>): { day: number; full: boolean }[] {
  if (to - from > 220) return [];
  const out: { day: number; full: boolean }[] = [];
  const phase = (day: number) => SunCalc.getMoonIllumination(new Date(day * DAY)).phase;
  for (let day = from; day < to; day++) {
    const a = phase(day), b = phase(day + 1);
    if (a < 0.5 && b >= 0.5) out.push({ day: day + 0.5, full: true });
    if (b < a) out.push({ day: day + 0.5, full: false });
  }
  return out;
}
