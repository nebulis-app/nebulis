/**
 * Moonrise and moonset. Every rise or set time Nebulis shows comes from here, so no two screens can disagree.
 *
 * The times are astronomy-engine's: the Moon's upper edge on a flat horizon, refraction included, the convention
 * published tables use, and right to the minute. SunCalc's Moon was 4 minutes off on a typical night, up to 15 at middle
 * latitudes, and over an hour in the far north. Each UTC day is searched from its own midnight, so the same event is the
 * same millisecond whatever window a caller asks about and whatever zone the host is in.
 *
 * `isMoonUp` stays on SunCalc on purpose: it feeds the night score, which the apps are held to by golden files. An hour
 * that starts between the two answers can count the Moon as up a few minutes before the rise shown here.
 */
import * as Astronomy from 'astronomy-engine';
import SunCalc from 'suncalc';
import { twilightLight } from './imagingWindow.js';

const DAY_MS = 86400000;
const RISE = 1;
const SET = -1;
const MOON_RADIUS_DEG = 0.26;

export interface NightMoonTimes {
  rise: Date | null;
  set: Date | null;
}

interface MoonEvent {
  at: Date;
  kind: 'rise' | 'set';
}

/** Whether the Moon is above the horizon at this moment, refraction included. For the night score only: see the top of the file. */
export function isMoonUp(at: Date, lat: number, lon: number): boolean {
  return SunCalc.getMoonPosition(at, lat, lon).altitude > 0;
}

/**
 * Marks each forecast hour with whether the Moon is up as it starts. The night score only counts the Moon in those hours,
 * and every app reads it from here rather than working it out again.
 */
export function withMoonUp<H extends { time: string }>(hours: H[], lat: number, lon: number): Array<H & { moonUp: boolean; twilight: number }> {
  return hours.map((h) => ({ ...h, moonUp: isMoonUp(new Date(h.time), lat, lon), twilight: twilightAt(new Date(h.time), lat, lon) }));
}

/** The twilight in the sky at one moment (lib/imagingWindow.ts `twilightLight`), to three places. */
export function twilightAt(at: Date, lat: number, lon: number): number {
  return Math.round(twilightLight((-SunCalc.getPosition(at, lat, lon).altitude * 180) / Math.PI) * 1000) / 1000;
}

/** The Moon's rises and sets on one UTC day, in order. Usually one of each; far north a day can hold none, or two of one. */
function moonEventsOn(day: number, observer: Astronomy.Observer): MoonEvent[] {
  const events: MoonEvent[] = [];
  for (const [direction, kind] of [[RISE, 'rise'], [SET, 'set']] as const) {
    let from = day * DAY_MS;
    const end = from + DAY_MS;
    while (from < end) {
      const found = Astronomy.SearchRiseSet(Astronomy.Body.Moon, observer, direction, new Date(from), (end - from) / DAY_MS);
      if (!found || found.date.getTime() >= end) break;
      events.push({ at: found.date, kind });
      from = found.date.getTime() + 60_000;
    }
  }
  return events.sort((a, b) => a.at.getTime() - b.at.getTime());
}

function moonEvents(fromMs: number, daysBefore: number, toMs: number, daysAfter: number, lat: number, lon: number): MoonEvent[] {
  const observer = new Astronomy.Observer(lat, lon, 0);
  const events: MoonEvent[] = [];
  for (let day = Math.floor(fromMs / DAY_MS) - daysBefore; day <= Math.floor(toMs / DAY_MS) + daysAfter; day++) {
    events.push(...moonEventsOn(day, observer));
  }
  return events;
}

/**
 * The rise and set to show for a night.
 *
 * The set is the first one after the night starts. The rise is the one that belongs to this night: when the Moon is
 * already up at the start and does not rise again before the night ends, that is the rise it came up with, earlier the
 * same day. Taking the next one instead showed tomorrow's moonrise on about half the nights of the year. The pairing is
 * what the browser's moonUpSpans() expects: rise before set means the Moon is up between them, set before rise means it
 * is up at dusk until the set and again from the rise.
 */
export function moonTimesForNight(nightStart: Date, nightEnd: Date, lat: number, lon: number): NightMoonTimes {
  // Two UTC days back reach the rise of a Moon that is up at the start; two ahead cover a Moon that stays up (or down)
  // for more than a day near the poles.
  const events = moonEvents(nightStart.getTime(), 2, nightStart.getTime(), 2, lat, lon);
  const next = (kind: MoonEvent['kind']) => events.find((e) => e.kind === kind && e.at >= nightStart)?.at ?? null;
  const set = next('set');
  const rise = next('rise');
  const upAtStart = set !== null && (rise === null || set < rise);
  const risesAgain = rise !== null && rise <= nightEnd;
  if (upAtStart && !risesAgain) {
    const lastRise = events.filter((e) => e.kind === 'rise' && e.at < nightStart).at(-1);
    if (lastRise) return { rise: lastRise.at, set };
  }
  return { rise, set };
}

function upperEdgeIsUp(at: Date, observer: Astronomy.Observer): boolean {
  const { ra, dec } = Astronomy.Equator(Astronomy.Body.Moon, at, observer, true, true);
  return Astronomy.Horizon(at, observer, ra, dec, 'normal').altitude > -MOON_RADIUS_DEG;
}

/** The stretches of a window with the Moon up, cut at the same instants `moonTimesForNight` gives. */
export function moonUpIntervals(start: Date, end: Date, lat: number, lon: number): Array<{ start: Date; end: Date }> {
  if (end <= start) return [];
  const events = moonEvents(start.getTime(), 0, end.getTime(), 1, lat, lon).filter((e) => e.at > start);
  // What the Moon does next says where it is now. Far north it can do nothing for days, so then look at it.
  const upAtStart = events.length > 0 ? events[0].kind === 'set' : upperEdgeIsUp(start, new Astronomy.Observer(lat, lon, 0));
  const spans: Array<{ start: Date; end: Date }> = [];
  let openedAt = upAtStart ? start : null;
  for (const e of events) {
    if (e.at >= end) break;
    if (e.kind === 'rise') openedAt ??= e.at;
    else if (openedAt) {
      spans.push({ start: openedAt, end: e.at });
      openedAt = null;
    }
  }
  if (openedAt) spans.push({ start: openedAt, end });
  return spans;
}
