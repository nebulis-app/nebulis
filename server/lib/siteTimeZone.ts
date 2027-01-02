import { getActiveSite } from './observingSites.js';
import { lookupTimeZoneForCoordinates } from './observerTimezone.js';
import { isTimeZone, timeZoneOrLocal } from './timezone.js';

/**
 * IANA zone of the active observing site: looked up from its coordinates,
 * else its saved zone, else the process zone.
 *
 * Use this, never the server's own clock, whenever an instant has to become a
 * site-local date or hour. A Docker server runs in UTC, so `getHours()` or
 * `toISOString().slice(0, 10)` there gives the Greenwich date, which is
 * tomorrow every evening in the Americas.
 */
export function activeSiteTimeZone(): string {
  return siteTimeZone(getActiveSite());
}

/** The same for any site. A site's saved zone is empty until someone chooses one, so it must not be used on its own. */
export function siteTimeZone(site: { latitude: number | null; longitude: number | null; timezone: string }): string {
  return knownTimeZone(site) ?? timeZoneOrLocal(null);
}

/**
 * The site's zone, or undefined when nobody has said where the site is. For a clock time someone reads as their own: the server's zone is
 * UTC in Docker, so there it is better to give no time than a wrong one.
 */
export function knownTimeZone(site: { latitude: number | null; longitude: number | null; timezone: string }): string | undefined {
  const looked = site.latitude != null && site.longitude != null
    ? lookupTimeZoneForCoordinates(site.latitude, site.longitude)
    : null;
  return looked ?? (isTimeZone(site.timezone) ? site.timezone : undefined);
}

/** The same for the active site. */
export function activeKnownTimeZone(): string | undefined {
  return knownTimeZone(getActiveSite());
}
