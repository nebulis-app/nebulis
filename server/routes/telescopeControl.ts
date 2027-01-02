import { Router, Request, Response } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { getProfileById, type TelescopeProfile } from '../lib/telescopes.js';
import { isSeestarKind, isTelescopeKind } from '../lib/types/telescopeKind.js';
import { KIND_FOV_DEG } from '../lib/companionGeometry.js';
import { type SeestarStatus } from '../lib/seestar/controlTypes.js';
import { cancelNativeCentering, lastCenteringAttempt, nativeCenteringRunning, nativeCenteringState, startNativeCentering } from '../lib/seestar/native/centringJob.js';
import { getNowImaging } from '../lib/seestar/nowImaging.js';
import { aimUnconfirmed } from '../lib/seestar/aimCheck.js';
import { wideRunOf } from '../lib/seestar/wideCapture.js';
import { cancelNativeAutofocus, nativeAutofocusState, startNativeAutofocus } from '../lib/seestar/native/autofocusService.js';
import { getHealthTracker } from '../lib/seestar/sessionHealth.js';
import { scopeRecorder } from '../lib/seestar/scopeRecorder.js';
import { getSkyConditions } from '../lib/seestar/skyConditions.js';
import { getScopeLink, ScopeLinkError, type ScopeLink } from '../lib/seestar/scopeLink.js';
import { log } from '../lib/logger.js';
import { sendControlError } from './controlErrorResponse.js';
import { currentTelescopeActivity, type ActivityOptions } from '../lib/seestar/native/activity.js';
import { controlHostRefusal } from '../lib/seestar/controlHost.js';
import { otherController, releaseController, takeController } from '../lib/seestar/native/controller.js';
import { hasConnectionKey } from '../lib/seestar/native/prefs.js';
import { shouldAutofocus } from '../lib/seestar/autofocusPolicy.js';
import * as nativeChannel from '../lib/seestar/native/channel.js';
import {
  lookForRunningStack, nativeImagingState, selectedCameraOf, solarViewRunning, selectNativeCamera, confirmNativeScan, setNativePlanetCorrection, setNativePlanetZoom, setNativeWatching, startNativeImaging,
  startNativePlanetRecording, stopNativeImaging, stopNativePlanetRecording, takeNativePlanetPhoto,
} from '../lib/seestar/native/imagingService.js';
import { stopPreview } from '../lib/seestar/native/previewView.js';
import { isNativeDisconnected, markNativeConnected, markNativeDisconnected, disconnectedStatus, unreachableStatus } from '../lib/seestar/native/connection.js';
import { getLiveStack } from '../lib/liveStack/session.js';
import { statusFromTelemetry } from '../lib/seestar/native/nativeStatus.js';
import { trackNativeStop } from '../lib/seestar/native/inflight.js';
import { stopEverythingNative, stopHeld } from '../lib/seestar/native/stopAll.js';
import { focusGuardState, startFocusGuard, stopFocusGuard } from '../lib/seestar/focusGuard.js';
import { readRunningPlan, stopFirmwarePlan } from '../lib/seestar/native/planHandoff.js';
import { dewHeaterState, startDewHeater, stopDewHeater } from '../lib/seestar/dewHeater.js';
import {
  FOCUS_GUARD_DEFAULTS, FOCUS_GUARD_LIMITS, focusGuardConfigPatchSchema, getFocusGuardConfig, resetFocusGuardConfig, saveFocusGuardConfig,
} from '../lib/seestar/focusGuardConfig.js';
import {
  DEW_HEATER_DEFAULTS, DEW_HEATER_LIMITS, dewHeaterConfigPatchSchema, getDewHeaterConfig, resetDewHeaterConfig, saveDewHeaterConfig,
} from '../lib/seestar/dewHeaterConfig.js';
import { SCOPE_SYNC_DEFAULTS, getScopeSyncConfig, saveScopeSyncConfig, scopeSyncConfigPatchSchema } from '../lib/seestar/scopeSyncConfig.js';
import { lastFrameSavingCheck } from '../lib/seestar/native/frameSaving.js';
import { getTelemetry } from '../lib/seestar/telemetry.js';
import { ControlStreamLoop, STREAM_TICK_MS } from '../lib/seestar/controlStream.js';
import { PLANET_ZOOMS, readSettings, setSettings } from '../lib/seestar/native/commands.js';
import { planetCorrectionBody, planetRecordingBody, planetZoomBody } from '../lib/seestar/planetViewSchemas.js';
import {
  cameraBody, centerBody, coordinatesBody, gainBody, guardSwitchBody, nativeImagingBody, nudgeBody, positionBody, trackingBody, writableSettingBody,
} from '../lib/seestar/controlSchemas.js';
import { findSolarBodies, isHiddenSolarBody, isPlanetId, solarBodyPosition, type SolarSite } from '../lib/solarSystem.js';
import { getActiveSite } from '../lib/observingSites.js';
import { SAFE_WHILE_BUSY, SETTING_VALUES, WRITABLE_SETTINGS } from '../lib/seestar/native/writableSettings.js';

/**
 * Mounted at /telescopes/:id/control. Live control of a Seestar over its own control channel (port 4700).
 *
 * Every command here runs over the telescope's own channel as JSON-RPC; there is no other channel to fall back to.
 */
export const telescopeControlRouter = Router({ mergeParams: true });

/** A telescope this router may drive, resolved once per request. */
interface ControlTarget {
  id: string;
  host: string;
  profile: TelescopeProfile;
}

/** Resolves the telescope for :id, or answers the request and returns null. */
function targetFor(req: Request, res: Response, opts: { lease?: boolean } = {}): ControlTarget | null {
  const id = typeof req.params.id === 'string' ? req.params.id : '';
  const profile = getProfileById(id);
  if (!profile) {
    res.apiError(404, 'NOT_FOUND', 'Telescope profile not found');
    return null;
  }
  if (!isSeestarKind(profile.kind)) {
    res.apiError(400, 'NOT_SUPPORTED', 'Live control is only available for Seestar telescopes.');
    return null;
  }
  const host = profile.hostname.trim();
  if (!host) {
    res.apiError(409, 'NO_ADDRESS', 'This telescope has no network address. Add one in Settings.');
    return null;
  }
  const refusal = controlHostRefusal(host);
  if (refusal) {
    res.apiError(409, 'REMOTE_CONTROL_DISABLED', refusal);
    return null;
  }
  // A command takes a short lease; a read never does. This keeps two admins from driving the mount at once.
  if (opts.lease !== false && req.method !== 'GET' && req.method !== 'HEAD' && req.userRole === 'admin') {
    const userId = req.userId ?? req.username ?? 'api-key';
    const name = req.username ?? 'another session';
    const other = otherController(profile.id, userId);
    if (other) {
      res.apiError(409, 'CONTROLLED_ELSEWHERE', `${other} is controlling this telescope. Wait a moment, or let them finish.`);
      return null;
    }
    takeController(profile.id, userId, name);
  }
  return { id: profile.id, host, profile };
}

function sendError(res: Response, err: unknown): void {
  sendControlError(res, err, { tag: 'seestar-control', code: 'CONTROL_FAILED', message: 'The command failed.' });
}

function linkFor(target: ControlTarget): ScopeLink {
  return getScopeLink(target.host);
}

/**
 * Refuses when the telescope is busy with a job another command must not interrupt. A plan, native imaging and a stack get their
 * own error codes because the pages already word those cases differently.
 */
async function assertTelescopeIdle(target: ControlTarget, res: Response, action: string, options?: ActivityOptions): Promise<boolean> {
  const activity = await currentTelescopeActivity(target.id, linkFor(target), options);
  if (!activity) return true;
  if (activity === 'plan') {
    res.apiError(409, 'PLAN_RUNNING', `The telescope is running its own plan. Stop it before ${action}.`);
  } else if (activity === 'telescope imaging') {
    res.apiError(409, 'IMAGING_RUNNING', `The telescope is imaging. Stop it before ${action}.`);
  } else if (activity === 'stacking') {
    res.apiError(409, 'STACK_RUNNING', `The telescope is stacking. Stop it before ${action}.`);
  } else {
    res.apiError(409, 'TELESCOPE_BUSY', `The telescope is busy with ${activity}. Wait for it to finish, or press Stop, before ${action}.`);
  }
  return false;
}

/**
 * The status the page reads, from the telescope's own channel. A read that fails answers unreachable.
 */
async function statusFor(target: ControlTarget, force = false): Promise<SeestarStatus> {
  // Nebulis has let go of this telescope: nothing is asked of it until Connect.
  if (isNativeDisconnected(target.id)) return disconnectedStatus(target.profile.name);
  try {
    const status = statusFromTelemetry(await getTelemetry(linkFor(target), force));
    noteStatusError(target, null);
    return status;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'The telescope is unreachable.';
    noteStatusError(target, err);
    return unreachableStatus(target.profile.name, message);
  }
}

/** The last reason each telescope's status read failed, so the log says when it starts failing, why, and when it
 *  answers again, once each, not on every poll. The page shows the reason only in its Unreachable notice; a log line
 *  is what a user can send to tell a firmware that hangs up after sign-in ("closed") from a network problem. */
const lastStatusError = new Map<string, string>();
function noteStatusError(target: ControlTarget, err: unknown): void {
  const key = target.id;
  if (err === null) {
    if (lastStatusError.delete(key)) log.info({ telescopeId: key }, '[control] telescope answers again');
    return;
  }
  const kind = err instanceof ScopeLinkError ? err.kind : 'other';
  const message = err instanceof Error ? err.message : String(err);
  const reason = `${kind}: ${message}`;
  if (lastStatusError.get(key) === reason) return;
  lastStatusError.set(key, reason);
  log.warn({ telescopeId: key, kind, error: message }, '[control] telescope status could not be read');
}

// GET /status: cached snapshot, safe for several tabs to poll.
telescopeControlRouter.get('/status', async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  try {
    res.apiSuccess(await statusFor(target));
  } catch (err) {
    sendError(res, err);
  }
});

/**
 * One Server-Sent Events stream of everything the Control page polls: status, run, live picture state, focus guard and dew heater for
 * anyone, and the telescope's telemetry for an admin (its own route is admin only). Each is sent when it changes (`controlStream.ts`),
 * from what the server already holds, so it adds no traffic to the telescope. The page writes each event into the cache of the query it
 * replaces, and slows that query's own polling to a safety net while the stream is up.
 */
telescopeControlRouter.get('/stream', (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  const admin = req.userRole === 'admin';
  const loop = new ControlStreamLoop({
    send: (event, data) => { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); },
    heartbeat: () => { res.write(': keep-alive\n\n'); },
    sources: {
      status: { everyMs: 3000, read: () => statusFor(target) },
      native: {
        everyMs: 1000,
        read: () => {
          // Reading the run is also what takes up a stack that was started elsewhere, as the polled route does.
          if (!isNativeDisconnected(target.id)) lookForRunningStack(target.id, linkFor(target));
          return nativeImagingState(target.id);
        },
      },
      live: {
        everyMs: 1000,
        read: () => {
          if (isNativeDisconnected(target.id)) return null;
          const session = getLiveStack(target.profile);
          // Someone is looking: that is what keeps the picture being fetched, as the polled status route did.
          session.touch();
          return session.status();
        },
      },
      guard: { everyMs: 2000, read: () => focusGuardState(target.id) },
      dew: { everyMs: 2000, read: () => dewHeaterState(target.id) },
      ...(admin ? { telemetry: { everyMs: 5000, read: () => (isNativeDisconnected(target.id) ? null : getTelemetry(linkFor(target))) } } : {}),
    },
  });
  const timer = setInterval(() => void loop.tick(), STREAM_TICK_MS);
  void loop.tick();
  req.on('close', () => { loop.close(); clearInterval(timer); });
});

/**
 * Connect and Disconnect are Nebulis's own: the native channel opens when it is first used, so Disconnect lets go (Nebulis stops
 * reading, watching and showing the telescope and closes the connection; the telescope carries on with whatever it is doing) and
 * Connect picks it up again.
 */
telescopeControlRouter.post('/connect', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  markNativeConnected(target.id);
  // A run the telescope kept going while Nebulis was disconnected gets its background checks back.
  setNativeWatching(target.id, true);
  scopeRecorder().setPaused(target.id, false);
  getLiveStack(target.profile).start();
  res.apiSuccess(await statusFor(target, true));
});

telescopeControlRouter.post('/disconnect', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  // The planet preview is Nebulis's own doing, so it is ended while commands still go through.
  await stopPreview(target.id, linkFor(target));
  getLiveStack(target.profile, 'view').stop();
  markNativeDisconnected(target.id);
  releaseController(target.id);
  setNativeWatching(target.id, false);
  scopeRecorder().setPaused(target.id, true);
  // Both cameras and the frame-measuring stop with it: Disconnect means nothing is read from the telescope any more.
  getLiveStack(target.profile).stop();
  getLiveStack(target.profile, 'wide').stop();
  getHealthTracker(target.profile).stopWatching();
  // Nebulis lets go of the telescope, so it must not stop and restart a run behind the person's back.
  stopFocusGuard(target.id);
  await stopDewHeater(target.id, false);
  linkFor(target).close();
  res.apiSuccess(await statusFor(target, true));
});

/**
 * Go to over the telescope's own channel. Its view start slews, plate solves and corrects, then starts stacking by itself; that stack
 * is ended here, because a go to is not a request to save frames. The page's Go to and center shows the full progress.
 */
telescopeControlRouter.post('/slew', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  const parsed = coordinatesBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  if (!(await assertTelescopeIdle(target, res, 'moving the telescope', { stack: false }))) return;
  try {
    await nativeChannel.nativeSlew(linkFor(target), parsed.data.ra, parsed.data.dec, parsed.data.name ?? 'Target');
    res.apiSuccess(await statusFor(target, true));
  } catch (err) {
    sendError(res, err);
  }
});

telescopeControlRouter.post('/sync', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  const parsed = coordinatesBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  if (!(await assertTelescopeIdle(target, res, 'syncing the mount'))) return;
  try {
    await nativeChannel.nativeSync(linkFor(target), parsed.data.ra, parsed.data.dec);
    res.apiSuccess(await statusFor(target, true));
  } catch (err) {
    sendError(res, err);
  }
});

// Stop ends the go to, the telescope's own imaging, its autofocus and its own plan. It is allowed a few seconds and never holds the
// answer back: Stop must work even when the channel does not.
telescopeControlRouter.post('/abort', requireAdmin, async (req: Request, res: Response) => {
  // Stop must work for any admin, even while another session holds the controller lease.
  const target = targetFor(req, res, { lease: false });
  if (!target) return;
  try {
    const link = linkFor(target);
    const wait = new Promise<null>(resolve => setTimeout(() => resolve(null), 4000));
    const report = await Promise.race([stopEverythingNative(target.id, link), wait]);
    if (!(await stopHeld(report, link))) {
      res.apiError(409, 'STOP_NOT_CONFIRMED', 'The telescope did not confirm the stop. Try again, or stop it in the Seestar app.');
      return;
    }
    res.apiSuccess(await statusFor(target, true));
  } catch (err) {
    sendError(res, err);
  }
});

telescopeControlRouter.post('/park', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  if (!(await assertTelescopeIdle(target, res, 'parking'))) return;
  try {
    await nativeChannel.nativePark(linkFor(target));
    res.apiSuccess(await statusFor(target, true));
  } catch (err) {
    sendError(res, err);
  }
});

telescopeControlRouter.post('/unpark', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  if (!(await assertTelescopeIdle(target, res, 'unparking'))) return;
  try {
    await nativeChannel.nativeUnpark(linkFor(target));
    res.apiSuccess(await statusFor(target, true));
  } catch (err) {
    sendError(res, err);
  }
});

telescopeControlRouter.post('/tracking', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  const parsed = trackingBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  if (!(await assertTelescopeIdle(target, res, 'changing tracking'))) return;
  try {
    await nativeChannel.nativeTracking(linkFor(target), parsed.data.on);
    res.apiSuccess(await statusFor(target, true));
  } catch (err) {
    sendError(res, err);
  }
});

telescopeControlRouter.post('/nudge', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  const parsed = nudgeBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  if (!(await assertTelescopeIdle(target, res, 'moving the mount'))) return;
  try {
    await nativeChannel.nativeNudge(linkFor(target), parsed.data.axis, parsed.data.rate, parsed.data.seconds);
    res.apiSuccess(await statusFor(target, true));
  } catch (err) {
    sendError(res, err);
  }
});

telescopeControlRouter.post('/focus', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  const parsed = positionBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  if (!(await assertTelescopeIdle(target, res, 'moving the focuser', { solarView: true }))) return;
  try {
    await nativeChannel.nativeFocus(linkFor(target), parsed.data.position);
    res.apiSuccess(await statusFor(target, true));
  } catch (err) {
    sendError(res, err);
  }
});

telescopeControlRouter.post('/gain', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  const parsed = gainBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  if (!(await assertTelescopeIdle(target, res, 'changing the gain', { solarView: true }))) return;
  try {
    await nativeChannel.nativeGain(linkFor(target), parsed.data.gain);
    res.apiSuccess(await statusFor(target, true));
  } catch (err) {
    sendError(res, err);
  }
});

telescopeControlRouter.post('/filter', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  const parsed = positionBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  if (!(await assertTelescopeIdle(target, res, 'changing the filter', { solarView: true }))) return;
  try {
    await nativeChannel.nativeFilter(linkFor(target), parsed.data.position);
    res.apiSuccess(await statusFor(target, true));
  } catch (err) {
    sendError(res, err);
  }
});

// ---- center on target: the telescope's own AutoGoto ---------------------------------------

telescopeControlRouter.post(['/centre', '/center'], requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  const parsed = centerBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const { ra, dec, name } = parsed.data;
  if (!Number.isFinite(ra) || ra < 0 || ra >= 24 || !Number.isFinite(dec) || dec < -90 || dec > 90) {
    res.apiError(422, 'BAD_COORDINATES', 'Right ascension must be from 0 up to 24 hours and declination from -90 to 90 degrees.');
    return;
  }
  if (nativeImagingState(target.id).running) {
    res.apiError(409, 'IMAGING_RUNNING', 'The telescope is imaging. Stop it first, then go to and center.');
    return;
  }
  if (!(await assertTelescopeIdle(target, res, 'centering', { stack: false }))) return;
  try {
    // Refused here rather than inside the background job, so the person sees the reason on the button they pressed.
    await nativeChannel.ensureNotStacking(linkFor(target));
    res.apiSuccess({ ...startNativeCentering(target.id, linkFor(target), { ra, dec, name: name ?? 'Target' }), frame: null });
  } catch (err) {
    sendError(res, err);
  }
});

telescopeControlRouter.get(['/centre', '/center'], (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id : '';
  const state = nativeCenteringState(id);
  res.apiSuccess(state ? { ...state, frame: null } : null);
});

/** Native centering has no frame to show. */
telescopeControlRouter.get(['/centre/preview.jpg', '/center/preview.jpg'], (_req: Request, res: Response) => {
  res.apiError(404, 'NO_IMAGE', 'Native centering does not take a picture to show.');
});

telescopeControlRouter.post(['/centre/cancel', '/center/cancel'], requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  try {
    if (nativeCenteringRunning(target.id)) await cancelNativeCentering(target.id, linkFor(target));
    const state = nativeCenteringState(target.id);
    res.apiSuccess(state ? { ...state, frame: null } : null);
  } catch (err) {
    sendError(res, err);
  }
});

// ---- autofocus ---------------------------------------------------------------------------

telescopeControlRouter.post('/autofocus', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  try {
    res.apiSuccess(await startNativeAutofocus(target.id, linkFor(target)));
  } catch (err) {
    sendError(res, err);
  }
});

telescopeControlRouter.get('/autofocus', (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  res.apiSuccess(nativeAutofocusState(target.id));
});

telescopeControlRouter.post('/autofocus/cancel', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  try {
    res.apiSuccess(await cancelNativeAutofocus(target.id, linkFor(target)));
  } catch (err) {
    sendError(res, err);
  }
});

// ---- what the telescope is imaging ----------------------------------------------

/** The target the telescope is writing frames for (read from its share), or the object nearest where the mount points. */
telescopeControlRouter.get('/target', async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  if (isNativeDisconnected(target.id)) {
    res.apiError(409, 'DISCONNECTED', 'Nebulis is disconnected from this telescope. Connect to read it.');
    return;
  }
  try {
    const status = await statusFor(target);
    const { ra, dec } = status.mount;
    const position = status.mount.connected && ra !== null && dec !== null ? { raDeg: ra * 15, decDeg: dec } : null;
    const run = nativeImagingState(target.id);
    const endedAt = !run.running && run.endedAt ? Date.parse(run.endedAt) : Number.NaN;
    // The telescope's own report, for the wide camera on Star Trails and to tell a stalled stack from a preview that writes no frames.
    const telemetry = await getTelemetry(linkFor(target)).catch(() => null);
    const now = await getNowImaging({
      profile: target.profile, position, parked: status.mount.atPark === true,
      stacking: telemetry ? telemetry.activity.stack !== null : null,
      stoppedAtMs: Number.isFinite(endedAt) ? endedAt : null,
      runStartedAtMs: run.running && run.startedAt ? Date.parse(run.startedAt) : null,
      // A plan that just ended leaves a frame under a few minutes old. A view that was never read says nothing either way.
      idle: telemetry !== null && telemetry.activity.viewState !== null && telemetry.activity.viewState !== 'working',
    });
    // The wide camera on Star Trails: the mount points at whatever it last aimed at, which is not what is being captured.
    const wide = telemetry ? wideRunOf(telemetry) : null;
    // A Moon, Sun or planet view: the mount points at the body, and the nearest catalog object to it (NGC 3020 beside Jupiter) is not the target.
    const solar = solarViewRunning(target.id) && run.target ? { name: run.target } : null;
    // A go to or a start that failed leaves a position the telescope never confirmed: no "on target" claim over it.
    const runAttempt = !run.running && run.endedAt ? { failed: run.phase === 'failed', endedAtMs: Date.parse(run.endedAt) } : null;
    const attempts = [lastCenteringAttempt(target.id), runAttempt].filter(a => a !== null);
    const unconfirmed = aimUnconfirmed(target.id, attempts, position) && !now.imaging;
    const shown = unconfirmed ? { ...now, offsetArcmin: null, aimUnconfirmed: true } : now;
    res.apiSuccess(wide
      ? { ...now, imaging: true, source: 'share', objectId: null, targetName: null, session: null, stalled: null, offsetArcmin: null, wide }
      : solar
        ? { ...now, imaging: true, source: 'share', objectId: null, targetName: solar.name, session: null, stalled: null, offsetArcmin: null, solar }
        : shown);
  } catch (err) {
    sendError(res, err);
  }
});

// ---- how the night is going --------------------------------------------------------

/**
 * The night's measured frames and the trend: star count, star size, roundness, and a verdict. Asking keeps the measuring going, and
 * each frame is a 16 MB read from the telescope's share, so only an admin may start it. Viewers still see the result when an admin
 * has it running.
 */
telescopeControlRouter.get('/health', requireAdmin, (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  if (isNativeDisconnected(target.id)) {
    res.apiError(409, 'DISCONNECTED', 'Nebulis is disconnected from this telescope. Connect to read it.');
    return;
  }
  const tracker = getHealthTracker(target.profile);
  tracker.watch();
  res.apiSuccess(tracker.snapshot());
});

/** The sky now at the observing site, and the Moon's distance from where the telescope points. */
telescopeControlRouter.get('/conditions', async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  try {
    const { mount } = await statusFor(target);
    const pointing = mount.connected && mount.ra !== null && mount.dec !== null ? { raHours: mount.ra, decDeg: mount.dec } : null;
    res.apiSuccess(await getSkyConditions({ pointing }));
  } catch (err) {
    sendError(res, err);
  }
});

/** Writes one of the telescope's own settings from the allowlist, and returns a refreshed snapshot. */
telescopeControlRouter.put('/settings', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  const parsed = writableSettingBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const { key, value } = parsed.data;
  const type = WRITABLE_SETTINGS[key];
  if (!type) {
    res.apiError(422, 'UNKNOWN_SETTING', `"${key}" cannot be changed from here.`);
    return;
  }
  if ((type === 'boolean' && typeof value !== 'boolean') || (type === 'number' && typeof value !== 'number') || (type === 'string' && typeof value !== 'string')) {
    res.apiError(422, 'BAD_SETTING', `"${key}" must be a ${type}.`);
    return;
  }
  const allowed = SETTING_VALUES[key];
  if (allowed && !allowed.includes(String(value))) {
    res.apiError(422, 'BAD_SETTING', `"${key}" must be one of ${allowed.join(', ')}.`);
    return;
  }
  if (!SAFE_WHILE_BUSY.has(key) && !(await assertTelescopeIdle(target, res, `changing ${key}`))) return;
  try {
    await setSettings(linkFor(target), { [key]: value });
    res.apiSuccess(await getTelemetry(linkFor(target), true));
  } catch (err) {
    sendError(res, err);
  }
});

/** The active observing site's position, or null when it has none (a position is then worked out from the middle of the Earth). */
function activeSiteForSky(): SolarSite | null {
  const site = getActiveSite();
  return site.latitude !== null && site.longitude !== null ? { latitude: site.latitude, longitude: site.longitude } : null;
}

/**
 * The Moon, the Sun and the planets a typed search names, with where each is now, for the Go to search. They are not in the deep-sky
 * catalog because they move. Anything that is not one of these returns an empty list.
 */
telescopeControlRouter.get('/solar-system', (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  const query = typeof req.query.q === 'string' ? req.query.q.slice(0, 80) : '';
  const site = activeSiteForSky();
  const now = new Date();
  const results = findSolarBodies(query).map(id => {
    const p = solarBodyPosition(id, now, site);
    return { id, name: p.name, kind: p.kind, ra: p.raJ2000, dec: p.decJ2000, altitudeDeg: p.altitudeDeg, azimuthDeg: p.azimuthDeg, magnitude: p.magnitude };
  });
  res.apiSuccess({ results, locationSet: site !== null });
});

/** The exposures the telescope's own stacking accepts, in seconds. 2 and 5 only in expert mode. */
const STACK_EXPOSURES = new Set([10, 20, 30, 60]);
const EXPERT_EXPOSURES = new Set([2, 5, 10, 20, 30, 60]);

/** The long side of a telescope kind's field, degrees, or undefined when the kind is not known. */
function fieldLongSideDegFor(kind: string): number | undefined {
  const fov = isTelescopeKind(kind) ? KIND_FOV_DEG[kind] : undefined;
  return fov ? Math.max(fov.widthDeg, fov.heightDeg) : undefined;
}

/** Starts imaging with the telescope's own pipeline: it goes to the target, solves, focuses if asked, stacks and saves its own files. */
telescopeControlRouter.post('/native/imaging', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  const parsed = nativeImagingBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  if (!hasConnectionKey()) {
    res.apiError(409, 'NO_CONNECTION_KEY', 'Telescope imaging needs the Seestar app key. Import the app file in Setup.');
    return;
  }
  // A Moon, Sun or planet view is replaced by the next target; everything else must be stopped first.
  if (!solarViewRunning(target.id) && !(await assertTelescopeIdle(target, res, 'starting a new run', { stack: false }))) return;
  const b = parsed.data;
  if (isHiddenSolarBody(b.solarSystem)) {
    res.apiError(422, 'SOLAR_BODY_UNAVAILABLE', 'The Moon and the Sun are not available from Nebulis yet.');
    return;
  }
  // Never point at the Sun on an unconfirmed filter. The page asks for a separate confirmation; this is the backstop for any client.
  if (b.solarSystem === 'sun' && b.solarFilterConfirmed !== true) {
    res.apiError(422, 'SOLAR_FILTER_UNCONFIRMED', 'Pointing at the Sun needs a solar filter. Confirm that it is fitted before starting.');
    return;
  }
  if (!b.solarSystem) {
    if (!EXPERT_EXPOSURES.has(b.exposureS)) {
      res.apiError(422, 'BAD_EXPOSURE', 'The telescope stacks 2, 5, 10, 20, 30 or 60 second frames.');
      return;
    }
    // 2 s and 5 s are expert-mode only. Ask the telescope only when one of those is requested, so an ordinary run costs no extra read.
    if (!STACK_EXPOSURES.has(b.exposureS)) {
      const settings = await readSettings(linkFor(target)).then(r => r.result).catch(() => null);
      const expert = typeof settings === 'object' && settings !== null && (settings as Record<string, unknown>).expert_mode === true;
      if (!expert) {
        res.apiError(422, 'BAD_EXPOSURE', 'The telescope stacks 10, 20, 30 or 60 second frames. Turn on expert mode on the telescope for 2 or 5 seconds.');
        return;
      }
    }
  }
  // A planet is not found by the telescope itself, so it is sent where the planet is now, in coordinates of the date.
  const planet = isPlanetId(b.solarSystem) ? solarBodyPosition(b.solarSystem, new Date(), activeSiteForSky()) : null;
  try {
    const started = await startNativeImaging(target.id, linkFor(target), {
      target: b.target ? { name: b.target.name, raHours: b.target.ra, decDegrees: b.target.dec } : null,
      solarSystem: b.solarSystem,
      ...(planet ? { planet: { raHours: planet.raDate, decDegrees: planet.decDate } } : {}),
      exposureS: b.exposureS,
      ...(b.mosaic === undefined || b.solarSystem !== undefined ? {} : { mosaic: b.mosaic }),
      lightPollutionFilter: b.lightPollutionFilter === true,
      // A Moon, Sun or planet view has no stars to focus on (the scope reports none), so the setting does not reach it.
      autofocus: b.solarSystem ? b.autofocus === true : shouldAutofocus(b.autofocus === true),
      fieldLongSideDeg: fieldLongSideDegFor(target.profile.kind),
      dither: b.dither === true,
      centerOnTarget: planet !== null && b.centerOnTarget === true,
    });
    // The guard belongs to the run just started: a new run replaces any earlier guard, and runs it cannot watch (the Moon, a planet) have none.
    if (b.focusGuard === true && !b.solarSystem) startFocusGuard(target.id, target.profile, linkFor(target));
    else stopFocusGuard(target.id);
    // Same for the dew heater guard, which any run may ask for: a Moon or planet view is out in the same air.
    if (b.dewHeater === true) startDewHeater(target.id, linkFor(target));
    else await stopDewHeater(target.id);
    res.apiSuccess(started);
  } catch (err) {
    sendError(res, err);
  }
});

telescopeControlRouter.get('/native/imaging', (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  // The run state is only in memory. After a restart, or for a stack the Seestar app started, the page finds an idle record here; look at
  // the telescope, in the background, and take up the stack if it is running. The next poll answers with it.
  if (!isNativeDisconnected(target.id)) lookForRunningStack(target.id, linkFor(target));
  res.apiSuccess(nativeImagingState(target.id));
});

telescopeControlRouter.post('/native/imaging/stop', requireAdmin, async (req: Request, res: Response) => {
  // As with Stop all, any admin can stop, even while another session holds the controller lease.
  const target = targetFor(req, res, { lease: false });
  if (!target) return;
  // The person's Stop ends the guard first, so it cannot start the run again.
  stopFocusGuard(target.id);
  await stopDewHeater(target.id);
  try {
    const link = linkFor(target);
    res.apiSuccess(await trackNativeStop(target.id, (async () => {
      // A plan has to be stopped as a plan, or the telescope goes on to its next target.
      const plan = await readRunningPlan(link).catch(() => null);
      if (plan?.state === 'working') await stopFirmwarePlan(link);
      return stopNativeImaging(target.id, link, { confirm: true });
    })()));
  } catch (err) {
    sendError(res, err);
  }
});

telescopeControlRouter.get('/native/focus-guard', (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  res.apiSuccess(focusGuardState(target.id));
});

/** Turns the focus guard on or off for the run that is going. A guard turned on mid-run takes its baseline from the frames that follow. */
telescopeControlRouter.post('/native/focus-guard', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  const parsed = guardSwitchBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  if (!parsed.data.enabled) {
    res.apiSuccess(stopFocusGuard(target.id));
    return;
  }
  const run = nativeImagingState(target.id);
  if (!run.running || run.planet || run.phase !== 'stacking') {
    // A plan the telescope runs by itself is no Nebulis run; the guard can still watch it, as when it is chosen at send time.
    const plan = await readRunningPlan(linkFor(target)).catch(() => null);
    if (plan?.state === 'working') {
      res.apiSuccess(startFocusGuard(target.id, target.profile, linkFor(target), 'plan'));
      return;
    }
    res.apiError(409, 'NOT_STACKING', 'The focus guard watches a stack. Start imaging first, or tick it before you start.');
    return;
  }
  res.apiSuccess(startFocusGuard(target.id, target.profile, linkFor(target)));
});

telescopeControlRouter.get('/native/dew-heater', (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  res.apiSuccess(dewHeaterState(target.id));
});

/** Turns the dew heater guard on or off for the run that is going, or for a plan the telescope is running by itself. */
telescopeControlRouter.post('/native/dew-heater', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  const parsed = guardSwitchBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  if (!parsed.data.enabled) {
    res.apiSuccess(await stopDewHeater(target.id));
    return;
  }
  if (!nativeImagingState(target.id).running) {
    // A plan the telescope runs by itself is no Nebulis run, but it is out in the same air, so the guard can follow it too.
    const plan = await readRunningPlan(linkFor(target)).catch(() => null);
    if (plan?.state === 'working') {
      res.apiSuccess(startDewHeater(target.id, linkFor(target), 'plan'));
      return;
    }
    res.apiError(409, 'NOT_RUNNING', 'The dew heater guard follows a run. Start imaging first, or tick it before you start.');
    return;
  }
  res.apiSuccess(startDewHeater(target.id, linkFor(target)));
});

const focusGuardSettingsView = (id: string) => ({ config: getFocusGuardConfig(id), defaults: FOCUS_GUARD_DEFAULTS, limits: FOCUS_GUARD_LIMITS });

telescopeControlRouter.get('/focus-guard/settings', (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  res.apiSuccess(focusGuardSettingsView(target.id));
});

telescopeControlRouter.put('/focus-guard/settings', requireAdmin, (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  const parsed = focusGuardConfigPatchSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  saveFocusGuardConfig(target.id, parsed.data);
  res.apiSuccess(focusGuardSettingsView(target.id));
});

telescopeControlRouter.post('/focus-guard/settings/reset', requireAdmin, (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  resetFocusGuardConfig(target.id);
  res.apiSuccess(focusGuardSettingsView(target.id));
});

const dewHeaterSettingsView = (id: string) => ({ config: getDewHeaterConfig(id), defaults: DEW_HEATER_DEFAULTS, limits: DEW_HEATER_LIMITS });

telescopeControlRouter.get('/dew-heater/settings', (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  res.apiSuccess(dewHeaterSettingsView(target.id));
});

telescopeControlRouter.put('/dew-heater/settings', requireAdmin, (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  const parsed = dewHeaterConfigPatchSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  saveDewHeaterConfig(target.id, parsed.data);
  res.apiSuccess(dewHeaterSettingsView(target.id));
});

telescopeControlRouter.post('/dew-heater/settings/reset', requireAdmin, (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  resetDewHeaterConfig(target.id);
  res.apiSuccess(dewHeaterSettingsView(target.id));
});

// `frameSaving`: the last time Nebulis checked that the telescope saves its sub-frames before imaging, or null since the server started.
const scopeSyncSettingsView = (id: string) => ({ config: getScopeSyncConfig(id), defaults: SCOPE_SYNC_DEFAULTS, frameSaving: lastFrameSavingCheck(id) });

/** What Nebulis copies from this telescope by itself after imaging (`scopeAutoSync.ts`). */
telescopeControlRouter.get('/sync-settings', (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  res.apiSuccess(scopeSyncSettingsView(target.id));
});

telescopeControlRouter.put('/sync-settings', requireAdmin, (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  const parsed = scopeSyncConfigPatchSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  saveScopeSyncConfig(target.id, parsed.data);
  res.apiSuccess(scopeSyncSettingsView(target.id));
});


/** Runs one control of the planet view, with the same checks as the other native commands. */
async function planetControl(req: Request, res: Response, run: (target: ControlTarget) => Promise<unknown>): Promise<void> {
  const target = targetFor(req, res);
  if (!target) return;
  try {
    res.apiSuccess(await run(target));
  } catch (err) {
    sendError(res, err);
  }
}

/** The camera the telescope uses, `main` or `wide` (null until it has announced one). The Seestar app's camera button changes it. */
telescopeControlRouter.get('/native/camera', (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  res.apiSuccess({ camera: selectedCameraOf(target.id, linkFor(target)) });
});

telescopeControlRouter.post('/native/camera', requireAdmin, async (req: Request, res: Response) => {
  const parsed = cameraBody.safeParse(req.body ?? {});
  if (!parsed.success) { res.apiError(422, 'VALIDATION_ERROR', 'The camera is main or wide.'); return; }
  const target = targetFor(req, res);
  if (!target) return;
  try {
    res.apiSuccess({ camera: await selectNativeCamera(target.id, linkFor(target), parsed.data.camera) });
  } catch (err) {
    sendError(res, err);
  }
});

/** "Yes, it is in the frame" for the Moon or Sun scan: ends the scan and turns tracking on, as the Seestar app's Yes does. */
telescopeControlRouter.post('/native/planet/scan/confirm', requireAdmin, async (req: Request, res: Response) => {
  await planetControl(req, res, target => confirmNativeScan(target.id, linkFor(target)));
});

/** "Center on target" for the planet view: the telescope keeps the planet in the middle of the frame. */
telescopeControlRouter.post('/native/planet/correction', requireAdmin, async (req: Request, res: Response) => {
  const parsed = planetCorrectionBody.safeParse(req.body ?? {});
  if (!parsed.success) { res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body'); return; }
  await planetControl(req, res, target => setNativePlanetCorrection(target.id, linkFor(target), parsed.data.on));
});

telescopeControlRouter.post('/native/planet/zoom', requireAdmin, async (req: Request, res: Response) => {
  const parsed = planetZoomBody.safeParse(req.body ?? {});
  const zoom = parsed.success ? PLANET_ZOOMS.find(step => step === parsed.data.scale) : undefined;
  if (zoom === undefined) { res.apiError(422, 'VALIDATION_ERROR', `Zoom is ${PLANET_ZOOMS.join(', ')}.`); return; }
  await planetControl(req, res, target => setNativePlanetZoom(target.id, linkFor(target), zoom));
});

/** Saves one picture of the planet view on the telescope. */
telescopeControlRouter.post('/native/planet/photo', requireAdmin, async (req: Request, res: Response) => {
  await planetControl(req, res, target => takeNativePlanetPhoto(target.id, linkFor(target)));
});

/** Starts or stops recording the planet view: an mp4, or the raw frames. */
telescopeControlRouter.post('/native/planet/recording', requireAdmin, async (req: Request, res: Response) => {
  const parsed = planetRecordingBody.safeParse(req.body ?? {});
  if (!parsed.success) { res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body'); return; }
  const { action, raw } = parsed.data;
  await planetControl(req, res, target => (action === 'start'
    ? startNativePlanetRecording(target.id, linkFor(target), raw === true)
    : stopNativePlanetRecording(target.id, linkFor(target))));
});
