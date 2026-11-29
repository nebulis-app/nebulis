/**
 * The Control page's commands, carried over the telescope's own channel (port 4700). Each function takes what the page sends and
 * does the job natively; the route then answers with a fresh status.
 *
 * Stop is not here: it lives in `stopAll.ts`, where each step is tried on its own so one that does not answer never blocks the rest.
 */
import type { ScopeEvent, ScopeLink } from '../scopeLink.js';
import { ControlError } from '../controlTypes.js';
import { readScopeState } from '../scopeControl.js';
import { log } from '../../logger.js';
import * as scope from './commands.js';
import type { OperationResult } from './operation.js';

/** Turns a job that did not complete into the error the page shows. */
export function requireComplete(result: OperationResult, what: string): void {
  if (result.state === 'complete') return;
  const reason = result.state === 'timeout' ? 'The telescope did not finish in time.'
    : result.state === 'closed' ? 'The connection to the telescope dropped.'
      : result.state === 'cancel' ? 'It was stopped.'
        : result.error ?? 'The telescope could not do it.';
  throw new ControlError(409, 'DEVICE_ERROR', `${what} did not finish. ${reason}`);
}

/**
 * Raises the arm if it is folded: the telescope will not slew from the folded position. `onRaising` is called only when the arm is folded
 * and is about to be raised, so a caller that tells the person what it is doing says "raising the arm" only when it really is.
 */
export async function ensureArmOpen(link: ScopeLink, onRaising?: () => void): Promise<void> {
  const state = await readScopeState(link);
  if (state.armClosed !== true) return;
  onRaising?.();
  requireComplete(await scope.openArm(link), 'Raising the arm');
}

/**
 * Refuses when the scope is stacking. A go to starts a new view, which would end the stack under it, so it has to be stopped on purpose.
 * Reads the scope's own job list rather than Nebulis's record of what it started, which a restart of this server wipes.
 */
export async function ensureNotStacking(link: ScopeLink): Promise<void> {
  if (await isStacking(link)) {
    throw new ControlError(409, 'STACK_RUNNING', 'The telescope is stacking. Stop imaging first, then go to and center.');
  }
}

/** Whether the scope's stack is working. It sits inside the view (`View.Stack`); a top-level `Stack` is read too in case a firmware reports it there. */
export async function isStacking(link: ScopeLink): Promise<boolean> {
  const state = (await scope.readAppState(link)).result as Record<string, unknown> | undefined;
  const working = (job: unknown): boolean => typeof job === 'object' && job !== null && (job as { state?: unknown }).state === 'working';
  const view = state?.View;
  return working(state?.Stack) || (typeof view === 'object' && view !== null && working((view as { Stack?: unknown }).Stack));
}

/**
 * Go to a target and center it. A bare `scope_goto` only trusts the mount's pointing model, so it can land well off target. The
 * telescope's own view start slews, plate solves and corrects until the target is in the middle. Autofocus stays off: this is a go to,
 * not the start of a run.
 */
export async function nativeSlew(
  link: ScopeLink, ra: number, dec: number, targetName = 'Target', onProgress?: (event: ScopeEvent) => void,
): Promise<void> {
  await ensureArmOpen(link);
  await ensureNotStacking(link);
  // A nicety, not a requirement: the scope refuses the setting while a view is stacking, and the go to is still wanted then.
  try {
    await scope.setAutofocusAfterGoto(link, false);
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : err }, '[native] could not turn autofocus-after-goto off');
  }
  const aimed = await scope.startView(link, { raHours: ra, decDegrees: dec, targetName, lightPollutionFilter: false }, onProgress);
  requireComplete(aimed, 'Centering on the target');
  // The scope's own view starts stacking by itself once it has aimed. A go to is not a request to save frames, so that stack is
  // ended here; otherwise the telescope writes a `Target_sub` folder and the next go to is refused as "the telescope is stacking".
  await scope.stopView(link, 'Stack').catch(err => {
    log.warn({ err: err instanceof Error ? err.message : err }, '[native] could not stop the stack a go to started');
  });
  await ensureTracking(link);
}

/**
 * Makes sure the mount follows the sky. The telescope's own view normally turns tracking on, but nothing here relied on that being so;
 * a go to that ended with the mount parked on one spot would drift the target out of the frame. Best effort: a telescope that refuses
 * the command is left as it is, and the Mount card shows the real state.
 */
export async function ensureTracking(link: ScopeLink): Promise<void> {
  try {
    await scope.setTracking(link, true);
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : err }, '[native] could not turn tracking on');
  }
}

export const nativeSync = (link: ScopeLink, ra: number, dec: number): Promise<unknown> => scope.syncCoordinates(link, ra, dec);

export async function nativePark(link: ScopeLink): Promise<void> {
  const state = await readScopeState(link);
  requireComplete(await scope.foldArm(link, state.eqMode === true), 'Folding the arm');
}

export const nativeUnpark = async (link: ScopeLink): Promise<void> => requireComplete(await scope.openArm(link), 'Raising the arm');

export const nativeTracking = (link: ScopeLink, on: boolean): Promise<unknown> => scope.setTracking(link, on);

/** About one degree a second at speed 240, the scale the telescope uses for its own joystick. */
const SPEED_PER_DEG_PER_S = 240;

/**
 * The page nudges one axis at a time with a signed rate in degrees a second (axis 0 is RA, 1 is Dec). The native move takes an angle
 * (0 right, 90 up, 180 left, 270 down) and a speed. The direction of each sign is unverified on hardware.
 */
export function nativeNudge(link: ScopeLink, axis: 0 | 1, rate: number, seconds: number): Promise<unknown> {
  const positive = rate > 0;
  const angle = axis === 0 ? (positive ? 0 : 180) : (positive ? 90 : 270);
  return scope.nudge(link, angle, Math.abs(rate) * SPEED_PER_DEG_PER_S, seconds);
}

export const nativeFocus = (link: ScopeLink, position: number): Promise<unknown> => scope.moveFocuser(link, position);
export const nativeGain = (link: ScopeLink, gain: number): Promise<unknown> => scope.setGain(link, gain);
export const nativeFilter = (link: ScopeLink, position: number): Promise<unknown> => scope.setFilterWheel(link, position);

/** Asks the telescope to stop the go to it is making. Best effort: the caller never waits on it. */
export const nativeStopGoto = (link: ScopeLink): Promise<unknown> => scope.stopView(link, 'ScopeGoto');
