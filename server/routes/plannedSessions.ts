/**
 * Planned imaging sessions API for the planner timeline.
 *
 * GET    /api/v1/planned-sessions?from=ISO&to=ISO   List sessions overlapping window.
 * POST   /api/v1/planned-sessions                    Create a new scheduled block.
 * PATCH  /api/v1/planned-sessions/:id                Move / resize / edit notes / filter band.
 * DELETE /api/v1/planned-sessions/:id                Remove a block.
 *
 * GET    /api/v1/planned-sessions/nights?from=YYYY-MM-DD&to=YYYY-MM-DD
 *        Plan vs actual per object and observing night (Observations page).
 *
 * DWARF on-device shooting schedule (server/lib/dwarfSchedule/):
 * GET    /api/v1/planned-sessions/dwarf-telescopes              Profiles that can receive one.
 * POST   /api/v1/planned-sessions/dwarf-export/preview          Build + validate, no network.
 * POST   /api/v1/planned-sessions/dwarf-export                  Send it to the DWARF.
 * GET    /api/v1/planned-sessions/dwarf-schedules?telescopeId=  Schedules stored on the device.
 * DELETE /api/v1/planned-sessions/dwarf-schedules/:scheduleId?telescopeId=[&removeBlocks=1]
 *        removeBlocks also removes its blocks that have not started from the planner.
 * POST   /api/v1/planned-sessions/dwarf-schedules/:scheduleId/load?telescopeId=
 *        Put it back into the planner as that telescope's blocks for its night.
 *
 * Every listed session carries an `outcome` (plan vs actual, computed from the
 * library on read — see server/lib/planOutcome.ts). Add `?outcomes=0` to skip
 * that work when only the schedule is needed.
 */
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { requireAdmin } from '../middleware/auth.js';
import * as PlannedSessions from '../lib/plannedSessions.js';
import { computePlanOutcomes, summarizePlanByNight, type PlanOutcome } from '../lib/planOutcome.js';
import { wantsLightPollutionFilter } from '../lib/seestar/planBlocks.js';
import { activeSiteTimeZone } from '../lib/siteTimeZone.js';
import { log } from '../lib/logger.js';
import { getProfileById } from '../lib/telescopes.js';
import * as DwarfSchedule from '../lib/dwarfSchedule/service.js';
import { DwarfExportError } from '../lib/dwarfSchedule/service.js';
import { dwarfLiveStatus } from '../lib/dwarfSchedule/liveStatus.js';
import { DWARF_SOLAR_TARGETS, DwarfControlError, applySettingsDwarf, autofocusDwarf, gotoSolarDwarf, type DwarfSolarTarget, calibrateDwarf, focusInfinityDwarf, focusStepDwarf, gotoDwarf, setLightDwarf, setModeDwarf, shootDwarf, stopDwarf } from '../lib/dwarfSchedule/liveControl.js';
import { DWARF_CAMERAS, DWARF_STRETCHES, dwarfLiveFrame, type DwarfCamera, type DwarfStretch } from '../lib/dwarfSchedule/liveView.js';
import { DwarfExportBodySchema } from '../lib/dwarfSchedule/schemas.js';

const router = Router();

const ListQuerySchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  outcomes: z.enum(['0', '1']).optional(),
});



/** Observer time zone for nights and capture times: the active site's. */
const observerTimeZone = activeSiteTimeZone;

const DAY_MS = 86_400_000;

/**
 * Sessions with their outcome attached. Outcomes are computed over the window
 * widened by a day on each side, so a night cut by the requested range still
 * sees all of its blocks (that decides whether subs are split by time).
 * Best-effort: a library error yields `outcome: null`, never a failed list.
 */
function withOutcomes(
  sessions: PlannedSessions.PlannedSession[],
  range: { from: string; to: string } | null,
): (PlannedSessions.PlannedSession & { outcome: PlanOutcome | null })[] {
  if (sessions.length === 0) return [];
  let outcomes = new Map<number, PlanOutcome>();
  try {
    const context = range
      ? PlannedSessions.getInRange(
        new Date(Date.parse(range.from) - DAY_MS).toISOString(),
        new Date(Date.parse(range.to) + DAY_MS).toISOString(),
      )
      : sessions;
    outcomes = computePlanOutcomes(context, {
      timeZone: observerTimeZone(),
      skippedIds: new Set(context.filter(s => s.skipped).map(s => s.id)),
    });
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[planned-sessions] could not compute outcomes');
  }
  return sessions.map(s => ({ ...s, outcome: outcomes.get(s.id) ?? null }));
}


const CreateBodySchema = z.object({
  objectId: z.string().min(1),
  objectName: z.string().min(1),
  ra: z.number(),
  dec: z.number(),
  startTime: z.string().datetime(),
  endTime: z.string().datetime(),
  notes: z.string().optional(),
  filterBand: z.enum(['broadband', 'narrowband']).nullable().optional(),
  filter: z.string().max(64).nullable().optional(),
  telescopeId: z.string().min(1).max(128).nullable().optional(),
});

/** A telescope id that names no profile is refused rather than stored. */
function unknownTelescope(id: string | null | undefined): boolean {
  return typeof id === 'string' && getProfileById(id) === null;
}

const UpdateBodySchema = z.object({
  startTime: z.string().datetime().optional(),
  endTime: z.string().datetime().optional(),
  notes: z.string().optional(),
  framingSetup: z.string().optional(),
  // null clears it.
  filterBand: z.enum(['broadband', 'narrowband']).nullable().optional(),
  filter: z.string().max(64).nullable().optional(),
  /** Mark a block as deliberately skipped (or clear the mark). */
  skipped: z.boolean().optional(),
  /** A new position, for a comet or asteroid block moved to another time (it is somewhere else then). */
  ra: z.number().min(0).lt(24).optional(),
  dec: z.number().min(-90).max(90).optional(),
  // Capture settings for sending the block to a telescope. null clears.
  telescopeId: z.string().min(1).max(128).nullable().optional(),
  exposureSec: z.number().positive().max(3600).nullable().optional(),
  gain: z.number().int().min(0).max(1000).nullable().optional(),
});

/** DWARF device codes the UI explains in words; anything else is shown as a number. */
function dwarfErrorStatus(err: DwarfExportError): number {
  switch (err.code) {
    case 'not-found': return 404;
    case 'not-dwarf':
    case 'no-host': return 422;
    case 'unreachable':
    case 'timeout': return 504;
    case 'occupied': return 409;
    default: return 502;
  }
}

function sendDwarfError(res: Response, err: unknown): void {
  if (err instanceof DwarfExportError) {
    const suffix = err.deviceCode !== undefined ? ` [${err.deviceCode}]` : '';
    res.apiError(dwarfErrorStatus(err), `DWARF_${err.code.toUpperCase().replace(/-/g, '_')}`, `${err.message}${suffix}`);
    return;
  }
  const message = err instanceof Error ? err.message : 'DWARF request failed';
  log.warn({ err: message }, '[dwarf-schedule] request failed');
  res.apiError(500, 'DWARF_FAILED', message);
}

router.get('/', (req: Request, res: Response) => {
  const parsed = ListQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid query parameters');
    return;
  }
  const { from, to, outcomes } = parsed.data;
  const range = from && to ? { from, to } : null;
  const sessions = range ? PlannedSessions.getInRange(range.from, range.to) : PlannedSessions.getAll();
  const rows = outcomes === '0' ? sessions : withOutcomes(sessions, range);
  // Derived on read, never stored: whether the telescope's LP filter goes in when this block is sent in a plan.
  res.apiSuccess(rows.map(row => ({ ...row, lightPollutionFilter: wantsLightPollutionFilter(row) })));
});

const NightsQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

// Declared before '/:id' routes; the path is static so there is no clash.
router.get('/nights', (req: Request, res: Response) => {
  const parsed = NightsQuerySchema.safeParse(req.query);
  if (!parsed.success || parsed.data.to < parsed.data.from) {
    res.apiError(422, 'VALIDATION_ERROR', 'from and to must be YYYY-MM-DD dates, from <= to');
    return;
  }
  const { from, to } = parsed.data;
  const timeZone = observerTimeZone();
  // Nights run noon to noon locally, so pad the instant window by a day on
  // each side and keep only the summaries whose night falls in [from, to].
  const sessions = PlannedSessions.getInRange(
    new Date(Date.parse(`${from}T00:00:00Z`) - DAY_MS).toISOString(),
    new Date(Date.parse(`${to}T00:00:00Z`) + 2 * DAY_MS).toISOString(),
  );
  try {
    const outcomes = computePlanOutcomes(sessions, {
      timeZone,
      skippedIds: new Set(sessions.filter(s => s.skipped).map(s => s.id)),
    });
    res.apiSuccess(summarizePlanByNight(sessions, outcomes, timeZone).filter(n => n.night >= from && n.night <= to));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to compute plan outcomes';
    res.apiError(500, 'PLAN_OUTCOME_FAILED', message);
  }
});

// ─── DWARF on-device shooting schedule (server/lib/dwarfSchedule/) ──────────
// Static paths, declared before '/:id'.

router.get('/dwarf-telescopes', (_req: Request, res: Response) => {
  res.apiSuccess(DwarfSchedule.listDwarfTelescopes());
});

router.post('/dwarf-export/preview', requireAdmin, (req: Request, res: Response) => {
  const parsed = DwarfExportBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  try {
    res.apiSuccess(DwarfSchedule.previewExport(parsed.data));
  } catch (err) {
    sendDwarfError(res, err);
  }
});

router.post('/dwarf-export', requireAdmin, async (req: Request, res: Response) => {
  const parsed = DwarfExportBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  try {
    res.apiSuccess(await DwarfSchedule.exportToDwarf(parsed.data));
  } catch (err) {
    sendDwarfError(res, err);
  }
});

// What the DWARF's camera sees now (tele or wide), as a JPEG, the telephoto one stretched with stretch=soft|medium; 204 while the stream is starting. The page
// asks about twice a second.
router.get('/dwarf-live', requireAdmin, async (req: Request, res: Response) => {
  const telescopeId = typeof req.query.telescopeId === 'string' ? req.query.telescopeId : '';
  const camera = req.query.camera === undefined ? 'tele' : req.query.camera;
  const stretch = req.query.stretch === undefined ? null : req.query.stretch;
  if (!telescopeId || !DWARF_CAMERAS.includes(camera as DwarfCamera) || (stretch !== null && !DWARF_STRETCHES.includes(stretch as DwarfStretch))) {
    res.apiError(422, 'VALIDATION_ERROR', 'telescopeId is required, camera is tele or wide, and stretch is soft or medium');
    return;
  }
  try {
    const { jpeg, error } = await dwarfLiveFrame(telescopeId, camera as DwarfCamera, stretch as DwarfStretch | null);
    if (error) { res.apiError(502, 'DWARF_NO_VIDEO', error); return; }
    if (!jpeg) { res.set('Cache-Control', 'no-store').status(204).end(); return; }
    res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
    res.send(jpeg);
  } catch (err) {
    sendDwarfError(res, err);
  }
});

// What the DWARFLAB app writes over its live view: the camera settings, what the DWARF is doing, mount mode, temperature, battery
// and free space. Read only. The page asks every 2 s while the live view is in view.
router.get('/dwarf-live-status', requireAdmin, (req: Request, res: Response) => {
  const telescopeId = typeof req.query.telescopeId === 'string' ? req.query.telescopeId : '';
  if (!telescopeId) {
    res.apiError(422, 'VALIDATION_ERROR', 'telescopeId is required');
    return;
  }
  try {
    res.set('Cache-Control', 'no-store');
    res.apiSuccess(dwarfLiveStatus(telescopeId));
  } catch (err) {
    sendDwarfError(res, err);
  }
});

// The basic orders under the live view, as in the DWARFLAB app. Each returns once the order is sent; the live status shows the
// progress and keeps the DWARF's refusal code as lastError.
const DwarfShootSchema = z.object({
  exposure: z.number().int(),
  gain: z.number().int(),
  filter: z.number().int().min(0).max(2).nullable(),
  count: z.number().int().min(1),
  auto: z.boolean().optional(),
});

const DwarfSettingsSchema = z.object({
  auto: z.boolean().optional(),
  exposure: z.number().int().optional(),
  gain: z.number().int().optional(),
  filter: z.number().int().min(0).max(2).optional(),
}).refine(s => Object.keys(s).length > 0, 'Give auto, exposure, gain or filter');

function sendControlError(res: Response, err: unknown): void {
  if (err instanceof DwarfControlError) {
    const status = err.code === 'unknown-object' ? 404 : 422;
    res.apiError(status, `DWARF_${err.code.toUpperCase().replace(/-/g, '_')}`, err.message);
    return;
  }
  sendDwarfError(res, err);
}

router.post('/dwarf-control/:action', requireAdmin, async (req: Request, res: Response) => {
  const telescopeId = typeof req.query.telescopeId === 'string' ? req.query.telescopeId : '';
  const action = String(req.params.action ?? '');
  if (!telescopeId || !['calibrate', 'goto', 'shoot', 'stop', 'focus', 'focus-infinity', 'autofocus', 'mode', 'settings', 'light'].includes(action)) {
    res.apiError(422, 'VALIDATION_ERROR', 'telescopeId is required, and the action is calibrate, goto, shoot, stop, focus, focus-infinity, autofocus, mode, settings or light');
    return;
  }
  try {
    if (action === 'calibrate') await calibrateDwarf(telescopeId);
    else if (action === 'stop') await stopDwarf(telescopeId);
    else if (action === 'focus-infinity') await focusInfinityDwarf(telescopeId);
    else if (action === 'autofocus') await autofocusDwarf(telescopeId);
    else if (action === 'settings') {
      const parsed = DwarfSettingsSchema.safeParse(req.body);
      if (!parsed.success) { res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid settings'); return; }
      await applySettingsDwarf(telescopeId, parsed.data);
    }
    else if (action === 'mode') {
      const mode = req.body?.mode;
      if (mode !== 'deep-sky' && mode !== 'solar-system') { res.apiError(422, 'VALIDATION_ERROR', 'mode is deep-sky or solar-system'); return; }
      await setModeDwarf(telescopeId, mode);
    }
    else if (action === 'light') {
      const { light, on } = (req.body ?? {}) as { light?: unknown; on?: unknown };
      if ((light !== 'ring' && light !== 'battery') || typeof on !== 'boolean') { res.apiError(422, 'VALIDATION_ERROR', 'light is ring or battery, and on is true or false'); return; }
      await setLightDwarf(telescopeId, light, on);
    }
    else if (action === 'focus') {
      const direction = req.body?.direction;
      if (direction !== 'up' && direction !== 'down') { res.apiError(422, 'VALIDATION_ERROR', 'direction is up or down'); return; }
      await focusStepDwarf(telescopeId, direction);
    }
    else if (action === 'goto' && typeof req.body?.solar === 'string') {
      const solar = req.body.solar as string;
      if (!Object.hasOwn(DWARF_SOLAR_TARGETS, solar)) { res.apiError(422, 'VALIDATION_ERROR', `solar is one of ${Object.keys(DWARF_SOLAR_TARGETS).join(', ')}`); return; }
      await gotoSolarDwarf(telescopeId, solar as DwarfSolarTarget);
    }
    else if (action === 'goto') {
      const object = typeof req.body?.object === 'string' ? req.body.object : '';
      if (!object.trim() || object.length > 100) { res.apiError(422, 'VALIDATION_ERROR', 'object is required'); return; }
      res.apiSuccess(await gotoDwarf(telescopeId, object));
      return;
    } else {
      const parsed = DwarfShootSchema.safeParse(req.body);
      if (!parsed.success) { res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid settings'); return; }
      await shootDwarf(telescopeId, parsed.data);
    }
    res.apiSuccess({ sent: true });
  } catch (err) {
    sendControlError(res, err);
  }
});

router.get('/dwarf-schedules', requireAdmin, async (req: Request, res: Response) => {
  const telescopeId = typeof req.query.telescopeId === 'string' ? req.query.telescopeId : '';
  if (!telescopeId) {
    res.apiError(422, 'VALIDATION_ERROR', 'telescopeId is required');
    return;
  }
  try {
    res.apiSuccess(await DwarfSchedule.listDeviceSchedules(telescopeId));
  } catch (err) {
    sendDwarfError(res, err);
  }
});

router.post('/dwarf-schedules/:scheduleId/load', requireAdmin, async (req: Request, res: Response) => {
  const telescopeId = typeof req.query.telescopeId === 'string' ? req.query.telescopeId : '';
  const scheduleId = String(req.params.scheduleId ?? '');
  if (!telescopeId || !scheduleId || scheduleId.length > 256) {
    res.apiError(422, 'VALIDATION_ERROR', 'telescopeId and scheduleId are required');
    return;
  }
  try {
    res.apiSuccess(await DwarfSchedule.loadDeviceSchedule(telescopeId, scheduleId));
  } catch (err) {
    sendDwarfError(res, err);
  }
});

router.delete('/dwarf-schedules/:scheduleId', requireAdmin, async (req: Request, res: Response) => {
  const telescopeId = typeof req.query.telescopeId === 'string' ? req.query.telescopeId : '';
  const scheduleId = String(req.params.scheduleId ?? '');
  if (!telescopeId || !scheduleId || scheduleId.length > 256) {
    res.apiError(422, 'VALIDATION_ERROR', 'telescopeId and scheduleId are required');
    return;
  }
  try {
    const { blocksRemoved } = await DwarfSchedule.deleteDeviceSchedule(telescopeId, scheduleId, {
      removeBlocks: req.query.removeBlocks === '1',
    });
    res.apiSuccess({ deleted: true, blocksRemoved });
  } catch (err) {
    sendDwarfError(res, err);
  }
});

router.post('/', requireAdmin, (req: Request, res: Response) => {
  const parsed = CreateBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  if (unknownTelescope(parsed.data.telescopeId)) {
    res.apiError(422, 'VALIDATION_ERROR', 'Unknown telescope');
    return;
  }
  // Reject zero-length or inverted ranges. The UI snaps to a 10-minute grid
  // so this only catches programmatic / accidental zero-duration drops.
  if (new Date(parsed.data.endTime).getTime() <= new Date(parsed.data.startTime).getTime()) {
    res.apiError(422, 'VALIDATION_ERROR', 'endTime must be after startTime');
    return;
  }
  res.apiSuccess(PlannedSessions.create(parsed.data));
});

router.patch('/:id', requireAdmin, (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.apiError(422, 'VALIDATION_ERROR', 'Invalid session id');
    return;
  }
  const parsed = UpdateBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const existing = PlannedSessions.getById(id);
  if (!existing) {
    res.apiError(404, 'NOT_FOUND', 'Planned session not found');
    return;
  }
  if (unknownTelescope(parsed.data.telescopeId)) {
    res.apiError(422, 'VALIDATION_ERROR', 'Unknown telescope');
    return;
  }
  const mergedStart = parsed.data.startTime ?? existing.startTime;
  const mergedEnd = parsed.data.endTime ?? existing.endTime;
  if (new Date(mergedEnd).getTime() <= new Date(mergedStart).getTime()) {
    res.apiError(422, 'VALIDATION_ERROR', 'endTime must be after startTime');
    return;
  }
  const updated = PlannedSessions.update(id, parsed.data);
  if (!updated) {
    res.apiError(404, 'NOT_FOUND', 'Planned session not found');
    return;
  }
  res.apiSuccess(updated);
});

router.delete('/:id', requireAdmin, (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.apiError(422, 'VALIDATION_ERROR', 'Invalid session id');
    return;
  }
  const deleted = PlannedSessions.remove(id);
  if (!deleted) {
    res.apiError(404, 'NOT_FOUND', 'Planned session not found');
    return;
  }
  res.apiSuccess({ deleted: true });
});

export { router as plannedSessionsRouter };
