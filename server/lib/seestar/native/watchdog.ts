/**
 * Watches a telescope run for the three ways a long session goes wrong without anything saying so:
 *  - tracking stops, so the sky drifts out of the frame: it is turned back on;
 *  - the mount no longer points at the target (somebody slewed it from the Seestar app, say): reported with how far;
 *  - the scope's stack stops accepting frames (it was bumped, or clouds, or the stack ended): its dropped-frame count climbs while the
 *    stacked count stands still, or the stack is no longer working.
 * It only reports, except for tracking. It never moves the mount and never touches the stack, because restarting a view can throw away
 * a stack that took hours.
 *
 * The position is what the mount believes, not what the sky shows: a bump that moves the tube without the mount knowing shows up as
 * dropped frames, not as an offset.
 */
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
  /** The scope's stack is no longer working. */
  stackEnded: boolean;
  /** Tracking had stopped and was turned back on. Stays set for the rest of the run. */
  trackingRestored: boolean;
  droppedFrames: number | null;
  stackedFrames: number | null;
}

export const FRESH_WATCH: WatchState = {
  checkedAt: null, offsetArcmin: null, moved: false, dropping: false, stackEnded: false, trackingRestored: false, droppedFrames: null, stackedFrames: null,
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
}

/** Starts checking and returns the function that stops it. The first check is one interval from now: the run has just started. */
export function startWatch({ link, baseline, onState, isCurrent }: WatchOptions): () => void {
  let state: WatchState = { ...FRESH_WATCH };
  // The counts when the stack last grew. Dropped frames are counted from here, so the warning holds until the stack grows again and
  // does not blink off at the next check while nothing has improved.
  let sinceGrowth: Pick<Reading, 'dropped' | 'stacked'> | null = null;
  let busy = false;

  const check = async (): Promise<void> => {
    if (busy || !isCurrent()) return;
    busy = true;
    try {
      const app = (await scope.readAppState(link)).result;
      const stack = stackJob(app);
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
      const reading: Reading = { offsetArcmin, dropped: stack?.dropped ?? null, stacked: stack?.stacked ?? null, stackWorking: stack ? stack.state === 'working' : null };
      const verdict = evaluate(reading, sinceGrowth);
      const grew = reading.stacked !== null && sinceGrowth?.stacked != null && reading.stacked > sinceGrowth.stacked;
      if (sinceGrowth === null || grew || sinceGrowth.dropped == null || sinceGrowth.stacked == null) {
        sinceGrowth = { dropped: reading.dropped, stacked: reading.stacked };
      }
      state = {
        checkedAt: new Date().toISOString(), offsetArcmin, ...verdict, trackingRestored, droppedFrames: reading.dropped, stackedFrames: reading.stacked,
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
export const stackMonitorTiming = { intervalMs: 30_000, endedAfterChecks: 3 };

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
export function startStackMonitor({ link, isCurrent, onEnded, onReading }: StackMonitorOptions): () => void {
  let quiet = 0;
  let previousStacked: number | null = null;
  let firstGone: string | null = null;
  let busy = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  const stop = (): void => { if (timer) clearInterval(timer); timer = null; };

  const check = async (): Promise<void> => {
    if (busy || !isCurrent()) return;
    busy = true;
    try {
      const app = (await scope.readAppState(link)).result as { Stack?: { state?: unknown } } | undefined;
      const job = stackJob(app);
      const working = job?.state === 'working' || app?.Stack?.state === 'working';
      const stacked = job?.stacked ?? null;
      const dropped = job?.dropped ?? null;
      onReading?.({ dropped, stacked, working });
      quiet = quietChecks(quiet, { working, stacked }, previousStacked);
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
  return stop;
}
