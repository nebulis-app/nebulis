/**
 * Web performance reports from the browser (server/lib/clientMetrics.ts).
 *
 * The web client sends one report per page view when the page is hidden
 * (src/lib/webVitals.ts): LCP, INP and CLS for that view, plus the route path.
 * Signed-in users only; the endpoint is behind the normal API auth.
 *
 * Summary is the read side of the same data: the 75th percentile per metric over
 * the last N days, which is how the Core Web Vitals field data is defined. It is
 * admin-only, because the paths are the install's own pages.
 */
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { requireAdmin } from '../middleware/auth.js';
import {
  ClientMetricBodySchema,
  recordClientMetrics,
  summarizeClientMetrics,
} from '../lib/clientMetrics.js';

const router = Router();

const SummaryQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(28),
});

// POST /api/client-metrics
router.post('/', (req: Request, res: Response) => {
  const parsed = ClientMetricBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const recorded = recordClientMetrics(parsed.data);
  res.apiSuccess({ recorded });
});

// GET /api/client-metrics/summary?days=28
router.get('/summary', requireAdmin, (req: Request, res: Response) => {
  const parsed = SummaryQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid query');
    return;
  }
  res.apiSuccess(summarizeClientMetrics(parsed.data.days));
});

export const clientMetricsRouter = router;
