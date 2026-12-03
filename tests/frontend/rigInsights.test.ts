import { describe, it, expect } from 'vitest';
import { rigInsights } from '../../src/lib/rigInsights';
import type { MaintenanceEntry, TrendNight } from '../../src/lib/api/rigTrends';

/** A night through the native train, day `d` of November 2026. */
function night(d: number, o: { fwhm?: number; elong?: number; soft?: number; spots?: number; humidity?: number; rms?: number; losses?: number; config?: string } = {}): TrendNight {
  return {
    night: `2026-11-${String(d).padStart(2, '0')}`,
    configId: o.config ?? 'native',
    focalMm: 553,
    frames: {
      count: 100, fwhmArcsec: o.fwhm ?? 4, elongation: o.elong ?? 1.1, stars: 300, score: 0.9, bad: 0,
      flags: { soft: o.soft ?? 0, spots: o.spots ?? 0, clouds: 0, trails: 0 },
    },
    weather: o.humidity === undefined ? null : { humidity: o.humidity, temperature: 5, dewPoint: 2 },
    guiding: o.rms === undefined ? null : { rmsArcsec: o.rms, frames: 1000, dropped: 0, losses: o.losses ?? 0 },
  };
}
const noFocus = { focus: { points: [], fits: [] } };
const name = (c: string | null) => (c === 'reduced' ? 'Reduced' : 'Native');
const keys = (nights: TrendNight[], maintenance: MaintenanceEntry[] = [], focus = noFocus) => rigInsights(nights, focus, maintenance, name).map(i => i.key);
const days = (n: number, from = 1) => Array.from({ length: n }, (_, i) => from + i);

describe('the rig diagnosis', () => {
  it('says nothing before there are enough nights, and that all is steady once there are', () => {
    expect(keys(days(5).map(d => night(d)))).toEqual([]);
    expect(keys(days(10).map(d => night(d)))).toEqual(['steady']);
  });

  it('sees stars growing over the recent nights, with the figures', () => {
    const nights = days(10).map(d => night(d, { fwhm: d > 5 ? 5 : 4 }));
    const [first] = rigInsights(nights, noFocus, [], name);
    expect(first).toEqual({ key: 'starsGrowing', level: 'warn', vars: { percent: 25, recent: 5, earlier: 4, train: '' } });
  });

  it('judges each optical train on its own, and names it when there are several', () => {
    const nights = [...days(10).map(d => night(d)), ...days(10, 11).map(d => night(d, { config: 'reduced', fwhm: d > 15 ? 6 : 4 }))];
    expect(rigInsights(nights, noFocus, [], name)[0]).toMatchObject({ key: 'starsGrowing', vars: { train: 'Reduced' } });
  });

  it('flags stretched stars, dew on humid nights, and spots that humidity does not explain', () => {
    expect(keys(days(10).map(d => night(d, { elong: 1.35 })))).toContain('elongated');
    const dew = days(10).map(d => night(d, { humidity: d % 2 ? 92 : 60, soft: d % 2 ? 30 : 2 }));
    expect(keys(dew)).toContain('dew');
    expect(keys(dew)).not.toContain('spots');
    expect(keys(days(10).map(d => night(d, { humidity: 60, spots: 20 })))).toContain('spots');
  });

  it('sees guiding getting worse and frequent star losses', () => {
    const k = keys(days(10).map(d => night(d, { rms: d > 5 ? 1.5 : 0.9, losses: d > 7 ? 4 : 0 })));
    expect(k).toEqual(expect.arrayContaining(['guidingWorse', 'starLosses']));
  });

  it('tells what a maintenance entry did to the stars', () => {
    const cleaning: MaintenanceEntry = { id: 'm', telescopeId: 't', date: '2026-11-06', kind: 'cleaning', note: '', night: null, createdAt: '' };
    const nights = days(10).map(d => night(d, { fwhm: d >= 6 ? 3.5 : 4.2 }));
    expect(rigInsights(nights, noFocus, [cleaning], name).find(i => i.key === 'maintenanceBetter'))
      .toMatchObject({ level: 'good', vars: { kind: 'cleaning', date: '2026-11-06', before: 4.2, after: 3.5, percent: 17 } });
  });

  it('turns a clear focus fit into a compensation value, and a loose one into a filter-offset hint', () => {
    const fit = (r2: number) => ({ focus: { points: [], fits: [{ configId: 'native', slope: -11.6, intercept: 5300, r2, points: 12 }] } });
    expect(rigInsights([], fit(0.8), [], name)).toEqual([{ key: 'focusTemp', level: 'info', vars: { slope: 12, r2: 0.8, points: 12, train: '' } }]);
    expect(keys([], [], fit(0.1))).toEqual(['focusNoTrend']);
  });
});
