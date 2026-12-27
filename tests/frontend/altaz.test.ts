import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { altAz as clientAltAz, peakAltitude } from '../../src/lib/altaz';
import { altAz as serverAltAz } from '../../server/lib/astroCalc';

/**
 * Cross-implementation property test.
 *
 * The header comment in src/lib/altaz.ts states the client port "must match
 * exactly" the server formula in server/lib/astroCalc.ts. If anyone tweaks
 * one without the other, observers see the chart diverge from the planner's
 * stored altitudes.
 *
 * This test pins both functions to the same numeric output for any RA/Dec
 * and any observer location at a fixed reference instant.
 */

// Fixed reference time so we exercise the formulas, not the Date constructor.
// Using a real moment in time keeps GMST values realistic.
const REFERENCE_DATE = new Date('2025-06-21T03:14:15Z');

describe('altAz client port matches server implementation', () => {
  it('returns the same alt and az for any valid input within 1e-5 degrees', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 24, noNaN: true }),       // RA hours
        fc.double({ min: -90, max: 90, noNaN: true }),     // Dec deg
        fc.double({ min: -90, max: 90, noNaN: true }),     // observer lat
        fc.double({ min: -180, max: 180, noNaN: true }),   // observer lon
        (ra, dec, lat, lon) => {
          const c = clientAltAz(ra, dec, lat, lon, REFERENCE_DATE);
          const s = serverAltAz(ra, dec, lat, lon, REFERENCE_DATE);

          expect(Math.abs(c.alt - s.alt)).toBeLessThan(1e-5);
          expect(Math.abs(c.az - s.az)).toBeLessThan(1e-5);
        }
      ),
      { numRuns: 500 }
    );
  });

  it('agrees on a hand-picked set of canonical observer/target pairs', () => {
    const cases = [
      { ra: 0, dec: 0, lat: 0, lon: 0 },
      { ra: 6, dec: 45, lat: 40.7128, lon: -74.006 },
      { ra: 12, dec: -30, lat: -33.8688, lon: 151.2093 },
      { ra: 18, dec: 60, lat: 51.5074, lon: -0.1278 },
      { ra: 23.99, dec: -89.9, lat: -89, lon: 179 },
      { ra: 2.53, dec: 89.26, lat: 40.7128, lon: -74.006 }, // Polaris from NYC
    ];

    for (const { ra, dec, lat, lon } of cases) {
      const c = clientAltAz(ra, dec, lat, lon, REFERENCE_DATE);
      const s = serverAltAz(ra, dec, lat, lon, REFERENCE_DATE);
      expect(c.alt).toBeCloseTo(s.alt, 5);
      expect(c.az).toBeCloseTo(s.az, 5);
    }
  });
});

describe('peakAltitude', () => {
  // IC 410 from Prairie View, Oklahoma: it passes within three degrees of the zenith, where the path is flat for minutes, so the
  // highest minute depends on where a sampling grid starts. It transits at about 07:09 UTC on this date.
  const ra = 5.378, dec = 33.37, lat = 36.1, lon = -97.9;

  it('names the same minute whatever window it is given, as long as the window holds the peak', () => {
    const windows: [string, string][] = [
      ['2026-11-22T00:30:17Z', '2026-11-22T12:40:43Z'],
      ['2026-11-22T03:00:00Z', '2026-11-22T11:59:31Z'],
      ['2026-11-22T06:00:29Z', '2026-11-22T08:30:51Z'],
      ['2026-11-22T01:07:44Z', '2026-11-22T13:07:44Z'],
    ];
    const times = windows.map(([a, b]) => peakAltitude(ra, dec, lat, lon, new Date(a), new Date(b))?.time.getTime());
    expect(new Set(times).size).toBe(1);
  });

  it('lands on a whole minute and is higher than the minutes either side', () => {
    const peak = peakAltitude(ra, dec, lat, lon, new Date('2026-11-22T00:00:17Z'), new Date('2026-11-22T12:00:43Z'));
    expect(peak).not.toBeNull();
    const t = peak!.time.getTime();
    expect(t % 60_000).toBe(0);
    expect(peak!.alt).toBeGreaterThan(85);
    expect(peak!.alt).toBeGreaterThanOrEqual(clientAltAz(ra, dec, lat, lon, new Date(t - 60_000)).alt);
    expect(peak!.alt).toBeGreaterThanOrEqual(clientAltAz(ra, dec, lat, lon, new Date(t + 60_000)).alt);
  });

  it('has no peak for a window with no minute in it', () => {
    expect(peakAltitude(ra, dec, lat, lon, new Date('2026-11-22T07:00:10Z'), new Date('2026-11-22T07:00:50Z'))).toBeNull();
  });
});
