/**
 * Go to and center, driven by the telescope's own AutoGoto: it slews, plate solves and corrects until the target is in the middle. The job
 * runs in the background and listens to the scope's events (ScopeGoto, PlateSolve, AutoGoto) so the page can say where it is. The scope
 * does not say how far off it was, so there are no offsets here, only the stage.
 */
import type { ScopeEvent, ScopeLink } from '../scopeLink.js';
import { ControlError } from '../controlTypes.js';
import { log } from '../../logger.js';
import { nativeSlew, nativeStopGoto } from './channel.js';

export interface Sky { raDeg: number; decDeg: number }

export interface SkyError {
  /** Positive when the frame center is east of the target (the target sits to the right of center on a north-up picture). */
  eastArcsec: number;
  /** Positive when the frame center is north of the target. */
  northArcsec: number;
  totalArcsec: number;
}

/** The telescope's own AutoGoto is the only mode; `measure` needed a Nebulis exposure and is gone. The field stays for older clients. */
export type CenteringMode = 'centre';
export type CenteringPhase = 'idle' | 'slewing' | 'exposing' | 'solving' | 'done' | 'failed' | 'cancelled';

export interface CenteringStep {
  /** The frame's solved center, J2000 degrees. */
  solved: Sky;
  error: SkyError;
}

export interface CenteringState {
  running: boolean;
  mode: CenteringMode | null;
  phase: CenteringPhase;
  /** The round being worked on, from 1. */
  round: number;
  maxRounds: number;
  steps: CenteringStep[];
  /** Set when the job ended: whether the target is within tolerance. */
  centred: boolean | null;
  message: string | null;
  startedAt: string | null;
  /** The telescope is centering with its own AutoGoto: there are no frames or offsets, only the stage. */
  native?: boolean;
  /** Native only: how many times the scope has corrected its aim after a solve. */
  corrections?: number;
  /** Native only: what the target is called. */
  targetName?: string | null;
}


/** A finished job is shown for this long, then the page goes back to showing nothing. */
const RESULT_SHOWN_MS = 60_000;

interface Job { state: CenteringState; endedAtMs: number | null; generation: number }
const jobs = new Map<string, Job>();
let generations = 0;

/**
 * What one scope event does to the job. Only the stage is taken from it: ScopeGoto is a slew (the first is the go to, a later one is a
 * correction after a solve), PlateSolve is a solve. The other events are ignored here.
 */
export function applyScopeEvent(state: CenteringState, event: ScopeEvent, solvedBefore: boolean): { state: CenteringState; solved: boolean } {
  const working = event.state === 'working' || event.state === 'start';
  const name = event.Event;
  if (name === 'PlateSolve') {
    if (working) return { state: { ...state, phase: 'solving' }, solved: true };
    return { state, solved: solvedBefore || event.state === 'complete' };
  }
  if (name === 'ScopeGoto' && working) {
    const corrections = state.corrections ?? 0;
    // A slew that follows a solve is the scope correcting its aim. Counted once, when the stage changes.
    const correcting = solvedBefore && state.phase !== 'slewing';
    return { state: { ...state, phase: 'slewing', corrections: correcting ? corrections + 1 : corrections }, solved: solvedBefore };
  }
  return { state, solved: solvedBefore };
}

function begin(target: string | null): CenteringState {
  return {
    running: true, mode: 'centre', phase: 'slewing', round: 1, maxRounds: 1, steps: [], centred: null, message: null,
    startedAt: new Date().toISOString(), native: true, corrections: 0, targetName: target,
  };
}

/** The job's state for the page: the running one, or the last one for a minute after it ended. Null when there is none to show. */
export function nativeCenteringState(id: string, now: number = Date.now()): CenteringState | null {
  const job = jobs.get(id);
  if (!job) return null;
  if (!job.state.running && job.endedAtMs !== null && now - job.endedAtMs > RESULT_SHOWN_MS) return null;
  return { ...job.state, steps: [] };
}

/** The last go to and whether it failed, kept until the next one. Null while one runs or when there has been none. */
export function lastCenteringAttempt(id: string): { failed: boolean; endedAtMs: number } | null {
  const job = jobs.get(id);
  return job && job.endedAtMs !== null ? { failed: job.state.phase === 'failed', endedAtMs: job.endedAtMs } : null;
}

export function nativeCenteringRunning(id: string): boolean {
  return jobs.get(id)?.state.running === true;
}

/** Starts the scope's own go to and center and returns at once; the page follows `nativeCentringState`. */
export function startNativeCentering(id: string, link: ScopeLink, target: { ra: number; dec: number; name: string }): CenteringState {
  if (nativeCenteringRunning(id)) throw new ControlError(409, 'CENTRING_RUNNING', 'Centering is already running.');
  const generation = ++generations;
  const job: Job = { state: begin(target.name), endedAtMs: null, generation };
  jobs.set(id, job);
  let solved = false;
  const current = (): boolean => jobs.get(id)?.generation === generation;
  const finish = (patch: Partial<CenteringState>): void => {
    if (!current()) return;
    job.state = { ...job.state, ...patch, running: false };
    job.endedAtMs = Date.now();
  };

  void nativeSlew(link, target.ra, target.dec, target.name, event => {
    if (!current()) return;
    const next = applyScopeEvent(job.state, event, solved);
    job.state = next.state;
    solved = next.solved;
  }).then(
    () => finish({ phase: 'done', centred: true, message: null }),
    err => {
      const message = err instanceof Error ? err.message : 'The telescope could not center on the target.';
      log.warn({ id, err: message }, '[native-centring] failed');
      finish(job.state.phase === 'cancelled' ? {} : { phase: 'failed', centred: null, message });
    },
  );
  return { ...job.state };
}

/** Stops a running job: the scope is told to end its go to, and the job reads as canceled rather than failed. */
export async function cancelNativeCentering(id: string, link: ScopeLink): Promise<void> {
  const job = jobs.get(id);
  if (!job?.state.running) return;
  job.state = { ...job.state, phase: 'cancelled', centred: null, message: null };
  try {
    await nativeStopGoto(link);
  } catch (err) {
    log.warn({ id, err: err instanceof Error ? err.message : err }, '[native-centring] could not stop the go to');
  }
}

/** For tests. */
export function resetNativeCentering(): void {
  jobs.clear();
}
