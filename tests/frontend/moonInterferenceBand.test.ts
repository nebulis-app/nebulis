import { describe, it, expect } from 'vitest';
import { computeMoonInterferenceCurve, moonThresholdForIllumination } from '../../src/lib/moonProximity';

// A fixed day, so the Moon's position is the same on every run.
const START = new Date('2026-11-25T00:00:00Z');
const END = new Date('2026-11-26T00:00:00Z');
const LAT = 36;
const LON = -86;
const ILLUM = 100;
const SEVERITY = { ok: 0, caution: 1, warning: 2 } as const;

function curve(raHours: number, band?: 'broadband' | 'narrowband') {
  return computeMoonInterferenceCurve(raHours * 15, 0, LAT, LON, START, END, ILLUM, 15, band);
}

describe('moon interference strip and the filter band', () => {
  it('uses the broadband threshold when no band is given', () => {
    for (let ra = 0; ra < 24; ra += 3) {
      expect(curve(ra).map(s => s.verdict)).toEqual(curve(ra, 'broadband').map(s => s.verdict));
    }
  });

  it('never judges a narrowband target worse than a broadband one, and judges some spans milder', () => {
    let milder = 0;
    for (let ra = 0; ra < 24; ra += 1) {
      const broad = curve(ra, 'broadband');
      const narrow = curve(ra, 'narrowband');
      broad.forEach((b, i) => {
        expect(SEVERITY[narrow[i].verdict]).toBeLessThanOrEqual(SEVERITY[b.verdict]);
        if (SEVERITY[narrow[i].verdict] < SEVERITY[b.verdict]) {
          milder += 1;
          // The two thresholds really do differ at this separation.
          expect(b.separation).not.toBeNull();
          expect(b.separation as number).toBeLessThan(moonThresholdForIllumination(ILLUM, 'broadband'));
        }
      });
    }
    expect(milder).toBeGreaterThan(0);
  });
});
