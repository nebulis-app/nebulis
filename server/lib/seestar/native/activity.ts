/**
 * Is the telescope already doing something that another command must not interrupt?
 *
 * A job can belong to Nebulis (its camera claim, a native imaging run, a centering or autofocus job) or to the telescope itself
 * (its own plan, a stack its app started). Both matter: nothing else keeps a lease on the mount.
 *
 * The checks are ordered cheapest and most authoritative first. The two app-state reads at the end are only made when the cheap
 * checks found nothing, so an ordinary idle command costs one request.
 */
import type { ScopeLink } from '../scopeLink.js';
import { cameraOwner } from '../cameraGuard.js';
import { nativeImagingState, solarViewRunning } from './imagingService.js';
import { nativeCenteringRunning } from './centringJob.js';
import { nativeAutofocusState } from './autofocusService.js';
import { readRunningPlan } from './planHandoff.js';
import { isStacking } from './channel.js';
import { darkLibraryRunning } from './darkLibrary.js';

export type TelescopeActivity =
  | 'capture'
  | 'centring'
  | 'autofocus'
  | 'autogain'
  | 'polar alignment'
  | 'telescope imaging'
  | 'plan'
  | 'stacking'
  | 'dark library';

export interface ActivityOptions {
  /** Include a stack the telescope is running. Off for a command that is itself allowed to replace a stack (a go to or a new run). */
  stack?: boolean;
  /** A Moon, Sun or planet view is not a job to protect: it has no stack, and focusing is what it is for. Set by the focuser. */
  solarView?: boolean;
}

/** What the telescope is busy with, or null when it is free. Never throws: an unreadable state reads as free. */
export async function currentTelescopeActivity(
  id: string,
  link: ScopeLink,
  options: ActivityOptions = { stack: true },
): Promise<TelescopeActivity | null> {
  // A solar-system view holds the camera claim as 'telescope imaging'; a command that is fine during one steps past both checks.
  const solarOk = options.solarView === true && solarViewRunning(id);
  const owner = cameraOwner(id);
  if (owner && !(solarOk && owner === 'telescope imaging')) return owner;
  if (!solarOk && nativeImagingState(id).running) return 'telescope imaging';
  if (nativeCenteringRunning(id)) return 'centring';
  if (nativeAutofocusState(id).running) return 'autofocus';
  if (darkLibraryRunning(id)) return 'dark library';
  const plan = await readRunningPlan(link).catch(() => null);
  if (plan?.state === 'working') return 'plan';
  if (options.stack !== false && !solarOk && await isStacking(link).catch(() => false)) return 'stacking';
  return null;
}
