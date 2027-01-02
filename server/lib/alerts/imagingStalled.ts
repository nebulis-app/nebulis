/**
 * "Imaging stopped": a heads-up when a Seestar that was capturing stops writing frames for several exposures in a row (clouds, lost
 * tracking, or its own app closed), so a night is not lost to a stall nobody saw.
 *
 * It watches the telescope's share, the same place the control page reads the target from, and costs nothing until some channel or phone is
 * set to receive the event. A stall is announced once; the next stall needs frames to have come in between. A telescope that was parked is
 * never a stall: someone put it away. A share that cannot be read says nothing, since a telescope that is off is not "stalled".
 */
import { emitAlert } from './delivery.js';
import { hasAlertListener } from './store.js';
import { getAllProfiles } from '../telescopes.js';
import { isSeestarKind } from '../types/telescopeKind.js';
import { getScopeLink } from '../seestar/scopeLink.js';
import { getTelemetry } from '../seestar/telemetry.js';
import { getShareReading, sinceRunStart, stalledSinceS, type ShareReading } from '../seestar/nowImaging.js';
import { nativeImagingState } from '../seestar/native/imagingService.js';
import { activeKnownTimeZone } from '../siteTimeZone.js';
import { log } from '../logger.js';

let interval: ReturnType<typeof setInterval> | null = null;
let running = false;

interface WatchState {
  /** Frames have been seen arriving since the last alert (or since the server started), so a quiet share now means a stop. */
  sawFrames: boolean;
  /** The current stall has been announced. */
  announced: boolean;
}

const states = new Map<string, WatchState>();

/** What one check decides for one telescope: pure, so the timing rules can be tested without a share or a clock. */
export function decideStalled(state: WatchState, reading: ShareReading | null, parked: boolean, now: number): { send: boolean; state: WatchState; sinceS: number | null } {
  if (!reading) return { send: false, state: { ...state }, sinceS: null };
  if (reading.imaging) return { send: false, state: { sawFrames: true, announced: false }, sinceS: null };
  const since = stalledSinceS(reading, now);
  if (since === null || parked || !state.sawFrames || state.announced) return { send: false, state: { ...state }, sinceS: since };
  return { send: true, state: { sawFrames: true, announced: true }, sinceS: since };
}

/** Looks at every Seestar once. Returns how many alerts went out. */
export async function runImagingStalledChecks(now: number = Date.now()): Promise<number> {
  if (!hasAlertListener('imaging.stalled')) return 0;
  let sent = 0;
  for (const profile of getAllProfiles()) {
    if (!isSeestarKind(profile.kind) || !profile.hostname.trim()) continue;
    let reading: ShareReading | null;
    try {
      const run = nativeImagingState(profile.id);
      reading = sinceRunStart(await getShareReading(profile, now), run.running && run.startedAt ? Date.parse(run.startedAt) : null);
    } catch {
      continue;
    }
    // The telescope's own channel is asked only when a stall is possible, so a quiet check costs no request. Parked is the folded arm.
    let parked = false;
    if (reading && !reading.imaging && stalledSinceS(reading, now) !== null) {
      try {
        parked = (await getTelemetry(getScopeLink(profile.hostname.trim()))).mount.armClosed === true;
      } catch {
        parked = false;
      }
    }
    const before = states.get(profile.id) ?? { sawFrames: false, announced: false };
    const decision = decideStalled(before, reading, parked, now);
    states.set(profile.id, decision.state);
    if (decision.send && reading && decision.sinceS !== null) {
      emitAlert({
        type: 'imaging.stalled',
        occurredAt: new Date(now).toISOString(),
        data: { telescopeName: profile.name, target: reading.target, minutes: Math.round(decision.sinceS / 60), frames: reading.session.frames, timeZone: activeKnownTimeZone() },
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
    await runImagingStalledChecks();
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[alerts] imaging stalled check failed');
  } finally {
    running = false;
  }
}

export function startImagingStalledScheduler(): void {
  stopImagingStalledScheduler();
  interval = setInterval(() => { void tick(); }, 60_000);
}

export function stopImagingStalledScheduler(): void {
  if (interval) clearInterval(interval);
  interval = null;
}

/** Tests drive the check directly. */
export function _resetImagingStalledForTests(): void {
  states.clear();
}
