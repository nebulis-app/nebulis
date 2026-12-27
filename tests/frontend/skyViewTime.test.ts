import { describe, it, expect } from 'vitest';
import { skyViewMoment } from '../../src/lib/skyViewTime';
import { twilightMarksFor } from '../../src/lib/plannerNight';

/** Prairie View, Oklahoma: the site the control page's sky view is opened for in these tests. */
const LAT = 36.1;
const LON = -97.9;

describe('the moment the sky view opens at', () => {
  it('opens at now in the small hours, when the night that began yesterday is still running', () => {
    // 03:17 CST. The Cone Nebula is high overhead; anchoring to the date (rather than the night) picked tonight's dusk,
    // sixteen hours ahead, and drew the telescope below the horizon.
    const at = new Date('2026-11-06T09:17:00Z');
    expect(skyViewMoment(at, LAT, LON).getTime()).toBe(at.getTime());
  });

  it('opens at now at the edge of dawn, while the sun is still down and the telescope is imaging', () => {
    // 05:11 CST: astronomical dark has just ended, but it is not daylight and the scope is still on M42.
    const at = new Date('2026-11-06T11:11:00Z');
    expect(skyViewMoment(at, LAT, LON).getTime()).toBe(at.getTime());
  });

  it('opens at now once it is dark in the evening', () => {
    const at = new Date('2026-11-07T01:00:00Z'); // 19:00 CST
    expect(skyViewMoment(at, LAT, LON).getTime()).toBe(at.getTime());
  });

  it('opens at tonight during the day, so the sky is not blue', () => {
    const at = new Date('2026-11-06T19:00:00Z'); // 13:00 CST
    const marks = twilightMarksFor(at, LAT, LON);
    expect(marks.astroEnd).not.toBeNull();
    const expected = new Date(marks.astroEnd!.getTime() + 2 * 60 * 60 * 1000);
    expect(skyViewMoment(at, LAT, LON).getTime()).toBe(expected.getTime());
  });
});
