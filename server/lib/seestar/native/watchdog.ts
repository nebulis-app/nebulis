/**
 * Watches a telescope run for the three ways a long session goes wrong without anything saying so:
 *  - tracking stops, so the sky drifts out of the frame: it is turned back on;
 *  - the mount no longer points at the target (somebody slewed it from the Seestar app, say): reported with how far;
 *  - the scope's stack stops accepting frames (it was bumped, or clouds, or the stack ended): its dropped-frame count climbs while the
 *    stacked count stands still, or the stack is no longer working.
 * A focus run, a slew, a plate solve or darks in the middle of a run holds the stack up by design, so the stack is not judged during one,
 * nor for a short time after.
 *
 * It only reports, except for tracking. It never moves the mount and never touches the stack, because restarting a view can throw away
 * a stack that took hours.
 *
 * The position is what the mount believes, not what the sky shows: a bump that moves the tube without the mount knowing shows up as
 * dropped frames, not as an offset.
 */
import { isGenericTargetName } from '../genericTarget.js';
import type { ScopeLink } from '../scopeLink.js';
import { angularSeparationDeg } from '../../annotate/wcs.js';
import { readScopeState } from '../scopeControl.js';
import { log } from '../../logger.js';
import * as scope from './commands.js';
import { ensureTracking } from './channel.js';

/** How often the run is checked. Tests shorten it. */
export const watchTiming = { intervalMs: 30_000 };
/** The mount is reported as moved when it points further than this from the target. About a tenth of the S50's short side. */
export const WATCH_LIMIT_ARCMIN = 10;
/**
 * The stack is called dropping only once this many frames were turned away since it last grew. One rejected frame (a gust, a satellite,
 * a passing wisp) is normal, and with exposures as long as the check interval one frame is all that arrives between two checks.
 */
export const DROPPING_MIN_FRAMES = 3;

export interface WatchState {
  checkedAt: string | null;
  /** How far the mount points from the target, arcminutes. */
  offsetArcmin: number | null;
  moved: boolean;
  /** The stack is not taking frames: at least `DROPPING_MIN_FRAMES` were dropped since it last grew, and none were added. */
  dropping: boolean;
  /** Dawn has come, which is why frames are dropped: nothing hit the telescope. */
  dawn: boolean;
  /** The scope's stack is no longer working. */
  stackEnded: boolean;
  /** Tracking had stopped and was turned back on. Stays set for the rest of the run. */
  trackingRestored: boolean;
  droppedFrames: number | null;
  stackedFrames: number | null;
}

export const FRESH_WATCH: WatchState = {
  checkedAt: null, offsetArcmin: null, moved: false, dropping: false, dawn: false, stackEnded: false, trackingRestored: false, droppedFrames: null, stackedFrames: null,
};

export interface Reading {
  offsetArcmin: number | null;
  dropped: number | null;
  stacked: number | null;
  /** Null when the scope did not say. */
  stackWorking: boolean | null;
}

/**
 * What a reading says, given the counts when the stack last grew (or the first reading). Pure, so the rules can be tested without a scope.
 */
export function evaluate(reading: Reading, sinceGrowth: Pick<Reading, 'dropped' | 'stacked'> | null, limitArcmin: number = WATCH_LIMIT_ARCMIN): Pick<WatchState, 'moved' | 'dropping' | 'stackEnded'> {
  const moved = reading.offsetArcmin !== null && reading.offsetArcmin > limitArcmin;
  const droppedSince = reading.dropped !== null && sinceGrowth?.dropped != null ? reading.dropped - sinceGrowth.dropped : 0;
  const stackedMore = reading.stacked !== null && sinceGrowth?.stacked != null && reading.stacked > sinceGrowth.stacked;
  return { moved, dropping: droppedSince >= DROPPING_MIN_FRAMES && !stackedMore, stackEnded: reading.stackWorking === false };
}

/** How long a stack may take to come back after a step that held it up before its absence is a problem. Tests shorten it. */
export const stackHoldTiming = { graceMs: 90_000 };

/** The steps during which the telescope takes no frames for its stack, by the scope's names. The same list as the page's `scopeStageOf`. */
const HOLDING_STEPS = ['AutoFocus', 'FocuserMove', 'AutoGoto', 'AutoGotoStep', 'ScopeGoto', 'PlateSolve', 'DarkLibrary'];

/**
 * Whether the telescope is on a step that holds its stack up: a focus run, a slew, a plate solve or darks, which the Seestar app or the
 * telescope itself can start in the middle of a run. The stack then stops or drops frames by design, which is neither a stall nor the end.
 */
export function heldUpBy(appState: unknown): boolean {
  const app = appState as (Record<string, unknown> & { View?: Record<string, unknown> }) | null | undefined;
  const working = (step: unknown): boolean => (step as { state?: unknown } | null | undefined)?.state === 'working';
  return HOLDING_STEPS.some(name => working(app?.[name]) || working(app?.View?.[name]));
}

/** Says, check by check, whether the stack is held up now and whether it is still within its time to come back. */
function stackHold(): (appState: unknown) => { held: boolean; settling: boolean } {
  let heldAt: number | null = null;
  return appState => {
    const held = heldUpBy(appState);
    if (held) heldAt = Date.now();
    return { held, settling: heldAt !== null && Date.now() - heldAt < stackHoldTiming.graceMs };
  };
}

type StackReply = { View?: { target_name?: unknown }; Stack?: { state?: unknown } };

/** A target's name for comparing, or nothing when the scope does not really name one. */
function targetKey(name: unknown): string {
  return typeof name === 'string' && !isGenericTargetName(name) ? name.replace(/\s+/g, '').replace(/_mosai[ck]$/i, '').toLowerCase() : '';
}

/** Between frames the scope reports the stack as `frame_complete`; a stack that is still going says `working` or that. */
const stackGoing = (state: unknown): boolean => state === 'working' || state === 'frame_complete';

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** The scope's stack job, which sits inside its view. */
function stackJob(appState: unknown): { state: string | null; dropped: number | null; stacked: number | null } | null {
  const view = (appState as { View?: { Stack?: Record<string, unknown> } } | undefined)?.View;
  const stack = view?.Stack;
  if (!stack || typeof stack !== 'object') return null;
  return { state: typeof stack.state === 'string' ? stack.state : null, dropped: num(stack.dropped_frame), stacked: num(stack.stacked_frame) };
}

export interface WatchOptions {
  link: ScopeLink;
  /**
   * Where the mount should point, J2000 degrees. Null when the run's target is not known (a run taken up after a restart) or when the
   * mount is meant to move (a mosaic): the mount is not compared.
   */
  baseline: { raDeg: number; decDeg: number } | null;
  /** Called with the new state after each check. */
  onState: (patch: WatchState) => void;
  /** False once the run has ended, so a check in flight does not report over a newer run. */
  isCurrent: () => boolean;
  /** Whether dawn has come at the site. */
  isDawn?: () => boolean;
}

/** Starts checking and returns the function that stops it. The first check is one interval from now: the run has just started. */
export function startWatch({ link, baseline, onState, isCurrent, isDawn }: WatchOptions): () => void {
  let state: WatchState = { ...FRESH_WATCH };
  // The counts when the stack last grew. Dropped frames are counted from here, so the warning holds until the stack grows again and
  // does not blink off at the next check while nothing has improved.
  let sinceGrowth: Pick<Reading, 'dropped' | 'stacked'> | null = null;
  const hold = stackHold();
  let busy = false;

  const check = async (): Promise<void> => {
    if (busy || !isCurrent()) return;
    busy = true;
    try {
      const app = (await scope.readAppState(link)).result;
      const stack = stackJob(app);
      const { held, settling } = hold(app);
      // Frames lost to the step are not a stall: they are counted again from the first check after it.
      if (held) sinceGrowth = null;
      // Restored before anything else is read: every minute without tracking moves the target further out of the frame.
      let trackingRestored = state.trackingRestored;
      if ((await readScopeState(link)).tracking === false) {
        await ensureTracking(link);
        trackingRestored = true;
      }
      const position = await scope.readPosition(link);
      const offsetArcmin = baseline === null || position.raHours === null || position.decDegrees === null
        ? null
        : angularSeparationDeg(position.raHours * 15, position.decDegrees, baseline.raDeg, baseline.decDeg) * 60;
      const reading: Reading = { offsetArcmin, dropped: stack?.dropped ?? null, stacked: stack?.stacked ?? null, stackWorking: stack ? stackGoing(stack.state) : null };
      const found = evaluate(reading, sinceGrowth);
      const verdict = { ...found, stackEnded: found.stackEnded && !settling };
      const grew = reading.stacked !== null && sinceGrowth?.stacked != null && reading.stacked > sinceGrowth.stacked;
      if (!held && (sinceGrowth === null || grew || sinceGrowth.dropped == null || sinceGrowth.stacked == null)) {
        sinceGrowth = { dropped: reading.dropped, stacked: reading.stacked };
      }
      state = {
        checkedAt: new Date().toISOString(), offsetArcmin, ...verdict, dawn: isDawn?.() ?? false, trackingRestored, droppedFrames: reading.dropped, stackedFrames: reading.stacked,
      };
      if (isCurrent()) onState(state);
    } catch (err) {
      // A check that could not be made says nothing about the run; the next one tries again.
      log.warn({ err: err instanceof Error ? err.message : err }, '[native-watch] could not check the run');
    } finally {
      busy = false;
    }
  };

  const timer = setInterval(() => void check(), watchTiming.intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

/** How often a running stack is checked, and how many checks in a row must find it gone before the run is called over. Tests shorten them. */
export const stackMonitorTiming = { intervalMs: 30_000, endedAfterChecks: 3, countsIntervalMs: 5_000 };

/**
 * One check of a stack that should be running: how many checks in a row have now found it gone. Pure, so the rules can be tested. A check that
 * says nothing (`working` null, the telescope did not answer) leaves the count alone, and any sign of life, the stack working or its count
 * growing, resets it. Saying "stopped" over a stack that is still going would be worse than saying nothing, so it takes several in a row.
 */
export function quietChecks(quiet: number, reading: { working: boolean | null; stacked: number | null }, previousStacked: number | null): number {
  if (reading.working === true) return 0;
  if (reading.stacked !== null && previousStacked !== null && reading.stacked > previousStacked) return 0;
  return reading.working === false ? quiet + 1 : quiet;
}

export interface StackMonitorOptions {
  link: ScopeLink;
  /** False once the run has ended, so a check in flight does not end a newer run. */
  isCurrent: () => boolean;
  /** The stack is gone. `at` is when it was first found gone. */
  onEnded: (at: string) => void;
  /** Every reading, for a run readout that wants the counts without a second poll. */
  /**
   * Called when the stack the scope is running is no longer the one this monitor first saw: its frame count went back, or its target
   * changed, so another app started its own. The monitor stops itself first.
   */
  onReplaced?: () => void;
  onReading?: (reading: { dropped: number | null; stacked: number | null; working: boolean | null }) => void;
}

/**
 * The same check for the Moon and the Sun, whose run has no stack at all: the telescope's view says its own mode and state. Three
 * checks in a row that find it gone end the run, so the page cannot keep saying "Watching" over an idle telescope.
 */
export function startSolarViewMonitor({ link, isCurrent, onEnded }: StackMonitorOptions): () => void {
  let quiet = 0;
  let busy = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  const stop = (): void => { if (timer) clearInterval(timer); timer = null; };

  const check = async (): Promise<void> => {
    if (busy || !isCurrent()) return;
    busy = true;
    try {
      const view = (await scope.readViewState(link)).result as { View?: { state?: unknown; mode?: unknown } } | undefined;
      const working = view?.View?.state === 'working' && view?.View?.mode === 'solar_sys';
      quiet = working ? 0 : quiet + 1;
      if (quiet >= stackMonitorTiming.endedAfterChecks && isCurrent()) {
        stop();
        onEnded(new Date().toISOString());
      }
    } catch {
      // A check that could not be made says nothing about the run.
    } finally {
      busy = false;
    }
  };

  timer = setInterval(() => void check(), stackMonitorTiming.intervalMs);
  timer.unref();
  return stop;
}

/**
 * Always on for a telescope run, unlike the watch: the telescope can end a stack by itself, and without this the page goes on saying
 * "Stacking" over nothing. It only reads, and never touches the mount or the stack. A check that fails says nothing about the run.
 */
export function startStackMonitor({ link, isCurrent, onEnded, onReading, onReplaced }: StackMonitorOptions): () => void {
  let quiet = 0;
  let previousStacked: number | null = null;
  let firstGone: string | null = null;
  const hold = stackHold();
  let busy = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  let counts: ReturnType<typeof setInterval> | null = null;
  const stop = (): void => { if (timer) clearInterval(timer); if (counts) clearInterval(counts); timer = null; counts = null; };
  let seenStacked: number | null = null;
  let seenTarget = '';
  /** Passes one reply's counts on. False when the stack in it is somebody else's, and the monitor has stopped. */
  const take = (app: StackReply | undefined): boolean => {
    const job = stackJob(app);
    const working = stackGoing(job?.state) || stackGoing(app?.Stack?.state);
    const stacked = job?.stacked ?? null;
    const dropped = job?.dropped ?? null;
    const name = targetKey(app?.View?.target_name);
    const replaced = working && ((stacked !== null && seenStacked !== null && stacked < seenStacked) || (name !== '' && seenTarget !== '' && name !== seenTarget));
    if (replaced && onReplaced) {
      stop();
      onReplaced();
      return false;
    }
    if (stacked !== null) seenStacked = stacked;
    if (name) seenTarget = name;
    onReading?.({ dropped, stacked, working });
    return true;
  };
  /** The counts alone, between the checks, so the page is never far behind the telescope. */
  const count = async (): Promise<void> => {
    if (busy || !isCurrent()) return;
    busy = true;
    try {
      const app = (await scope.readAppState(link)).result as StackReply | undefined;
      if (isCurrent() && counts) take(app);
    } catch {
      // The check says so when the telescope does not answer.
    } finally {
      busy = false;
    }
  };

  const check = async (): Promise<void> => {
    if (busy || !isCurrent()) return;
    busy = true;
    try {
      const app = (await scope.readAppState(link)).result as StackReply | undefined;
      const job = stackJob(app);
      const working = stackGoing(job?.state) || stackGoing(app?.Stack?.state);
      const stacked = job?.stacked ?? null;
      if (!take(app)) return;
      // While a focus run or a slew holds the stack up, and for a while after, its absence is not the end of the run.
      quiet = hold(app).settling ? 0 : quietChecks(quiet, { working, stacked }, previousStacked);
      if (stacked !== null) previousStacked = stacked;
      firstGone = quiet === 0 ? null : firstGone ?? new Date().toISOString();
      if (quiet >= stackMonitorTiming.endedAfterChecks && isCurrent()) {
        stop();
        onEnded(firstGone ?? new Date().toISOString());
      }
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : err }, '[native-monitor] could not check the stack');
    } finally {
      busy = false;
    }
  };

  timer = setInterval(() => void check(), stackMonitorTiming.intervalMs);
  timer.unref();
  counts = setInterval(() => void count(), stackMonitorTiming.countsIntervalMs);
  counts.unref();
  return stop;
}
