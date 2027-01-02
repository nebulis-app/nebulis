/**
 * Observation routes — all data served from local library only.
 * No SMB calls during viewing. Data must be imported first.
 */
import { Router, Request, Response } from 'express';
import {
  getLocalObservations,
  warmCalendar,
  getLocalObservationDetail,
  getObservationLocations,
} from '../lib/localLibrary.js';
import { nightInVariants } from '../lib/library/variants.js';

const router = Router();

// ─── List all observations across all objects ────────────────────────

router.get('/', async (_req: Request, res: Response) => {
  try {
    await warmCalendar();
    const observations = getLocalObservations();
    res.apiSuccess(observations);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to list observations';
    res.apiError(500, 'LIST_FAILED', message);
  }
});

// ─── Observation-site coordinates for the world map ──────────────────
// Single path segment, so it never collides with `/:objectId/:date` below.

router.get('/locations', async (_req: Request, res: Response) => {
  try {
    res.apiSuccess(await getObservationLocations());
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to list observation locations';
    res.apiError(500, 'LOCATIONS_FAILED', message);
  }
});

// ─── Get detail for a single observation ─────────────────────────────

router.get('/:objectId/:date', async (req: Request, res: Response) => {
  try {
    const objectId = String(req.params.objectId);
    const date = String(req.params.date);
    // Express has already decoded the params; decoding again throws on a literal "%".
    const detail = await getLocalObservationDetail(objectId, date);
    res.apiSuccess({ ...detail, night: detail.night && { ...detail.night, variants: await nightInVariants(objectId, date) } });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to get observation detail';
    res.apiError(500, 'FETCH_FAILED', message);
  }
});

export { router as observationsRouter };
