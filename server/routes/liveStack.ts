import { Router, Request, Response } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { getProfileById } from '../lib/telescopes.js';
import { isSeestarKind } from '../lib/types/telescopeKind.js';
import { getLiveStack, isLiveStackCamera, type LiveStackSession } from '../lib/liveStack/session.js';
import { DEFAULT_BRIGHTNESS, isBrightness } from '../lib/liveStack/render.js';
import { isNativeDisconnected } from '../lib/seestar/native/connection.js';
import { controlHostRefusal } from '../lib/seestar/controlHost.js';
import { getScopeLink } from '../lib/seestar/scopeLink.js';
import { getTelemetry, type ScopeTelemetry } from '../lib/seestar/telemetry.js';
import { nativeImagingState } from '../lib/seestar/native/imagingService.js';
import { previewRunning, startPreview, stopPreview } from '../lib/seestar/native/previewView.js';
import { ControlError } from '../lib/seestar/controlTypes.js';
import { annotateLivePicture, liveFieldOf, liveSolveState } from '../lib/liveStack/annotate.js';
import { log } from '../lib/logger.js';

/**
 * Mounted at /telescopes/:id/live-stack. Shows the stack a Seestar is building, fetched from its imaging port. It runs on its own while
 * a page is open (`/watch`), and an admin can pause it (`/stop`) and resume it (`/start`) for everyone.
 */
export const liveStackRouter = Router({ mergeParams: true });

function sessionFor(req: Request, res: Response): LiveStackSession | null {
  const id = typeof req.params.id === 'string' ? req.params.id : '';
  const profile = getProfileById(id);
  if (!profile) { res.apiError(404, 'NOT_FOUND', 'Telescope profile not found'); return null; }
  if (!isSeestarKind(profile.kind)) {
    res.apiError(400, 'NOT_SUPPORTED', 'Live stack is only available for Seestar telescopes.');
    return null;
  }
  if (!profile.hostname.trim()) {
    res.apiError(409, 'NO_ADDRESS', 'This telescope has no network address. Add one in Settings.');
    return null;
  }
  const refusal = controlHostRefusal(profile.hostname);
  if (refusal) { res.apiError(409, 'REMOTE_CONTROL_DISABLED', refusal); return null; }
  // `?camera=wide` is the wide-angle camera, `?camera=view` the telephoto's live frame; anything else is the stack.
  return getLiveStack(profile, isLiveStackCamera(req.query.camera) ? req.query.camera : 'main');
}

liveStackRouter.get('/status', (req: Request, res: Response) => {
  const session = sessionFor(req, res);
  if (!session) return;
  // The control page asks for this every few seconds while it is open, so a request is what "someone is looking" means.
  session.touch();
  res.apiSuccess(session.status());
});

/**
 * A page opened: start fetching the picture unless it was paused. Starting a fetch means pulling tens of megabytes from the telescope,
 * so the first watcher has to be an admin. Once it is running, every signed-in user may keep watching.
 */
liveStackRouter.post('/watch', (req: Request, res: Response) => {
  const session = sessionFor(req, res);
  if (!session) return;
  if (!session.status().running && req.userRole !== 'admin') {
    res.apiError(403, 'FORBIDDEN', 'An admin must start the live view for this telescope. You can watch once it is running.');
    return;
  }
  if (isNativeDisconnected(typeof req.params.id === 'string' ? req.params.id : '')) {
    res.apiError(409, 'DISCONNECTED', 'Nebulis is disconnected from this telescope. Connect to watch its picture.');
    return;
  }
  session.watch();
  res.apiSuccess(session.status());
});

liveStackRouter.post('/start', requireAdmin, (req: Request, res: Response) => {
  const session = sessionFor(req, res);
  if (!session) return;
  if (isNativeDisconnected(typeof req.params.id === 'string' ? req.params.id : '')) {
    res.apiError(409, 'DISCONNECTED', 'Nebulis is disconnected from this telescope. Connect to watch its picture.');
    return;
  }
  session.start();
  res.apiSuccess(session.status());
});

liveStackRouter.post('/stop', requireAdmin, (req: Request, res: Response) => {
  const session = sessionFor(req, res);
  if (!session) return;
  session.stop();
  res.apiSuccess(session.status());
});

/**
 * The stack as a JPEG. `?brightness=darker|seestar|brighter` picks how bright the sky is drawn (default `seestar`, which matches the
 * Seestar app). `?width=` caps the width (default 1080; 0 is full size).
 */
liveStackRouter.get('/preview.jpg', async (req: Request, res: Response) => {
  const session = sessionFor(req, res);
  if (!session) return;
  if (isNativeDisconnected(typeof req.params.id === 'string' ? req.params.id : '')) {
    res.apiError(409, 'DISCONNECTED', 'Nebulis is disconnected from this telescope.');
    return;
  }
  const brightness = isBrightness(req.query.brightness) ? req.query.brightness : DEFAULT_BRIGHTNESS;
  // A small set of widths, so a viewer cannot make the server render and cache thousands of sizes for one picture. 0 is full size.
  const raw = Number(req.query.width ?? 1080);
  const width = !Number.isFinite(raw) ? 1080
    : raw <= 0 ? 0
      : Math.min(2160, Math.max(360, Math.round(raw / 360) * 360));
  try {
    const jpeg = await session.preview(brightness, width);
    if (!jpeg) { res.apiError(404, 'NO_IMAGE', 'The telescope has not sent a stack yet.'); return; }
    res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
    res.send(jpeg);
  } catch (err) {
    log.error({ err }, 'live_stack_render_failed');
    res.locals.errorLogged = true;
    res.apiError(500, 'RENDER_FAILED', 'The stack could not be drawn.');
  }
});

/**
 * Where the catalog objects are in the picture on show. The picture is not a library file, so this is an estimate from where the
 * telescope says it looked (its own solve, or its pointing), in the same shape as GET /annotate.
 */
liveStackRouter.get('/annotate', async (req: Request, res: Response) => {
  const session = sessionFor(req, res);
  if (!session) return;
  const id = typeof req.params.id === 'string' ? req.params.id : '';
  const profile = getProfileById(id);
  if (!profile) { res.apiError(404, 'NOT_FOUND', 'Telescope profile not found'); return; }
  const camera = isLiveStackCamera(req.query.camera) ? req.query.camera : 'main';
  let telemetry: ScopeTelemetry | null = null;
  if (!isNativeDisconnected(id)) {
    try {
      telemetry = await getTelemetry(getScopeLink(profile.hostname.trim()));
    } catch {
      // No reading from the telescope: the answer is "no position", not an error.
    }
  }
  const status = session.status();
  const picture = status.width && status.height ? { width: status.width, height: status.height } : null;
  // The telescope's own report places the rings at once; a plate solve of the picture itself replaces it when it lands.
  const field = liveFieldOf(telemetry, profile.kind);
  const solution = camera !== 'wide'
    ? liveSolveState(`${id}:${camera}`, { center: field.center, longSideDeg: field.longSideDeg, picture, jpeg: () => session.preview(DEFAULT_BRIGHTNESS, 1080) })
    : undefined;
  res.apiSuccess(annotateLivePicture(telemetry, picture, { kind: profile.kind, targetId: nativeImagingState(id).target, camera }, solution));
});

/** Whether the preview view that Nebulis started is running. The page also reads the telescope's own view state from its telemetry. */
liveStackRouter.get('/view', (req: Request, res: Response) => {
  const session = sessionFor(req, res);
  if (!session) return;
  res.apiSuccess({ previewing: previewRunning(typeof req.params.id === 'string' ? req.params.id : '') });
});

/**
 * Starts the telescope's live view where it points (no slew, no stacking, nothing saved), so the live picture has frames to show when
 * nothing is being imaged. Refused while the telescope is busy or parked. Imaging, a plan, Stop and closing the page all end it.
 */
liveStackRouter.post('/view/start', requireAdmin, async (req: Request, res: Response) => {
  const session = sessionFor(req, res);
  if (!session) return;
  const id = typeof req.params.id === 'string' ? req.params.id : '';
  if (isNativeDisconnected(id)) { res.apiError(409, 'DISCONNECTED', 'Nebulis is disconnected from this telescope. Connect to start its preview.'); return; }
  const profile = getProfileById(id);
  try {
    await startPreview(id, getScopeLink((profile?.hostname ?? '').trim()));
    res.apiSuccess({ previewing: true });
  } catch (err) {
    if (err instanceof ControlError) { res.apiError(err.status, err.code, err.message); return; }
    res.apiError(502, 'DEVICE_ERROR', 'The telescope did not start its preview.');
  }
});

liveStackRouter.post('/view/stop', requireAdmin, async (req: Request, res: Response) => {
  const session = sessionFor(req, res);
  if (!session) return;
  const id = typeof req.params.id === 'string' ? req.params.id : '';
  const profile = getProfileById(id);
  await stopPreview(id, getScopeLink((profile?.hostname ?? '').trim()));
  res.apiSuccess({ previewing: previewRunning(id) });
});
