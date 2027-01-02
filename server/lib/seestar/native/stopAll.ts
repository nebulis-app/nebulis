/**
 * The page's Stop, over the telescope's own channel: end the go to, the imaging and the telescope's own plan. Each is tried on its own and
 * none is allowed to throw, so one that does not answer never stops the others.
 */
import type { ScopeLink } from '../scopeLink.js';
import { log } from '../../logger.js';
import { nativeImagingState, stopNativeImaging } from './imagingService.js';
import { cancelNativeCentering, nativeCenteringRunning } from './centringJob.js';
import { nativeAutofocusState, cancelNativeAutofocus } from './autofocusService.js';
import { readRunningPlan, stopFirmwarePlan } from './planHandoff.js';
import { stopView, readAppState } from './commands.js';
import { trackNativeStop } from './inflight.js';
import { forgetPreview } from './previewFlag.js';
import { stopFocusGuard } from '../focusGuard.js';
import { stopDewHeater } from '../dewHeater.js';

export interface NativeStopReport {
  /** What was stopped, for the log and the tests. */
  stopped: string[];
  /** What was asked to stop and did not answer. */
  failed: string[];
}

export function stopEverythingNative(id: string, link: ScopeLink): Promise<NativeStopReport> {
  return trackNativeStop(id, stopEverything(id, link));
}

/** How long the telescope is given to answer the one read that settles whether a Stop held. */
const CHECK_MS = 2000;

/**
 * Whether the person can be told it stopped. A null report is a Stop that had not finished in time. A command can be refused because
 * there was nothing to stop, so a refusal of the go to, the imaging or the view only counts when the telescope still shows a view
 * working, or cannot be read. A plan or an autofocus that did not stop always counts: neither shows as a working view.
 */
export async function stopHeld(report: NativeStopReport | null, link: ScopeLink): Promise<boolean> {
  if (report?.failed.length === 0) return true;
  if (report?.failed.some(name => name === 'plan' || name === 'autofocus')) return false;
  const read = readAppState(link)
    .then(reply => (reply.result as { View?: { state?: unknown } } | undefined)?.View?.state !== 'working')
    .catch(() => false);
  return Promise.race([read, new Promise<boolean>(resolve => { setTimeout(() => resolve(false), CHECK_MS).unref(); })]);
}

async function stopEverything(id: string, link: ScopeLink): Promise<NativeStopReport> {
  const report: NativeStopReport = { stopped: [], failed: [] };
  // Stop is the person's word: the focus guard must not start the run again behind it.
  stopFocusGuard(id);
  forgetPreview(id);
  await stopDewHeater(id);
  const attempt = async (name: string, work: () => Promise<unknown>): Promise<void> => {
    try {
      await work();
      report.stopped.push(name);
    } catch (err) {
      report.failed.push(name);
      log.warn({ id, name, err: err instanceof Error ? err.message : err }, '[native-stop] did not stop');
    }
  };
  // A centering job is a go to plus plate solves: tell it first, so the page shows "stopped" rather than "failed". Then end the go to
  // on the telescope either way, in case the job had already finished the slew and is still solving.
  if (nativeCenteringRunning(id)) await attempt('go to', () => cancelNativeCentering(id, link));
  await attempt('go to', () => stopView(link, 'ScopeGoto'));
  if (nativeAutofocusState(id).running) await attempt('autofocus', () => cancelNativeAutofocus(id, link));
  if (nativeImagingState(id).running) await attempt('imaging', () => stopNativeImaging(id, link));
  // Whatever view the scope is running, whoever started it: Nebulis's own run, the Seestar app, or the go to that the scope turns into a
  // stack by itself. Nebulis's record of its own runs is lost when the server restarts, so the scope is asked, not the record.
  await attempt('view', async () => {
    const state = (await readAppState(link)).result as { View?: { state?: unknown } } | undefined;
    if (state?.View?.state === 'working') await stopView(link);
  });
  const plan = await readRunningPlan(link).catch(() => null);
  if (plan?.state === 'working') await attempt('plan', () => stopFirmwarePlan(link));
  return report;
}
