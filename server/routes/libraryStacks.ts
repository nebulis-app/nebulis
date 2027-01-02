/** Stacks an object's sub-frames on the server. The work is in lib/stacking; this is only the doorway to it. */
import { Router, type Response } from 'express';
import { isDiscTarget } from '../lib/discTargets.js';
import { isLibraryMigrating } from '../lib/libraryMaintenance.js';
import { isLibraryAvailable, isNetworkLocation } from '../lib/libraryPath.js';
import { stmts } from '../lib/library/objects.js';
import { cancelStack, freeForStacks, getStack, listStacks, spaceNeeded, startStacks, UnknownStackError } from '../lib/stacking/stackJobs.js';
import { planStacks } from '../lib/stacking/stackPlan.js';
import { StackPlanBodySchema, StackStartBodySchema, type PlannedStack, type StackRunView } from '../lib/stacking/stackSchemas.js';
import type { StackRun } from '../lib/stacking/stackStore.js';
import { StackingError } from '../lib/stacking/types.js';
import { requireAdmin } from '../middleware/auth.js';
import { strictRateLimiter } from '../middleware/rateLimit.js';

const router = Router();

/** False when the object cannot be stacked right now; the answer has then been sent. */
async function canStack(objectId: string, res: Response): Promise<boolean> {
  const row = stmts.getObject.get(objectId);
  if (!row || row.deleted) res.apiError(404, 'NOT_FOUND', 'Object not found in local library');
  else if (isDiscTarget(objectId)) res.apiError(422, 'NOT_STACKABLE', 'The Sun, the Moon and planets have no stars to line frames up with');
  else if (isLibraryMigrating()) res.apiError(503, 'LIBRARY_MIGRATING', 'The library is being moved to a new location. Try again once the move finishes.');
  else if (!await isLibraryAvailable()) res.apiError(503, 'LIBRARY_UNAVAILABLE', 'Your library drive is not connected. Reconnect it and try again.');
  else return true;
  return false;
}

const view = (run: StackRun): StackRunView => {
  if (!run.report) return { ...run, report: null };
  const { stars, ...report } = run.report;
  void stars;
  return { ...run, report };
};

router.post('/objects/:objectId/stacks/plan', strictRateLimiter, requireAdmin, async (req, res) => {
  const body = StackPlanBodySchema.safeParse(req.body ?? {}), objectId = String(req.params.objectId);
  if (!body.success) { res.apiError(422, 'VALIDATION_ERROR', body.error.issues[0]?.message ?? 'Invalid request body'); return; }
  if (!await canStack(objectId, res)) return;
  const [{ stacks, unmeasured }, bytesFree] = await Promise.all([planStacks(objectId, body.data.dates, { combineGains: body.data.combineGains }), freeForStacks()]);
  const network = isNetworkLocation();
  res.apiSuccess({
    stacks: stacks.map(({ frames, calibrations, ...shown }): PlannedStack => ({ ...shown, bytesNeeded: spaceNeeded({ ...shown, frames, calibrations }, network) })),
    unmeasured,
    bytesFree,
  });
});

router.post('/objects/:objectId/stacks', strictRateLimiter, requireAdmin, async (req, res) => {
  const body = StackStartBodySchema.safeParse(req.body ?? {}), objectId = String(req.params.objectId);
  if (!body.success) { res.apiError(422, 'VALIDATION_ERROR', body.error.issues[0]?.message ?? 'Invalid request body'); return; }
  if (!await canStack(objectId, res)) return;
  try {
    const { dates, stackIds, rejection, combineGains } = body.data;
    res.apiSuccess({ runs: (await startStacks(objectId, dates, stackIds, rejection, { combineGains })).map(view) });
  } catch (err) {
    if (err instanceof UnknownStackError) res.apiError(404, 'NOT_FOUND', err.message);
    else if (err instanceof StackingError && err.code === 'noSpace') res.apiError(507, 'INSUFFICIENT_SPACE', 'Not enough free disk space to make this stack');
    else if (err instanceof StackingError && err.code === 'tooFewFrames') res.apiError(422, 'TOO_FEW_FRAMES', 'A stack needs at least 5 frames');
    else throw err;
  }
});

router.get('/stacks', (req, res) => {
  const { objectId } = req.query;
  res.apiSuccess({ runs: listStacks(typeof objectId === 'string' && objectId ? objectId : undefined).map(view) });
});

router.get('/stacks/:runId', (req, res) => {
  const run = getStack(String(req.params.runId));
  if (!run) { res.apiError(404, 'NOT_FOUND', 'No such stack'); return; }
  res.apiSuccess(view(run));
});

router.post('/stacks/:runId/cancel', requireAdmin, (req, res) => {
  const run = cancelStack(String(req.params.runId));
  if (!run) { res.apiError(404, 'NOT_FOUND', 'No such stack'); return; }
  res.apiSuccess(view(run));
});

export { router as libraryStacksRouter };
