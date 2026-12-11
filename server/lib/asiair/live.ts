/**
 * An ASIAIR night while it happens, for the Control page. Read-only: Nebulis listens, the ASIAIR app keeps the controls.
 *
 * Three sources, each what it is good at:
 *
 * - **The plan**, from the Autorun log of the night under way (captureLog.ts reads it into asiairEvents): the target,
 *   the batch and how far it has got, autofocus, flips, problems. Read again at most every LOG_EVERY_MS while someone
 *   watches, so it is as fresh as the ASIAIR's last line, and its problems reach the logbook during the night.
 * - **The guider**, port 4400: the ASIAIR's guider speaks PHD2's event-server protocol (one JSON object per line). Its
 *   GuideStep, StarLost, Settle*, AppState and GuidingStopped events give guiding as it happens.
 * - **The imager**, port 4700: it pushes events unasked. Seen on a real one (firmware 45.21): Temperature and CoolerPower
 *   (`value`), Station (Wi-Fi `sig_lev`), PiStatus (`temp`, `is_undervolt`, `is_overtemp`), and the rotator's own angle
 *   in CAAMove (`current_angle`). SolveAngleUpdate also has a `current_angle`, but it is a solved sky angle.
 *   During a plan it also says, as it happens, what the log only says a minute later (recorded over a whole night,
 *   2026-12-02): the plan's progress (Sequence, Target), each exposure (Exposure), each saved file (SaveImage), plate
 *   solves (PlateSolve), centering and the flip's slew (AutoGoto), autofocus (AutoFocus), the focuser and the wheel
 *   (FocuserMove, WheelMove), the guider's restarts and settles (RestartGuide, Settle, LoopingFrames) and alerts.
 * - **The mount**, from both ports: ScopeTrack, ScopeGoto and ScopeHome on 4400 (`RA` hours, `Dec` degrees), ScopeGoto's
 *   `cur_ra_dec` on 4700.
 *
 * Nothing is ever written to either socket. A telescope's two connections open when its live state is first asked for
 * and close IDLE_MS after it was last asked for, so they only exist while a Control page is open on it.
 */
import net from 'net';
import db from '../db.js';
import { log } from '../logger.js';
import { getProfileById, type TelescopeProfile } from '../telescopes.js';
import { syncAsiairLogs } from './captureLog.js';
import { PROBLEM_TYPES, type AutorunEventType } from './logParse.js';

export const IMAGER_PORT = 4700;
export const GUIDER_PORT = 4400;
const IDLE_MS = 90_000;
const LOG_EVERY_MS = 60_000;
/** Guide steps kept for the chart: an hour at the usual exposures. */
const STEPS_KEPT = 720;
const EVENTS_SEEN_KEPT = 60;
/** A connection silent this long is dead: a live ASIAIR closes an idle client every 16 s or so. */
const SILENT_MS = 30_000;

// ─── Guider: PHD2 events ─────────────────────────────────────────────────────

export interface GuideStep {
  /** When it was received, ms since the epoch. */
  at: number;
  /** Raw RA and Dec offset in guide-camera pixels; null when the star was lost. */
  ra: number | null;
  dec: number | null;
  starLost: boolean;
}

export interface GuiderState {
  /** PHD2's app state: Guiding, Stopped, Looping, Calibrating, LostLock, Paused, Selected, or Starting (the plan
   *  restarting guiding, from the imager port). Null until heard. */
  appState: string | null;
  /** When an event last said or confirmed it. */
  appStateAt: number | null;
  settling: boolean;
  steps: GuideStep[];
  lastStarLostAt: number | null;
  lastSettle: { at: number; ok: boolean; error: string | null } | null;
  lastDitherAt: number | null;
  /** A message the guider raised (PHD2 `Alert`). */
  lastAlert: { at: number; message: string } | null;
}

export const emptyGuider = (): GuiderState => ({
  appState: null, appStateAt: null, settling: false, steps: [], lastStarLostAt: null, lastSettle: null, lastDitherAt: null, lastAlert: null,
});

const numberOf = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Apply one guider event. Unknown events change nothing: the ASIAIR's guider may send more than PHD2 documents. */
export function applyGuiderEvent(state: GuiderState, ev: Record<string, unknown>, at: number): GuiderState {
  const push = (step: GuideStep) => {
    state.steps.push(step);
    if (state.steps.length > STEPS_KEPT) state.steps.splice(0, state.steps.length - STEPS_KEPT);
  };
  const prior = state.appState;
  switch (ev.Event) {
    case 'AppState':
      state.appState = typeof ev.State === 'string' ? ev.State : state.appState;
      break;
    case 'GuideStep':
      state.appState = 'Guiding';
      push({ at, ra: numberOf(ev.RADistanceRaw), dec: numberOf(ev.DECDistanceRaw ?? ev.DecDistanceRaw), starLost: false });
      break;
    case 'StarLost':
      state.lastStarLostAt = at;
      push({ at, ra: null, dec: null, starLost: true });
      break;
    case 'StartGuiding':
      state.appState = 'Guiding';
      break;
    case 'GuidingStopped':
      state.appState = 'Stopped';
      state.settling = false;
      break;
    case 'Paused':
      state.appState = 'Paused';
      break;
    case 'Resumed':
      state.appState = 'Guiding';
      break;
    case 'LockPositionLost':
      state.appState = 'LostLock';
      break;
    case 'StartCalibration':
      state.appState = 'Calibrating';
      break;
    case 'LoopingExposures':
      if (state.appState !== 'Guiding') state.appState = 'Looping';
      break;
    case 'SettleBegin':
    case 'Settling':
      state.settling = true;
      break;
    case 'SettleDone':
      state.settling = false;
      state.lastSettle = { at, ok: ev.Status === 0, error: typeof ev.Error === 'string' && ev.Error ? ev.Error : null };
      break;
    case 'GuidingDithered':
      state.lastDitherAt = at;
      break;
    case 'Alert':
      if (typeof ev.Msg === 'string') state.lastAlert = { at, message: ev.Msg };
      break;
  }
  if (state.appState !== prior || ev.Event === 'GuideStep' || ev.Event === 'LoopingExposures' || ev.Event === 'AppState') state.appStateAt = at;
  return state;
}

/**
 * The guider as the imager port tells it: the plan restarting guiding (RestartGuide), settling after a slew, a flip or a
 * dither (Settle), and looping for a guide star (LoopingFrames). Heard on a real night when the guider port said nothing.
 */
export function applyImagerGuideEvent(state: GuiderState, ev: Record<string, unknown>, at: number): GuiderState {
  const error = typeof ev.error === 'string' && ev.error ? ev.error : null;
  const set = (appState: string) => { state.appState = appState; state.appStateAt = at; };
  switch (`${String(ev.Event)}:${String(ev.state)}`) {
    case 'RestartGuide:start': set('Starting'); break;
    case 'RestartGuide:complete': set('Guiding'); break;
    case 'RestartGuide:fail':
      set('Stopped');
      state.settling = false;
      state.lastSettle = { at, ok: false, error };
      break;
    case 'Settle:guide_settling': state.settling = true; set('Guiding'); break;
    case 'Settle:complete':
      state.settling = false;
      state.lastSettle = { at, ok: true, error: null };
      set('Guiding');
      break;
    case 'Settle:fail':
      state.settling = false;
      state.lastSettle = { at, ok: false, error };
      break;
    case 'LoopingFrames:start': if (state.appState !== 'Guiding') set('Looping'); break;
    case 'LoopingFrames:fail':
      set('Stopped');
      state.lastSettle = { at, ok: false, error };
      break;
  }
  return state;
}

/** States that only last while events keep confirming them: looping sends one per frame, a restart ends within a minute. */
const TRANSIENT_GUIDER_STATES: ReadonlySet<string> = new Set(['Looping', 'Starting', 'Calibrating', 'Selected']);
const TRANSIENT_STALE_MS = 2 * 60_000;

/** The app state to show: a passing one nothing has confirmed for two minutes is no longer known. */
export function currentAppState(state: GuiderState, now: number): string | null {
  if (state.appState && TRANSIENT_GUIDER_STATES.has(state.appState) && (state.appStateAt === null || now - state.appStateAt > TRANSIENT_STALE_MS)) return null;
  return state.appState;
}

export interface GuideFigures {
  /** RMS over the last `windowMin` minutes of guided steps, in arc-seconds when the pixel scale is known, else pixels. */
  rmsRa: number | null;
  rmsDec: number | null;
  rmsTotal: number | null;
  steps: number;
  starLost: number;
}

export function recentGuiding(steps: GuideStep[], now: number, scale: number | null, windowMin = 10): GuideFigures {
  const recent = steps.filter(s => now - s.at <= windowMin * 60_000);
  const ok = recent.filter(s => s.ra !== null && s.dec !== null);
  const k = scale ?? 1;
  const rms = (v: number[]) => {
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    return Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length) * k;
  };
  const enough = ok.length >= 5;
  const rmsRa = enough ? rms(ok.map(s => s.ra as number)) : null;
  const rmsDec = enough ? rms(ok.map(s => s.dec as number)) : null;
  return {
    rmsRa, rmsDec, rmsTotal: rmsRa !== null && rmsDec !== null ? Math.hypot(rmsRa, rmsDec) : null,
    steps: recent.length, starLost: recent.filter(s => s.starLost).length,
  };
}

// ─── Imager ──────────────────────────────────────────────────────────────────

export interface ImagerState {
  temperatureC: number | null;
  coolerPowerPct: number | null;
  signalDbm: number | null;
  firmware: number | null;
  /** The ASIAIR's own computer: CPU temperature and power warnings. */
  piTempC: number | null;
  piWarning: 'undervolt' | 'overtemp' | 'overcurrent' | null;
  /** The rotator's mechanical angle while it moves (CAAMove). Not the camera angle the plan asks for. */
  rotatorDeg: number | null;
  updatedAt: number | null;
  /** The last alert the ASIAIR raised (`Alert`, e.g. too many connections). */
  lastAlert: { at: number; message: string } | null;
}

export const emptyImager = (): ImagerState => ({ temperatureC: null, coolerPowerPct: null, signalDbm: null, firmware: null, piTempC: null, piWarning: null, rotatorDeg: null, updatedAt: null, lastAlert: null });

export function applyImagerEvent(state: ImagerState, ev: Record<string, unknown>, at: number): ImagerState {
  const value = (...keys: string[]) => {
    for (const k of keys) {
      const n = numberOf(ev[k]);
      if (n !== null) return n;
    }
    return null;
  };
  switch (ev.Event) {
    case 'Temperature':
      state.temperatureC = value('value', 'temperature', 'temp') ?? state.temperatureC;
      state.updatedAt = at;
      break;
    case 'CoolerPower':
      state.coolerPowerPct = value('value', 'power', 'percent') ?? state.coolerPowerPct;
      state.updatedAt = at;
      break;
    case 'Station':
      state.signalDbm = value('sig_lev') ?? state.signalDbm;
      break;
    case 'Version':
      state.firmware = value('firmware_ver_int') ?? state.firmware;
      break;
    case 'PiStatus':
      state.piTempC = value('temp') ?? state.piTempC;
      state.piWarning = ev.is_undervolt === true ? 'undervolt' : ev.is_overtemp === true ? 'overtemp' : ev.is_over_current === true ? 'overcurrent' : null;
      break;
    // SolveAngleUpdate's current_angle is a solved sky angle, not the rotator's: left out.
    case 'CAAMove':
      state.rotatorDeg = value('current_angle') ?? state.rotatorDeg;
      break;
    case 'Alert':
      if (typeof ev.Msg === 'string' && ev.Msg) state.lastAlert = { at, message: ev.Msg };
      break;
  }
  return state;
}

// ─── The rig during a plan, live ─────────────────────────────────────────────

export interface RigState {
  /** Where the plan is, from Sequence and Target. Counters are the ASIAIR's own, so a missed event costs nothing. */
  progress: {
    target: string | null;
    targetIndex: number | null;
    targets: number | null;
    frameType: string | null;
    /** Frames done and asked for, for this target and for the whole plan. */
    done: number | null;
    total: number | null;
    planDone: number | null;
    planTotal: number | null;
    at: number;
  } | null;
  /** The plan's state as last said: running, failed (with the ASIAIR's reason) or ended. */
  sequence: { state: 'running' | 'failed' | 'ended'; error: string | null; at: number } | null;
  /** The exposure under way or last taken: what it is for (`tag`: Exposure, Exposure-AutoGoto, AutoFocus...), length, start. */
  exposure: { page: string | null; tag: string | null; seconds: number | null; startedAt: number; state: 'running' | 'complete' | 'failed' } | null;
  lastFile: { name: string; at: number } | null;
  /** The last plate solve, and how many failed in a row before now. */
  solve: { at: number; ok: boolean; stars: number | null; error: string | null; failsInRow: number } | null;
  /** Centering or the flip's slew (AutoGoto): `attempts` is the ASIAIR's count of tries. */
  goto: { kind: 'center' | 'flip'; state: 'running' | 'complete' | 'failed'; attempts: number | null; error: string | null; at: number } | null;
  lastFlipAt: number | null;
  autofocus: { state: 'running' | 'complete' | 'failed'; position: number | null; hfd: number | null; at: number } | null;
  focuserPosition: number | null;
  filterSlot: number | null;
  /** The camera angle the plan sends the rotator to (AutoGoto `target_angle`, the CAA's "target angle"). */
  rotatorTargetDeg: number | null;
  mount: { raHours: number | null; decDeg: number | null; tracking: boolean | null; slewing: boolean; home: boolean; at: number } | null;
}

export const emptyRig = (): RigState => ({
  progress: null, sequence: null, exposure: null, lastFile: null, solve: null, goto: null, lastFlipAt: null, autofocus: null,
  focuserPosition: null, filterSlot: null, rotatorTargetDeg: null, mount: null,
});

const pair = (v: unknown): [number, number] | null =>
  Array.isArray(v) && v.length >= 2 && numberOf(v[0]) !== null && numberOf(v[1]) !== null ? [v[0] as number, v[1] as number] : null;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});

/** Apply one event from either port to the rig. Unknown events and states change nothing. */
export function applyRigEvent(rig: RigState, ev: Record<string, unknown>, at: number): RigState {
  const state = typeof ev.state === 'string' ? ev.state : null;
  const error = typeof ev.error === 'string' && ev.error ? ev.error : null;
  // An exposure the rig moved on from (a slew for centering or the flip, a failed plan) is over even when its
  // `complete` never came: on a real night the flip interrupted a light and no event ever closed it.
  const interrupt = () => { if (rig.exposure?.state === 'running') rig.exposure = { ...rig.exposure, state: 'failed' }; };
  const mount = (patch: Partial<NonNullable<RigState['mount']>>) => {
    rig.mount = { raHours: null, decDeg: null, tracking: null, slewing: false, home: false, ...rig.mount, ...patch, at };
  };
  switch (ev.Event) {
    case 'Sequence':
    case 'Target': {
      const progress = obj(ev.progress);
      if (Object.keys(progress).length > 0) {
        const target = obj(progress.cur_target);
        const seq = obj(progress.cur_seq);
        const plan = obj(progress.cur_plan);
        const targets = obj(progress.targets);
        const summary = obj(ev.frame_summary);
        const named = obj(ev.target);
        rig.progress = {
          target: typeof target.target_name === 'string' ? target.target_name : null,
          targetIndex: numberOf(named.current_index) ?? numberOf(target.id),
          targets: numberOf(targets.total) ?? numberOf(named.total),
          frameType: typeof seq.frame_type === 'string' ? seq.frame_type : null,
          done: numberOf(target.lapse),
          total: numberOf(target.total),
          planDone: numberOf(summary.complete_num) ?? numberOf(plan.lapse),
          planTotal: numberOf(summary.total) ?? numberOf(plan.total),
          at,
        };
        if (progress.plan_end === true) rig.sequence = { state: 'ended', error: null, at };
      }
      if (ev.Event === 'Sequence' && state === 'fail') { rig.sequence = { state: 'failed', error, at }; interrupt(); }
      else if (state === 'start' || state === 'frame_start' || state === 'frame_complete') {
        if (rig.sequence?.state !== 'ended' || state === 'start') rig.sequence = { state: 'running', error: null, at };
      }
      break;
    }
    case 'Exposure':
      if (state === 'start') {
        const us = numberOf(ev.exp_us);
        const page = typeof ev.page === 'string' ? ev.page : null;
        // A plan's light frames carry no tag; centering, autofocus and flip exposures do.
        const tag = typeof ev.tag === 'string' ? ev.tag : page === 'plan' ? 'Exposure' : null;
        // Nothing is exposed while the mount slews: a missed ScopeGoto complete must not leave it slewing.
        if (rig.mount?.slewing) rig.mount = { ...rig.mount, slewing: false };
        rig.exposure = {
          page, tag,
          seconds: us === null ? null : us / 1e6, startedAt: at, state: 'running',
        };
      } else if (rig.exposure && (state === 'complete' || state === 'fail')) {
        rig.exposure.state = state === 'complete' ? 'complete' : 'failed';
      }
      break;
    case 'SaveImage':
      if (state === 'complete' && typeof ev.filename === 'string') rig.lastFile = { name: ev.filename, at };
      break;
    case 'PlateSolve':
      // An aborted solve was interrupted (the plan moved on), not failed.
      if (state === 'complete' || (state === 'fail' && ev.code !== 253)) {
        const result = obj(ev.result);
        const ok = state === 'complete';
        rig.solve = { at, ok, stars: numberOf(result.star_number), error, failsInRow: ok ? 0 : (rig.solve && !rig.solve.ok ? rig.solve.failsInRow : 0) + 1 };
      }
      break;
    case 'AutoGoto': {
      const flip = ev.func === 'merid_flip';
      if (state === 'start') {
        interrupt();
        rig.goto = { kind: flip ? 'flip' : 'center', state: 'running', attempts: null, error: null, at };
        const angle = numberOf(ev.target_angle);
        if (angle !== null) rig.rotatorTargetDeg = angle;
      } else if (rig.goto && (state === 'working' || state === 'complete' || state === 'fail')) {
        rig.goto = {
          ...rig.goto, at, attempts: numberOf(ev.count) ?? rig.goto.attempts,
          state: state === 'working' ? 'running' : state === 'complete' ? 'complete' : 'failed', error: state === 'fail' ? error : null,
        };
      }
      break;
    }
    case 'MeridianFlip':
      if (state === 'complete') {
        rig.lastFlipAt = at;
        if (rig.goto?.kind === 'flip') rig.goto = { ...rig.goto, state: 'complete', at };
      }
      break;
    case 'AutoFocus': {
      const point = pair(obj(ev.result).last_point);
      if (state === 'start' || state === 'working') rig.autofocus = { state: 'running', position: null, hfd: null, at: rig.autofocus?.state === 'running' ? rig.autofocus.at : at };
      else if (state === 'complete') rig.autofocus = { state: 'complete', position: point?.[0] ?? null, hfd: point?.[1] ?? null, at };
      else if (state === 'fail') rig.autofocus = { state: 'failed', position: null, hfd: null, at };
      if (point) rig.focuserPosition = point[0];
      break;
    }
    case 'FocuserMove':
      rig.focuserPosition = numberOf(ev.current) ?? rig.focuserPosition;
      break;
    case 'WheelMove':
      if (state === 'complete') rig.filterSlot = numberOf(ev.position) ?? rig.filterSlot;
      break;
    case 'ScopeTrack':
      if (state === 'on' || state === 'off') mount({ tracking: state === 'on', home: false });
      break;
    case 'ScopeGoto': {
      const raDec = pair(ev.cur_ra_dec) ?? (numberOf(ev.RA) !== null && numberOf(ev.Dec) !== null ? [ev.RA as number, ev.Dec as number] as [number, number] : null);
      mount({ ...(raDec ? { raHours: raDec[0], decDeg: raDec[1] } : {}), slewing: state === 'working', home: false });
      break;
    }
    case 'ScopeHome': {
      const ra = numberOf(ev.RA);
      const dec = numberOf(ev.Dec);
      mount({ ...(ra !== null && dec !== null ? { raHours: ra, decDeg: dec } : {}), slewing: state === 'working', home: state === 'complete', ...(state === 'complete' ? { tracking: false } : {}) });
      break;
    }
  }
  return rig;
}

// ─── The plan, from the night's Autorun log ─────────────────────────────────

export interface PlanRow { at: string; type: AutorunEventType; target: string | null; message: string; data: Record<string, unknown> }

export interface PlanState {
  night: string | null;
  target: string | null;
  /** The last thing the log says: a target under way (true), or its run finished, paused or stopped (false). */
  running: boolean;
  batch: { count: number; exposureSec: number | null; frameType: string; done: number } | null;
  lastFrameAt: string | null;
  lastLineAt: string | null;
  lights: number;
  integrationSec: number;
  lastAutofocus: { at: string; position: number | null; temperatureC: number | null } | null;
  flips: number;
  lastFlipAt: string | null;
  problems: number;
  /** Where the mount was last sent or solved, and whether it tracks. From the log, so as of its last line about it. */
  mount: { raHours: number | null; decDeg: number | null; solved: boolean; at: string | null; tracking: boolean | null; home: boolean };
  /** The filter wheel's filter after its last change, or null when the night's log never changed it. */
  filter: string | null;
  /** The camera angle the rotator was last sent to (`CAA starts rotating … target angle`). */
  rotatorDeg: number | null;
  /** The latest events worth reading, newest first. */
  recent: PlanRow[];
}

const QUIET: ReadonlySet<AutorunEventType> = new Set<AutorunEventType>(['light', 'flat', 'center', 'guide_settle_failed', 'guide_start', 'guide_stop', 'slew', 'solve', 'tracking']);

/** What a night's Autorun events (oldest first) say about where the plan is. */
export function planState(night: string | null, rows: PlanRow[]): PlanState {
  const state: PlanState = {
    night, target: null, running: false, batch: null, lastFrameAt: null, lastLineAt: rows.at(-1)?.at ?? null,
    lights: 0, integrationSec: 0, lastAutofocus: null, flips: 0, lastFlipAt: null, problems: 0,
    mount: { raHours: null, decDeg: null, solved: false, at: null, tracking: null, home: false }, filter: null, rotatorDeg: null, recent: [],
  };
  for (const r of rows) {
    switch (r.type) {
      case 'target':
        state.target = r.target;
        state.running = true;
        state.batch = null;
        break;
      case 'run_end':
      case 'shutdown':
        state.running = false;
        break;
      case 'shooting':
        state.batch = {
          count: Number(r.data.count) || 0,
          exposureSec: numberOf(r.data.exposureSec),
          frameType: typeof r.data.frameType === 'string' ? r.data.frameType : 'light',
          done: 0,
        };
        break;
      case 'light':
      case 'flat': {
        const index = Number(r.data.index) || 0;
        if (state.batch) state.batch.done = Math.max(state.batch.done, index);
        state.lastFrameAt = r.at;
        if (r.type === 'light') {
          state.lights++;
          state.integrationSec += Number(r.data.exposureSec) || 0;
        }
        break;
      }
      case 'autofocus':
        state.lastAutofocus = { at: r.at, position: numberOf(r.data.position), temperatureC: numberOf(r.data.temperatureC) };
        break;
      case 'flip':
        state.flips++;
        state.lastFlipAt = r.at;
        break;
      case 'slew':
      case 'solve':
        state.mount = { ...state.mount, raHours: numberOf(r.data.raHours), decDeg: numberOf(r.data.decDeg), solved: r.type === 'solve', at: r.at, home: false };
        // A solve's Angle is the sky's position angle, not the rotator's (180° and more apart on a real night): left out.
        break;
      case 'tracking':
        state.mount.tracking = r.data.on === true;
        break;
      case 'home':
        state.mount = { ...state.mount, home: true, tracking: false, at: r.at };
        break;
      case 'filter':
        state.filter = typeof r.data.to === 'string' ? r.data.to : state.filter;
        break;
      case 'rotate':
        state.rotatorDeg = numberOf(r.data.toDeg) ?? state.rotatorDeg;
        break;
    }
    if (PROBLEM_TYPES.has(r.type)) state.problems++;
  }
  state.recent = rows.filter(r => !QUIET.has(r.type)).slice(-15).reverse();
  return state;
}

/** A log whose last line is older than this is a past night, not the plan under way. */
const PLAN_STALE_MS = 18 * 60 * 60_000;

export const planIsCurrent = (lastAt: string, now: number): boolean => now - Date.parse(lastAt) <= PLAN_STALE_MS;

function readPlan(telescopeId: string): PlanState {
  const latest = db.prepare<[string], { night: string; at: string }>('SELECT night, at FROM asiairEvents WHERE telescopeId = ? ORDER BY at DESC LIMIT 1').get(telescopeId);
  const night = latest && planIsCurrent(latest.at, Date.now()) ? latest.night : null;
  if (!night) return planState(null, []);
  const rows = db.prepare<[string, string], { at: string; type: AutorunEventType; target: string | null; message: string; dataJson: string }>(
    'SELECT at, type, target, message, dataJson FROM asiairEvents WHERE telescopeId = ? AND night = ? ORDER BY at, file, seq',
  ).all(telescopeId, night);
  return planState(night, rows.map(r => {
    let data: Record<string, unknown> = {};
    try { data = JSON.parse(r.dataJson) as Record<string, unknown>; } catch { /* keep empty */ }
    return { at: r.at, type: r.type, target: r.target, message: r.message, data };
  }));
}

/** The pier side at the start of the latest guiding run, from its guide log header. */
function lastPierSide(telescopeId: string): { side: string; at: string } | null {
  const r = db.prepare<[string], { pierSide: string | null; startAt: string }>(
    'SELECT pierSide, startAt FROM asiairGuideRuns WHERE telescopeId = ? AND pierSide IS NOT NULL ORDER BY startAt DESC LIMIT 1',
  ).get(telescopeId);
  return r?.pierSide ? { side: r.pierSide, at: r.startAt } : null;
}

/** The guide camera's pixel scale, from the latest guide log read: PHD2's events give offsets in pixels. */
function guidePixelScale(telescopeId: string): number | null {
  return db.prepare<[string], { pixelScale: number | null }>(
    'SELECT pixelScale FROM asiairGuideRuns WHERE telescopeId = ? AND pixelScale IS NOT NULL ORDER BY startAt DESC LIMIT 1',
  ).get(telescopeId)?.pixelScale ?? null;
}

// ─── Connections ─────────────────────────────────────────────────────────────

interface PortLink {
  socket: net.Socket | null;
  connected: boolean;
  lastLineAt: number | null;
  error: string | null;
  retryTimer: NodeJS.Timeout | null;
}

interface Watch {
  id: string;
  host: string;
  lastAskedAt: number;
  imager: ImagerState;
  guider: GuiderState;
  rig: RigState;
  ports: Record<number, PortLink>;
  /** Event names heard and how often, so an unknown one can be found and read. */
  seen: Map<string, number>;
  logReadAt: number;
  logReading: boolean;
  idleTimer: NodeJS.Timeout;
}

const watches = new Map<string, Watch>();

function connect(w: Watch, port: number): void {
  const link = w.ports[port];
  if (link.socket || watches.get(w.id) !== w) return;
  const socket = net.createConnection({ host: w.host, port });
  link.socket = socket;
  socket.setEncoding('utf8');
  socket.setKeepAlive(true, 10_000);
  socket.setTimeout(SILENT_MS);
  let buf = '';
  socket.on('connect', () => { link.connected = true; link.error = null; });
  socket.on('data', (chunk: string) => {
    buf += chunk;
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      link.lastLineAt = Date.now();
      let ev: Record<string, unknown>;
      try { ev = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
      const name = typeof ev.Event === 'string' ? `${port}:${ev.Event}` : `${port}:(reply)`;
      w.seen.set(name, (w.seen.get(name) ?? 0) + 1);
      if (w.seen.size > EVENTS_SEEN_KEPT) w.seen.delete(w.seen.keys().next().value as string);
      const at = Date.now();
      if (port === GUIDER_PORT) applyGuiderEvent(w.guider, ev, at);
      else {
        applyImagerEvent(w.imager, ev, at);
        applyImagerGuideEvent(w.guider, ev, at);
      }
      applyRigEvent(w.rig, ev, at);
    }
    if (buf.length > 1_000_000) buf = '';
  });
  // The ASIAIR closes a client that sends nothing after about 16 s, so a connection silent for longer is dead without
  // having been closed (seen on a real night: the guider port went quiet at 20:03 and stayed open until morning).
  socket.on('timeout', () => drop(new Error(`no data for ${SILENT_MS / 1000} s`), 1_000));
  const drop = (err?: Error, retryMs?: number) => {
    if (link.socket !== socket) return;
    link.socket = null;
    link.connected = false;
    if (err) link.error = err.message;
    socket.destroy();
    // The ASIAIR closes a client that sends nothing after about 16 s (seen on firmware 45.21). Nebulis still sends nothing:
    // it comes straight back, so only a second or two of events a quarter-minute is missed. A refused connection (the
    // ASIAIR off) is tried again more slowly.
    if (watches.get(w.id) === w && !link.retryTimer) {
      link.retryTimer = setTimeout(() => { link.retryTimer = null; connect(w, port); }, retryMs ?? (err ? 10_000 : 1_000));
      link.retryTimer.unref?.();
    }
  };
  socket.on('error', err => drop(err));
  socket.on('close', () => drop());
}

function stop(telescopeId: string): void {
  const w = watches.get(telescopeId);
  if (!w) return;
  watches.delete(telescopeId);
  clearTimeout(w.idleTimer);
  for (const link of Object.values(w.ports)) {
    if (link.retryTimer) clearTimeout(link.retryTimer);
    link.socket?.destroy();
    link.socket = null;
    link.connected = false;
  }
  log.info({ telescopeId }, '[asiair-live] stopped listening');
}

function watch(profile: TelescopeProfile): Watch {
  // A changed address in Settings: leave the old one and listen on the new one.
  if (watches.get(profile.id) && watches.get(profile.id)?.host !== profile.hostname) stop(profile.id);
  let w = watches.get(profile.id);
  const armIdle = () => setTimeout(() => {
    const cur = watches.get(profile.id);
    if (cur && Date.now() - cur.lastAskedAt >= IDLE_MS) stop(profile.id);
    else if (cur) cur.idleTimer = armIdle();
  }, IDLE_MS);
  if (!w) {
    const port = (): PortLink => ({ socket: null, connected: false, lastLineAt: null, error: null, retryTimer: null });
    w = {
      id: profile.id, host: profile.hostname, lastAskedAt: Date.now(), imager: emptyImager(), guider: emptyGuider(), rig: emptyRig(),
      ports: { [IMAGER_PORT]: port(), [GUIDER_PORT]: port() }, seen: new Map(), logReadAt: 0, logReading: false,
      idleTimer: armIdle(),
    };
    w.idleTimer.unref?.();
    watches.set(profile.id, w);
    log.info({ telescope: profile.name }, '[asiair-live] listening');
    connect(w, IMAGER_PORT);
    connect(w, GUIDER_PORT);
  }
  w.lastAskedAt = Date.now();
  return w;
}

function refreshLog(w: Watch, profile: TelescopeProfile): void {
  if (w.logReading || Date.now() - w.logReadAt < LOG_EVERY_MS) return;
  w.logReading = true;
  syncAsiairLogs(profile)
    .catch(err => log.warn({ err: err instanceof Error ? err.message : String(err) }, '[asiair-live] log read failed'))
    .finally(() => { w.logReading = false; w.logReadAt = Date.now(); });
}

export interface AsiairLive {
  host: string | null;
  imager: ImagerState & { connected: boolean; error: string | null };
  guider: {
    connected: boolean;
    error: string | null;
    appState: string | null;
    appStateAt: number | null;
    settling: boolean;
    pixelScale: number | null;
    /** Over the last ten minutes. */
    recent: GuideFigures;
    /** [ms since epoch, RA, Dec (″ with a known scale, else px), star lost 0/1], the last hour. */
    steps: [number, number | null, number | null, number][];
    lastStarLostAt: number | null;
    lastSettle: GuiderState['lastSettle'];
    lastDitherAt: number | null;
    lastAlert: GuiderState['lastAlert'];
  };
  plan: PlanState;
  /** What the imager and the mount said as it happened; null when nothing was heard since the page opened. */
  rig: RigState;
  /** When this answer was made, so the page can say how long the exposure has run. */
  now: number;
  /** East or West at the latest guiding start (PHD2 log header). */
  pierSide: { side: string; at: string } | null;
  logReadAt: number | null;
  /** Event names heard on each port, with counts. */
  heard: Record<string, number>;
}

/** The live state of an ASIAIR, opening the connections if this is the first ask. Null for another kind of telescope. */
export function asiairLive(telescopeId: string): AsiairLive | null {
  const profile = getProfileById(telescopeId);
  if (!profile || profile.kind !== 'asiair') return null;
  const plan = readPlan(telescopeId);
  const scale = guidePixelScale(telescopeId);
  if (!profile.hostname) {
    return {
      host: null, imager: { ...emptyImager(), connected: false, error: null },
      guider: { connected: false, error: null, appState: null, appStateAt: null, settling: false, pixelScale: scale, recent: recentGuiding([], Date.now(), scale), steps: [], lastStarLostAt: null, lastSettle: null, lastDitherAt: null, lastAlert: null },
      plan, rig: emptyRig(), now: Date.now(), pierSide: lastPierSide(telescopeId), logReadAt: null, heard: {},
    };
  }
  const w = watch(profile);
  refreshLog(w, profile);
  const k = scale ?? 1;
  const now = Date.now();
  return {
    host: w.host,
    imager: { ...w.imager, connected: w.ports[IMAGER_PORT].connected, error: w.ports[IMAGER_PORT].error },
    guider: {
      connected: w.ports[GUIDER_PORT].connected,
      error: w.ports[GUIDER_PORT].error,
      appState: currentAppState(w.guider, now),
      appStateAt: w.guider.appStateAt,
      settling: w.guider.settling,
      pixelScale: scale,
      recent: recentGuiding(w.guider.steps, now, scale),
      steps: w.guider.steps.map(s => [s.at, s.ra === null ? null : s.ra * k, s.dec === null ? null : s.dec * k, s.starLost ? 1 : 0]),
      lastStarLostAt: w.guider.lastStarLostAt,
      lastSettle: w.guider.lastSettle,
      lastDitherAt: w.guider.lastDitherAt,
      lastAlert: w.guider.lastAlert,
    },
    plan,
    rig: w.rig,
    now,
    pierSide: lastPierSide(telescopeId),
    logReadAt: w.logReadAt || null,
    heard: Object.fromEntries(w.seen),
  };
}

/**
 * Keep listening to an ASIAIR, as an open Control page does, without reading its logs (the alerts do this all night, and
 * an ASIAIR that is off must not cost a log read a minute). Returns the guider and rig as heard, and whether the imager
 * port is connected. Null for another kind of telescope or one with no address.
 */
export function holdAsiairWatch(telescopeId: string): { guider: GuiderState; rig: RigState; connected: boolean } | null {
  const profile = getProfileById(telescopeId);
  if (!profile || profile.kind !== 'asiair' || !profile.hostname) return null;
  const w = watch(profile);
  return { guider: w.guider, rig: w.rig, connected: w.ports[IMAGER_PORT].connected };
}

/** Close every connection (server shutdown, tests). */
export function stopAllAsiairLive(): void {
  for (const id of [...watches.keys()]) stop(id);
}
