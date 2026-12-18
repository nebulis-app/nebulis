import { stopPreview } from '../lib/seestar/native/previewView.js';
import { setStackExposure } from '../lib/seestar/native/commands.js';
import { Router, Request, Response } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { planRunBody, telescopePlanBody } from '../lib/seestar/controlSchemas.js';
import { getProfileById } from '../lib/telescopes.js';
import { controlHostRefusal } from '../lib/seestar/controlHost.js';
import { isSeestarKind } from '../lib/types/telescopeKind.js';
import { blocksFromSessions } from '../lib/seestar/planBlocks.js';
import { idsRunnableOn } from '../lib/plannedSessions.js';
import { evaluatePreflight, gatherNativeEnvironment, type PreflightResult } from '../lib/seestar/planRunPreflight.js';
import { getScopeLink, type ScopeLink } from '../lib/seestar/scopeLink.js';
import { sendControlError } from './controlErrorResponse.js';
import { buildFirmwarePlan, isSamePlan, readRunningPlan, sendFirmwarePlan, stopFirmwarePlan } from '../lib/seestar/native/planHandoff.js';
import { activeSiteTimeZone } from '../lib/siteTimeZone.js';
import { getActiveSite } from '../lib/observingSites.js';
import { describeFirmwarePlan } from '../lib/seestar/native/planView.js';
import { hasConnectionKey } from '../lib/seestar/native/prefs.js';
import { shouldAutofocus } from '../lib/seestar/autofocusPolicy.js';
import { blocksFromPanels, buildPanelFirmwarePlan, PanelPlanBodySchema } from '../lib/seestar/panelPlan.js';
import { log } from '../lib/logger.js';
import { startFocusGuard, stopFocusGuard } from '../lib/seestar/focusGuard.js';
import { startDewHeater, stopDewHeater } from '../lib/seestar/dewHeater.js';
import { ensureFramesSaved } from '../lib/seestar/native/frameSaving.js';

/**
 * Mounted at /plan-runs. The Planner hands a night's plan to the telescope, which runs it by itself.
 *
 * The plan lives on the telescope (`/telescope-plan`); Nebulis only checks it first and sends it over the telescope's own channel.
 */
export const planRunRouter = Router();

interface PlanTelescope {
  id: string;
  name: string;
  kind: string;
  host: string;
  link: ScopeLink;
}

function telescopeFor(id: string, res: Response): PlanTelescope | null {
  const profile = getProfileById(id);
  if (!profile) { res.apiError(404, 'NOT_FOUND', 'Telescope profile not found'); return null; }
  if (!isSeestarKind(profile.kind)) { res.apiError(400, 'NOT_SUPPORTED', 'Running a plan is only available for Seestar telescopes.'); return null; }
  const host = profile.hostname.trim();
  if (!host) { res.apiError(409, 'NO_ADDRESS', 'This telescope has no network address. Add one in Settings.'); return null; }
  const refusal = controlHostRefusal(host);
  if (refusal) { res.apiError(409, 'REMOTE_CONTROL_DISABLED', refusal); return null; }
  return { id: profile.id, name: profile.name, kind: profile.kind, host, link: getScopeLink(host) };
}

function sendError(res: Response, err: unknown): void {
  sendControlError(res, err, { tag: 'plan-run', code: 'PLAN_RUN_FAILED', message: 'The plan could not be run.' });
}

/** Draws the same check the Planner shows before a plan is sent. */
async function preflight(telescope: PlanTelescope, blocks: ReturnType<typeof blocksFromSessions>): Promise<PreflightResult> {
  const result = evaluatePreflight(await gatherNativeEnvironment(telescope.link, telescope.id, blocks), blocks, { center: false });
  // A warning, never a block: the person may mean to send it again. A telescope that cannot be read just gets no warning.
  try {
    const held = await readRunningPlan(telescope.link);
    if (held !== null && isSamePlan(held.plan, buildFirmwarePlan(blocks, activeSiteTimeZone()))) result.items.push({ code: 'alreadySent', level: 'warn' });
  } catch { /* the other checks already report an unreachable telescope */ }
  return result;
}

planRunRouter.post('/preflight', requireAdmin, async (req: Request, res: Response) => {
  const parsed = planRunBody.safeParse(req.body ?? {});
  if (!parsed.success) { res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body'); return; }
  const telescope = telescopeFor(parsed.data.telescopeId, res);
  if (!telescope) return;
  try {
    res.apiSuccess(await preflight(telescope, blocksFromSessions(idsRunnableOn(parsed.data.sessionIds, telescope.id))));
  } catch (err) {
    sendError(res, err);
  }
});

// ---- the telescope's own plan -------------------------------------------------------------

/**
 * Sends the plan to the telescope to run by itself. Nebulis's safety check runs first and a blocking item refuses the plan; the plan
 * then lives on the telescope and no run is tracked here.
 */
planRunRouter.post('/telescope-plan', requireAdmin, async (req: Request, res: Response) => {
  const parsed = telescopePlanBody.safeParse(req.body ?? {});
  if (!parsed.success) { res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body'); return; }
  const telescope = telescopeFor(parsed.data.telescopeId, res);
  if (!telescope) return;
  if (!hasConnectionKey()) { res.apiError(409, 'NO_CONNECTION_KEY', 'The telescope plan needs the Seestar app key. Import the app file in Setup.'); return; }
  const timeZone = activeSiteTimeZone();
  // The Planner's blocks and any booked mosaic panels are one plan: the telescope runs targets in start order, whatever
  // made them. A panel carries its own firmware id so it cannot collide with a planner session's id.
  const panelBlocks = parsed.data.panels?.length
    ? blocksFromPanels(parsed.data.panels, parsed.data.date ?? '', timeZone)
    : [];
  const blocks = [...blocksFromSessions(idsRunnableOn(parsed.data.sessionIds, telescope.id)), ...panelBlocks].sort((a, b) => a.startMs - b.startMs);
  if (blocks.length === 0) { res.apiError(422, 'NOTHING_TO_RUN', 'None of those sessions can be run.'); return; }
  try {
    const check = await preflight(telescope, blocks);
    if (!check.ok) { res.apiSuccess({ sent: false, preflight: check, plan: null }); return; }
    // A preview from the Control page is ours to end before the plan takes the camera.
    await stopPreview(telescope.id, telescope.link);
    const plan = buildFirmwarePlan(blocks, timeZone, 'Nebulis plan', parsed.data.lightPollutionFilter);
    // While the telescope is still idle: it refuses setting changes once the plan runs. Reported, never a reason to refuse the plan.
    await ensureFramesSaved(telescope.id, telescope.link, 'plan');
    // A mosaic target has no exposure of its own; set it after the check and before the send so no frame is shot at the old one.
    if (typeof parsed.data.exposureS === 'number') await setStackExposure(telescope.link, parsed.data.exposureS);
    try {
      await sendFirmwarePlan(telescope.link, plan, { autofocusEachTarget: shouldAutofocus(parsed.data.autofocus), goHomeWhenDone: parsed.data.parkWhenDone });
    } catch (err) {
      log.warn({ plan, err: err instanceof Error ? err.message : err }, '[telescope-plan] the telescope refused the plan');
      throw err;
    }
    // A guard from an earlier plan must not carry on over this one; this plan has its own, if it was asked for.
    stopFocusGuard(telescope.id);
    const profile = getProfileById(telescope.id);
    if (parsed.data.focusGuard && profile) startFocusGuard(profile.id, profile, telescope.link, 'plan');
    // Likewise the dew heater guard: an earlier plan's ends here, and this plan's starts if it was asked for.
    await stopDewHeater(telescope.id);
    // The guard counts the plan as going until its last block ends, since a plan waiting for its start reports a state like a finished one.
    if (parsed.data.dewHeater) startDewHeater(telescope.id, telescope.link, 'plan', Math.max(...blocks.map(b => b.endMs)));
    res.apiSuccess({ sent: true, preflight: check, plan });
  } catch (err) {
    sendError(res, err);
  }
});

/** What the telescope says about the plan it is running, or null. */
planRunRouter.get('/telescope-plan/:telescopeId', async (req: Request, res: Response) => {
  const telescope = telescopeFor(typeof req.params.telescopeId === 'string' ? req.params.telescopeId : '', res);
  if (!telescope) return;
  try {
    const running = await readRunningPlan(telescope.link);
    // The plan as the Planner would show it: where each target stands, its slot, and how high it is now.
    res.apiSuccess(running ? { ...running, view: describeFirmwarePlan(running.plan, getActiveSite()) } : null);
  } catch (err) {
    sendError(res, err);
  }
});

// ---- a mosaic's panels -----------------------------------------------------------------------

/**
 * Sends an explicit list of panel targets (a large mosaic built in the app) as one telescope plan. The telescope lays out
 * nothing itself: every panel is its own target, already placed and timed by the app. The same pre-flight the Planner's
 * plan gets runs first, and a blocking item refuses the plan.
 */
planRunRouter.post('/telescope-panel-plan', requireAdmin, async (req: Request, res: Response) => {
  const parsed = PanelPlanBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) { res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body'); return; }
  const telescope = telescopeFor(parsed.data.telescopeId, res);
  if (!telescope) return;
  if (!hasConnectionKey()) { res.apiError(409, 'NO_CONNECTION_KEY', 'The telescope plan needs the Seestar app key. Import the app file in Setup.'); return; }
  const timeZone = activeSiteTimeZone();
  const blocks = blocksFromPanels(parsed.data.panels, parsed.data.date, timeZone);
  try {
    const check = evaluatePreflight(await gatherNativeEnvironment(telescope.link, telescope.id, blocks), blocks, { center: false });
    const profile = getProfileById(telescope.id);
    const guarded = parsed.data.focusGuard === true && profile !== null && profile !== undefined;
    const plan = buildPanelFirmwarePlan(parsed.data.panels, parsed.data.date, 'Nebulis mosaic');
    try {
      const held = await readRunningPlan(telescope.link);
      if (held !== null && isSamePlan(held.plan, plan)) check.items.push({ code: 'alreadySent', level: 'warn' });
    } catch { /* the checks above already report an unreachable telescope */ }
    if (!check.ok) { res.apiSuccess({ sent: false, preflight: check, plan: null }); return; }
    // A preview from the Control page is ours to end before the plan takes the camera.
    await stopPreview(telescope.id, telescope.link);
    // After the check, so a refused plan leaves the telescope's settings alone; before the send, so no frame is shot at the old one.
    if (typeof parsed.data.exposureS === 'number') await setStackExposure(telescope.link, parsed.data.exposureS);
    // The live mosaic is built from the sub-frames, so a telescope that keeps none has nothing to show.
    await ensureFramesSaved(telescope.id, telescope.link, 'mosaic');
    try {
      await sendFirmwarePlan(telescope.link, plan, {
        // The guard focuses at the start and when the stars soften, so "autofocus after going to a target" has nothing left to protect.
        autofocusEachTarget: guarded ? false : shouldAutofocus(parsed.data.autofocus),
        goHomeWhenDone: parsed.data.parkWhenDone,
      });
    } catch (err) {
      log.warn({ plan, err: err instanceof Error ? err.message : err }, '[telescope-panel-plan] the telescope refused the plan');
      throw err;
    }
    // Guards from an earlier plan must not carry on over this one; a mosaic has its own focus guard, if it was asked for.
    stopFocusGuard(telescope.id);
    if (guarded && profile) startFocusGuard(profile.id, profile, telescope.link, 'plan', { startsAtMs: Math.min(...blocks.map(b => b.startMs)) });
    await stopDewHeater(telescope.id);
    res.apiSuccess({ sent: true, preflight: check, plan });
  } catch (err) {
    sendError(res, err);
  }
});

planRunRouter.post('/telescope-plan/:telescopeId/stop', requireAdmin, async (req: Request, res: Response) => {
  const telescope = telescopeFor(typeof req.params.telescopeId === 'string' ? req.params.telescopeId : '', res);
  if (!telescope) return;
  try {
    await stopFirmwarePlan(telescope.link);
    stopFocusGuard(telescope.id);
    await stopDewHeater(telescope.id);
    res.apiSuccess({ stopped: true });
  } catch (err) {
    sendError(res, err);
  }
});
