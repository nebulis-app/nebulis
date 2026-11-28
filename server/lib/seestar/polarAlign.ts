/**
 * Polar alignment with the Seestar's own three-point routine.
 *
 * The scope must be in EQ mode on a wedge. It slews, plate solves, rotates the RA axis twice more and solves again, then reports how
 * far the mount's axis is from the pole. The firmware ties the run to the connection that started it, so the link is held (pinged)
 * until the run ends, and a dropped connection fails the run: the scope has already canceled it by then.
 *
 * The error is the mount's, in degrees: `azimuthDeg` and `altitudeDeg` say how far off it points, so correct the tripod by that much
 * the other way. `restart: false` re-measures where the scope stands (one solve), to check the residual after adjusting the wedge.
 */
import { log } from '../logger.js';
import { claimCamera } from './cameraGuard.js';
import { readScopeState } from './scopeControl.js';
import { ScopeLinkError, type ScopeEvent, type ScopeLink } from './scopeLink.js';
import { ControlError } from './controlTypes.js';

/** A full run is about three minutes from deployed, a little more from parked. This is a stop for a run that never reports. */
const RUN_LIMIT_MS = 10 * 60_000;
/** Where in the sky the measurement is made, centered on declination = latitude + 30 x (band - 3): 3 is overhead, 2 and 4 are 30 degrees either side. */
export const DEC_BANDS = [2, 3, 4] as const;

/** The firmware's 3PPA `state_code` ladder. */
const STEPS: Record<number, PolarAlignStep> = {
  1: 'starting',
  5: 'moving-first',
  6: 'solving-first',
  10: 'moving-second',
  11: 'solving-second',
  14: 'solving-third',
  17: 'measuring',
};

export type PolarAlignStep =
  | 'starting'
  | 'moving-first'
  | 'solving-first'
  | 'moving-second'
  | 'solving-second'
  | 'solving-third'
  | 'measuring';

export type PolarAlignPhase = 'idle' | 'running' | 'done' | 'failed' | 'cancelled';

export interface PolarAlignError {
  totalDeg: number;
  azimuthDeg: number;
  altitudeDeg: number;
  totalArcsec: number | null;
}

export interface PolarAlignState {
  phase: PolarAlignPhase;
  step: PolarAlignStep | null;
  /** The newest measurement. Appears during the run and is final when the phase is 'done'. */
  error: PolarAlignError | null;
  message: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

const IDLE: PolarAlignState = { phase: 'idle', step: null, error: null, message: null, startedAt: null, finishedAt: null };

interface Run {
  state: PolarAlignState;
  link: ScopeLink;
  stop: () => void;
}

const runs = new Map<string, Run>();
const lastStates = new Map<string, PolarAlignState>();

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readError(source: unknown): PolarAlignError | null {
  if (typeof source !== 'object' || source === null) return null;
  const f = source as Record<string, unknown>;
  const totalDeg = num(f.total);
  const azimuthDeg = num(f.x);
  const altitudeDeg = num(f.y);
  if (totalDeg === null || azimuthDeg === null || altitudeDeg === null) return null;
  return { totalDeg, azimuthDeg, altitudeDeg, totalArcsec: num(f.total_arcsec) };
}

export function polarAlignState(profileId: string): PolarAlignState {
  return runs.get(profileId)?.state ?? lastStates.get(profileId) ?? IDLE;
}

export interface PolarAlignRequest {
  profileId: string;
  link: ScopeLink;
  /** True runs the whole three-point routine. False measures once where the scope is now. */
  restart: boolean;
  /** One of `DEC_BANDS`. Only used when `restart` is true. */
  decBand: number;
}

export async function startPolarAlign(request: PolarAlignRequest): Promise<PolarAlignState> {
  const { profileId, link } = request;
  if (runs.has(profileId)) throw new ControlError(409, 'ALIGN_RUNNING', 'A polar alignment is already running.');

  const scope = await readScopeState(link);
  if (scope.eqMode !== true) {
    throw new ControlError(409, 'NOT_EQ_MODE', 'Polar alignment needs the telescope in EQ mode on a wedge. Switch it to EQ mode first.');
  }

  const giveBackCamera = claimCamera(profileId, 'polar alignment');
  const release = link.hold();
  const startedAt = new Date().toISOString();
  const run: Run = {
    state: { ...IDLE, phase: 'running', step: 'starting', startedAt },
    link,
    stop: () => undefined,
  };

  let finished = false;
  const finish = (phase: PolarAlignPhase, message: string | null, error: PolarAlignError | null): void => {
    if (finished) return;
    finished = true;
    clearTimeout(limit);
    link.off('event', onEvent);
    link.off('closed', onClosed);
    release();
    giveBackCamera();
    const done: PolarAlignState = {
      phase,
      step: null,
      error: error ?? run.state.error,
      message,
      startedAt,
      finishedAt: new Date().toISOString(),
    };
    runs.delete(profileId);
    lastStates.set(profileId, done);
  };

  const onEvent = (event: ScopeEvent): void => {
    if (event.Event === '3PPA') {
      const code = num(event.state_code);
      const step = code === null ? undefined : STEPS[code];
      run.state = { ...run.state, step: step ?? run.state.step, error: readError(event.pa_error) ?? run.state.error };
      return;
    }
    if (event.Event !== 'EqModePA') return;
    if (event.state === 'complete') {
      finish('done', null, readError(event));
    } else if (event.state === 'cancel') {
      finish('cancelled', 'The alignment was stopped.', null);
    } else if (event.state === 'fail') {
      finish('failed', typeof event.error === 'string' ? event.error : 'The telescope could not finish the alignment.', null);
    }
  };
  const onClosed = (): void => {
    finish('failed', 'The connection to the telescope dropped, so it canceled the alignment.', null);
  };
  const limit = setTimeout(() => {
    finish('failed', 'The alignment did not finish. Stop it and try again.', null);
    void link.request('stop_polar_align').catch(() => undefined);
  }, RUN_LIMIT_MS);
  limit.unref();

  run.stop = () => {
    finish('cancelled', 'The alignment was stopped.', null);
  };
  link.on('event', onEvent);
  link.on('closed', onClosed);
  runs.set(profileId, run);
  lastStates.delete(profileId);

  try {
    const inner: Record<string, unknown> = { restart: request.restart };
    if (request.restart) inner.dec_pos_index = request.decBand;
    await link.request('start_polar_align', inner);
  } catch (err) {
    finish('failed', err instanceof ScopeLinkError ? err.message : 'The telescope did not start the alignment.', null);
    throw err;
  }
  log.info({ profileId, restart: request.restart }, '[polar-align] started');
  return run.state;
}

/** Stops a running alignment. Resolves with the final state, and also when nothing was running. */
export async function cancelPolarAlign(profileId: string, link: ScopeLink): Promise<PolarAlignState> {
  const run = runs.get(profileId);
  if (!run) return polarAlignState(profileId);
  try {
    await link.request('stop_polar_align');
  } catch (err) {
    log.warn({ profileId, err: err instanceof Error ? err.message : err }, '[polar-align] stop was not acknowledged');
  }
  run.stop();
  return polarAlignState(profileId);
}

/** For tests. */
export function resetPolarAlign(): void {
  for (const run of [...runs.values()]) run.stop();
  runs.clear();
  lastStates.clear();
}
