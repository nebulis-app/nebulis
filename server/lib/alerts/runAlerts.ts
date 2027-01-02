/**
 * Heads-up alerts while a Seestar images: a low battery that is not charging, a large share of frames being thrown away, and clouds on the
 * forecast for the next hour. Each is sent once per run and arms again when it clears or imaging stops (`storageLow.ts` is the same idea for
 * storage, `imagingStalled.ts` for a run that stopped writing frames).
 *
 * One minute-by-minute pass reads the telescope's cached telemetry (the snapshot the control page uses), so it adds no traffic to the
 * telescope, and costs nothing until some channel or phone is set to receive an event. The deciding is pure so the arming rules are
 * tested without a telescope, a forecast or a clock.
 */
import { emitAlert } from './delivery.js';
import { hasAlertListener } from './store.js';
import { forecastHours } from '../forecastHours.js';
import { getAllProfiles } from '../telescopes.js';
import { getActiveSite } from '../observingSites.js';
import { activeKnownTimeZone, siteTimeZone } from '../siteTimeZone.js';
import { isSeestarKind } from '../types/telescopeKind.js';
import { getScopeLink } from '../seestar/scopeLink.js';
import { getTelemetry } from '../seestar/telemetry.js';
import { isAfterDawn } from '../seestar/skyConditions.js';
import { log } from '../logger.js';

export const BATTERY_ALERT_PERCENT = 20;
/** The battery must climb back past this before it can warn again (the person plugged it in). */
export const BATTERY_REARM_PERCENT = 30;

/** Fewer frames than this say nothing about a share. */
export const DROP_MIN_FRAMES = 30;
export const DROP_ALERT_SHARE = 0.4;
/** The share must fall below this before it can warn again. */
export const DROP_REARM_SHARE = 0.25;

export const CLOUD_ALERT_PERCENT = 70;
/** It is not "arriving" when it is already this cloudy. */
export const CLOUD_NOW_BELOW = 50;
/** And it can warn again once the hours ahead are back under this. */
export const CLOUD_REARM_BELOW = 50;

export interface Decision { send: boolean; announced: boolean }

export function decideBatteryLow(was: boolean, input: { imaging: boolean; percent: number | null; charging: boolean | null }): Decision {
  if (!input.imaging) return { send: false, announced: false };
  if (input.percent === null) return { send: false, announced: was };
  if (input.charging === true || input.percent >= BATTERY_REARM_PERCENT) return { send: false, announced: false };
  if (input.percent <= BATTERY_ALERT_PERCENT && !was) return { send: true, announced: true };
  return { send: false, announced: was };
}

export function decideFramesDropping(was: boolean, input: { imaging: boolean; stacked: number | null; dropped: number | null }): Decision {
  if (!input.imaging) return { send: false, announced: false };
  if (input.stacked === null || input.dropped === null) return { send: false, announced: was };
  const total = input.stacked + input.dropped;
  if (total < DROP_MIN_FRAMES) return { send: false, announced: was };
  const share = input.dropped / total;
  if (share < DROP_REARM_SHARE) return { send: false, announced: false };
  if (share >= DROP_ALERT_SHARE && !was) return { send: true, announced: true };
  return { send: false, announced: was };
}

export function decideCloudsArriving(was: boolean, input: { imaging: boolean; nowPercent: number | null; soonPercent: number | null }): Decision {
  if (!input.imaging) return { send: false, announced: false };
  if (input.soonPercent === null || input.nowPercent === null) return { send: false, announced: was };
  if (input.soonPercent < CLOUD_REARM_BELOW) return { send: false, announced: false };
  if (input.soonPercent >= CLOUD_ALERT_PERCENT && input.nowPercent < CLOUD_NOW_BELOW && !was) return { send: true, announced: true };
  return { send: false, announced: was };
}

/** The forecast hour that holds `nowMs`, and the one after it. Null when the forecast does not reach. */
export function hoursAround(hours: ReadonlyArray<{ time: string; cloudCover: number }>, nowMs: number): { now: { time: string; cloudCover: number }; next: { time: string; cloudCover: number } } | null {
  const at = hours.findIndex(h => { const t = Date.parse(h.time); return Number.isFinite(t) && t <= nowMs && nowMs < t + 3_600_000; });
  if (at < 0 || at + 1 >= hours.length) return null;
  return { now: hours[at], next: hours[at + 1] };
}

const battery = new Map<string, boolean>();
const dropping = new Map<string, boolean>();
const clouds = new Map<string, boolean>();

/** Looks at every Seestar once. Returns how many alerts went out. */
export async function runRunAlertChecks(now: number = Date.now()): Promise<number> {
  const wantBattery = hasAlertListener('battery.low');
  const wantDropping = hasAlertListener('frames.dropping');
  const wantClouds = hasAlertListener('clouds.arriving');
  if (!wantBattery && !wantDropping && !wantClouds) return 0;
  let sent = 0;
  for (const profile of getAllProfiles()) {
    if (!isSeestarKind(profile.kind) || !profile.hostname.trim()) continue;
    let telemetry: Awaited<ReturnType<typeof getTelemetry>>;
    try {
      telemetry = await getTelemetry(getScopeLink(profile.hostname.trim()));
    } catch {
      // Not readable this time: a telescope that cannot be reached says nothing.
      continue;
    }
    const stack = telemetry.activity.stack ?? null;
    const imaging = stack !== null;
    const at = new Date(now).toISOString();

    if (wantBattery) {
      const d = decideBatteryLow(battery.get(profile.id) ?? false, { imaging, percent: telemetry.power.batteryPercent, charging: telemetry.power.charging });
      battery.set(profile.id, d.announced);
      if (d.send && telemetry.power.batteryPercent !== null) {
        emitAlert({ type: 'battery.low', occurredAt: at, data: { telescopeName: profile.name, percent: telemetry.power.batteryPercent, minutesLeft: telemetry.power.minutesLeft ?? null, timeZone: activeKnownTimeZone() } });
        sent++;
      }
    }
    if (wantDropping) {
      const d = decideFramesDropping(dropping.get(profile.id) ?? false, { imaging, stacked: stack?.stackedFrames ?? null, dropped: stack?.droppedFrames ?? null });
      dropping.set(profile.id, d.announced);
      if (d.send && stack && stack.stackedFrames !== null && stack.droppedFrames !== null) {
        const total = stack.stackedFrames + stack.droppedFrames;
        emitAlert({ type: 'frames.dropping', occurredAt: at, data: { telescopeName: profile.name, target: stack.target, dropped: stack.droppedFrames, total, percent: Math.round((stack.droppedFrames / total) * 100), dawn: isAfterDawn(getActiveSite(), new Date(now)) } });
        sent++;
      }
    }
    if (wantClouds && imaging) {
      const site = getActiveSite();
      let soon: ReturnType<typeof hoursAround> = null;
      if (site.latitude != null && site.longitude != null) {
        try { soon = hoursAround((await forecastHours(site.latitude, site.longitude)) ?? [], now); } catch { soon = null; }
      }
      const d = decideCloudsArriving(clouds.get(profile.id) ?? false, { imaging, nowPercent: soon?.now.cloudCover ?? null, soonPercent: soon?.next.cloudCover ?? null });
      clouds.set(profile.id, d.announced);
      if (d.send && soon) {
        emitAlert({ type: 'clouds.arriving', occurredAt: at, data: { telescopeName: profile.name, siteName: site.name, percent: soon.next.cloudCover, from: soon.next.time, timeZone: siteTimeZone(site), target: stack.target } });
        sent++;
      }
    } else if (!imaging) {
      clouds.set(profile.id, false);
    }
  }
  return sent;
}

let interval: ReturnType<typeof setInterval> | null = null;
let running = false;

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    await runRunAlertChecks();
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[alerts] run alert check failed');
  } finally {
    running = false;
  }
}

export function startRunAlertScheduler(): void {
  stopRunAlertScheduler();
  interval = setInterval(() => { void tick(); }, 60_000);
  interval.unref();
}

export function stopRunAlertScheduler(): void {
  if (interval) clearInterval(interval);
  interval = null;
}

/** Tests drive the check directly. */
export function _resetRunAlertsForTests(): void {
  battery.clear();
  dropping.clear();
  clouds.clear();
}
