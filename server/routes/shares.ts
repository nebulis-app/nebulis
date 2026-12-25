import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { requireAdmin } from '../middleware/auth.js';
import { ShareCreateSchema, ShareSettingsSchema, ShareUpdateSchema } from '../lib/share/schemas.js';
import { ShareError, getAlbum, getShareSettings, listShareLinks, setShareSettings, type Album, type ShareLink } from '../lib/share/store.js';
import { decrypt } from '../lib/crypto/secretBox.js';
import { readShare } from '../lib/share/files.js';
import { hostName, isLocalName, isRequestAt, normalizePublicUrl, shareBaseUrl, sharingAvailable, sharingOn } from '../lib/share/settings.js';
import { checkPublicAddress } from '../lib/share/check.js';
import { publishSharedAlbum, revokeSharedAlbum, shareHasChanges, updateSharedAlbum } from '../lib/share/publish.js';

const router = Router();

function fail(res: Response, err: unknown): void {
  if (err instanceof ShareError) {
    const notFound = err.code === 'NOT_FOUND';
    res.apiError(notFound ? 404 : 422, notFound ? 'NOT_FOUND' : 'VALIDATION_ERROR', err.message);
    return;
  }
  throw err;
}

function invalid(res: Response, error: z.ZodError): void {
  res.apiError(422, 'VALIDATION_ERROR', error.issues[0]?.message ?? 'Invalid request body');
}

/** The address is built on each read, so a new domain applies to old links too. */
async function publicShare(link: ShareLink, req: Request, album: Album | null = getAlbum(link.albumId)) {
  const token = decrypt(link.token);
  return {
    id: link.id,
    albumId: link.albumId,
    url: `${shareBaseUrl(req.protocol, req.get('host') ?? 'localhost')}/s/${token}`,
    // The row outlives its files (a restore, a moved data folder), and then the address is a 404.
    pageMissing: link.expiresAt > Date.now() && (await readShare(token)) === null,
    changed: shareHasChanges(link, album),
    createdBy: link.createdBy,
    createdAt: link.createdAt,
    publishedAt: link.publishedAt,
    expiresAt: link.expiresAt,
    deletedAt: link.deletedAt,
    views: link.views,
    countViews: link.countViews,
    fullSize: link.fullSize,
    lang: link.lang,
  };
}

function settingsView() {
  return { available: sharingAvailable(), ...getShareSettings() };
}

function refuseUnlessOn(res: Response): boolean {
  if (!sharingAvailable()) res.apiError(404, 'SHARING_DISABLED', 'Sharing is switched off on this server');
  else if (!sharingOn()) res.apiError(422, 'SHARING_OFF', 'Turn on sharing in Settings first');
  else return false;
  return true;
}

// GET /api/v1/shares/settings
router.get('/settings', requireAdmin, (_req: Request, res: Response) => {
  res.apiSuccess(settingsView());
});

// PUT /api/v1/shares/settings
router.put('/settings', requireAdmin, (req: Request, res: Response) => {
  if (!sharingAvailable()) {
    res.apiError(404, 'SHARING_DISABLED', 'Sharing is switched off on this server');
    return;
  }
  const parsed = ShareSettingsSchema.safeParse(req.body ?? {});
  if (!parsed.success) return invalid(res, parsed.error);
  const publicUrl = parsed.data.publicUrl === undefined ? undefined : normalizePublicUrl(parsed.data.publicUrl);
  if (publicUrl === null) {
    res.apiError(422, 'VALIDATION_ERROR', 'That is not a web address');
    return;
  }
  const current = getShareSettings();
  const address = publicUrl ?? current.publicUrl;
  let { shareOnly } = parsed.data;
  // A new address is limited unless it is one the app itself is used at.
  if (shareOnly === undefined && address !== current.publicUrl && address) {
    shareOnly = !isRequestAt(req.headers, address) && !isLocalName(hostName(new URL(address).host));
  }
  // Never let a save lock the person making it out of the app.
  if ((shareOnly ?? current.shareOnly) && isRequestAt(req.headers, address)) {
    res.apiError(422, 'VALIDATION_ERROR', 'You are using this address for the app now, so it cannot be limited to share pages');
    return;
  }
  setShareSettings({
    ...(parsed.data.enabled === undefined ? {} : { enabled: parsed.data.enabled }),
    ...(publicUrl === undefined ? {} : { publicUrl }),
    ...(shareOnly === undefined ? {} : { shareOnly }),
  });
  res.apiSuccess(settingsView());
});

// POST /api/v1/shares/settings/test
router.post('/settings/test', requireAdmin, async (_req: Request, res: Response) => {
  const { publicUrl } = getShareSettings();
  if (!publicUrl) {
    res.apiError(422, 'VALIDATION_ERROR', 'Enter a public address first');
    return;
  }
  res.apiSuccess(await checkPublicAddress(publicUrl));
});

// GET /api/v1/shares
router.get('/', async (req: Request, res: Response) => {
  // Anyone holding an address can open the album, so only those who may hand it out are told. An empty list, not a refusal:
  // the apps read this with the albums, which a viewer does see.
  const links = req.userRole === 'admin' ? listShareLinks() : [];
  // Read once per album: a smart album is worked out when it is read.
  const albums = new Map([...new Set(links.map(link => link.albumId))].map(id => [id, getAlbum(id)]));
  res.apiSuccess(await Promise.all(links.map(link => publicShare(link, req, albums.get(link.albumId) ?? null))));
});

// POST /api/v1/shares
router.post('/', requireAdmin, async (req: Request, res: Response) => {
  if (refuseUnlessOn(res)) return;
  const parsed = ShareCreateSchema.safeParse(req.body ?? {});
  if (!parsed.success) return invalid(res, parsed.error);
  try { res.apiSuccess(await publicShare(await publishSharedAlbum(parsed.data), req)); } catch (err) { fail(res, err); }
});

// POST /api/v1/shares/:id/update
router.post('/:id/update', requireAdmin, async (req: Request, res: Response) => {
  const parsed = ShareUpdateSchema.safeParse(req.body ?? {});
  if (!parsed.success) return invalid(res, parsed.error);
  try {
    const link = await updateSharedAlbum(String(req.params.id), parsed.data.lifetimeDays);
    if (!link) {
      res.apiError(404, 'NOT_FOUND', 'Share not found');
      return;
    }
    res.apiSuccess(await publicShare(link, req));
  } catch (err) { fail(res, err); }
});

// DELETE /api/v1/shares/:id
router.delete('/:id', requireAdmin, async (req: Request, res: Response) => {
  try {
    if (!(await revokeSharedAlbum(String(req.params.id)))) {
      res.apiError(404, 'NOT_FOUND', 'Share not found');
      return;
    }
    res.apiSuccess({ deleted: true });
  } catch (err) { fail(res, err); }
});

export { router as sharesRouter };
