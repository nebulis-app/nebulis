/**
 * The owner's side of sharing (admin only), mounted at `/shares` on the API: create a link to an album, list the
 * links with their views, revoke or delete one, and download one as static pages (a zip) to put on GitHub Pages,
 * Netlify or a forum host. Albums themselves are at `/albums` (routes/albums.ts).
 */
import { Router, type Request, type Response } from 'express';
import archiver from 'archiver';
import fs from 'fs';
import { requireAdmin } from '../middleware/auth.js';
import { createShare, deleteShare, getShare, listShares, revokeShare, shareToken, type Share } from '../lib/share/shares.js';
import { CreateShareBodySchema } from '../lib/share/shareSchemas.js';
import { buildShareData } from '../lib/share/shareData.js';
import { renderSharePage } from '../lib/share/sharePage.js';
import { renderShareImage } from '../lib/share/shareImage.js';
import { SHARE_FONTS, shareFontPath } from '../lib/share/shareFonts.js';
import { isShareLang } from '../lib/share/shareI18n.js';
import type { ShareLang } from '../lib/share/shareConstants.js';
import { getProcessedImageRecord } from '../lib/library/processed.js';
import { getAlbum } from '../lib/share/albums.js';
import { albumCoverId, albumItem, buildAlbumData, sharedAlbum, sharedTitle } from '../lib/share/shareAlbumData.js';
import { renderAlbumPage } from '../lib/share/albumPage.js';

export const sharesRouter = Router();
const router = sharesRouter;

/** What the owner sees of a link: the link is rebuilt from the sealed token. */
function view(share: Share) {
  const album = getAlbum(share.albumId);
  const shared = sharedAlbum(share);
  const cover = shared ? albumCoverId(shared) : null;
  const coverRecord = cover ? getProcessedImageRecord(cover) : null;
  const token = shareToken(share.id);
  const status = share.revokedAt ? 'revoked'
    : share.expiresAt && Date.parse(share.expiresAt) <= Date.now() ? 'expired'
      : shared && shared.ids.length > 0 ? 'active' : 'missing';
  return {
    ...share,
    path: token ? `/s/${token}` : null,
    status,
    albumTitle: album?.title ?? null,
    /** What the link shows as its title: its own, else the album's. */
    displayTitle: shared ? sharedTitle(share, shared) : share.title || album?.title || null,
    imageCount: shared?.ids.length ?? 0,
    thumbUrl: coverRecord?.previewUrl ?? coverRecord?.thumbUrl ?? null,
  };
}

router.get('/', requireAdmin, (_req: Request, res: Response) => {
  res.apiSuccess(listShares().map(view));
});

router.post('/', requireAdmin, (req: Request, res: Response) => {
  const parsed = CreateShareBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(400, 'BAD_REQUEST', parsed.error.issues[0]?.message ?? 'invalid share');
    return;
  }
  const album = getAlbum(parsed.data.albumId);
  if (!album) { res.apiError(404, 'NOT_FOUND', 'No such album'); return; }
  const { share } = createShare(parsed.data);
  res.status(201);
  res.apiSuccess(view(share));
});

router.post('/:id/revoke', requireAdmin, (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!getShare(id)) { res.apiError(404, 'NOT_FOUND', 'No such share'); return; }
  revokeShare(id);
  const share = getShare(id);
  if (share) res.apiSuccess(view(share));
});

router.delete('/:id', requireAdmin, (req: Request, res: Response) => {
  if (!deleteShare(String(req.params.id))) { res.apiError(404, 'NOT_FOUND', 'No such share'); return; }
  res.apiSuccess({ deleted: true });
});

const slugOf = (text: string) => text.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'share';

/**
 * A link as static pages that open from disk with no server: `index.html` (the gallery, or the image's page for an
 * album of one), `1.html`, `2.html`… (each image's page, linked to its neighbours and back), `images/`, `thumbs/` and
 * the fonts.
 */
router.get('/:id/export', requireAdmin, async (req: Request, res: Response) => {
  const share = getShare(String(req.params.id));
  if (!share) { res.apiError(404, 'NOT_FOUND', 'No such share'); return; }
  const lang: ShareLang = isShareLang(req.query.lang) ? req.query.lang : 'en';
  const shared = sharedAlbum(share);
  if (!shared || shared.ids.length === 0) { res.apiError(404, 'NOT_FOUND', 'The shared album is gone or empty'); return; }
  const count = shared.ids.length;
  const title = sharedTitle(share, shared);
  const pages: { name: string; html: string; image: string; thumb: string | null; place: number }[] = [];
  for (let n = 1; n <= count; n++) {
    const one = albumItem(share, shared, n);
    const shown = one ? await renderShareImage(one.processedImageId, share.imageSize === 'full' ? 'full' : 'screen') : null;
    const thumb = one && count > 1 ? await renderShareImage(one.processedImageId, 'thumb') : null;
    const data = one && shown ? buildShareData(one, shown) : null;
    if (!one || !shown || !data) continue;
    pages.push({
      name: count === 1 ? 'index.html' : `${n}.html`,
      image: shown.file,
      thumb: thumb?.file ?? null,
      place: n,
      html: renderSharePage(data, {
        imageUrl: `images/${n}.jpg`,
        downloadUrl: share.imageSize === 'full' ? `images/${n}.jpg` : null,
        cardUrl: null,
        pageUrl: null,
        fontBase: 'fonts/',
        languages: false,
        gallery: count === 1 ? undefined
          : { title, url: 'index.html', prevUrl: n > 1 ? `${n - 1}.html` : null, nextUrl: n < count ? `${n + 1}.html` : null, position: n, count },
      }, lang),
    });
  }
  if (pages.length === 0) { res.apiError(404, 'NOT_FOUND', 'The shared images are gone'); return; }
  res.attachment(`${slugOf(title)}-share.zip`);
  const zip = archiver('zip', { zlib: { level: 1 } });
  zip.on('error', () => { res.destroy(); });
  zip.pipe(res);
  if (count > 1) {
    zip.append(renderAlbumPage(buildAlbumData(share, shared, { page: n => `${n}.html`, thumb: n => `thumbs/${n}.jpg` }, lang),
      { cardUrl: null, pageUrl: null, fontBase: 'fonts/', languages: false }, lang), { name: 'index.html' });
  }
  for (const p of pages) {
    zip.append(p.html, { name: p.name });
    zip.append(fs.createReadStream(p.image), { name: `images/${p.place}.jpg` });
    if (p.thumb) zip.append(fs.createReadStream(p.thumb), { name: `thumbs/${p.place}.jpg` });
  }
  for (const font of SHARE_FONTS) {
    const file = shareFontPath(font);
    if (file) zip.append(fs.createReadStream(file), { name: `fonts/${font}.woff2` });
  }
  await zip.finalize();
});
