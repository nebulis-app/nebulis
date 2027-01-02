import { describe, expect, it } from 'vitest';
import type { GoodNight } from '../../src/lib/api/explore';
import type { ClimateWeek } from '../../src/lib/api/planner';
import type { ProjectSummary } from '../../src/lib/api/projects';
import { weekOf } from '../../src/lib/climate';
import type { NightRow } from '../../src/lib/nightRows';
import { moonOverNight, nextObjectNight } from '../../src/lib/objectNights';
import { projectCardRows } from '../../src/lib/projectCardRows';

const row = (date: string, score: number, from = '01:00', to = '06:00', contradicts = false) => ({
  date, contradicts, chance: null, moonIllumination: null, outlook: null,
  rating: { date, score, clearStart: `${date}T${from}:00Z`, clearEnd: `${date}T${to}:00Z` },
}) as unknown as NightRow;
const up = (date: string, over: Partial<GoodNight> = {}) => ({
  date, visibleHours: 4, moonVerdict: 'ok', visibleStart: `${date}T00:00:00Z`, visibleEnd: `${date}T04:00:00Z`, ...over,
}) as GoodNight;
const next = (rows: NightRow[], nights: GoodNight[]) => nextObjectNight(rows, nights, '2026-12-30')?.row.date;

describe('next good night of an object', () => {
  it('is the first good night after tonight that has it up', () => {
    const rows = [row('2026-12-30', 90), row('2026-12-31', 40), row('2027-01-01', 80), row('2027-01-02', 80)];
    expect(next(rows, rows.map(r => up(r.date)))).toBe('2027-01-01');
    expect(next(rows, [up('2027-01-02')])).toBe('2027-01-02');
    expect(next(rows, [up('2026-12-30'), up('2026-12-31')])).toBeUndefined();
  });

  it('passes over a night whose clear hours come after it has set', () => {
    const late = row('2027-01-01', 80, '03:30', '09:00');
    expect(next([late], [up('2027-01-01')])).toBeUndefined();
    expect(next([row('2027-01-01', 80, '03:00', '09:00')], [up('2027-01-01')])).toBe('2027-01-01');
  });

  it('passes over a Moon too close, and a night whose forecasts contradict each other', () => {
    expect(next([row('2027-01-01', 80)], [up('2027-01-01', { moonVerdict: 'warning' })])).toBeUndefined();
    expect(next([row('2027-01-01', 80, '01:00', '06:00', true)], [up('2027-01-01')])).toBeUndefined();
  });
});

it('says what the Moon does overnight', () => {
  // Full Moon on 24 December 2026 (up all night), new Moon on 7 January 2027 (down all night), at 45 north.
  const over = (from: string, to: string) => moonOverNight(new Date(from), new Date(to), 45, -93);
  expect(over('2026-12-24T00:30:00Z', '2026-12-24T11:30:00Z').kind).toBe('up');
  expect(over('2027-01-08T01:00:00Z', '2027-01-08T11:00:00Z').kind).toBe('down');
  expect(over('2027-01-01T00:30:00Z', '2027-01-01T12:00:00Z').kind).toBe('rises');
  expect(over('2026-12-17T00:30:00Z', '2026-12-17T12:00:00Z').kind).toBe('sets');
});

describe('project rows', () => {
  const project = (id: string, status: ProjectSummary['status']) => ({ id, status }) as ProjectSummary;
  const list = [project('done', 'finished'), project('plan', 'planning'), project('ready', 'ready'), project('review', 'collecting')];
  const ids = (canAct: boolean) => projectCardRows(list, p => (p.id === 'review' || p.id === 'done' ? 5 : 0), canAct).map(r => r.project.id);

  it('puts what needs you first and finished ones last', () => {
    expect(ids(true)).toEqual(['ready', 'review', 'plan', 'done']);
  });
  it('does not offer stacking before the frames were looked at', () => {
    const [row] = projectCardRows([project('ready', 'ready')], () => null, true);
    expect(row).toMatchObject({ checking: true, actionable: false });
  });
  it('asks nothing of a viewer', () => {
    expect(ids(false)).toEqual(['plan', 'ready', 'review', 'done']);
    expect(projectCardRows(list, () => 5, false).some(r => r.actionable || r.toReview > 0)).toBe(false);
  });
});

it('finds the week a day falls in, the last days of the year included', () => {
  const weeks = [{ start: '01-01' }, { start: '01-08' }, { start: '12-24' }] as ClimateWeek[];
  expect([new Date(2027, 0, 1), new Date(2027, 0, 9), new Date(2026, 11, 31)].map(d => weekOf(weeks, d))).toEqual([0, 1, 2]);
});
