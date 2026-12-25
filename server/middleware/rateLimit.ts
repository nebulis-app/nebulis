/**
 * Rate limiting for the API surface.
 *
 * This is a self-hosted, LAN-only app — normal usage is one household's
 * handful of devices, not a multi-tenant service — so these limits are sized
 * to never trip during real browsing (a gallery grid loading thumbnails, a
 * planner page polling status) while still capping a runaway client or a
 * scripted flood against endpoints that do real file/CPU/network work per
 * request (thumbnail generation, ZIP archiving, external sky-image fetches,
 * destructive admin actions).
 *
 * Mounted after `apiEnvelope` (so `res.apiError` exists) on the router that
 * index.ts mounts at both `/api/v1` and `/api`, in two steps around `apiAuth`:
 * `beforeAuthRateLimiter` first, then `apiRateLimiter` once the user is known.
 *
 * Pictures have their own, much larger limit. One object page loads over a hundred
 * of them, so counting them with the rest let four quick page views use up the
 * whole minute and turned every other request away.
 */
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import type { NextFunction, Request, Response } from 'express';

function tooManyRequests(_req: Request, res: Response): void {
  res.apiError(429, 'RATE_LIMITED', 'Nebulis got too many requests at once. Wait a minute and try again.');
}

/** The routes an <img> loads, as seen on the API router (no `/api` prefix). `/catalog/:id/sky` is not here: it has
 *  its own strict limit, because each one can fetch from an outside service. */
const PICTURE_PATHS: readonly RegExp[] = [
  /^\/library\/file(\/thumbnail)?\/?$/,
  /^\/library\/(fits|tiff)-thumbnail\/?$/,
  /^\/library\/processed-images\/[^/]+(\/thumbnail)?\/?$/,
  /^\/library\/image-history\/[^/]+\/(file|thumbnail)\/?$/,
  /^\/library\/builtin-art\/[a-z]+\/?$/,
  /^\/(library|telescope|seestar)\/objects\/[^/]+\/thumbnail\/?$/,
  /^\/catalog\/[^/]+\/image\/?$/,
  /^\/sites\/photos\/[^/]+\/?$/,
  /^\/telescopes\/[^/]+\/photo\/?$/,
];

export function isPictureRequest(req: Pick<Request, 'method' | 'path'>): boolean {
  return (req.method === 'GET' || req.method === 'HEAD') && PICTURE_PATHS.some(p => p.test(req.path));
}

/** Pictures, per address (an <img> request may carry no sign-in). Answered from a cache or a queue that renders a few
 *  at a time, so this only stops a flood. */
const pictureRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 12_000,
  standardHeaders: true,
  legacyHeaders: false,
  handler: tooManyRequests,
});

/** Making a picture that is not cached yet: decoding a file, or fetching a sky plate from outside. Far more expensive
 *  than sending a cached one, so it keeps a lower limit of its own. */
const renderRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 600,
  standardHeaders: false,
  legacyHeaders: false,
  handler: tooManyRequests,
});

/** Call in a picture route right before the expensive part, and return when it resolves false (429 already sent). */
export async function takeRenderTurn(req: Request, res: Response): Promise<boolean> {
  let allowed = false;
  await renderRateLimiter(req, res, () => { allowed = true; });
  return allowed;
}

/** Refused sign-ins, per address and on every path: a wrong key or token is turned away before `apiRateLimiter`. */
const refusedRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 1200,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_req, res) => res.statusCode !== 401 && res.statusCode !== 403,
  standardHeaders: false,
  legacyHeaders: false,
  handler: tooManyRequests,
});

export function beforeAuthRateLimiter(req: Request, res: Response, next: NextFunction): void {
  void refusedRateLimiter(req, res, (err?: unknown) => {
    if (err || !isPictureRequest(req)) { next(err); return; }
    void pictureRateLimiter(req, res, next);
  });
}

/** General ceiling for everything but pictures. Counted per signed-in user and address, so people behind one reverse
 *  proxy do not share a limit and neither do one person's phone and computer. Must run after `apiAuth`. */
export const apiRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 1200,
  skip: isPictureRequest,
  keyGenerator: req => `${req.userId ?? req.plugin?.id ?? ''}|${ipKeyGenerator(req.ip ?? 'unknown')}`,
  standardHeaders: true,
  legacyHeaders: false,
  handler: tooManyRequests,
});

/** Middle tier for routes that are individually cheap-ish but legitimately
 *  called in bursts of dozens within one page load. */
export const burstyRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 600,
  standardHeaders: true,
  legacyHeaders: false,
  handler: tooManyRequests,
});

/** Tightest tier: routes called at most a handful of times per minute under
 *  any legitimate use — a whole-object ZIP download, an external sky-image
 *  fetch triggered by opening one framing modal, or a destructive admin
 *  action like resetting the database. */
export const strictRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: tooManyRequests,
});
