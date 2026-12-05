/**
 * The sky map's coordinate maths against almanac values, and against the server's own alt/az. The map draws
 * from the fast matrix path in src/lib/skyProjection.ts; the planner and the server use altAz(). All three must
 * name the same spot in the sky, or a target the planner calls "up" would be drawn below the horizon.
 */
import { describe, it, expect } from 'vitest';
import {
  equatorialVector,
  horizonMatrix,
  altAzFromMatrix,
  projectAltAz,
  projectAll,
  unprojectToAltAz,
  vectorBuffer,
  frameTiles,
  offsetOnSky,
  separationDeg,
  horizonAltitudeAt,
} from '../../src/lib/skyProjection';
import { altAz as clientAltAz, lstHours } from '../../src/lib/altaz';
import { altAz as serverAltAz } from '../../server/lib/astroCalc';

const hms = (h: number, m: number, s: number) => h + m / 60 + s / 3600;
const dms = (sign: 1 | -1, d: number, m: number, s: number) => sign * (d + m / 60 + s / 3600);
/** Smallest difference between two azimuths, so 359.9 and 0.1 are 0.2 apart. */
const azDiff = (a: number, b: number) => Math.abs((((a - b) % 360) + 540) % 360 - 180);

describe('sidereal time (Meeus, Astronomical Algorithms, examples 12.a and 12.b)', () => {
  it('gives the mean sidereal time at Greenwich at 0h UT on 1987 April 10', () => {
    // 13h 10m 46.3668s
    expect(lstHours(new Date('1987-04-10T00:00:00Z'), 0)).toBeCloseTo(hms(13, 10, 46.3668), 4);
  });

  it('gives the mean sidereal time at Greenwich at 19:21 UT the same day', () => {
    // 8h 34m 57.0896s
    expect(lstHours(new Date('1987-04-10T19:21:00Z'), 0)).toBeCloseTo(hms(8, 34, 57.0896), 4);
  });

  it('adds the longitude, east positive, and wraps into 0-24h', () => {
    const date = new Date('1987-04-10T19:21:00Z');
    expect(lstHours(date, 150)).toBeCloseTo((hms(8, 34, 57.0896) + 10) % 24, 4);
    expect(lstHours(date, -150)).toBeCloseTo(hms(8, 34, 57.0896) - 10 + 24, 4);
  });
});

describe('RA/Dec to alt/az', () => {
  // Meeus example 13.b: Venus from the US Naval Observatory, 1987 April 10 at 19:21 UT. The book works from the
  // apparent sidereal time; the mean time used here is 0.24 s off it, about 0.001 degrees of sky.
  const date = new Date('1987-04-10T19:21:00Z');
  const lat = dms(1, 38, 55, 17);
  const lon = -dms(1, 77, 3, 56);
  const ra = hms(23, 9, 16.641);
  const dec = dms(-1, 6, 43, 11.61);
  // The book's azimuth counts from the south; this code counts from the north.
  const expected = { alt: 15.1249, az: 68.0337 + 180 };

  it('puts Venus where the almanac does, on both the client and the server', () => {
    for (const fn of [clientAltAz, serverAltAz]) {
      const got = fn(ra, dec, lat, lon, date);
      expect(got.alt).toBeCloseTo(expected.alt, 2);
      expect(azDiff(got.az, expected.az)).toBeLessThan(0.01);
    }
  });

  it('gets the same answer from the map\'s matrix path', () => {
    const got = altAzFromMatrix(horizonMatrix(date, lat, lon), equatorialVector(ra, dec));
    expect(got.alt).toBeCloseTo(expected.alt, 2);
    expect(azDiff(got.az, expected.az)).toBeLessThan(0.01);
  });

  it('keeps Polaris at about the latitude, all night long', () => {
    // Polaris, J2000: 2h 31m 49s, +89° 15' 51". It circles the pole at under a degree.
    const polRa = hms(2, 31, 49.09);
    const polDec = dms(1, 89, 15, 50.8);
    for (let h = 0; h < 24; h += 3) {
      const at = new Date(Date.UTC(2026, 0, 15, h));
      expect(Math.abs(clientAltAz(polRa, polDec, 48.85, 2.35, at).alt - 48.85)).toBeLessThan(0.8);
    }
  });

  it('puts an object at the zenith when its declination is the latitude and it is on the meridian', () => {
    const at = new Date('2026-11-29T22:00:00Z');
    const lat = 43.6, lon = 1.44;
    const m = horizonMatrix(at, lat, lon);
    const v = equatorialVector(lstHours(at, lon), lat);
    const got = altAzFromMatrix(m, v);
    expect(got.alt).toBeCloseTo(90, 6);
    expect(Number.isFinite(got.az)).toBe(true);
    const p = projectAltAz(got.alt, got.az);
    expect(Math.hypot(p.x, p.y)).toBeLessThan(1e-6);
    // The server's formula has its own zenith guard (cos alt near 0); it must not produce NaN either.
    const server = serverAltAz(lstHours(at, lon), lat, lat, lon, at);
    expect(server.alt).toBeCloseTo(90, 6);
    expect(Number.isNaN(server.az)).toBe(false);
  });

  it('reads the altitude as the declination at the north pole, and its opposite at the south pole', () => {
    const at = new Date('2026-06-01T03:00:00Z');
    for (const dec of [-30, 0, 45, 80]) {
      expect(altAzFromMatrix(horizonMatrix(at, 90, 0), equatorialVector(7, dec)).alt).toBeCloseTo(dec, 6);
      expect(altAzFromMatrix(horizonMatrix(at, -90, 0), equatorialVector(7, dec)).alt).toBeCloseTo(-dec, 6);
      expect(clientAltAz(7, dec, 90, 0, at).alt).toBeCloseTo(dec, 6);
    }
  });

  it('wraps azimuth across north without a jump on the dome', () => {
    // Two directions a fifth of a degree apart, either side of north.
    const a = projectAltAz(30, 359.9);
    const b = projectAltAz(30, 0.1);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.005);
    expect(unprojectToAltAz(a).az).toBeCloseTo(359.9, 6);
    expect(unprojectToAltAz(b).az).toBeCloseTo(0.1, 6);
  });

  it('agrees with altAz() across the sky, sites and hours, through the batch projection too', () => {
    const points: { ra: number; dec: number }[] = [];
    for (let ra = 0; ra < 24; ra += 1.7) for (let dec = -85; dec <= 85; dec += 17) points.push({ ra, dec });
    const vectors = vectorBuffer(points);
    const out = new Float32Array(points.length * 3);
    for (const [lat, lon] of [[51.48, 0], [-33.87, 151.21], [64.1, -21.9], [0, -78.5]]) {
      for (const iso of ['2026-01-01T00:00:00Z', '2026-07-15T13:37:00Z', '2030-03-20T22:10:00Z']) {
        const at = new Date(iso);
        const m = horizonMatrix(at, lat, lon);
        projectAll(m, vectors, out);
        points.forEach((p, i) => {
          const ref = serverAltAz(p.ra, p.dec, lat, lon, at);
          const fast = altAzFromMatrix(m, equatorialVector(p.ra, p.dec));
          expect(fast.alt).toBeCloseTo(ref.alt, 6);
          if (ref.alt < 89.9) expect(azDiff(fast.az, ref.az)).toBeLessThan(1e-6);
          // The batch writes sin(alt) and the projected point; both must match the single-object path.
          expect(out[i * 3 + 2]).toBeCloseTo(Math.sin(ref.alt * Math.PI / 180), 5);
          const single = projectAltAz(ref.alt, ref.az);
          if (ref.alt > -60) {
            expect(out[i * 3]).toBeCloseTo(single.x, 4);
            expect(out[i * 3 + 1]).toBeCloseTo(single.y, 4);
          }
        });
      }
    }
  });
});

describe('the zenith-centered stereographic projection', () => {
  it('maps the zenith to the center and the horizon to the unit circle, north up and east left', () => {
    const zenith = projectAltAz(90, 123);
    expect(Math.hypot(zenith.x, zenith.y)).toBeLessThan(1e-12);
    const n = projectAltAz(0, 0), e = projectAltAz(0, 90), s = projectAltAz(0, 180), w = projectAltAz(0, 270);
    expect(n.x).toBeCloseTo(0, 12); expect(n.y).toBeCloseTo(-1, 12);
    expect(e.x).toBeCloseTo(-1, 12); expect(e.y).toBeCloseTo(0, 12);
    expect(s.x).toBeCloseTo(0, 12); expect(s.y).toBeCloseTo(1, 12);
    expect(w.x).toBeCloseTo(1, 12); expect(w.y).toBeCloseTo(0, 12);
  });

  it('puts an altitude at a radius of tan(zenith distance / 2)', () => {
    for (const alt of [0, 15, 30, 45, 60, 75]) {
      const p = projectAltAz(alt, 200);
      expect(Math.hypot(p.x, p.y)).toBeCloseTo(Math.tan(((90 - alt) * Math.PI) / 360), 12);
    }
  });

  it('round-trips alt/az through the dome', () => {
    for (let alt = -40; alt < 90; alt += 7.3) {
      for (let az = 0; az < 360; az += 13.1) {
        const back = unprojectToAltAz(projectAltAz(alt, az));
        expect(back.alt).toBeCloseTo(alt, 9);
        expect(azDiff(back.az, az)).toBeLessThan(1e-9);
      }
    }
  });
});

describe('camera frames on the sky', () => {
  it('offsets east and north on the tangent plane', () => {
    const east = offsetOnSky(6, 0, 1, 0);
    expect(east.ra).toBeCloseTo(6 + 1 / 15, 4);
    expect(east.dec).toBeCloseTo(0, 6);
    const north = offsetOnSky(6, 20, 0, 1);
    expect(north.ra).toBeCloseTo(6, 9);
    expect(north.dec).toBeCloseTo(21, 3);
    // Across RA 0h, the result stays inside 0-24h.
    expect(offsetOnSky(0.01, 0, -1, 0).ra).toBeCloseTo(24 + 0.01 - 1 / 15, 4);
  });

  it('draws a frame of the field\'s size, turned by the rotation', () => {
    const center = { ra: 5.59, dec: -5.39 };
    const sep = (a: { ra: number; dec: number }, b: { ra: number; dec: number }) => {
      const va = equatorialVector(a.ra, a.dec), vb = equatorialVector(b.ra, b.dec);
      return Math.acos(Math.min(1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2])) * 180 / Math.PI;
    };
    const [flat] = frameTiles(center, { widthDeg: 1.28, heightDeg: 0.73 }, 0);
    expect(sep(flat.corners[0], flat.corners[1])).toBeCloseTo(1.28, 2);
    expect(sep(flat.corners[1], flat.corners[2])).toBeCloseTo(0.73, 2);
    // At rotation 0 the top edge runs east-west: both top corners share a declination north of the center.
    expect(flat.corners[0].dec).toBeCloseTo(flat.corners[1].dec, 3);
    expect(flat.corners[0].dec).toBeGreaterThan(center.dec);
    // Turned a quarter, the long side runs north-south.
    const [turned] = frameTiles(center, { widthDeg: 1.28, heightDeg: 0.73 }, 90);
    expect(Math.abs(turned.corners[0].dec - turned.corners[1].dec)).toBeCloseTo(1.28, 2);
  });

  it('lays a mosaic out as a grid stepped by the field less the overlap', () => {
    const tiles = frameTiles({ ra: 20.98, dec: 44.5 }, { widthDeg: 2, heightDeg: 1 }, 0, { cols: 3, rows: 2, overlap: 0.1 });
    expect(tiles).toHaveLength(6);
    // The top-left corner of the first tile and the top-right corner of the last tile on that row span the
    // coverage: 2 + 2 × 1.8 = 5.6 degrees across.
    const a = equatorialVector(tiles[0].corners[0].ra, tiles[0].corners[0].dec);
    const b = equatorialVector(tiles[2].corners[1].ra, tiles[2].corners[1].dec);
    const across = Math.acos(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) * 180 / Math.PI;
    expect(across).toBeCloseTo(5.6, 1);
  });
});

describe('helpers', () => {
  it('measures angular separation, across north too', () => {
    expect(separationDeg({ alt: 10, az: 359 }, { alt: 10, az: 1 })).toBeCloseTo(2 * Math.cos(10 * Math.PI / 180), 2);
    expect(separationDeg({ alt: 90, az: 0 }, { alt: 0, az: 77 })).toBeCloseTo(90, 9);
  });

  it('reads a horizon profile by 10-degree bucket, wrapping the azimuth', () => {
    const profile = Array.from({ length: 36 }, (_, i) => i);
    expect(horizonAltitudeAt(profile, 0)).toBe(0);
    expect(horizonAltitudeAt(profile, 359.9)).toBe(35);
    expect(horizonAltitudeAt(profile, -5)).toBe(35);
    expect(horizonAltitudeAt(profile, 125)).toBe(12);
    expect(horizonAltitudeAt([], 125)).toBe(0);
  });
});
