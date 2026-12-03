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
import { getProcessedImageRecord } from '../lib/library/processed.js';
import { stmts as objectStmts } from '../lib/library/objects.js';

export const sharesRouter = Router();
const router = sharesRouter;

/** What the owner sees of a share: the link is rebuilt from the sealed token. */
function view(share: Share) {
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
  const record = getProcessedImageRecord(parsed.data.processedImageId);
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
  }, isShareLang(req.query.lang) ? req.query.lang : 'en');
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

