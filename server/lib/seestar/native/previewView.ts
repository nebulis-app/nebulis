/**
 * The telescope's own live preview, started from the Control page when nothing is being imaged.
 *
 * The scope only makes new frames while a view is running, and `get_current_img` hands back the last one it took, byte for byte, while
 * none is. The Seestar app starts a view when its preview opens; so does this. It is the same view an autofocus starts: it aims nowhere,
 * does not stack and saves nothing. The view is named `PREVIEW_NAME`, which is how a view of ours is told from one the person started
 * somewhere else, so ending the preview never ends anything but our own.
 *
 * Imaging replaces the view (every run starts its own), so a run that starts only forgets the preview here and sends nothing: a stop
 * sent after that would cancel the run.
 */
import type { ScopeLink } from '../scopeLink.js';
import { ControlError } from '../controlTypes.js';
import { readScopeState } from '../scopeControl.js';
import { log } from '../../logger.js';
import * as scope from './commands.js';
import { isStacking } from './channel.js';
import { currentTelescopeActivity } from './activity.js';
import { forgetPreview, markPreview, previewRunning } from './previewFlag.js';

export { previewRunning, forgetPreview };

export const PREVIEW_NAME = 'Preview';

/** Whether the view the scope is running now is the one this module started. */
async function viewIsOurs(link: ScopeLink): Promise<boolean> {
  const reply = await scope.readViewState(link);
  const view = ((reply.result ?? {}) as { View?: { state?: unknown; target_name?: unknown } }).View;
  return view?.state === 'working' && view.target_name === PREVIEW_NAME;
}

export async function startPreview(id: string, link: ScopeLink): Promise<void> {
  const busy = await currentTelescopeActivity(id, link);
  if (busy) throw new ControlError(409, 'BUSY', `The telescope is busy (${busy}). Stop that first, or watch its picture instead.`);
  // The arm is not raised for a preview: the person may not want it to move, and the Operate page has a button for that.
  if ((await readScopeState(link)).armClosed === true) throw new ControlError(409, 'ARM_FOLDED', 'The telescope is parked. Open its arm first.');
  await scope.startViewHere(link, false, PREVIEW_NAME);
  markPreview(id);
  // The scope's view can start stacking by itself once it has been up a moment. A preview is not a request to save frames.
  setTimeout(() => {
    if (!previewRunning(id)) return;
    void isStacking(link)
      .then(stacking => (stacking && previewRunning(id) ? scope.stopView(link, 'Stack') : undefined))
      .catch(() => undefined);
  }, 4_000);
}

/** Ends the preview if it is still ours. Returns whether a stop was sent. Never throws. */
export async function stopPreview(id: string, link: ScopeLink): Promise<boolean> {
  if (!forgetPreview(id)) return false;
  try {
    if (!(await viewIsOurs(link)) || (await isStacking(link))) return false;
    await scope.stopView(link);
    return true;
  } catch (err) {
    log.warn({ id, err: err instanceof Error ? err.message : err }, '[preview] could not stop the preview');
    return false;
  }
}
