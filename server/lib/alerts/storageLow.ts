/**
 * "Storage nearly full": a heads-up while a Seestar is imaging and the room left on it will last only a few more minutes. A telescope whose
 * storage fills stops saving frames without a word, and History shows "Telescope storage full" only the next morning.
 *
 * It reads the telescope's own report (the cached telemetry the control page uses) once a minute, and costs nothing until some channel or
 * phone is set to receive the event. The warning is sent once per fill: it arms again when the room is back above twice the limit (the
 * person freed some) or imaging has stopped.
 */
import { emitAlert } from './delivery.js';
import { hasAlertListener } from './store.js';
import { getAllProfiles } from '../telescopes.js';
import { isSeestarKind } from '../types/telescopeKind.js';
import { getScopeLink } from '../seestar/scopeLink.js';
import { getTelemetry } from '../seestar/telemetry.js';
import { savingVolumeFreeMb } from '../seestar/planRunPreflight.js';
import { storageForecastFor } from '../seestar/storageForecast.js';
import { activeKnownTimeZone } from '../siteTimeZone.js';
import { log } from '../logger.js';

/** Warn at this many minutes of imaging left. */
export const STORAGE_ALERT_MINUTES = 10;

let interval: ReturnType<typeof setInterval> | null = null;
let running = false;

/** Whether this fill has been announced. */
const announced = new Map<string, boolean>();

/**
 * What one check decides for one telescope: pure, so the arming rules can be tested without a telescope or a clock.
 * `minutesLeft` is null when the telescope did not say; that changes nothing, so a dropped read neither warns nor re-arms.
 */
export function decideStorageLow(wasAnnounced: boolean, input: { imaging: boolean; minutesLeft: number | null }): { send: boolean; announced: boolean } {
  if (!input.imaging) return { send: false, announced: false };
  if (input.minutesLeft === null) return { send: false, announced: wasAnnounced };
  if (input.minutesLeft > STORAGE_ALERT_MINUTES * 2) return { send: false, announced: false };
  if (input.minutesLeft <= STORAGE_ALERT_MINUTES && !wasAnnounced) return { send: true, announced: true };
  return { send: false, announced: wasAnnounced };
}

/** Looks at every Seestar once. Returns how many alerts went out. */
export async function runStorageLowChecks(now: number = Date.now()): Promise<number> {
  if (!hasAlertListener('storage.low')) return 0;
  let sent = 0;
  for (const profile of getAllProfiles()) {
    if (!isSeestarKind(profile.kind) || !profile.hostname.trim()) continue;
    let imaging = false;
    let minutesLeft: number | null = null;
    let freeMb: number | null = null;
    try {
      const telemetry = await getTelemetry(getScopeLink(profile.hostname.trim()));
      imaging = telemetry.activity.stack != null;
      if (imaging) {
        freeMb = savingVolumeFreeMb(telemetry);
        minutesLeft = storageForecastFor(profile.id, freeMb, telemetry.activity.stack?.exposureSec ?? null).minutesLeft;
      }
    } catch {
      // Not readable this time: a telescope that cannot be reached says nothing.
      continue;
    }
    const decision = decideStorageLow(announced.get(profile.id) ?? false, { imaging, minutesLeft });
    announced.set(profile.id, decision.announced);
    if (decision.send && minutesLeft !== null && freeMb !== null) {
      emitAlert({
        type: 'storage.low',
        occurredAt: new Date(now).toISOString(),
        data: { telescopeName: profile.name, minutes: minutesLeft, freeGb: freeMb / 1024, timeZone: activeKnownTimeZone() },
      });
      sent++;
    }
  }
  return sent;
}

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    await runStorageLowChecks();
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[alerts] storage check failed');
  } finally {
    running = false;
  }
}

export function startStorageLowScheduler(): void {
  stopStorageLowScheduler();
  interval = setInterval(() => { void tick(); }, 60_000);
  interval.unref();
}

export function stopStorageLowScheduler(): void {
  if (interval) clearInterval(interval);
  interval = null;
}

/** Tests drive the check directly. */
export function _resetStorageLowForTests(): void {
  announced.clear();
}
