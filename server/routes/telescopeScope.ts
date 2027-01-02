import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { requireAdmin } from '../middleware/auth.js';
import {
  armBody, confirmedBody, logRecordingBody, logSettingsBody, noBody, polarAlignBody, scopeDewHeaterBody, sessionSyncBody, subsDeleteBody,
} from '../lib/seestar/controlSchemas.js';
import { getProfileById, type TelescopeProfile } from '../lib/telescopes.js';
import { controlHostRefusal } from '../lib/seestar/controlHost.js';
import { isSeestarKind } from '../lib/types/telescopeKind.js';
import { cameraOwner } from '../lib/seestar/cameraGuard.js';
import { currentTelescopeActivity } from '../lib/seestar/native/activity.js';
import { cancelPolarAlign, polarAlignState, startPolarAlign } from '../lib/seestar/polarAlign.js';
import { darkLibraryRunning, darkLibraryState, startDarkLibraryJob, stopDarkLibraryJob } from '../lib/seestar/native/darkLibrary.js';
import { getDewHeaterConfig } from '../lib/seestar/dewHeaterConfig.js';
import { closeArmThenHeaterOff, openArm, readScopeState, rebootScope, setDewHeater, shutDownScope } from '../lib/seestar/scopeControl.js';
import { setClock, setObserverLocation, startSolve } from '../lib/seestar/native/commands.js';
import { getActiveSite } from '../lib/observingSites.js';
import { localParts } from '../lib/timezone.js';
import { getScopeLink, ScopeLinkError, type ScopeLink } from '../lib/seestar/scopeLink.js';
import { getTelemetry } from '../lib/seestar/telemetry.js';
import { storageForecastFor } from '../lib/seestar/storageForecast.js';
import { savingVolumeFreeMb } from '../lib/seestar/planRunPreflight.js';
import { isNativeDisconnected } from '../lib/seestar/native/connection.js';
import { scopeRecorder } from '../lib/seestar/scopeRecorder.js';
import { targetRuns } from '../lib/seestar/scopeLogTargets.js';
import { deleteSession, getEvents, getKeepDays, setKeepDays, getSamples, getSession, listSessions, sessionCsv } from '../lib/seestar/scopeLogStore.js';
import { ControlError } from '../lib/seestar/controlTypes.js';
import { log } from '../lib/logger.js';
import { claimImportLock, releaseImportLock } from '../lib/library/import.js';
import { deleteSubFolders, scanSubFolders, shareIO } from '../lib/seestar/subFrameCleanup.js';
import { checkDriveMatchesProfile } from '../lib/driveBindings.js';
import { copiedSourceFileNames } from '../lib/library/libraryFiles.js';
import { newestImportOnce, objectIdForTarget, startObjectSync, withLibrary } from '../lib/seestar/sessionLibrary.js';
import { readPicture } from '../lib/seestar/scopeSessionPictures.js';

/**
 * Mounted at /telescopes/:id/scope. What a Seestar only does on its own control channel (port 4700): battery and power, the arm, the
 * dew heater, reboot and shutdown, and the scope's own polar alignment. Needs the connection key imported in Settings.
 */
export const telescopeScopeRouter = Router({ mergeParams: true });

interface Target {
  id: string;
  link: ScopeLink;
}

function targetFor(req: Request, res: Response): Target | null {
  const id = typeof req.params.id === 'string' ? req.params.id : '';
  const profile = getProfileById(id);
  if (!profile) {
    res.apiError(404, 'NOT_FOUND', 'Telescope profile not found');
    return null;
  }
  if (!isSeestarKind(profile.kind)) {
    res.apiError(400, 'NOT_SUPPORTED', 'This is only available for Seestar telescopes.');
    return null;
  }
  const host = profile.hostname.trim();
  if (!host) {
    res.apiError(409, 'NO_ADDRESS', 'This telescope has no network address. Add one in Settings.');
    return null;
  }
  const refusal = controlHostRefusal(host);
  if (refusal) { res.apiError(409, 'REMOTE_CONTROL_DISABLED', refusal); return null; }
  return { id: profile.id, link: getScopeLink(host) };
}

function sendError(res: Response, err: unknown): void {
  if (err instanceof ControlError) {
    res.apiError(err.status, err.code, err.message);
    return;
  }
  if (err instanceof ScopeLinkError) {
    switch (err.kind) {
      case 'released': res.apiError(409, 'DISCONNECTED', err.message); return;
      case 'no-key': res.apiError(409, 'NO_CONNECTION_KEY', err.message); return;
      case 'rejected-key': res.apiError(409, 'CONNECTION_KEY_REJECTED', err.message); return;
      case 'command': res.apiError(409, 'DEVICE_ERROR', err.message); return;
      case 'timeout': res.apiError(504, 'TELESCOPE_TIMEOUT', err.message); return;
      default: res.apiError(502, 'TELESCOPE_UNREACHABLE', err.message); return;
    }
  }
  log.error({ err }, '[scope-control] unexpected failure');
  res.apiError(500, 'CONTROL_FAILED', 'The command failed.');
}

/** Runs a handler with the telescope's link, parsing the body first and turning every failure into the API's error. */
function handle<S extends z.ZodType>(
  schema: S,
  run: (target: Target, body: z.infer<S>) => Promise<unknown>,
) {
  return async (req: Request, res: Response): Promise<void> => {
    const target = targetFor(req, res);
    if (!target) return;
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
      return;
    }
    try {
      res.apiSuccess(await run(target, parsed.data));
    } catch (err) {
      sendError(res, err);
    }
  };
}

/** The arm, a reboot, a shutdown and polar alignment would pull the telescope out from under a job. */
async function assertIdle(id: string, link: import('../lib/seestar/scopeLink.js').ScopeLink): Promise<void> {
  const owner = cameraOwner(id);
  if (owner !== null) throw new ControlError(409, 'CAMERA_BUSY', `The telescope is busy with ${owner}. Wait for it to finish, or stop it first.`);
  const activity = await currentTelescopeActivity(id, link);
  if (activity !== null) throw new ControlError(409, 'TELESCOPE_BUSY', `The telescope is busy with ${activity}. Wait for it to finish, or stop it first.`);
}


telescopeScopeRouter.get('/', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  try {
    res.apiSuccess(await readScopeState(target.link));
  } catch (err) {
    sendError(res, err);
  }
});

/**
 * How many minutes of imaging the telescope's storage has left, from how fast its past sessions filled it (or the size of one frame when
 * there are too few). `exposureS` says what is about to run, so a 10 s run and a 60 s run get different answers.
 */
telescopeScopeRouter.get('/storage-forecast', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  const parsed = z.object({ exposureS: z.coerce.number().int().min(1).max(600).optional() }).safeParse(req.query);
  if (!parsed.success) { res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid query'); return; }
  if (isNativeDisconnected(target.id)) {
    res.apiError(409, 'DISCONNECTED', 'Nebulis is disconnected from this telescope. Connect to read it.');
    return;
  }
  try {
    const freeMb = savingVolumeFreeMb(await getTelemetry(target.link));
    res.apiSuccess(storageForecastFor(target.id, freeMb, parsed.data.exposureS ?? null));
  } catch (err) {
    sendError(res, err);
  }
});

/** Everything the scope reports, in one snapshot at most a few seconds old. The control page polls this. */
telescopeScopeRouter.get('/telemetry', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  // Nebulis has let go of this telescope (Disconnect on the control page): it is not read until Connect.
  if (isNativeDisconnected(typeof req.params.id === 'string' ? req.params.id : '')) {
    res.apiError(409, 'DISCONNECTED', 'Nebulis is disconnected from this telescope. Connect to read it.');
    return;
  }
  try {
    res.apiSuccess(await getTelemetry(target.link));
  } catch (err) {
    sendError(res, err);
  }
});

telescopeScopeRouter.post('/arm', requireAdmin, handle(
  armBody,
  async ({ id, link }, body) => {
    await assertIdle(id, link);
    if (body.action === 'open') await openArm(link);
    else await closeArmThenHeaterOff(link, body.eqMode ?? (await readScopeState(link)).eqMode === true, getDewHeaterConfig(id).offOnArmClose);
    return readScopeState(link);
  },
));

telescopeScopeRouter.post('/dew-heater', requireAdmin, handle(
  scopeDewHeaterBody,
  async ({ link }, body) => {
    await setDewHeater(link, body.on, body.power);
    // The page reads the heater from telemetry, which is cached for a few seconds. Refresh it here so the next poll shows the new
    // state instead of the snapshot from before the command; without this the toggle looks as if it did nothing.
    await getTelemetry(link, true).catch(() => null);
    return readScopeState(link);
  },
));

telescopeScopeRouter.post('/reboot', requireAdmin, handle(confirmedBody, async ({ id, link }) => {
  await assertIdle(id, link);
  await rebootScope(link);
  return { ok: true };
}));

telescopeScopeRouter.post('/shutdown', requireAdmin, handle(confirmedBody, async ({ id, link }) => {
  await assertIdle(id, link);
  await shutDownScope(link);
  return { ok: true };
}));

/** The telescope's own dark library: unverified firmware command, so it is shown with a warning and can be stopped. */
/** Asks the telescope to solve the frame it is looking at. The result arrives in the next telemetry snapshot. UNVERIFIED on hardware. */
telescopeScopeRouter.post('/solve', requireAdmin, handle(noBody, async ({ link }) => {
  await startSolve(link);
  return { started: true };
}));

telescopeScopeRouter.get('/dark-library', requireAdmin, (req: Request, res: Response) => {
  res.apiSuccess(darkLibraryState(typeof req.params.id === 'string' ? req.params.id : ''));
});

telescopeScopeRouter.post('/dark-library', requireAdmin, handle(noBody, async ({ id, link }) => {
  if (darkLibraryRunning(id)) throw new ControlError(409, 'DARK_LIBRARY_RUNNING', 'The telescope is already building its dark library.');
  // Building darks blocks imaging and would interrupt a stack; wait for the telescope to be free.
  await assertIdle(id, link);
  return startDarkLibraryJob(id, link);
}));

telescopeScopeRouter.delete('/dark-library', requireAdmin, handle(noBody, async ({ id, link }) => stopDarkLibraryJob(id, link)));

telescopeScopeRouter.get('/polar-align', requireAdmin, (req: Request, res: Response) => {
  res.apiSuccess(polarAlignState(typeof req.params.id === 'string' ? req.params.id : ''));
});

telescopeScopeRouter.post('/polar-align', requireAdmin, handle(
  polarAlignBody,
  async ({ id, link }, body) => {
    await assertIdle(id, link);
    return startPolarAlign({ profileId: id, link, restart: body.restart, decBand: body.decBand });
  },
));

telescopeScopeRouter.post('/polar-align/cancel', requireAdmin, handle(noBody, ({ id, link }) => cancelPolarAlign(id, link)));

/**
 * Sets the telescope's clock to now in the zone it already uses. Refuses when the scope has not reported a zone, because guessing
 * one would change the local time it shows. Verified against the shape `pi_get_time` returns; the write itself is still unverified
 * on hardware, and a refusal comes back as a normal device error.
 */
/** Sends the active site's position to the telescope, for its own pointing and planning. */
telescopeScopeRouter.post('/location', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  try {
    await assertIdle(target.id, target.link);
    const site = getActiveSite();
    if (site.latitude == null || site.longitude == null) {
      res.apiError(409, 'NO_SITE', 'The active observing site has no position. Add one in Settings, then send it again.');
      return;
    }
    await setObserverLocation(target.link, site.latitude, site.longitude);
    res.apiSuccess(await getTelemetry(target.link, true));
  } catch (err) {
    sendError(res, err);
  }
});

telescopeScopeRouter.post('/time', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  try {
    const telemetry = await getTelemetry(target.link, true);
    const timeZone = telemetry.clock.timeZone;
    if (!timeZone) {
      res.apiError(409, 'NO_TIME_ZONE', 'The telescope has not reported its time zone, so its clock cannot be set safely.');
      return;
    }
    const now = new Date();
    const p = localParts(now, timeZone);
    await setClock(target.link, {
      year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute, second: p.second, timeZone,
    });
    res.apiSuccess(await getTelemetry(target.link, true));
  } catch (err) {
    sendError(res, err);
  }
});

// ---- the session log: readings kept while the telescope images ------------------------------------------------------

const idOf = (req: Request): string => (typeof req.params.id === 'string' ? req.params.id : '');
const sessionIdOf = (req: Request): string => (typeof req.params.sessionId === 'string' ? req.params.sessionId : '');

telescopeScopeRouter.get('/log', requireAdmin, (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  const profile = getProfileById(target.id);
  const newest = newestImportOnce();
  res.apiSuccess({
    recording: scopeRecorder().state(target.id),
    sessions: listSessions(target.id).map(s => withLibrary(s, undefined, newest)),
    keepDays: getKeepDays(),
    // The starting value of the session card's "Include sub-frames" box: whether this telescope's own sync copies them.
    syncsSubFrames: profile?.importSubFrames === true || profile?.archiveAllFiles === true,
  });
});

/** Throws when this telescope's files are on a USB path and the drive there is not its own: those folders are not ours to show or delete. */
async function assertOwnDrive(profile: TelescopeProfile): Promise<void> {
  if (profile.connectionType !== 'local' || !profile.trackDeviceIdentity) return;
  const check = await checkDriveMatchesProfile(profile, profile.localPath);
  if (!check.ok) throw new ControlError(409, 'WRONG_DRIVE', check.message);
}

/**
 * The scope's `_sub` folders and how much room each takes, read live from its share, with how many of each folder's files already have
 * a copy in the library. `syncsSubFrames` says whether Nebulis copies sub-frames from this telescope at all. Neither blocks a delete:
 * they let the page warn before it removes the only copy.
 */
telescopeScopeRouter.get('/subs', requireAdmin, async (req: Request, res: Response) => {
  const target = targetFor(req, res);
  if (!target) return;
  const profile = getProfileById(target.id);
  if (!profile) { res.apiError(404, 'NOT_FOUND', 'Telescope profile not found'); return; }
  try {
    await assertOwnDrive(profile);
    const scan = await scanSubFolders(shareIO(profile), copiedSourceFileNames, profile.archiveAllFiles === true);
    res.apiSuccess({ ...scan, syncsSubFrames: profile.importSubFrames === true || profile.archiveAllFiles === true });
  } catch (err) {
    if (err instanceof ControlError) { sendError(res, err); return; }
    res.apiError(502, 'SHARE_UNREACHABLE', err instanceof Error ? err.message : 'Could not read the telescope\'s storage.');
  }
});

/**
 * Deletes the named `_sub` folders from the scope. Permanent. Refused while the scope is capturing (a live target's folder is being
 * written) or if it cannot be told whether it is, and while a sync is running (it may be reading these very files).
 */
telescopeScopeRouter.post('/subs/delete', requireAdmin, handle(
  subsDeleteBody,
  async ({ id, link }, body) => {
    const profile = getProfileById(id);
    if (!profile) throw new ControlError(404, 'NOT_FOUND', 'Telescope profile not found');
    await assertIdle(id, link);
    if (!claimImportLock()) throw new ControlError(409, 'IMPORT_BUSY', 'A sync is running. Wait for it to finish, then try again.');
    try {
      await assertOwnDrive(profile);
      const results = await deleteSubFolders(shareIO(profile), body.folders, copiedSourceFileNames, profile.archiveAllFiles === true);
      const bytesFreed = results.reduce((sum, r) => sum + r.bytesFreed, 0);
      log.info({ telescopeId: id, folders: results.map(r => ({ name: r.name, files: r.files, uncopied: r.uncopied, error: r.error })), bytesFreed }, '[scope-cleanup] deleted sub-frame folders from the telescope');
      await getTelemetry(link, true).catch(() => null);
      return { results, bytesFreed, filesDeleted: results.reduce((sum, r) => sum + r.files, 0) };
    } finally {
      releaseImportLock();
    }
  },
));

telescopeScopeRouter.put('/log/settings', requireAdmin, handle(
  logSettingsBody,
  async (_ctx, body) => {
    setKeepDays(body.keepDays);
    return { keepDays: getKeepDays() };
  },
));

telescopeScopeRouter.post('/log/recording', requireAdmin, handle(
  logRecordingBody,
  async ({ id }, body) => {
    scopeRecorder().setManual(id, body.on);
    // Start the session now instead of at the next tick, so the page shows it at once.
    if (body.on) await scopeRecorder().tick();
    return { recording: scopeRecorder().state(id), sessions: listSessions(id) };
  },
));

telescopeScopeRouter.get('/log/:sessionId', requireAdmin, (req: Request, res: Response) => {
  const session = getSession(idOf(req), sessionIdOf(req));
  if (!session) {
    res.apiError(404, 'NOT_FOUND', 'That logging session was not found.');
    return;
  }
  const samples = getSamples(session.id);
  res.apiSuccess({ session, samples, targets: targetRuns(samples), events: getEvents(session.id) });
});

/** The session's last stacked picture, kept when a page was showing the stack during the session. */
telescopeScopeRouter.get('/log/:sessionId/picture.jpg', requireAdmin, (req: Request, res: Response) => {
  const session = getSession(idOf(req), sessionIdOf(req));
  const jpeg = session?.picture ? readPicture(session.id) : null;
  if (!session || !jpeg) {
    res.apiError(404, 'NOT_FOUND', 'That session has no picture.');
    return;
  }
  res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600' });
  res.send(jpeg);
});

/**
 * Syncs the object a finished session belongs to, every night of it, into the library through the standard sync.
 * Each night is pulled from the telescope that captured it, so an object shot across two rigs syncs fully.
 * Body { includeSubFrames }. Answers at once; progress is GET /library/import/status.
 */
telescopeScopeRouter.post('/log/:sessionId/sync', requireAdmin, (req: Request, res: Response) => {
  const parsed = sessionSyncBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const telescopeId = idOf(req);
  const session = getSession(telescopeId, sessionIdOf(req));
  if (!session) {
    res.apiError(404, 'NOT_FOUND', 'That logging session was not found.');
    return;
  }
  if (session.endedAt === null) {
    res.apiError(409, 'SESSION_OPEN', 'This session is still going. Sync it once the telescope has finished.');
    return;
  }
  const objectId = objectIdForTarget(session.target);
  if (!objectId) {
    res.apiError(422, 'NO_TARGET', 'This session has no object to sync.');
    return;
  }
  const { started } = startObjectSync({ telescopeId, objectId, includeSubFrames: parsed.data.includeSubFrames });
  if (!started) {
    res.apiError(409, 'IMPORT_BUSY', 'A sync is running. Wait for it to finish, then try again.');
    return;
  }
  log.info({ telescopeId, objectId, sessionId: session.id, includeSubFrames: parsed.data.includeSubFrames }, '[session-sync] started from the control page');
  res.apiSuccess({ started: true, objectId });
});

telescopeScopeRouter.get('/log/:sessionId/csv', requireAdmin, (req: Request, res: Response) => {
  const session = getSession(idOf(req), sessionIdOf(req));
  if (!session) {
    res.apiError(404, 'NOT_FOUND', 'That logging session was not found.');
    return;
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="seestar-log-${session.night}-${session.id.slice(0, 8)}.csv"`);
  res.send(sessionCsv(session.id));
});

telescopeScopeRouter.delete('/log/:sessionId', requireAdmin, (req: Request, res: Response) => {
  if (!deleteSession(idOf(req), sessionIdOf(req))) {
    res.apiError(404, 'NOT_FOUND', 'That logging session was not found.');
    return;
  }
  res.apiSuccess({ deleted: true });
});
