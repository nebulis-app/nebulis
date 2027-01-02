import { describe, it, expect, afterEach } from 'vitest';
import * as Astronomy from 'astronomy-engine';
import SunCalc from 'suncalc';
import { moonTimesForNight, moonUpIntervals } from '../../server/lib/moonTimes';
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

  // Published to the minute, seconds dropped, so a right answer is less than a minute and a bit after it.
  const near = (d: Date | null, iso: string) => expect(Math.abs(d!.getTime() - Date.parse(iso)), `${d?.toISOString()} for ${iso}`).toBeLessThan(75_000);

  // MET Norway's sunrise service (api.met.no, sunrise/3.0/moon), read on 2026-12-26. Independent of the library used here.
  it.each([
    ['Flagstaff', 35.198, -111.651, '2026-12-27T00:21:00Z', '2026-12-27T14:33:00Z', '2026-12-27T03:45:00Z', null],
    ['London, the night the clocks go back', 51.5, -0.12, '2026-10-25T00:00:00Z', '2026-10-25T06:40:00Z', null, '2026-10-25T05:48:00Z'],
    ['London, the evening after', 51.5, -0.12, '2026-10-25T12:00:00Z', '2026-10-26T06:40:00Z', '2026-10-25T16:01:00Z', null],
    ['Auckland', -36.85, 174.76, '2026-12-26T07:42:00Z', '2026-12-26T17:01:00Z', null, '2026-12-26T20:12:00Z'],
    ['Tromso, down for under four hours', 69.65, 18.96, '2026-12-26T11:00:00Z', '2026-12-27T10:00:00Z', '2026-12-26T15:11:00Z', '2026-12-26T11:40:00Z'],
  ] as const)('matches the published times to the minute: %s', (_name, lat, lon, from, to, rises, sets) => {
    const { rise, set } = moonTimesForNight(new Date(from), new Date(to), lat, lon);
    if (rises) near(rise, rises);
    if (sets) near(set, sets);
  });

  it('says nothing about a Moon that stays up, or down, for days', () => {
    // Longyearbyen, 78 N: the Moon near its northern limit never sets, near its southern limit never rises.
    const night = (day: string) => [new Date(`${day}T12:00:00Z`), new Date(`${day}T23:00:00Z`)] as const;
    for (const day of ['2026-12-23', '2026-12-09']) {
      expect(moonTimesForNight(...night(day), 78.22, 15.65), day).toEqual({ rise: null, set: null });
    }
    expect(moonUpIntervals(...night('2026-12-23'), 78.22, 15.65)).toEqual([{ start: night('2026-12-23')[0], end: night('2026-12-23')[1] }]);
    expect(moonUpIntervals(...night('2026-12-09'), 78.22, 15.65)).toEqual([]);
  });

  it("gives today's moonrise, not tomorrow's, when the Moon is already up at sunset", () => {
    // Flagstaff, 22 Dec 2026: rise 3:50 PM MST, sunset 5:19 PM. The next day's rise is 4:58 PM.
    const { rise, set } = moonTimesForNight(new Date('2026-12-23T00:19:00Z'), new Date('2026-12-23T14:31:00Z'), 35.198, -111.651);
    near(rise, '2026-12-22T22:50:00Z');
    expect(set!.getTime()).toBeGreaterThan(rise!.getTime());
  });

  it('agrees with where the Moon is, through a year', () => {
    for (const [lat, lon] of [[35.198, -111.651], [51.5, -0.12], [-36.85, 174.76], [59.9, 10.7]]) {
      const observer = new Astronomy.Observer(lat, lon, 0);
      for (let day = 0; day < 365; day += 3) {
        const noon = new Date(Date.UTC(2026, 0, 1 + day, 12) - lon * 240_000);
        const start = SunCalc.getTimes(noon, lat, lon).sunset;
        const end = SunCalc.getTimes(new Date(noon.getTime() + 86_400_000), lat, lon).sunrise;
        if (!(end > start)) continue;
        const { rise, set } = moonTimesForNight(start, end, lat, lon);
        const spans = moonUpSpans(start.getTime(), end.getTime(), rise?.toISOString() ?? null, set?.toISOString() ?? null);
        for (let ms = start.getTime(); ms <= end.getTime(); ms += 3_600_000) {
          const at = new Date(ms);
          const { ra, dec } = Astronomy.Equator(Astronomy.Body.Moon, at, observer, true, true);
          const altitude = Astronomy.Horizon(at, observer, ra, dec, 'normal').altitude;
          if (Math.abs(altitude) < 0.6) continue; // rising or setting: refraction and the disk decide
          expect(spans.some(([a, b]) => ms >= a && ms <= b), `${lat} ${new Date(ms).toISOString()}`).toBe(altitude > 0);
        }
        // A rise after the set belongs to the same night, never to the evening after.
        if (rise && set && rise > set) expect(rise.getTime(), start.toISOString()).toBeLessThanOrEqual(end.getTime());
      }
    }
  });
});

describe('moonUpIntervals', () => {
  it('cuts the night at the very same instants moonTimesForNight gives, from any start', () => {
    for (const [lat, lon] of [[35.198, -111.651], [-36.85, 174.76], [64.1, -21.9]]) {
      for (let day = 0; day < 60; day++) {
        const start = new Date(Date.UTC(2026, 9, 1 + day, 1, 17) - lon * 240_000);
        const end = new Date(start.getTime() + 12 * 3_600_000);
        const { rise, set } = moonTimesForNight(new Date(start.getTime() - 40 * 60_000), end, lat, lon);
        for (const span of moonUpIntervals(start, end, lat, lon)) {
          expect(span.end.getTime()).toBeGreaterThan(span.start.getTime());
          if (span.start > start) expect(span.start).toEqual(rise);
          if (span.end < end && set && set > start) expect(span.end).toEqual(set);
        }
      }
    }
  });

  it('is empty for a window that ends before it starts', () => {
    expect(moonUpIntervals(SUNRISE, SUNSET, CHICAGO.lat, CHICAGO.lon)).toEqual([]);
  });
});
