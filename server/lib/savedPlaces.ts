/**
 * Housekeeping for weather archives kept per place (`forecastSiteKey`): what is stored belongs to the saved sites, so a
 * site that is deleted or moved does not leave its rows behind.
 */
import { forecastSiteKey } from './forecastCache.js';
import { listSites } from './observingSites.js';

/** Calls `drop` for every stored place that is no longer a saved site. `using` is kept whatever the sites say. */
export function dropUnusedPlaces(stored: Iterable<string>, using: string, drop: (siteKey: string) => void): void {
  const inUse = new Set([using, ...listSites().flatMap(s => (s.latitude !== null && s.longitude !== null ? [forecastSiteKey(s.latitude, s.longitude)] : []))]);
  for (const siteKey of stored) if (!inUse.has(siteKey)) drop(siteKey);
}
