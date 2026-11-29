/**
 * After the server starts, picks up a stack the telescope is still running. The run's state is only in memory, so a restart (an update,
 * a crash, a reload while developing) used to leave the telescope imaging while the Control page showed it idle and nothing logged it.
 * One look per telescope a few seconds after boot; the page's own polling does the rest (see `lookForRunningStack`). Nothing is
 * started or stopped on the telescope, and it never looks again on its own, so an idle telescope is left alone.
 */
import { getAllProfiles } from '../../telescopes.js';
import { isSeestarKind } from '../../types/telescopeKind.js';
import { controlHostRefusal } from '../controlHost.js';
import { getScopeLink } from '../scopeLink.js';
import { isNativeDisconnected } from './connection.js';
import { adoptRunningStack } from './imagingService.js';

const BOOT_DELAY_MS = 5_000;

export function startRunAdoption(): void {
  const timer = setTimeout(() => {
    for (const profile of getAllProfiles()) {
      const host = profile.hostname.trim();
      if (profile.archivedAt !== null || !isSeestarKind(profile.kind) || host === '' || controlHostRefusal(host) || isNativeDisconnected(profile.id)) continue;
      void adoptRunningStack(profile.id, getScopeLink(host));
    }
  }, BOOT_DELAY_MS);
  timer.unref();
}
