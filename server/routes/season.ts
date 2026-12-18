import { Router, Request, Response } from 'express';
import { SeasonRangeError, backfillSeasonWeather, buildSeason, currentNight, resolveRange } from '../lib/season.js';
import { highlightsOf } from '../lib/seasonLookBack.js';
import { getImageFavorites } from '../lib/library/favorites.js';
import { isLibraryAvailable } from '../lib/libraryPath.js';
import { isLibraryMigrating } from '../lib/libraryMaintenance.js';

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
  // Hours come from the files, so an unplugged drive would read as an empty season.
  if (isLibraryMigrating()) {
    res.apiError(503, 'LIBRARY_MIGRATING', 'The library is being moved to a new location. Try again once the move finishes.');
    return;
  }
  if (!(await isLibraryAvailable())) {
    res.apiError(503, 'LIBRARY_UNAVAILABLE', 'Your library drive is not connected. Reconnect it and try again.');
    return;
  }
  const { status } = await backfillSeasonWeather(range.from, range.to, today);
  const season = await buildSeason(range.from, range.to, today);
  // Favorites are the signed-in user's own, so this is picked per request rather than kept with the totals.
  const highlights = highlightsOf({ ...season, favorites: new Set(getImageFavorites(req.userId ?? '')) });
  res.apiSuccess({ ...season, highlights, weatherStatus: status });
});

export { router as seasonRouter };
