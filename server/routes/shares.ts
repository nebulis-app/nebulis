/**
 * The owner's side of sharing (admin only), mounted at `/shares` on the API: create a share for a processed image,
 * list them with their links and views, revoke or delete one, and download one as a static page (a zip with
 * `index.html` and its picture) to put on GitHub Pages, Netlify or a forum host.
 */
import { Router, type Request, type Response } from 'express';
import archiver from 'archiver';
import fs from 'fs';
import { requireAdmin } from '../middleware/auth.js';
import { createShare, deleteShare, getShare, listShares, revokeShare, shareToken, type Share } from '../lib/share/shares.js';
import { CreateShareBodySchema } from '../lib/share/shareSchemas.js';
import { buildShareData } from '../lib/share/shareData.js';
import { renderSharePage } from '../lib/share/sharePage.js';
import { isShareableMime, renderShareImage } from '../lib/share/shareImage.js';
import { SHARE_FONTS, shareFontPath } from '../lib/share/shareFonts.js';
import { isShareLang } from '../lib/share/shareI18n.js';
import type { ShareLang } from '../lib/share/shareConstants.js';
import { getProcessedImageRecord } from '../lib/library/processed.js';
import { getAlbum } from '../lib/share/albums.js';
import { albumCoverId, albumItemShare, buildAlbumData, sharedAlbum } from '../lib/share/shareAlbumData.js';
import { renderAlbumPage } from '../lib/share/albumPage.js';
import { stmts as objectStmts } from '../lib/library/objects.js';

export const sharesRouter = Router();
const router = sharesRouter;

/** What the owner sees of a share: the link is rebuilt from the sealed token. */
function view(share: Share) {
  if (share.kind === 'album') {
    const album = share.albumId ? getAlbum(share.albumId) : null;
    const shared = sharedAlbum(share);
    const cover = shared ? albumCoverId(shared) : null;
    const coverRecord = cover ? getProcessedImageRecord(cover) : null;
    const token = shareToken(share.id);
    const status = share.revokedAt ? 'revoked' : share.expiresAt && Date.parse(share.expiresAt) <= Date.now() ? 'expired' : album ? 'active' : 'missing';
    return {
      ...share,
      path: token ? `/s/${token}` : null,
      status,
      objectName: album?.title ?? '',
      imageTitle: share.title || album?.title || null,
      thumbUrl: coverRecord?.previewUrl ?? coverRecord?.thumbUrl ?? null,
      imageCount: shared?.ids.length ?? 0,
    };
  }
  const record = getProcessedImageRecord(share.processedImageId);
  const object = objectStmts.getObject.get(share.objectId);
  const token = shareToken(share.id);
  const now = Date.now();
  const status = share.revokedAt ? 'revoked' : share.expiresAt && Date.parse(share.expiresAt) <= now ? 'expired' : record ? 'active' : 'missing';
  return {
    ...share,
    path: token ? `/s/${token}` : null,
    status,
    objectName: object?.objectName || object?.catalogId || share.objectId,
    imageTitle: share.title || record?.title || record?.originalName || null,
    thumbUrl: record?.previewUrl ?? record?.thumbUrl ?? null,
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
  if (parsed.data.albumId) {
    const album = getAlbum(parsed.data.albumId);
    if (!album) { res.apiError(404, 'NOT_FOUND', 'No such album'); return; }
    const { share } = createShare({ ...parsed.data, albumId: album.id });
    res.status(201);
    res.apiSuccess(view(share));
    return;
  }
  const record = getProcessedImageRecord(parsed.data.processedImageId ?? '');
  if (!record) {
    res.apiError(404, 'NOT_FOUND', 'No such processed image');
    return;
  }
  if (!isShareableMime(record.mimeType)) {
    res.apiError(415, 'UNSUPPORTED_FORMAT', 'Only JPEG, PNG, TIFF, WebP and AVIF images can be shared for now');
    return;
  }
  const { share } = createShare({ ...parsed.data, objectId: record.objectId });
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

/** The share as a static page: a zip with `index.html` and `image.jpg`, which opens from disk with no server. */
router.get('/:id/export', requireAdmin, async (req: Request, res: Response) => {
  const share = getShare(String(req.params.id));
  if (!share) { res.apiError(404, 'NOT_FOUND', 'No such share'); return; }
  const lang = isShareLang(req.query.lang) ? req.query.lang : 'en';
  if (share.kind === 'album') { await exportAlbum(share, lang, res); return; }
  const shown = await renderShareImage(share.processedImageId, share.imageSize === 'full' ? 'full' : 'screen');
  const data = shown ? buildShareData(share, shown) : null;
  if (!shown || !data) { res.apiError(404, 'NOT_FOUND', 'The shared image is gone'); return; }
  const html = renderSharePage(data, {
    imageUrl: 'image.jpg',
    downloadUrl: share.imageSize === 'full' ? 'image.jpg' : null,
    cardUrl: null,
    pageUrl: null,
    fontBase: 'fonts/',
    languages: false,
  }, lang);
  const slug = data.object.name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'share';
  res.attachment(`${slug}-share.zip`);
  const zip = archiver('zip', { zlib: { level: 1 } });
  zip.on('error', () => { res.destroy(); });
  zip.pipe(res);
  zip.append(html, { name: 'index.html' });
  zip.append(fs.createReadStream(shown.file), { name: 'image.jpg' });
  for (const font of SHARE_FONTS) {
    const file = shareFontPath(font);
    if (file) zip.append(fs.createReadStream(file), { name: `fonts/${font}.woff2` });
  }
  await zip.finalize();
});


const slugOf = (text: string) => text.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'share';

/**
 * A shared gallery as static pages: `index.html` (the grid), `1.html`, `2.html`… (each image's page, linked to its
 * neighbours and back), `images/` and `thumbs/`, and the fonts. It opens from disk with no server.
 */
async function exportAlbum(share: Share, lang: ShareLang, res: Response): Promise<void> {
  const shared = sharedAlbum(share);
  if (!shared || shared.ids.length === 0) { res.apiError(404, 'NOT_FOUND', 'The shared album is gone or empty'); return; }
  const pages: { name: string; html: string; image: string; thumb: string }[] = [];
  const count = shared.ids.length;
  const title = share.title.trim() || shared.album.title;
  for (let n = 1; n <= count; n++) {
    const one = albumItemShare(share, shared, n);
    const shown = one ? await renderShareImage(one.processedImageId, share.imageSize === 'full' ? 'full' : 'screen') : null;
    const thumb = one ? await renderShareImage(one.processedImageId, 'thumb') : null;
    const data = one && shown ? buildShareData(one, shown) : null;
    if (!one || !shown || !thumb || !data) continue;
    pages.push({
      name: `${n}.html`,
      image: shown.file,
      thumb: thumb.file,
      html: renderSharePage(data, {
        imageUrl: `images/${n}.jpg`,
        downloadUrl: share.imageSize === 'full' ? `images/${n}.jpg` : null,
        cardUrl: null,
        pageUrl: null,
        fontBase: 'fonts/',
        languages: false,
        gallery: { title, url: 'index.html', prevUrl: n > 1 ? `${n - 1}.html` : null, nextUrl: n < count ? `${n + 1}.html` : null, position: n, count },
      }, lang),
    });
  }
  const index = renderAlbumPage(buildAlbumData(share, shared, { page: n => `${n}.html`, thumb: n => `thumbs/${n}.jpg` }, lang),
    { cardUrl: null, pageUrl: null, fontBase: 'fonts/', languages: false }, lang);
  res.attachment(`${slugOf(title)}-gallery.zip`);
  const zip = archiver('zip', { zlib: { level: 1 } });
  zip.on('error', () => { res.destroy(); });
  zip.pipe(res);
  zip.append(index, { name: 'index.html' });
  for (const p of pages) {
    const n = p.name.replace('.html', '');
    zip.append(p.html, { name: p.name });
    zip.append(fs.createReadStream(p.image), { name: `images/${n}.jpg` });
    zip.append(fs.createReadStream(p.thumb), { name: `thumbs/${n}.jpg` });
  }
  for (const font of SHARE_FONTS) {
    const file = shareFontPath(font);
    if (file) zip.append(fs.createReadStream(file), { name: `fonts/${font}.woff2` });
  }
  await zip.finalize();
}
