import { describe, expect, it } from 'vitest';
import { lstHours, parallacticAngleDeg } from '../../src/lib/altaz';

const at = new Date('2026-11-12T03:00:00Z');
const lon = -93.6;
const lat = 40;

/** RA (hours) that puts an object at this hour angle (degrees) right now. */
const raFor = (haDeg: number): number => (((lstHours(at, lon) - haDeg / 15) % 24) + 24) % 24;

describe('parallactic angle', () => {
  it('is zero on the meridian', () => {
    expect(parallacticAngleDeg(raFor(0), 20, lat, lon, at)).toBeCloseTo(0, 6);
  });

  it('is positive west of the meridian and negative east of it, mirrored', () => {
    const west = parallacticAngleDeg(raFor(60), 20, lat, lon, at);
    const east = parallacticAngleDeg(raFor(-60), 20, lat, lon, at);
    expect(west).toBeGreaterThan(0);
    expect(east).toBeCloseTo(-west, 6);
  });

  it('matches the textbook value for an equatorial object six hours west at 40 degrees north', () => {
    expect(parallacticAngleDeg(raFor(90), 0, lat, lon, at)).toBeCloseTo((Math.atan2(1, Math.tan(lat * Math.PI / 180)) * 180) / Math.PI, 6);
  });
});
