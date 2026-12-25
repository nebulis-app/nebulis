import { describe, it, expect, afterEach } from 'vitest';
import SunCalc from 'suncalc';
import { moonTimesForNight } from '../../server/lib/moonTimes';
import { moonUpSpans } from '../../src/lib/forecastScore';

// SunCalc.getMoonTimes() without inUTC searches from the host's local midnight, so a UTC Docker install and a Mac in
// Chicago disagreed about the same night's moonset by a whole day.
const ORIGINAL_TZ = process.env.TZ;
afterEach(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

// Chicago, sunset on 2026-10-30 is about 17:55 CDT.
const CHICAGO = { lat: 41.88, lon: -87.63 };
const SUNSET = new Date('2026-10-30T22:55:00Z');
const SUNRISE = new Date('2026-10-31T12:20:00Z');

describe('moonTimesForNight', () => {
  it('gives the same answer whatever the host time zone is', () => {
    const results = ['UTC', 'America/Chicago', 'Pacific/Auckland', 'Asia/Kolkata'].map(tz => {
      process.env.TZ = tz;
      const { rise, set } = moonTimesForNight(SUNSET, SUNRISE, CHICAGO.lat, CHICAGO.lon);
      return [rise?.toISOString(), set?.toISOString()];
    });
    for (const r of results) expect(r).toEqual(results[0]);
  });

  it('returns the coming rise and set when the Moon is down at sunset', () => {
    const { rise, set } = moonTimesForNight(SUNSET, SUNRISE, CHICAGO.lat, CHICAGO.lon);
    expect(rise).not.toBeNull();
    expect(set).not.toBeNull();
    expect(rise!.getTime()).toBeGreaterThanOrEqual(SUNSET.getTime());
    expect(set!.getTime()).toBeGreaterThanOrEqual(SUNSET.getTime());
  });

  it('finds the evening moonrise and the following afternoon moonset for 30 Oct 2026', () => {
    const { rise, set } = moonTimesForNight(SUNSET, SUNRISE, CHICAGO.lat, CHICAGO.lon);
    // Rise ~21:22 CDT that evening, set ~12:39 CDT the next day (the old code reported the set a day earlier).
    expect(rise!.toISOString().slice(0, 13)).toBe('2026-10-31T02');
    expect(set!.getTime()).toBeGreaterThan(rise!.getTime());
  });

  // Moon times from astronomy-engine, a second library, to the minute.
  const near = (d: Date | null, iso: string) => expect(Math.abs(d!.getTime() - Date.parse(iso))).toBeLessThan(5 * 60_000);

  it("gives today's moonrise, not tomorrow's, when the Moon is already up at sunset", () => {
    // Flagstaff, 22 Dec 2026: rise 3:50 PM MST, sunset 5:19 PM. The next day's rise is 4:58 PM.
    const { rise, set } = moonTimesForNight(new Date('2026-12-23T00:19:00Z'), new Date('2026-12-23T14:31:00Z'), 35.198, -111.651);
    near(rise, '2026-12-22T22:50:00Z');
    expect(set!.getTime()).toBeGreaterThan(rise!.getTime());
  });

  it('agrees with where the Moon is, on every night of a year', () => {
    for (const [lat, lon] of [[35.198, -111.651], [51.5, -0.12], [-36.85, 174.76], [59.9, 10.7]]) {
      for (let day = 0; day < 365; day++) {
        const noon = new Date(Date.UTC(2026, 0, 1 + day, 12) - lon * 240_000);
        const start = SunCalc.getTimes(noon, lat, lon).sunset;
        const end = SunCalc.getTimes(new Date(noon.getTime() + 86_400_000), lat, lon).sunrise;
        if (!(end > start)) continue;
        const { rise, set } = moonTimesForNight(start, end, lat, lon);
        const spans = moonUpSpans(start.getTime(), end.getTime(), rise?.toISOString() ?? null, set?.toISOString() ?? null);
        for (let ms = start.getTime(); ms <= end.getTime(); ms += 3_600_000) {
          const altitude = SunCalc.getMoonPosition(new Date(ms), lat, lon).altitude * 180 / Math.PI;
          if (Math.abs(altitude) < 2) continue; // rising or setting: refraction and the disk decide
          expect(spans.some(([a, b]) => ms >= a && ms <= b), `${lat} ${new Date(ms).toISOString()}`).toBe(altitude > 0);
        }
        // A rise after the set belongs to the same night, never to the evening after.
        if (rise && set && rise > set) expect(rise.getTime(), start.toISOString()).toBeLessThanOrEqual(end.getTime());
      }
    }
  });
});
