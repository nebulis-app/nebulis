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
import type { ShareLang } from '../lib/share/shareConstants.js';
import { albumCoverId, albumItemShare, buildAlbumData, sharedAlbum } from '../lib/share/shareAlbumData.js';
import { renderAlbumPage } from '../lib/share/albumPage.js';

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

/** The visitor's language: a `?lang=` they picked, else their browser's. */
function langOf(req: Request): ShareLang {
  return isShareLang(req.query.lang) ? req.query.lang : pickShareLang(req.get('accept-language'));
}

/** Keeps a language the visitor picked on the links between a gallery and its pages. */
function withLang(req: Request, url: string): string {
  return isShareLang(req.query.lang) ? `${url}?lang=${req.query.lang}` : url;
}

router.get('/:token', async (req: Request, res: Response) => {
  const share = shareOf(req);
  if (!share) { notFound(res); return; }
  try {
    const token = encodeURIComponent(String(req.params.token));
    const root = `${req.baseUrl}/${token}`;
    if (share.kind === 'album') {
      const shared = sharedAlbum(share);
      if (!shared || shared.ids.length === 0) { notFound(res); return; }
      const lang = langOf(req);
      const data = buildAlbumData(share, shared, {
        page: n => withLang(req, `${root}/i/${n}`),
        thumb: n => `${root}/i/${n}/thumb.jpg`,
      }, lang);
      countShareView(share.id);
      shareHeaders(res);
      res.setHeader('Vary', 'Accept-Language');
      res.type('html').send(renderAlbumPage(data, {
        cardUrl: absolute(req, '/card.jpg'),
        pageUrl: absolute(req, ''),
        fontBase: `${req.baseUrl}/_fonts/`,
        languages: true,
      }, lang));
      return;
    }
    const shown = await renderShareImage(share.processedImageId, share.imageSize === 'full' ? 'full' : 'screen');
    const data = shown ? buildShareData(share, shown) : null;
    if (!data) { notFound(res); return; }
    countShareView(share.id);
    shareHeaders(res);
    res.setHeader('Vary', 'Accept-Language');
    // Relative to `/s/`, so the links hold with or without `?lang=` on the page.
    const base = token;
    res.type('html').send(renderSharePage(data, {
      imageUrl: `${base}/image.jpg`,
      downloadUrl: share.imageSize === 'full' ? `${base}/image.jpg?download=1` : null,
      cardUrl: absolute(req, '/card.jpg'),
      pageUrl: absolute(req, ''),
      fontBase: '_fonts/',
      languages: true,
    }, langOf(req)));
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[share] page failed');
    notFound(res);
  }
});

/** One image of a shared gallery, by its place (1, 2, …), with the way back and to its neighbours. */
router.get('/:token/i/:n', async (req: Request, res: Response) => {
  const share = shareOf(req);
  const shared = share ? sharedAlbum(share) : null;
  const place = Number(req.params.n);
  const one = share && shared ? albumItemShare(share, shared, place) : null;
  if (!share || !shared || !one) { notFound(res); return; }
  try {
    const shown = await renderShareImage(one.processedImageId, share.imageSize === 'full' ? 'full' : 'screen');
    const data = shown ? buildShareData(one, shown) : null;
    if (!data) { notFound(res); return; }
    const root = `${req.baseUrl}/${encodeURIComponent(String(req.params.token))}`;
    const here = `${root}/i/${place}`;
    shareHeaders(res);
    res.setHeader('Vary', 'Accept-Language');
    res.type('html').send(renderSharePage(data, {
      imageUrl: `${here}/image.jpg`,
      downloadUrl: share.imageSize === 'full' ? `${here}/image.jpg?download=1` : null,
      cardUrl: absolute(req, `/i/${place}/card.jpg`),
      pageUrl: absolute(req, `/i/${place}`),
      fontBase: `${req.baseUrl}/_fonts/`,
      languages: true,
      gallery: {
        title: share.title.trim() || shared.album.title,
        url: withLang(req, root),
        prevUrl: place > 1 ? withLang(req, `${root}/i/${place - 1}`) : null,
        nextUrl: place < shared.ids.length ? withLang(req, `${root}/i/${place + 1}`) : null,
        position: place,
        count: shared.ids.length,
      },
    }, langOf(req)));
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[share] album page failed');
    notFound(res);
  }
});

/** The image a request is for: the share's own, an album image by its place, or the album's cover. */
function imageOf(req: Request, share: Share, cover: boolean): string | null {
  if (share.kind !== 'album') return req.params.n === undefined ? share.processedImageId : null;
  const shared = sharedAlbum(share);
  if (!shared) return null;
  if (req.params.n === undefined) return cover ? albumCoverId(shared) : null;
  return albumItemShare(share, shared, Number(req.params.n))?.processedImageId ?? null;
}

async function sendImage(req: Request, res: Response, kind: (s: Share) => ShareRender): Promise<void> {
  const share = shareOf(req);
  if (!share) { notFound(res); return; }
  const render = kind(share);
  const id = imageOf(req, share, render === 'card');
  if (!id) { notFound(res); return; }
  try {
    const out = await renderShareImage(id, render);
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
router.get('/:token/i/:n/image.jpg', (req, res) => { void sendImage(req, res, s => (s.imageSize === 'full' ? 'full' : 'screen')); });
router.get('/:token/i/:n/thumb.jpg', (req, res) => { void sendImage(req, res, () => 'thumb'); });
router.get('/:token/i/:n/card.jpg', (req, res) => { void sendImage(req, res, () => 'card'); });

