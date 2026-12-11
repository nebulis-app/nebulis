/**
 * Alerts from an ASIAIR's night as it happens (`asiair.trouble`): guiding lost or stopped while light frames are being
 * taken, an autofocus that failed, and focus drifting (an autofocus star size well above the night's first with the
 * same filter). Each sends a problem, and one "back to normal" when it is over.
 *
 * Off unless a channel or a phone subscribes to `asiair.trouble`. Then, while the Sun is down at the active site, the
 * server keeps listening to each ASIAIR as the Control page does (lib/asiair/live.ts): read-only, nothing is ever sent
 * to the device. During the day, or with no subscriber, it does not listen, and the connections close as they do when
 * the Control page is closed.
 *
 * Two sources, since an ASIAIR does not say everything on its event ports (on firmware 45.21 the guider port sent no
 * guide steps on a whole night):
 * - **Live events**: the guider stopped or lost its lock (from either port), the plan's light exposures, autofocus
 *   results with their star size.
 * - **The Autorun log**, read again every minute while listening: its "Guide star lost" and "no guide star" lines, and
 *   whether the last autofocus worked, for one the live events missed. Star sizes are compared from the live events
 *   only: the log's curve is not in the same units.
 */
import SunCalc from 'suncalc';
import db from '../db.js';
import { log } from '../logger.js';
import { getActiveSite } from '../observingSites.js';
import { activeSiteTimeZone } from '../siteTimeZone.js';
import { observingNightDateKey } from '../telescopeFiles.js';
import { getAllProfiles } from '../telescopes.js';
import { asiairLive, currentAppState, holdAsiairWatch, type AsiairLive, type GuiderState, type RigState } from '../asiair/live.js';
import { sendToChannel, sendToDevice, type DeliveryResult } from './delivery.js';
import { getAlertState, hasAlertListener, listAlertChannels, listAlertDevices, setAlertState } from './store.js';
import { type AlertEvent, type AsiairTrouble, type AsiairTroubleAlertData } from './types.js';

/** Guiding must be out this long, with lights being taken, before it is a problem: a restart or a settle takes less. */
export const GUIDING_GRACE_MS = 3 * 60_000;
/** And back this long before it is over. */
export const GUIDING_BACK_MS = 2 * 60_000;
/** Guide-star losses in the Autorun log within LOSS_WINDOW_MS that make a problem; none for LOSS_QUIET_MS ends it. */
export const LOSSES_NEEDED = 3;
export const LOSS_WINDOW_MS = 10 * 60_000;
export const LOSS_QUIET_MS = 15 * 60_000;
/** An autofocus star size this many times the night's first with the same filter is drifting; under BACK it is over. */
export const DRIFT_RATIO = 1.3;
export const DRIFT_BACK_RATIO = 1.15;
/** After a flip, a slew or an autofocus the guider restarts: no judging for this long. */
const AFTER_MOVE_MS = 5 * 60_000;
/** Problem alerts per telescope, trouble and night, so a cloudy night does not ring all night. */
export const MAX_ALERTS_PER_NIGHT = 3;
const TICK_MS = 30_000;
const RETRY_MS = 15 * 60_000;

// ─── Judging ─────────────────────────────────────────────────────────────────

/** What one telescope's night has shown so far, kept between ticks. */
export interface TroubleTracker {
  night: string;
  /** Since when guiding has been out (or back) with lights being taken. */
  guidingOutSince: number | null;
  guidingBackSince: number | null;
  guidingOutState: string | null;
  /** The night's first autofocus star size, per filter slot. */
  firstHfd: Record<string, number>;
  /** The last autofocus result taken into account, by its time. */
  autofocusAt: number | null;
  /** The last autofocus result taken from the Autorun log, by its time. */
  logAutofocusAt: number | null;
  /** When the night's first light frame was heard: guide-star losses before it are the plan starting, watched by
   *  whoever started it. */
  firstLightAt: number | null;
}

export const newTracker = (night: string): TroubleTracker => ({
  night, guidingOutSince: null, guidingBackSince: null, guidingOutState: null, firstHfd: {}, autofocusAt: null, logAutofocusAt: null, firstLightAt: null,
});

export interface TroubleFinding {
  trouble: AsiairTrouble;
  state: 'problem' | 'clear' | 'mixed';
  data: Pick<AsiairTroubleAlertData, 'guiderState' | 'minutes' | 'losses' | 'hfd' | 'firstHfd'>;
}

/** Whether the plan is taking a light frame now. */
export function takingLights(rig: RigState): boolean {
  const e = rig.exposure;
  if (!e || e.state !== 'running') return false;
  // A plan's lights carry no tag, or "Exposure" on the plan page; centering and autofocus frames are tagged.
  if (e.tag !== null && e.tag !== 'Exposure') return false;
  if (rig.sequence?.state !== 'running') return false;
  const type = rig.progress?.frameType?.toLowerCase() ?? 'light';
  return type === 'light';
}

/** Whether the rig is moving or focusing, or just did: the guider is expected to stop and restart then. */
function moving(rig: RigState, guider: GuiderState, now: number): boolean {
  if (guider.settling) return true;
  if (rig.autofocus?.state === 'running' || rig.goto?.state === 'running' || rig.mount?.slewing) return true;
  return [rig.lastFlipAt, rig.autofocus?.at ?? null, rig.goto?.at ?? null].some(at => at !== null && now - at < AFTER_MOVE_MS);
}

/** Guide-star losses the Autorun log recorded tonight, as times. */
export type LossTimes = number[];

/** The last autofocus the Autorun log recorded tonight. */
export interface LogAutofocus { at: number; ok: boolean }

/**
 * Where each trouble stands now, updating the tracker. `losses` are the times of tonight's guide-star losses in the
 * Autorun log.
 */
export function judgeTrouble(
  tracker: TroubleTracker, guider: GuiderState, rig: RigState, losses: LossTimes, now: number, logged: LogAutofocus | null = null,
): TroubleFinding[] {
  const findings: TroubleFinding[] = [];

  // Guiding: stopped or lost while lights are being taken, from the live state; or star losses piling up in the log.
  const app = currentAppState(guider, now);
  const out = app === 'Stopped' || app === 'LostLock' || (guider.lastStarLostAt !== null && now - guider.lastStarLostAt < 60_000);
  const lights = takingLights(rig);
  if (lights) tracker.firstLightAt ??= now;
  if (lights && out && !moving(rig, guider, now)) {
    tracker.guidingBackSince = null;
    tracker.guidingOutSince ??= now;
    tracker.guidingOutState = app === 'Stopped' || app === 'LostLock' ? app : 'StarLost';
  } else if (lights && app === 'Guiding') {
    tracker.guidingOutSince = null;
    tracker.guidingBackSince ??= now;
  } else if (!lights) {
    tracker.guidingOutSince = null;
  }
  const counted = tracker.firstLightAt === null ? [] : losses.filter(at => at >= tracker.firstLightAt!);
  const recentLosses = counted.filter(at => now - at <= LOSS_WINDOW_MS && at <= now).length;
  const lastLoss = counted.length ? Math.max(...counted) : null;
  const outFor = tracker.guidingOutSince !== null ? now - tracker.guidingOutSince : 0;
  const guidingProblem = outFor >= GUIDING_GRACE_MS || recentLosses >= LOSSES_NEEDED;
  const guidingClear = !guidingProblem
    && tracker.guidingOutSince === null
    && (tracker.guidingBackSince !== null && now - tracker.guidingBackSince >= GUIDING_BACK_MS)
    && (lastLoss === null || now - lastLoss >= LOSS_QUIET_MS);
  findings.push({
    trouble: 'guiding',
    state: guidingProblem ? 'problem' : guidingClear ? 'clear' : 'mixed',
    data: {
      guiderState: outFor >= GUIDING_GRACE_MS ? tracker.guidingOutState : recentLosses >= LOSSES_NEEDED ? 'StarLost' : null,
      minutes: outFor >= GUIDING_GRACE_MS ? Math.round(outFor / 60_000) : null,
      losses: recentLosses >= LOSSES_NEEDED ? recentLosses : null,
      hfd: null,
      firstHfd: null,
    },
  });

  // Autofocus and drift: from the latest autofocus result, once each.
  const af = rig.autofocus;
  const none = { guiderState: null, minutes: null, losses: null, hfd: null, firstHfd: null };
  if (af && af.state !== 'running' && af.at !== tracker.autofocusAt) {
    tracker.autofocusAt = af.at;
    if (af.state === 'failed') {
      findings.push({ trouble: 'autofocus', state: 'problem', data: none });
    } else {
      findings.push({ trouble: 'autofocus', state: 'clear', data: none });
      if (af.hfd !== null && af.hfd > 0) {
        const slot = String(rig.filterSlot ?? '-');
        const first = tracker.firstHfd[slot];
        if (first === undefined) tracker.firstHfd[slot] = af.hfd;
        else {
          const ratio = af.hfd / first;
          findings.push({
            trouble: 'focusDrift',
            state: ratio >= DRIFT_RATIO ? 'problem' : ratio < DRIFT_BACK_RATIO ? 'clear' : 'mixed',
            data: { ...none, hfd: Number(af.hfd.toFixed(2)), firstHfd: Number(first.toFixed(2)) },
          });
        }
      }
    }
  }
  // The log's word on the last autofocus, when it is newer than what was heard live. The same run read twice sends
  // nothing twice: a destination is only told when the trouble's state changes.
  if (logged && logged.at !== tracker.logAutofocusAt && logged.at > (tracker.autofocusAt ?? 0) && rig.autofocus?.state !== 'running') {
    tracker.logAutofocusAt = logged.at;
    findings.push({ trouble: 'autofocus', state: logged.ok ? 'clear' : 'problem', data: none });
  }
  return findings;
}

// ─── Watching and sending ────────────────────────────────────────────────────

/** Whether the Sun is down at the active site (always, when no site is set: better listening than missing a night). */
export function sunDown(now: Date): boolean {
  const site = getActiveSite();
  if (site.latitude === null || site.longitude === null) return true;
  return SunCalc.getPosition(now, site.latitude, site.longitude).altitude < 0;
}

const lossRows = db.prepare<[string, string], { at: string }>(
  "SELECT at FROM asiairEvents WHERE telescopeId = ? AND night = ? AND type IN ('guide_lost', 'guide_no_star')",
);

const autofocusRow = db.prepare<[string, string], { at: string; type: string }>(
  "SELECT at, type FROM asiairEvents WHERE telescopeId = ? AND night = ? AND type IN ('autofocus', 'autofocus_failed') ORDER BY at DESC LIMIT 1",
);

function loggedAutofocus(telescopeId: string, night: string): LogAutofocus | null {
  const row = autofocusRow.get(telescopeId, night);
  return row ? { at: Date.parse(row.at), ok: row.type === 'autofocus' } : null;
}

interface DestinationState {
  night: string;
  /** Per `telescopeId|trouble`: the last thing sent, and how many problems were sent tonight. */
  sent: Record<string, { last: 'alerted' | 'recovered'; problems: number }>;
}

interface Destination {
  id: string;
  send: (event: AlertEvent) => Promise<DeliveryResult>;
}

const stateKey = (id: string) => `asiairTrouble.${id}`;
const retryAfter = new Map<string, number>();
const trackers = new Map<string, TroubleTracker>();

function destinations(): Destination[] {
  return [
    ...listAlertChannels().filter(c => c.enabled && c.events.includes('asiair.trouble'))
      .map(c => ({ id: c.id, send: (e: AlertEvent) => sendToChannel(c, e) })),
    ...listAlertDevices().filter(d => d.enabled && d.events.includes('asiair.trouble'))
      .map(d => ({ id: d.id, send: (e: AlertEvent) => sendToDevice(d, e) })),
  ];
}

/** One telescope as a tick sees it. */
export interface WatchedAsiair {
  telescopeId: string;
  telescopeName: string;
  live: Pick<AsiairLive, 'plan'> & { guider: GuiderState; rig: RigState };
  losses: LossTimes;
  logAutofocus?: LogAutofocus | null;
}

function watchedAsiairs(night: string): WatchedAsiair[] {
  const out: WatchedAsiair[] = [];
  for (const p of getAllProfiles()) {
    if (p.kind !== 'asiair' || !p.hostname || p.archivedAt !== null) continue;
    // Listening as an open Control page does. The Autorun log is read (every minute at most) only while the ASIAIR
    // answers: one that is off costs a connection attempt every ten seconds, not a log read.
    const held = holdAsiairWatch(p.id);
    if (!held) continue;
    const live = held.connected ? asiairLive(p.id) : null;
    out.push({
      telescopeId: p.id,
      telescopeName: p.name,
      live: { plan: live?.plan ?? { target: null } as AsiairLive['plan'], guider: held.guider, rig: held.rig },
      losses: lossRows.all(p.id, night).map(r => Date.parse(r.at)).filter(Number.isFinite),
      logAutofocus: loggedAutofocus(p.id, night),
    });
  }
  return out;
}

/**
 * One pass: judge each ASIAIR and send what has come due. Returns how many messages went out. `load` is replaceable
 * so tests can hand in a rig without a device.
 */
export async function runAsiairTrouble(now: Date, load: (night: string) => WatchedAsiair[] = watchedAsiairs): Promise<number> {
  const targets = destinations();
  if (targets.length === 0) return 0;
  const night = observingNightDateKey(now, activeSiteTimeZone());
  const findingsByScope: Array<{ scope: WatchedAsiair; findings: TroubleFinding[] }> = [];
  for (const scope of load(night)) {
    let tracker = trackers.get(scope.telescopeId);
    if (!tracker || tracker.night !== night) trackers.set(scope.telescopeId, tracker = newTracker(night));
    findingsByScope.push({ scope, findings: judgeTrouble(tracker, scope.live.guider, scope.live.rig, scope.losses, now.getTime(), scope.logAutofocus ?? null) });
  }

  let sent = 0;
  for (const dest of targets) {
    if ((retryAfter.get(dest.id) ?? 0) > now.getTime()) continue;
    const stored = getAlertState<DestinationState>(stateKey(dest.id));
    const state: DestinationState = stored && stored.night === night ? stored : { night, sent: {} };
    let failed = false;
    for (const { scope, findings } of findingsByScope) {
      for (const f of findings) {
        const key = `${scope.telescopeId}|${f.trouble}`;
        const before = state.sent[key];
        const kind = f.state === 'problem' && before?.last !== 'alerted' && (before?.problems ?? 0) < MAX_ALERTS_PER_NIGHT ? 'problem'
          : f.state === 'clear' && before?.last === 'alerted' ? 'recovered'
            : null;
        if (!kind || failed) continue;
        const event: AlertEvent = {
          type: 'asiair.trouble',
          occurredAt: now.toISOString(),
          data: {
            kind, trouble: f.trouble, telescopeId: scope.telescopeId, telescopeName: scope.telescopeName, night,
            target: scope.live.rig.progress?.target ?? scope.live.plan.target ?? null, ...f.data,
          },
        };
        const outcome = await dest.send(event);
        if (outcome.ok) {
          state.sent[key] = { last: kind === 'problem' ? 'alerted' : 'recovered', problems: (before?.problems ?? 0) + (kind === 'problem' ? 1 : 0) };
          sent++;
        } else {
          failed = true;
        }
      }
    }
    setAlertState(stateKey(dest.id), state);
    if (failed) retryAfter.set(dest.id, now.getTime() + RETRY_MS);
    else retryAfter.delete(dest.id);
  }
  return sent;
}

let interval: ReturnType<typeof setInterval> | null = null;
let running = false;

async function tick(): Promise<void> {
  if (running || !hasAlertListener('asiair.trouble')) return;
  const now = new Date();
  // During the day nothing is asked, so the connections close on their own after a minute and a half.
  if (!sunDown(now)) return;
  running = true;
  try {
    await runAsiairTrouble(now);
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[alerts] ASIAIR trouble check failed');
  } finally {
    running = false;
  }
}

export function startAsiairTroubleScheduler(): void {
  stopAsiairTroubleScheduler();
  interval = setInterval(() => { void tick(); }, TICK_MS);
  interval.unref();
}

export function stopAsiairTroubleScheduler(): void {
  if (interval) clearInterval(interval);
  interval = null;
}

/** Tests drive the check directly. */
export function _resetAsiairTroubleForTests(): void {
  retryAfter.clear();
  trackers.clear();
}

