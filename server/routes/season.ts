import { Router, Request, Response } from 'express';
import { SeasonRangeError, backfillSeasonWeather, buildSeason, currentNight, resolveRange } from '../lib/season.js';

const router = Router();

/**
 * GET /season?from=YYYY-MM-DD&to=YYYY-MM-DD — the season page: hours by month, telescope and filter, objects,
 * nights against the weather, best nights and the pictures added. Nights are observing nights (the evening's date).
 * The first request for a range fetches the archive weather of the nights the server has no record of.
 */
router.get('/', async (req: Request, res: Response) => {
  const today = currentNight();
  let range: { from: string; to: string };
  try {
    range = resolveRange(req.query.from, req.query.to);
  } catch (err) {
    if (err instanceof SeasonRangeError) {
      res.apiError(400, 'INVALID_RANGE', err.message);
      return;
    }
    throw err;
  }
  await backfillSeasonWeather(range.from, range.to, today);
  res.apiSuccess(await buildSeason(range.from, range.to, today));
});

export { router as seasonRouter };
