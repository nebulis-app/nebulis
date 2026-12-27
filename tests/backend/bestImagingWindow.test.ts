import { describe, it, expect } from 'vitest';
import { computeBestImagingWindow, isUpTonight } from '../../server/lib/bestImagingWindow';

// Fixed anchor so the 12-month sample set is deterministic.
const NOW = new Date('2026-01-15T12:00:00Z');

describe('computeBestImagingWindow', () => {
  it('returns 12 month samples in calendar order from the current month', () => {
    const w = computeBestImagingWindow(9.93, 69.07, 45, -122, 20, NOW);
    expect(w.months).toHaveLength(12);
    expect(w.months[0].label).toBe('Jan');
    expect(w.months[11].label).toBe('Dec');
  });

  it('marks a high-declination northern object visible from mid-northern latitudes', () => {
    // M81 (RA 9.93h, Dec +69) from 45N is well placed for most of the year.
    const w = computeBestImagingWindow(9.93, 69.07, 45, -122, 20, NOW);
    expect(w.everVisible).toBe(true);
    expect(w.months.filter(m => m.aboveMinAlt).length).toBeGreaterThan(6);
    expect(w.windowStart).not.toBeNull();
  });

  it('marks a far-southern object never visible from the far north', () => {
    // Dec -75 never clears the horizon at lat +45.
    const w = computeBestImagingWindow(6, -75, 45, -122, 20, NOW);
    expect(w.everVisible).toBe(false);
    expect(w.windowStart).toBeNull();
    expect(w.windowEnd).toBeNull();
    expect(w.months.every(m => !m.aboveMinAlt)).toBe(true);
  });

  it('reports a contiguous visibility window that wraps the year boundary', () => {
    // Orion (RA ~5.5h) from the northern hemisphere is a winter target, so the
    // >= minAlt run straddles Dec -> Jan rather than splitting into two.
    const w = computeBestImagingWindow(5.5, -5, 40, -100, 20, NOW);
    expect(w.everVisible).toBe(true);
    // NOW is mid-January, so months[0] is Jan and months[11] is Dec.
    const flags = w.months.map(m => m.aboveMinAlt);
    expect(flags[0]).toBe(true);
    expect(flags[11]).toBe(true);
    // One circular run: exactly one not-visible -> visible edge.
    const risingEdges = flags.filter((f, i) => f && !flags[(i + 11) % 12]).length;
    expect(risingEdges).toBe(1);
    // The reported window spans the wrap. September and March clear the floor, but only for a short part of the night.
    expect(w.months.find(m => m.label === 'Sep')).toMatchObject({ aboveMinAlt: true, best: false });
    expect(w.windowStart).toBe('Oct');
    expect(w.windowEnd).toBe('Feb');
  });
});

describe('best months', () => {
  it('leaves out months that only scrape past the floor', () => {
    // The Heart Nebula from Arizona clears 20 degrees in the dark nearly all year, but in spring only for a short while.
    const w = computeBestImagingWindow(2.55, 61.45, 35.2, -111.6, 20, NOW);
    const best = w.months.filter(m => m.best);
    const above = w.months.filter(m => m.aboveMinAlt);
    expect(best.length).toBeLessThan(above.length);
    const most = Math.max(...w.months.map(m => m.usableHours));
    for (const m of w.months) expect(m.best).toBe(m.usableHours >= most / 2);
    expect(best.map(m => m.label)).toContain('Nov');
    expect(best.map(m => m.label)).not.toContain('Apr');
  });

  it('has none for an object that is never up', () => {
    expect(computeBestImagingWindow(6, -75, 45, -122, 20, NOW).months.some(m => m.best)).toBe(false);
  });
});

describe('isUpTonight', () => {
  it('is true for an object that transits high overhead tonight', () => {
    expect(isUpTonight(9.93, 69.07, 45, -122, 0, NOW)).toBe(true);
  });

  it('is false for an object permanently below the horizon', () => {
    expect(isUpTonight(6, -75, 45, -122, 0, NOW)).toBe(false);
  });
});
