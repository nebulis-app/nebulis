/**
 * Moonrise and moonset for an observing night.
 *
 * SunCalc.getMoonTimes() without its `inUTC` flag searches from midnight of the HOST's local day, so the same site and
 * night gave different answers on a UTC Docker install and a Mac in Chicago (a moonset a whole day earlier). Searching
 * UTC days is host-independent.
 *
 * The set is the first one after the night starts. The rise is the one that belongs to this night: when the Moon is
 * already up at the start and does not rise again before the night ends, that is the rise it came up with, earlier the
 * same day. Taking the next one instead showed tomorrow's moonrise on about half the nights of the year. The pairing is
 * what the browser's moonUpSpans() expects: rise before set means the Moon is up between them, set before rise means it
 * is up at dusk until the set and again from the rise.
 */
import SunCalc from 'suncalc';

const DAY_MS = 86400000;

export interface NightMoonTimes {
  rise: Date | null;
  set: Date | null;
}

function validDate(d: Date | undefined): Date | null {
  return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
}

/** Whether the Moon is above the horizon at this moment, refraction included. */
export function isMoonUp(at: Date, lat: number, lon: number): boolean {
  return SunCalc.getMoonPosition(at, lat, lon).altitude > 0;
}

/**
 * Marks each forecast hour with whether the Moon is up as it starts. The night score only counts the Moon in those hours,
 * and every app reads it from here rather than working it out again.
 */
export function withMoonUp<H extends { time: string }>(hours: H[], lat: number, lon: number): Array<H & { moonUp: boolean }> {
  return hours.map((h) => ({ ...h, moonUp: isMoonUp(new Date(h.time), lat, lon) }));
}

export function moonTimesForNight(nightStart: Date, nightEnd: Date, lat: number, lon: number): NightMoonTimes {
  const from = nightStart.getTime();
  let lastRise: Date | null = null;
  let rise: Date | null = null;
  let set: Date | null = null;
  // Two UTC days back reach the rise of a Moon that is up at the start; two ahead cover a Moon that stays up (or down)
  // for more than a day near the poles.
  const dayZero = Math.floor(from / DAY_MS) * DAY_MS;
  for (let offset = -2; offset <= 2; offset++) {
    const times = SunCalc.getMoonTimes(new Date(dayZero + offset * DAY_MS), lat, lon, true);
    const r = validDate(times.rise);
    const s = validDate(times.set);
    if (r && r.getTime() < from && (!lastRise || r > lastRise)) lastRise = r;
    if (r && r.getTime() >= from && (!rise || r < rise)) rise = r;
    if (s && s.getTime() >= from && (!set || s < set)) set = s;
  }
  const upAtStart = set !== null && (rise === null || set < rise);
  const risesAgain = rise !== null && rise <= nightEnd;
  if (upAtStart && !risesAgain && lastRise) rise = lastRise;
  return { rise, set };
}
