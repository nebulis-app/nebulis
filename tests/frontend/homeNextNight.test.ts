import { describe, expect, it } from 'vitest';
import { nextClearNight } from '../../src/components/home/homeWidgets';
import type { OutlookNight } from '../../src/lib/api/planner';

const ratings = [{ date: '2027-01-01', score: 70, clearHours: 6 }, { date: '2027-01-02', score: 60, clearHours: 6 }];
const odds = (date: string, clearProbability: number) => ({ date, clearProbability, darkHours: 8 }) as OutlookNight;

describe('the next clear night on Home', () => {
  it('skips a night the outlook contradicts, as Forecast does', () => {
    expect(nextClearNight(20, '2026-12-31', ratings, [odds('2027-01-01', 0.2)])).toEqual({ kind: 'later', night: ratings[1] });
  });
  it('offers a contradicted night neither as clear nor as the best of a poor lot', () => {
    expect(nextClearNight(20, '2026-12-31', ratings, [odds('2027-01-01', 0.2), odds('2027-01-02', 0.2)]))
      .toEqual({ kind: 'none', best: null, count: 2 });
  });
  it('is unchanged without an outlook', () => {
    expect(nextClearNight(20, '2026-12-31', ratings)).toEqual({ kind: 'later', night: ratings[0] });
  });
});
