/**
 * Ranked upcoming nights for one object: how high it gets, how long it is up
 * and what the moon does. Geometry only; no cloud forecast.
 *
 * The caller supplies each night's dark window, because deriving it needs the
 * observer's timezone handling that lives with the planner route. That keeps
 * this a pure function the golden generator can call too.
 */
import SunCalc from 'suncalc';
import type { DsoEntry } from '../dsoCatalog.js';
import { visibilityWindow } from '../astroCalc.js';
import { checkMoonProximity } from '../moonProximity.js';
import { bandForObjectType } from '../filterBands.js';

export interface GoodNight {
  date: string;
  score: number;
  maxAlt: number;
  visibleHours: number;
  /** When it is above the site's minimum inside the dark window. */
  visibleStart: string;
  visibleEnd: string;
  moonIllumination: number;
  moonVerdict: 'ok' | 'caution' | 'warning';
  minMoonSeparation: number | null;
  nightStart: string;
  nightEnd: string;
  isBest: boolean;
}

export interface NightSite {
  lat: number;
  lon: number;
  minAlt: number;
  horizonProfile?: number[];
  timezone: string;
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** `dates` are the consecutive evenings (YYYY-MM-DD) to rank; `darkWindowFor` returns each one's dark window or null. */
export function rankNights(
  entry: DsoEntry,
  site: NightSite,
  dates: string[],
  darkWindowFor: (date: string) => { start: Date; end: Date } | null,
  /** With the shared ranking: the night's good hours, which then decide, against the object's best night of the year. */
  good?: { hoursFor: (dark: { start: Date; end: Date }) => number; yearBest: number | null },
): GoodNight[] {
  const nights: GoodNight[] = [];
  const goodHours = new Map<string, number>();
  const band = bandForObjectType(entry.type);
  for (const date of dates) {
    const dark = darkWindowFor(date);
    if (!dark) continue;
    const w = visibilityWindow(entry.ra, entry.dec, site.lat, site.lon, dark.start, dark.end, site.minAlt, site.horizonProfile);
    if (w.maxAlt < site.minAlt || !w.rises) continue;

    const visibleEnd = w.sets ?? dark.end;
    const visibleStart = new Date(Math.max(w.rises.getTime(), dark.start.getTime()));
    const hours = Math.max(0, (visibleEnd.getTime() - visibleStart.getTime()) / 3_600_000);
    const mid = new Date((dark.start.getTime() + dark.end.getTime()) / 2);
    const illumination = Math.round(SunCalc.getMoonIllumination(mid).fraction * 100);
    const moon = checkMoonProximity(entry.ra, entry.dec, site.lat, site.lon, w.rises, visibleEnd, illumination, 15, site.timezone, band);
    const impact = moon.verdict === 'warning' ? 1 : moon.verdict === 'caution' ? 0.5 : 0;
    // Moon penalty = half the verdict's impact plus how bright the sky is: the illuminated fraction while the Moon is
    // up in the object's window (none if it never rises), halved for a narrowband target. So of two otherwise equal
    // nights the darker one always scores higher, even when both verdicts are "ok".
    const moonlight = Number.isFinite(moon.minSeparation) ? (illumination / 100) * (band === 'narrowband' ? 0.5 : 1) : 0;
    const score = 0.4 * clamp01(w.maxAlt / 90) + 0.3 * clamp01(hours / 8) + 0.3 * (1 - clamp01(0.5 * impact + moonlight));

    if (good) goodHours.set(date, good.hoursFor(dark));

    nights.push({
      date,
      score: Math.round(score * 100) / 100,
      maxAlt: Math.round(w.maxAlt * 10) / 10,
      visibleHours: Math.round(hours * 10) / 10,
      visibleStart: visibleStart.toISOString(),
      visibleEnd: visibleEnd.toISOString(),
      moonIllumination: illumination,
      moonVerdict: moon.verdict,
      minMoonSeparation: Number.isFinite(moon.minSeparation) ? Math.round(moon.minSeparation) : null,
      nightStart: dark.start.toISOString(),
      nightEnd: dark.end.toISOString(),
      isBest: false,
    });
  }
  const hours = (n: GoodNight) => goodHours.get(n.date) ?? 0;
  if (good) {
    const top = good.yearBest ?? Math.max(0.01, ...goodHours.values());
    for (const n of nights) n.score = Math.round(clamp01(hours(n) / Math.max(0.01, top)) * 100) / 100;
  }
  // Equal scores: the thinner Moon first, then the earlier date.
  const ranked = [...nights].sort((a, b) =>
    (good ? hours(b) - hours(a) : b.score - a.score) || a.moonIllumination - b.moonIllumination || a.date.localeCompare(b.date));
  const best = new Set(ranked.slice(0, 3).map(n => n.date));
  return nights.map(n => ({ ...n, isBest: best.has(n.date) }));
}
