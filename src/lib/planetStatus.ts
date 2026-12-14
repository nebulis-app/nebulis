/** Text helpers for the planner's Planets tab: search, apparent size, and the one-line status of a planet. */
import type { TFunction } from 'i18next';
import type { PlanetEntry } from './api/planner';
import { formatHm } from './timeFormat';
import { dayLabel } from './cometStatus';

/** Whether a planet's name answers the search box ("jup", "Saturn"). Empty matches everything. */
export function planetMatches(entry: PlanetEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  return q === '' || entry.body.label.toLowerCase().includes(q) || entry.body.id.includes(q);
}

/** "46.6″", or "1.2′" past a minute of arc (Venus near inferior conjunction). */
export function formatPlanetSize(arcsec: number): string {
  return arcsec >= 60 ? `${(arcsec / 60).toFixed(1)}′` : `${arcsec.toFixed(arcsec < 10 ? 1 : 0)}″`;
}

/** One line for a planet: tonight's best, else when it is next high enough, else that it is not. */
export function planetStatusLine(entry: PlanetEntry, t: TFunction<'planner'>, timeZone?: string): string {
  const tonight = entry.nights[0];
  const size = formatPlanetSize(entry.diameterArcsec);
  if (entry.target && tonight?.bestTime) {
    return t('planets.tonight', {
      alt: Math.round(tonight.maxAlt ?? 0),
      time: formatHm(new Date(tonight.bestTime), timeZone),
      mag: tonight.magnitude != null ? tonight.magnitude.toFixed(1) : '?',
      size,
    });
  }
  const next = entry.nights.find(n => n.observable);
  return next
    ? t('planets.nextUp', { date: dayLabel(next.start, timeZone), alt: Math.round(next.maxAlt ?? 0) })
    : t('planets.notUp');
}
