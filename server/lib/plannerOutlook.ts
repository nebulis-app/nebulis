/**
 * The Planner's outlook: how good each night of a range is for each target the user is after, so the next targets
 * can be chosen weeks or months ahead (Planner → Week, Month, Year).
 *
 * The rules are the night planner's, applied night by night: the site's imaging window (`getNightWindow` with the
 * site's twilight and offsets), the time the target is above the site's floor and horizon inside it
 * (`visibilityWindow`), and how much the Moon spoils that time for the filter the target is shot through
 * (`moonPenaltyFor`, the penalty "Best tonight" ranks by). A night's value for a target is its **usable hours**:
 * the hours it is up in the dark, less the share the Moon takes.
 *
 * Nothing here says where the site is: the answer carries dates, hours and the Moon, never a name or coordinates.
 */
import SunCalc from 'suncalc';
import { getNightWindow, moonPhaseName, visibilityWindow } from './astroCalc.js';
import { resolvePlannerDarkWindow, parseLocalNoon } from './plannerNight.js';
import { buildMoonTrack, moonPenaltyFor } from './tonightMoon.js';
import { addDaysToDateKey } from './timezone.js';
import { windowPrefsKey, type ImagingWindowPrefs } from './imagingWindow.js';

/** A night counts for a target from this many usable hours: the edge of its window. */
export const USABLE_HOURS = 1;
/** Longest range one request may cover (a year, with room for a calendar's leading and trailing days). */
export const OUTLOOK_MAX_NIGHTS = 400;
/** A night is in a target's best stretch when it gives at least this share of the target's best night in the range. */
const BEST_SHARE = 0.75;

export interface OutlookSite {
  lat: number;
  lon: number;
  timeZone: string | null;
  minAlt: number;
  horizonProfile?: number[];
  windowPrefs: ImagingWindowPrefs;
}

export interface OutlookTargetInput {
  id: string;
  name: string;
  type: string;
  ra: number;
  dec: number;
  /** Why it is in the outlook: on the wishlist, has an integration goal not reached yet, or both. */
  sources: ('wishlist' | 'goal')[];
}

export interface OutlookNight {
  /** The calendar date the night begins on (YYYY-MM-DD, site time). */
  date: string;
  /** The imaging window, or null when the night never gets dark enough. */
  darkStart: string | null;
  darkEnd: string | null;
  darkHours: number;
  /** Moon illumination at the middle of the night, 0-100, and its phase name. */
  moonIllumination: number;
  moonPhase: string;
}

export interface OutlookTarget {
  id: string;
  name: string;
  type: string;
  sources: ('wishlist' | 'goal')[];
  /** Usable hours on each night, in the order of `nights` (one decimal). */
  hours: number[];
  /** The longest run of nights at or near the target's best in the range, or null when it is never usable. */
  best: { from: string; to: string } | null;
  /** The first and last nights with at least USABLE_HOURS, or null when there is none. */
  opens: string | null;
  closes: string | null;
}

export interface Outlook {
  from: string;
  to: string;
  nights: OutlookNight[];
  targets: OutlookTarget[];
}

interface NightGeometry {
  info: OutlookNight;
  dark: { start: Date; end: Date } | null;
}

// Each night's geometry, and each target's hours on it, depend only on the site and the date, so they are kept:
// moving a month view by a month, or opening the year after the month, reuses what is known.
const CACHE_LIMIT = 60_000;
const nightCache = new Map<string, NightGeometry>();
const hoursCache = new Map<string, number>();

function siteKey(site: OutlookSite): string {
  const horizon = site.horizonProfile?.length === 36 ? site.horizonProfile.join(',') : '';
  return [site.lat.toFixed(4), site.lon.toFixed(4), site.timeZone ?? '', site.minAlt, windowPrefsKey(site.windowPrefs), horizon].join('|');
}

function remember<V>(cache: Map<string, V>, key: string, value: V): V {
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(key, value);
  return value;
}

/** Drops what is kept (tests, and a site whose settings changed in a way the key does not see). */
export function clearOutlookCache(): void {
  nightCache.clear();
  hoursCache.clear();
}

const round1 = (n: number) => Math.round(n * 10) / 10;

function nightGeometry(site: OutlookSite, key: string, date: string): NightGeometry {
  const cacheKey = `${key}|${date}`;
  const hit = nightCache.get(cacheKey);
  if (hit) return hit;
  const night = getNightWindow(parseLocalNoon(date, site.timeZone), site.lat, site.lon, site.windowPrefs);
  const dark = resolvePlannerDarkWindow(night);
  // The Moon at the middle of the dark window, or of the day's night when there is none (as the night planner does).
  const mid = dark
    ? new Date((dark.start.getTime() + dark.end.getTime()) / 2)
    : new Date(parseLocalNoon(date, site.timeZone).getTime() + 12 * 3_600_000);
  const moon = SunCalc.getMoonIllumination(mid);
  return remember(nightCache, cacheKey, {
    dark,
    info: {
      date,
      darkStart: dark?.start.toISOString() ?? null,
      darkEnd: dark?.end.toISOString() ?? null,
      darkHours: dark ? round1((dark.end.getTime() - dark.start.getTime()) / 3_600_000) : 0,
      moonIllumination: Math.round(moon.fraction * 100),
      moonPhase: moonPhaseName(moon.phase),
    },
  });
}

/** Usable hours of one target on one night: up in the dark, less the Moon's share. */
export function usableHours(
  site: OutlookSite,
  dark: { start: Date; end: Date },
  moonTrack: ReturnType<typeof buildMoonTrack>,
  target: Pick<OutlookTargetInput, 'ra' | 'dec' | 'type'>,
): number {
  const w = visibilityWindow(target.ra, target.dec, site.lat, site.lon, dark.start, dark.end, site.minAlt, site.horizonProfile);
  if (w.maxAlt < site.minAlt || !w.rises) return 0;
  const from = Math.max(w.rises.getTime(), dark.start.getTime());
  const to = Math.min((w.sets ?? dark.end).getTime(), dark.end.getTime());
  const up = Math.max(0, (to - from) / 3_600_000);
  if (up === 0) return 0;
  const penalty = moonPenaltyFor(moonTrack, target, w.rises, w.sets);
  return round1(up * (1 - penalty));
}

/** The longest run of nights at BEST_SHARE of the target's best night or more. */
export function bestStretch(dates: string[], hours: number[]): { from: string; to: string } | null {
  const peak = Math.max(0, ...hours);
  if (peak < USABLE_HOURS) return null;
  const floor = peak * BEST_SHARE;
  let best: [number, number] | null = null;
  let start = -1;
  for (let i = 0; i <= hours.length; i++) {
    const good = i < hours.length && hours[i] >= floor;
    if (good && start < 0) start = i;
    if (!good && start >= 0) {
      if (!best || i - 1 - start > best[1] - best[0]) best = [start, i - 1];
      start = -1;
    }
  }
  return best ? { from: dates[best[0]], to: dates[best[1]] } : null;
}

/** The nights from `from` to `to` (inclusive), as YYYY-MM-DD. */
export function nightDates(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length <= OUTLOOK_MAX_NIGHTS; d = addDaysToDateKey(d, 1)) out.push(d);
  return out;
}

export async function computeOutlook(site: OutlookSite, from: string, to: string, inputs: OutlookTargetInput[]): Promise<Outlook> {
  const key = siteKey(site);
  const dates = nightDates(from, to);
  const nights: OutlookNight[] = [];
  const hours: number[][] = inputs.map(() => []);
  for (let n = 0; n < dates.length; n++) {
    // A year of nights for a few dozen targets is real work: let other requests through between nights.
    if (n > 0 && n % 7 === 0) await new Promise<void>(r => setImmediate(r));
    const { info, dark } = nightGeometry(site, key, dates[n]);
    nights.push(info);
    let track: ReturnType<typeof buildMoonTrack> | null = null;
    inputs.forEach((t, i) => {
      if (!dark) { hours[i].push(0); return; }
      const cacheKey = `${key}|${dates[n]}|${t.ra.toFixed(4)},${t.dec.toFixed(4)},${t.type}`;
      const hit = hoursCache.get(cacheKey);
      if (hit !== undefined) { hours[i].push(hit); return; }
      track ??= buildMoonTrack(site.lat, site.lon, dark.start, dark.end, info.moonIllumination);
      hours[i].push(remember(hoursCache, cacheKey, usableHours(site, dark, track, t)));
    });
  }
  const targets = inputs.map((t, i): OutlookTarget => {
    const usable = dates.filter((_, n) => hours[i][n] >= USABLE_HOURS);
    return {
      id: t.id,
      name: t.name,
      type: t.type,
      sources: t.sources,
      hours: hours[i],
      best: bestStretch(dates, hours[i]),
      opens: usable[0] ?? null,
      closes: usable[usable.length - 1] ?? null,
    };
  });
  // What is coming first: by the night the window opens, never-usable targets last, then by name.
  targets.sort((a, b) =>
    (a.opens ?? '9999').localeCompare(b.opens ?? '9999') || a.name.localeCompare(b.name));
  return { from, to, nights, targets };
}
