/**
 * `night.ended` and `plan.completed` (jjmartres/nebulis#6). A night ends at dawn at the active site: the end of its
 * imaging window (astronomical twilight by default, lib/imagingWindow.ts), or 06:00 local time when there is no dark
 * window or no site position. At that moment plugins get `night.ended` with the night's date (never the place), and
 * one `plan.completed` per session planned in that night.
 *
 * Checked every five minutes. The last night announced is remembered, so a restart neither repeats one nor, after a
 * long stop, floods plugins with old nights: only the night that just ended is announced.
 */
import { darkWindow } from '../alerts/clearNight.js';
import { getAlertState, setAlertState } from '../alerts/store.js';
import { windowPrefsOf } from '../imagingWindow.js';
import { log } from '../logger.js';
import { getActiveSite } from '../observingSites.js';
import { getInRange as plannedBetween } from '../plannedSessions.js';
import { siteTimeZone } from '../siteTimeZone.js';
import { addDaysToDateKey, localDateKey, zonedDateTimeToUtc } from '../timezone.js';
import { emitPluginEvent } from './events.js';

const STATE_KEY = 'plugins.nightEnded.last';
const TICK_MS = 5 * 60_000;

export interface NightSite { latitude: number | null; longitude: number | null; timeZone: string; window: ReturnType<typeof windowPrefsOf> }

/** When the night that starts on `night` (YYYY-MM-DD, local) ends. */
export function nightEnd(night: string, site: NightSite): Date {
  if (site.latitude != null && site.longitude != null) {
    const dark = darkWindow(night, site.latitude, site.longitude, site.timeZone, site.window);
    if (dark) return dark.end;
  }
  return zonedDateTimeToUtc(addDaysToDateKey(night, 1), { hour: 6 }, site.timeZone);
}

/** The latest night that has ended by `now`: last night once dawn has passed, else the night before. */
export function lastEndedNight(now: Date, site: NightSite): string {
  const yesterday = addDaysToDateKey(localDateKey(now, site.timeZone), -1);
  return nightEnd(yesterday, site).getTime() <= now.getTime() ? yesterday : addDaysToDateKey(yesterday, -1);
}

function activeNightSite(): NightSite {
  const site = getActiveSite();
  return { latitude: site.latitude, longitude: site.longitude, timeZone: siteTimeZone(site), window: windowPrefsOf(site) };
}

/** Announces the night that ended, once. Exported for tests. Returns the night announced, or null. */
export function runNightEnded(now: Date, site: NightSite = activeNightSite()): string | null {
  const night = lastEndedNight(now, site);
  const last = getAlertState<string>(STATE_KEY);
  if (last !== null && last >= night) return null;
  setAlertState(STATE_KEY, night);
  // The first run after install only takes note: the night it finds ended before plugins could have listened.
  if (last === null) return null;
  emitPluginEvent('night.ended', { date: night }, now);
  // The night's planned sessions: those that start between its local noon and the next day's.
  const from = zonedDateTimeToUtc(night, { hour: 12 }, site.timeZone).toISOString();
  const to = zonedDateTimeToUtc(addDaysToDateKey(night, 1), { hour: 12 }, site.timeZone).toISOString();
  for (const s of plannedBetween(from, to)) {
    if (s.startTime < from) continue;
    emitPluginEvent('plan.completed', { planId: s.id, objectId: s.objectId, date: night, skipped: s.skipped === 1 }, now);
  }
  return night;
}

let timer: ReturnType<typeof setInterval> | null = null;

function tick(): void {
  try { runNightEnded(new Date()); } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[plugins] night end check failed');
  }
}

export function startNightEndedScheduler(): void {
  if (timer) return;
  timer = setInterval(tick, TICK_MS);
  timer.unref();
  tick();
}

export function stopNightEndedScheduler(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
