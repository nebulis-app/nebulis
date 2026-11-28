import { Router, Request, Response } from 'express';
import { satelliteCatalog } from '../lib/satelliteCatalog.js';
import { requireAdmin } from '../middleware/auth.js';

const router = Router();

// ─── Get TLE catalog status ─────────────────────────────────────────
router.get('/catalog/status', async (_req: Request, res: Response) => {
  try {
    const catalog = await satelliteCatalog.loadCatalog();
    res.apiSuccess({
      count: catalog.length,
      lastFetch: satelliteCatalog.getLastFetch()?.toISOString() || null,
      isStale: satelliteCatalog.isUsingStaleFallback(),
      usingSeed: satelliteCatalog.isUsingSeed(),
      seedEpoch: satelliteCatalog.getSeedEpoch(),
      lastError: satelliteCatalog.getLastFetchError(),
      retryInMinutes: Math.ceil(satelliteCatalog.backoffRemainingMs() / 60000),
      archiveRange: satelliteCatalog.getArchiveRange(),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to load catalog';
    res.apiError(500, 'CATALOG_ERROR', message);
  }
});

// ─── Refresh TLE catalog ────────────────────────────────────────────
router.post('/catalog/refresh', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const catalog = await satelliteCatalog.fetchFromCelestrak();
    res.apiSuccess({
      count: catalog.length,
      refreshed: true,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to refresh catalog';
    res.apiError(500, 'REFRESH_FAILED', message);
  }
});

export { router as satelliteRouter };
