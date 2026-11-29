/**
 * The focus guard: while the telescope stacks, it watches the size of the stars in the newest frames. When they have softened past the
 * limit while their number held (so it is the focus, not cloud), it stops the stack, runs the telescope's autofocus and starts the stack
 * again on the same target with the same settings. What counts as a drift is in `focusGuardLogic.ts`.
 *
 * It needs no page open: it runs on the server for as long as the run does. Only the new frames are read (each is about 16 MB over
 * Wi-Fi), a few at a time.
 *
 * It is careful about what it does to a night. A drift has to show on two checks in a row. Refocuses are spaced by a cooldown and capped
 * per run, a focus that fails (usually cloud, so no stars) is retried a few times with growing waits inside an overall time limit, and
 * when it gives up it puts the focuser back and starts the stack again, because a stopped telescope loses the rest of the night. Only
 * when even that fails does it leave the telescope stopped, and it says so. A Stop from the person always wins and ends the guard.
 *
 * It watches either a run Nebulis started or a plan the telescope runs by itself. A plan cannot be paused: stopping it and starting it again
 * makes the telescope begin the plan afresh, so a plan guard stops the plan, refocuses and sends what is left of it again (the running block
 * and the ones to come, as planned), and a target can end up as more than one image. It starts the baseline over whenever the plan moves
 * on to another target, since stars are not the same size on every object.
 *
 * Starting again is a new stack on the telescope: its stacked and dropped counters begin at zero and its saved frames go to a new stack.
 * A refocus is checked afterwards: if the stars are not smaller, the page says so.
 */
import type { ScopeLink } from './scopeLink.js';
import type { TelescopeProfile } from '../telescopes.js';
import { smbGetFile } from '../smb.js';
import { measureFrame, median } from '../frameAnalysis/measure.js';
import { log } from '../logger.js';
import { getShareReading } from './nowImaging.js';
import { getFocusGuardConfig } from './focusGuardConfig.js';
import { BASELINE_FRAMES, assessDrift, retryWaitMinutes, type GuardPoint } from './focusGuardLogic.js';
import { lastNativeRequest, nativeImagingState, startNativeImaging, stopNativeImaging } from './native/imagingService.js';
import { cancelNativeAutofocus, nativeAutofocusState, startNativeAutofocus } from './native/autofocusService.js';
import { moveFocuser, readFocuser } from './native/commands.js';
import { readRunningPlan, remainingPlan, sendFirmwarePlan, stopFirmwarePlan } from './native/planHandoff.js';
import { activeSiteTimeZone } from '../siteTimeZone.js';
import { getTelemetry } from './telemetry.js';

/** What the guard is attached to: a run Nebulis started, or a plan the telescope runs by itself. */
export type FocusGuardMode = 'run' | 'plan';

export type FocusGuardPhase = 'off' | 'collecting' | 'watching' | 'refocusing' | 'waiting' | 'stopped';

/** Why the guard gave up, as a code the page words in the viewer's language. */
export type FocusGuardStop = 'maxRefocuses' | 'noStars' | 'focusFailed' | 'timeout' | 'stopFailed' | 'restartFailed' | 'noRequest';

/** Something that stops the guard from seeing the night, shown so a quiet guard is not mistaken for a watching one. */
export type FocusGuardWarning = 'noFrames' | 'stalled' | 'shareUnreadable';

export interface FocusGuardState {
  /** Whether a guard is attached to the current run. */
  enabled: boolean;
  mode: FocusGuardMode;
  phase: FocusGuardPhase;
  stoppedReason: FocusGuardStop | null;
  /** True when the guard gave up on refocusing but put the stack back, so imaging goes on at the old focus. */
  resumed: boolean;
  /** The sharpest star size seen (or since the last refocus carried over), the newest, and how much larger the newest is. Pixels and percent. */
  baselineFwhm: number | null;
  recentFwhm: number | null;
  percentSofter: number | null;
  /** True while the newest frames show fewer stars: cloud, so the guard holds off. */
  cloudy: boolean;
  /** Why bigger stars are not being acted on: stretched stars, or no temperature change since the last focus. */
  hold: 'trails' | 'seeing' | null;
  /** Frames measured of the number needed before the guard can judge. */
  frames: { have: number; need: number };
  refocusCount: number;
  lastRefocusAt: string | null;
  /** The size the stars had when the last refocus was triggered, percent over the sharpest. */
  lastRefocusPercent: number | null;
  /** Whether the stars were clearly smaller after the last refocus. Null until enough frames came in to say. */
  lastRefocusHelped: boolean | null;
  /** While refocusing: the try number (1 is the first focus) and, while waiting, when the next one starts. */
  attempt: number;
  nextAttemptAt: string | null;
  warning: FocusGuardWarning | null;
}

const OFF: FocusGuardState = {
  enabled: false, mode: 'run', phase: 'off', stoppedReason: null, resumed: false, baselineFwhm: null, recentFwhm: null, percentSofter: null, cloudy: false, hold: null,
  frames: { have: 0, need: BASELINE_FRAMES }, refocusCount: 0, lastRefocusAt: null, lastRefocusPercent: null, lastRefocusHelped: null, attempt: 0,
  nextAttemptAt: null, warning: null,
};

/** Timings the tests shorten. */
export const guardTiming = { tickMs: 120_000, pollMs: 2_000, focusTimeoutMs: 5 * 60_000, stallMs: 10 * 60_000 };
/** Checks with no frames at all, or a share that cannot be read, before the page is told. */
const WARN_AFTER_CHECKS = 3;
const SHARE_ERRORS_BEFORE_WARNING = 2;
/** New frames read in one check, so a long gap does not mean a long pile of 16 MB reads. */
const MAX_MEASURED_PER_CHECK = 24;
/** A refocus helped when the stars came back at least this much smaller than when it was triggered. */
const HELPED_SHARE = 0.95;
/** Drifts in a row (one per check) before the guard acts. */
const DRIFTS_BEFORE_ACTING = 2;

const states = new Map<string, FocusGuardState>();
/** A guard is current while its token is the telescope's token; a Stop, a new run or a new guard retires the older one. */
const tokens = new Map<string, number>();

export const focusGuardState = (id: string): FocusGuardState => states.get(id) ?? OFF;

function update(id: string, change: Partial<FocusGuardState>): void {
  states.set(id, { ...focusGuardState(id), ...change });
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => { const t = setTimeout(resolve, ms); t.unref(); });

interface Sample extends GuardPoint { name: string }

interface Context {
  id: string;
  profile: TelescopeProfile;
  link: ScopeLink;
  token: number;
  mode: FocusGuardMode;
  /** The folder on the telescope the frames are in: another folder means the plan moved on to another target. */
  folder: string | null;
  /** Frames that were there before the guard (re)started: they are of another run or another focus and are not read. */
  ignore: Set<string>;
  /** Whether the frames that were there are known. When the share could not be listed they are not, and the guard waits to find out. */
  marked: boolean;
  samples: Map<string, Sample>;
  failed: Set<string>;
  /** The sharpest star size seen before the guard last restarted, carried over so a refocus is judged against the best focus of the night. */
  priorBest: number | null;
  /** The telescope's temperature when it was last focused (or when the guard began), for telling focus drift from the air. */
  focusTempC: number | null;
  /** Checks in a row that read a drift, each on newer frames than the one before. */
  driftStreak: number;
  /** How many frames had been measured at the last check, so the next one can tell whether anything new came in. */
  judged: number;
  /** After a refocus: the size the stars were when it was triggered, to check the focus helped. */
  verifyAgainst: number | null;
  /** Checks made, checks in a row where the share could not be read, and when the number of frames last grew. */
  checks: number;
  /**
   * Checks in a row at which the telescope's stack was working. Only these count toward "cannot see any frames": a run spends its first
   * minutes opening the arm, going to the target, solving and focusing, and a plan can wait hours for its first block, with no frame to see.
   */
  stackChecks: number;
  /** When the guard started: a frame older than this is of an earlier run, whatever folder it is in. */
  startedAtMs: number;
  shareErrors: number;
  frameCount: number;
  grewAt: number;
}

const alive = (ctx: Context): boolean => tokens.get(ctx.id) === ctx.token;

/** Ends the guard for good, whatever it was doing, and says why. A reason of null is a plain "off". */
function end(ctx: Context, reason: FocusGuardStop | null, extra: Partial<FocusGuardState> = {}): void {
  if (!alive(ctx)) return;
  tokens.set(ctx.id, ctx.token + 1);
  update(ctx.id, { phase: reason ? 'stopped' : 'off', stoppedReason: reason, nextAttemptAt: null, attempt: 0, ...extra });
}

/** The telescope's temperature now, or null when it cannot be read (then the temperature does not hold a drift back). */
async function readTemperatureC(ctx: Context): Promise<number | null> {
  try {
    return (await getTelemetry(ctx.link)).power.cpuTempC;
  } catch {
    return null;
  }
}

/** Turns the guard on for a run (or replaces the one already watching). Returns at once; the guard works in the background. */
export function startFocusGuard(id: string, profile: TelescopeProfile, link: ScopeLink, mode: FocusGuardMode = 'run'): FocusGuardState {
  const token = (tokens.get(id) ?? 0) + 1;
  tokens.set(id, token);
  states.set(id, { ...OFF, enabled: true, mode, phase: 'collecting' });
  const ctx: Context = {
    id, profile, link, token, mode, folder: null, ignore: new Set(), marked: false, samples: new Map(), failed: new Set(), priorBest: null, focusTempC: null,
    driftStreak: 0, judged: 0, verifyAgainst: null, checks: 0, stackChecks: 0, startedAtMs: Date.now(), shareErrors: 0, frameCount: 0, grewAt: Date.now(),
  };
  void watch(ctx);
  return focusGuardState(id);
}

/** Turns the guard off: the person switched it off, pressed Stop, or the run ended. The run itself is not touched. */
export function stopFocusGuard(id: string): FocusGuardState {
  tokens.set(id, (tokens.get(id) ?? 0) + 1);
  if (focusGuardState(id).enabled) states.set(id, { ...focusGuardState(id), enabled: false, phase: 'off', nextAttemptAt: null, attempt: 0 });
  return focusGuardState(id);
}

/** For tests. */
export function resetFocusGuards(): void {
  for (const id of tokens.keys()) tokens.set(id, (tokens.get(id) ?? 0) + 1);
  states.clear();
}

/** Remembers which frames exist now, so only frames taken after this point are measured. Returns whether the share could be read. */
async function markExistingFrames(ctx: Context): Promise<boolean> {
  ctx.samples.clear();
  ctx.failed.clear();
  try {
    const reading = await getShareReading(ctx.profile, Date.now());
    ctx.ignore = new Set((reading?.frames ?? []).map(f => f.name));
    ctx.folder = reading?.folder ?? ctx.folder;
    ctx.marked = true;
    ctx.frameCount = 0;
    ctx.grewAt = Date.now();
    return true;
  } catch (err) {
    ctx.ignore = new Set();
    ctx.marked = false;
    log.warn({ id: ctx.id, err: err instanceof Error ? err.message : err }, '[focus-guard] could not list the existing frames');
    return false;
  }
}

async function watch(ctx: Context): Promise<void> {
  await markExistingFrames(ctx);
  ctx.focusTempC = await readTemperatureC(ctx);
  // Consecutive plan reads that failed. The guard ticks every couple of
  // minutes, so a scope that cannot be read must say so without filling the log.
  let planReadFailures = 0;
  while (alive(ctx)) {
    await sleep(guardTiming.tickMs);
    if (!alive(ctx)) return;
    // The run or plan is over (finished, failed, or stopped by the person): nothing left to guard.
    if (ctx.mode === 'plan') {
      let held;
      try {
        held = await readRunningPlan(ctx.link);
        planReadFailures = 0;
      } catch (err) {
        planReadFailures++;
        // First failure and then every tenth: a watch that can never read the
        // plan used to look exactly like a working one.
        if (planReadFailures === 1 || planReadFailures % 10 === 0) {
          log.warn(`[focusGuard] Could not read the running plan for ${ctx.id} (${planReadFailures} in a row): ${err instanceof Error ? err.message : String(err)}`);
        }
        continue;
      }
      if (!alive(ctx)) return;
      if (held?.state !== 'working') { end(ctx, null); return; }
    } else if (!nativeImagingState(ctx.id).running) { end(ctx, null); return; }
    try {
      await check(ctx);
    } catch (err) {
      log.warn({ id: ctx.id, err: err instanceof Error ? err.message : err }, '[focus-guard] check failed');
    }
  }
}

async function measure(ctx: Context, folder: string, name: string): Promise<Sample | null> {
  const known = ctx.samples.get(name);
  if (known) return known;
  if (ctx.failed.has(name)) return null;
  try {
    const metrics = measureFrame(await smbGetFile(`MyWorks/${folder}/${name}`, undefined, ctx.profile));
    const sample = { name, starCount: metrics.starCount, fwhm: metrics.fwhm, elongation: metrics.elongation ?? null };
    ctx.samples.set(name, sample);
    return sample;
  } catch (err) {
    // A frame still being written, or too small to measure, is left out rather than tried every time.
    ctx.failed.add(name);
    log.debug({ id: ctx.id, name, err: err instanceof Error ? err.message : err }, '[focus-guard] frame skipped');
    return null;
  }
}

/** What stops the guard from seeing the night, or null. Said to the page so a guard that cannot see does not look like one that is watching. */
function warningFor(ctx: Context, frameCount: number): FocusGuardWarning | null {
  if (ctx.shareErrors >= SHARE_ERRORS_BEFORE_WARNING || !ctx.marked) return 'shareUnreadable';
  if (frameCount === 0 && ctx.stackChecks >= WARN_AFTER_CHECKS) return 'noFrames';
  if (frameCount > 0 && Date.now() - ctx.grewAt > guardTiming.stallMs) return 'stalled';
  return null;
}

/**
 * Whether the telescope's stack is working right now. Null when its telemetry cannot be read, which the count treats as working, so a
 * telescope that cannot be asked is judged by the frames alone, as before.
 */
async function stackWorking(ctx: Context): Promise<boolean | null> {
  try {
    return (await getTelemetry(ctx.link)).activity.stack != null;
  } catch {
    return null;
  }
}

async function check(ctx: Context): Promise<void> {
  ctx.checks++;
  ctx.stackChecks = (await stackWorking(ctx)) === false ? 0 : ctx.stackChecks + 1;
  if (!alive(ctx)) return;
  const config = getFocusGuardConfig(ctx.id);
  const need = BASELINE_FRAMES + config.confirmFrames;
  // If the first listing failed, the frames of earlier runs are not known and would pass for this run's: find out before reading any.
  if (!ctx.marked && !(await markExistingFrames(ctx))) { update(ctx.id, { warning: warningFor(ctx, 0) }); return; }
  let reading;
  try {
    reading = await getShareReading(ctx.profile, Date.now());
    ctx.shareErrors = 0;
  } catch (err) {
    ctx.shareErrors++;
    update(ctx.id, { warning: warningFor(ctx, ctx.frameCount) });
    throw err;
  }
  // Another folder is another object (the plan moved on): start over, and leave the frames that are already in it unread.
  if (reading && ctx.folder !== null && reading.folder !== ctx.folder) {
    ctx.folder = reading.folder;
    // Frames from before the guard started are of an earlier run; the ones since are this run's, which began in this folder after the
    // last check and must be read, not skipped.
    ctx.ignore = new Set(reading.frames.filter(f => f.mtimeMs < ctx.startedAtMs).map(f => f.name));
    ctx.samples.clear(); ctx.failed.clear();
    ctx.priorBest = null; ctx.driftStreak = 0; ctx.judged = 0; ctx.verifyAgainst = null; ctx.frameCount = 0; ctx.grewAt = Date.now();
    update(ctx.id, { phase: 'collecting', frames: { have: 0, need }, baselineFwhm: null, recentFwhm: null, percentSofter: null, cloudy: false, hold: null, warning: null });
    return;
  }
  if (reading && ctx.folder === null) ctx.folder = reading.folder;
  const frames = (reading?.frames ?? []).filter(f => !ctx.ignore.has(f.name));
  if (frames.length > ctx.frameCount) ctx.grewAt = Date.now();
  ctx.frameCount = frames.length;
  const warning = warningFor(ctx, frames.length);
  update(ctx.id, { frames: { have: Math.min(frames.length, need), need }, warning });
  if (!reading || frames.length === 0) { update(ctx.id, { phase: 'collecting' }); return; }

  // Every frame since the guard started is read once (a few per check when it has fallen behind), oldest first.
  const unread = frames.filter(f => !ctx.samples.has(f.name) && !ctx.failed.has(f.name)).slice(0, MAX_MEASURED_PER_CHECK);
  await Promise.all(unread.map(f => measure(ctx, reading.folder, f.name)));
  if (!alive(ctx)) return;
  const measured = frames.map(f => ctx.samples.get(f.name)).filter((s): s is Sample => s !== undefined);
  update(ctx.id, { frames: { have: Math.min(measured.length, need), need } });

  // After a refocus: did it help? Judged once, from the first frames of the new stack against the size that triggered it.
  if (ctx.verifyAgainst !== null && measured.length >= config.confirmFrames) {
    const sizes = measured.slice(0, config.confirmFrames).map(s => s.fwhm).filter((v): v is number => v !== null);
    const after = median(sizes);
    if (after !== null && sizes.length >= 2) {
      update(ctx.id, { lastRefocusHelped: after <= ctx.verifyAgainst * HELPED_SHARE });
      ctx.verifyAgainst = null;
    }
  }

  const temp = await readTemperatureC(ctx);
  const tempChangeC = temp !== null && ctx.focusTempC !== null ? temp - ctx.focusTempC : null;
  const verdict = assessDrift({ frames: measured, confirmFrames: config.confirmFrames, softerPercent: config.softerPercent, priorBest: ctx.priorBest, tempChangeC });
  if (verdict.kind === 'collecting') { ctx.driftStreak = 0; update(ctx.id, { phase: 'collecting' }); return; }
  update(ctx.id, {
    phase: 'watching', baselineFwhm: verdict.baseline, recentFwhm: verdict.recent, percentSofter: verdict.percentSofter,
    cloudy: verdict.kind === 'cloud', hold: verdict.kind === 'trails' || verdict.kind === 'seeing' ? verdict.kind : null,
  });
  // One drifting check is not enough: the next must agree, on newer frames.
  const grew = measured.length > ctx.judged;
  ctx.judged = measured.length;
  if (verdict.kind !== 'drift') ctx.driftStreak = 0;
  else if (ctx.driftStreak === 0 || grew) ctx.driftStreak++;
  if (verdict.kind !== 'drift' || ctx.driftStreak < DRIFTS_BEFORE_ACTING) return;

  const state = focusGuardState(ctx.id);
  if (state.refocusCount >= config.maxRefocuses) { end(ctx, 'maxRefocuses'); return; }
  const sinceLast = state.lastRefocusAt ? Date.now() - Date.parse(state.lastRefocusAt) : Number.POSITIVE_INFINITY;
  if (sinceLast < config.cooldownMin * 60_000) return;
  ctx.driftStreak = 0;
  await recover(ctx, verdict.percentSofter, verdict.baseline, verdict.recent);
}

type FocusResult = 'focused' | 'no-stars' | 'failed' | 'cancelled';

/** Runs the telescope's autofocus and waits for it to finish. */
async function runAutofocus(ctx: Context): Promise<FocusResult> {
  try {
    await startNativeAutofocus(ctx.id, ctx.link);
  } catch (err) {
    log.warn({ id: ctx.id, err: err instanceof Error ? err.message : err }, '[focus-guard] autofocus did not start');
    return 'failed';
  }
  const deadline = Date.now() + guardTiming.focusTimeoutMs;
  while (nativeAutofocusState(ctx.id).running) {
    if (!alive(ctx)) return 'cancelled';
    if (Date.now() > deadline) { await cancelNativeAutofocus(ctx.id, ctx.link).catch(() => undefined); return 'failed'; }
    await sleep(guardTiming.pollMs);
  }
  const result = nativeAutofocusState(ctx.id);
  if (result.phase === 'done') return 'focused';
  if (result.phase === 'cancelled') return 'cancelled';
  return result.outcome === 'no-stars' ? 'no-stars' : 'failed';
}

/** Starts the work again after a refocus: true when it started, false when there was nothing left to start (the plan has all but run out). */
type Restart = () => Promise<boolean>;

/**
 * How to stop the work, and how to start it again, for what the guard is attached to. A run is stopped and started with the same request;
 * a plan is stopped and then sent again as what is left of it, worked out from the telescope's own copy at the moment of sending, so a
 * block that ran out while the telescope focused is not sent. Null when there is nothing to guard against restarting (no request on
 * record for a run, or a plan with nothing worth restarting).
 */
async function stopAndRestart(ctx: Context): Promise<{ stop: () => Promise<unknown>; restart: Restart } | { why: FocusGuardStop } | null> {
  if (ctx.mode === 'run') {
    const request = lastNativeRequest(ctx.id);
    if (!request) return { why: 'noRequest' };
    return {
      stop: () => stopNativeImaging(ctx.id, ctx.link),
      // The focus is fresh, so the go to does not need to focus again.
      restart: async () => { await startNativeImaging(ctx.id, ctx.link, { ...request, autofocus: false }); return true; },
    };
  }
  let held;
  try { held = await readRunningPlan(ctx.link); } catch { return null; }
  if (!held || remainingPlan(held.plan, Date.now(), activeSiteTimeZone()) === null) return null;
  return {
    stop: () => stopFirmwarePlan(ctx.link),
    restart: async () => {
      const left = remainingPlan(held.plan, Date.now(), activeSiteTimeZone());
      if (!left) return false;
      await sendFirmwarePlan(ctx.link, left.plan, left.options);
      return true;
    },
  };
}

/**
 * A refocus that did not work out: put the focuser back where it was and start the work again, so the night carries on at the old focus
 * instead of ending here. Says why it gave up either way. Only when the work cannot be started again is the telescope left stopped.
 */
async function giveUp(ctx: Context, reason: FocusGuardStop, restart: Restart, restore: number | null): Promise<void> {
  if (!alive(ctx)) return;
  if (restore !== null) {
    try {
      await moveFocuser(ctx.link, restore);
    } catch (err) {
      log.warn({ id: ctx.id, err: err instanceof Error ? err.message : err }, '[focus-guard] could not put the focuser back');
    }
  }
  if (!alive(ctx)) return;
  try {
    if (!(await restart())) { end(ctx, null); return; }
  } catch (err) {
    log.warn({ id: ctx.id, err: err instanceof Error ? err.message : err }, '[focus-guard] could not start again after giving up');
    end(ctx, 'restartFailed');
    return;
  }
  end(ctx, reason, { resumed: true });
}

/** Stop, focus (with retries), start again. On failure the work still goes back on; see [giveUp]. */
async function recover(ctx: Context, percentSofter: number, best: number, recentFwhm: number): Promise<void> {
  const config = getFocusGuardConfig(ctx.id);
  const way = await stopAndRestart(ctx);
  if (way === null) { ctx.driftStreak = 0; return; }
  if ('why' in way) { end(ctx, way.why); return; }
  const deadline = Date.now() + config.maxRecoveryMin * 60_000;
  const restore = await readFocuser(ctx.link).catch(() => null);
  update(ctx.id, { phase: 'refocusing', attempt: 1, nextAttemptAt: null });
  try {
    await way.stop();
  } catch {
    end(ctx, 'stopFailed');
    return;
  }
  if (!alive(ctx)) return;

  let result: FocusResult = 'failed';
  for (let attempt = 0; attempt <= config.retries; attempt++) {
    update(ctx.id, { phase: 'refocusing', attempt: attempt + 1, nextAttemptAt: null });
    result = await runAutofocus(ctx);
    if (!alive(ctx) || result === 'cancelled') { end(ctx, null); return; }
    if (result === 'focused') break;
    const waitMs = retryWaitMinutes(config.retryWaitMin, attempt) * 60_000;
    if (attempt === config.retries) break;
    if (Date.now() + waitMs > deadline) { await giveUp(ctx, 'timeout', way.restart, restore); return; }
    update(ctx.id, { phase: 'waiting', nextAttemptAt: new Date(Date.now() + waitMs).toISOString() });
    await sleep(waitMs);
    if (!alive(ctx)) return;
  }
  if (result !== 'focused') { await giveUp(ctx, result === 'no-stars' ? 'noStars' : 'focusFailed', way.restart, restore); return; }

  await markExistingFrames(ctx);
  if (!alive(ctx)) return;
  try {
    if (!(await way.restart())) { end(ctx, null); return; }
  } catch (err) {
    log.warn({ id: ctx.id, err: err instanceof Error ? err.message : err }, '[focus-guard] could not start again');
    end(ctx, 'restartFailed');
    return;
  }
  // The best size seen so far stays the yardstick, so a refocus that made things worse is seen as such, not taken as the new normal.
  ctx.priorBest = ctx.priorBest === null ? best : Math.min(ctx.priorBest, best);
  ctx.verifyAgainst = recentFwhm;
  ctx.driftStreak = 0;
  ctx.judged = 0;
  ctx.focusTempC = await readTemperatureC(ctx);
  const state = focusGuardState(ctx.id);
  update(ctx.id, {
    phase: 'collecting', attempt: 0, nextAttemptAt: null, refocusCount: state.refocusCount + 1, lastRefocusAt: new Date().toISOString(),
    lastRefocusPercent: percentSofter, lastRefocusHelped: null, baselineFwhm: null, recentFwhm: null, percentSofter: null, cloudy: false, hold: null,
    frames: { have: 0, need: BASELINE_FRAMES + config.confirmFrames },
  });
}
