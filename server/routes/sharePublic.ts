/**
 * The public side of a share: `/s/<token>`, mounted on the app itself (outside `/api`), before the static files and
 * the SPA fallback. No session: the token is the only credential, and it opens exactly one processed image. Nothing
 * here takes a path or an id from the visitor, so a share cannot reach anything else.
 *
 * Every answer is `noindex`, uncached (a revoked link stops at once) and under a CSP with no script at all.
 */
import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { countShareView, resolveShareToken, type Share } from '../lib/share/shares.js';
import { buildShareData } from '../lib/share/shareData.js';
import { renderSharePage } from '../lib/share/sharePage.js';
import { renderShareImage, type ShareRender } from '../lib/share/shareImage.js';
import { log } from '../lib/logger.js';
import { isShareFont, shareFontPath } from '../lib/share/shareFonts.js';
import { isShareLang, pickShareLang } from '../lib/share/shareI18n.js';

export const sharePublicRouter = Router();
const router = sharePublicRouter;

/** Pages for one household's shares: generous for people opening a link, tight for anyone walking tokens. */
router.use(rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false }));

const PAGE_CSP = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function shareHeaders(res: Response): void {
  res.setHeader('Content-Security-Policy', PAGE_CSP);
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
}

function notFound(res: Response): void {
  shareHeaders(res);
  res.status(404).type('text/plain').send('This link is not shared, or no longer.');
}

function shareOf(req: Request): Share | null {
  return resolveShareToken(String(req.params.token));
}

/** The page's own absolute URL, for link previews. */
function absolute(req: Request, suffix: string): string {
  return `${req.protocol}://${req.get('host') ?? 'localhost'}${req.baseUrl}/${encodeURIComponent(String(req.params.token))}${suffix}`;
}

/** The app's fonts for share pages. A fixed list, by name: nothing else of the build is reachable here. */
router.get('/_fonts/:name.woff2', (req: Request, res: Response) => {
  const name = String(req.params.name);
  const file = isShareFont(name) ? shareFontPath(name) : null;
  if (!file) { res.status(404).end(); return; }
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.type('font/woff2').sendFile(file, { dotfiles: 'allow' });
});

router.get('/:token', async (req: Request, res: Response) => {
  const share = shareOf(req);
  if (!share) { notFound(res); return; }
  try {
    const shown = await renderShareImage(share.processedImageId, share.imageSize === 'full' ? 'full' : 'screen');
    const data = shown ? buildShareData(share, shown) : null;
    if (!data) { notFound(res); return; }
    countShareView(share.id);
    shareHeaders(res);
    res.setHeader('Vary', 'Accept-Language');
    // Relative to `/s/`, so the links hold with or without `?lang=` on the page.
    const base = `${encodeURIComponent(String(req.params.token))}`;
    res.type('html').send(renderSharePage(data, {
      imageUrl: `${base}/image.jpg`,
      downloadUrl: share.imageSize === 'full' ? `${base}/image.jpg?download=1` : null,
      cardUrl: absolute(req, '/card.jpg'),
      pageUrl: absolute(req, ''),
      fontBase: '_fonts/',
      languages: true,
    }, isShareLang(req.query.lang) ? req.query.lang : pickShareLang(req.get('accept-language'))));
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[share] page failed');
    notFound(res);
  }
});

async function sendImage(req: Request, res: Response, kind: (s: Share) => ShareRender): Promise<void> {
  const share = shareOf(req);
  if (!share) { notFound(res); return; }
  try {
    const out = await renderShareImage(share.processedImageId, kind(share));
    if (!out) { notFound(res); return; }
    shareHeaders(res);
    if (req.query.download === '1' && share.imageSize === 'full') {
      res.setHeader('Content-Disposition', 'attachment; filename="nebulis-share.jpg"');
    }
    // The path is the render cache's own; a data dir under a dot-folder must not turn it into a 404.
    res.type('jpg').sendFile(out.file, { dotfiles: 'allow' });
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[share] image failed');
    notFound(res);
  }
}

router.get('/:token/image.jpg', (req, res) => { void sendImage(req, res, s => (s.imageSize === 'full' ? 'full' : 'screen')); });
router.get('/:token/card.jpg', (req, res) => { void sendImage(req, res, () => 'card'); });

