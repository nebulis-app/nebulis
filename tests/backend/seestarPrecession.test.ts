import { describe, it, expect } from 'vitest';
import { precessFromJ2000, precessToJ2000 } from '../../server/lib/precession';

const hms = (h: number, m: number, s: number) => h + m / 60 + s / 3600;
const dms = (d: number, m: number, s: number) => d + m / 60 + s / 3600;
/** JD 2462088.69 (2028 Nov 13.19 TD) as a Date. */
const meeusDate = new Date((2462088.69 - 2440587.5) * 86_400_000);

describe('precession', () => {
  it('matches the worked example in Meeus ch. 21 (theta Persei, proper motion already applied)', () => {
    const out = precessFromJ2000({ ra: hms(2, 44, 12.975), dec: dms(49, 13, 39.9) }, meeusDate);
    expect(out.ra).toBeCloseTo(hms(2, 46, 11.331), 4); // within ~0.4 s of time
    expect(out.dec).toBeCloseTo(dms(49, 20, 54.54), 3); // within ~4 arcsec
  });

  it('is the identity at J2000', () => {
    const j2000 = new Date((2451545.0 - 2440587.5) * 86_400_000);
    const out = precessFromJ2000({ ra: 5.5, dec: -20 }, j2000);
    expect(out.ra).toBeCloseTo(5.5, 9);
    expect(out.dec).toBeCloseTo(-20, 9);
  });

  it('moves M42 by about a third of a degree in 2026', () => {
    const m42 = { ra: hms(5, 35, 17.3), dec: -dms(5, 23, 28) };
    const out = precessFromJ2000(m42, new Date('2026-10-28T00:00:00Z'));
    const dRaDeg = (out.ra - m42.ra) * 15 * Math.cos((m42.dec * Math.PI) / 180);
    const dDec = out.dec - m42.dec;
    const sepDeg = Math.hypot(dRaDeg, dDec);
    expect(sepDeg).toBeGreaterThan(0.3);
    expect(sepDeg).toBeLessThan(0.4);
  });

  it('round-trips, including near the poles and across 0h', () => {
    const date = new Date('2026-10-28T03:00:00Z');
    for (const c of [
      { ra: 0.01, dec: 10 }, { ra: 23.99, dec: -10 }, { ra: 12, dec: 89 }, { ra: 6, dec: -89.5 }, { ra: 21.631111, dec: -90 },
    ]) {
      const back = precessToJ2000(precessFromJ2000(c, date), date);
      const dRa = Math.min(Math.abs(back.ra - c.ra), 24 - Math.abs(back.ra - c.ra));
      expect(dRa * 15 * Math.cos((c.dec * Math.PI) / 180)).toBeLessThan(1e-6);
      expect(Math.abs(back.dec - c.dec)).toBeLessThan(1e-6);
    }
  });
});
