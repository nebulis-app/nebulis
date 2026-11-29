/**
 * The telescope's own autofocus, started over its control channel and reported in the same shape as Nebulis's own (`autofocusService`),
 * so the Focus controls on the page do not care which one ran. The telescope sweeps the focuser and fits the best position itself, so
 * there is no sample curve or star size to show, only where it started, where it ended and how long it took.
 *
 * It only works while the telescope's live view is running (it needs stars to measure); without one it fails with code 279. The Seestar
 * app starts the live view itself when you ask it to focus, so this does too: a view is started where the telescope already points, the
 * focus runs, and the view is left running (as the app leaves it) so the live picture shows what it focused on.
 */
import type { ScopeLink } from '../scopeLink.js';
import type { AutofocusState } from '../controlTypes.js';
import { cameraOwner, claimCamera } from '../cameraGuard.js';
import { ControlError } from '../controlTypes.js';
import { log } from '../../logger.js';
import * as scope from './commands.js';
import { ensureArmOpen, isStacking } from './channel.js';

const idle = (): AutofocusState => ({
  running: false, phase: 'idle', outcome: null, samples: [], startPosition: null, finalPosition: null, fwhmBefore: null, fwhmAfter: null,
  durationS: null, startedAt: null, message: null,
});

const states = new Map<string, AutofocusState>();
const releases = new Map<string, () => void>();

export const nativeAutofocusState = (id: string): AutofocusState => states.get(id) ?? idle();

/** The firmware's code for "no star is detected". */
const NO_STAR = 279;

async function viewIsRunning(link: ScopeLink): Promise<boolean> {
  const reply = await scope.readViewState(link);
  const view = ((reply.result ?? {}) as { View?: { state?: unknown } }).View;
  return view?.state === 'working';
}

/** How long the view gets to come up, and to take its first frame, before the focus starts. Tests shorten them. */
export const viewStartTiming = { upMs: 10_000, pollMs: 500, firstFrameMs: 3_000 };

/**
 * Starts a live view where the telescope points, waits for it to come up and take a frame, and says whether it did. The scope's own view
 * can start stacking by itself once it has aimed; this one aims nowhere, but if a stack does start it is ended, because a focus is not
 * a request to save frames.
 */
async function startViewForFocus(link: ScopeLink): Promise<boolean> {
  await ensureArmOpen(link);
  await scope.startViewHere(link, false, 'Focus');
  const attempts = Math.max(1, Math.ceil(viewStartTiming.upMs / viewStartTiming.pollMs));
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (await viewIsRunning(link)) {
      await new Promise(resolve => setTimeout(resolve, viewStartTiming.firstFrameMs));
      if (await isStacking(link)) await scope.stopView(link, 'Stack');
      return true;
    }
    await new Promise(resolve => setTimeout(resolve, viewStartTiming.pollMs));
  }
  return false;
}

export async function startNativeAutofocus(id: string, link: ScopeLink): Promise<AutofocusState> {
  if (nativeAutofocusState(id).running) throw new ControlError(409, 'AUTOFOCUS_RUNNING', 'Autofocus is already running.');
  const viewWasRunning = await viewIsRunning(link);
  // Telescope imaging already holds the camera, and its view is what autofocus needs, so it focuses under that claim.
  releases.set(id, cameraOwner(id) === 'telescope imaging' ? () => undefined : claimCamera(id, 'autofocus'));
  const startedAt = new Date().toISOString();
  const startPosition = await scope.readFocuser(link).catch(() => null);
  states.set(id, { ...idle(), running: true, phase: 'running', startPosition, startedAt });
  void finish(id, link, startedAt, startPosition, viewWasRunning);
  return nativeAutofocusState(id);
}

async function finish(id: string, link: ScopeLink, startedAt: string, startPosition: number | null, viewWasRunning: boolean): Promise<void> {
  const seconds = () => Math.round((Date.now() - Date.parse(startedAt)) / 1000);
  try {
    if (!viewWasRunning && !(await startViewForFocus(link))) {
      throw new ControlError(409, 'NO_VIEW', 'The telescope did not start its live view, so it has no stars to focus on. Check that its arm is up and the lens cap is off.');
    }
    const result = await scope.autofocus(link);
    const finalPosition = await scope.readFocuser(link).catch(() => null);
    const base = { ...nativeAutofocusState(id), running: false, finalPosition, durationS: seconds() };
    if (result.state === 'complete') {
      states.set(id, { ...base, phase: 'done', outcome: finalPosition === startPosition ? 'unchanged' : 'focused', message: null });
    } else if (result.state === 'cancel') {
      states.set(id, { ...base, phase: 'cancelled', outcome: 'cancelled', message: null });
    } else if (result.code === NO_STAR) {
      // The UI words a failed focus by its phase, the way the older autofocus did; no stars is a failure, not a result.
      states.set(id, { ...base, phase: 'failed', outcome: 'no-stars', message: 'no-stars' });
    } else {
      const why = result.state === 'timeout' ? 'The telescope did not finish focusing in time.'
        : result.state === 'closed' ? 'The connection to the telescope dropped.'
          : result.error ?? 'The telescope could not focus.';
      states.set(id, { ...base, phase: 'failed', outcome: null, message: why });
    }
  } catch (err) {
    log.warn({ id, err: err instanceof Error ? err.message : err }, '[native-autofocus] failed');
    states.set(id, { ...nativeAutofocusState(id), running: false, phase: 'failed', durationS: seconds(), message: err instanceof Error ? err.message : 'The telescope could not start focusing.' });
  } finally {
    releases.get(id)?.();
    releases.delete(id);
  }
}

export async function cancelNativeAutofocus(id: string, link: ScopeLink): Promise<AutofocusState> {
  if (nativeAutofocusState(id).running) await scope.cancelAutofocus(link).catch(() => undefined);
  return nativeAutofocusState(id);
}

/** For tests. */
export function resetNativeAutofocus(): void {
  states.clear();
  for (const release of releases.values()) release();
  releases.clear();
}
