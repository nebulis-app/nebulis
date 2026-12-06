/**
 * Albums (admin only), mounted at `/albums` on the API: hand-picked galleries of processed images, shared through
 * `/shares` with `albumId`. On the blog an album is a series, with posts too. See server/lib/share/albums.ts.
 */
import { Router, type Request, type Response } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { AlbumError, addToAlbum, createAlbum, deleteAlbum, getAlbum, listAlbums, updateAlbum, type Album } from '../lib/share/albums.js';
import { AlbumAddSchema, AlbumBodySchema, AlbumPatchSchema } from '../lib/share/shareSchemas.js';
import { getProcessedImageRecord } from '../lib/library/processed.js';
import { stmts as objectStmts } from '../lib/library/objects.js';
import { getPost } from '../lib/blog/posts.js';

export const albumsRouter = Router();
const router = albumsRouter;

/** An album with what the editor shows of each image; images that are gone are listed as missing. */
function view(album: Album) {
  return {
    ...album,
    images: album.imageIds.map(id => {
      const record = getProcessedImageRecord(id);
      const object = record ? objectStmts.getObject.get(record.objectId) : null;
      return {
        id,
        missing: !record,
        title: record?.title || record?.originalName || null,
        objectId: record?.objectId ?? null,
        objectName: object?.objectName || object?.catalogId || record?.objectId || null,
        thumbUrl: record?.previewUrl ?? record?.thumbUrl ?? null,
      };
    }),
    posts: album.postIds.flatMap(id => {
      const post = getPost(id);
      return post ? [{ id, title: post.title, kind: post.kind, status: post.status }] : [];
    }),
  };
}

function fail(res: Response, err: unknown): void {
  if (err instanceof AlbumError) { res.apiError(err.code === 'NOT_FOUND' ? 404 : 422, err.code === 'NOT_FOUND' ? 'NOT_FOUND' : 'VALIDATION_ERROR', err.message); return; }
  throw err;
}

router.get('/', requireAdmin, (_req: Request, res: Response) => {
  res.apiSuccess(listAlbums().map(view));
});

router.post('/', requireAdmin, (req: Request, res: Response) => {
  const parsed = AlbumBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) { res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid album'); return; }
  try { res.status(201); res.apiSuccess(view(createAlbum(parsed.data))); } catch (err) { fail(res, err); }
});

router.get('/:id', requireAdmin, (req: Request, res: Response) => {
  const album = getAlbum(String(req.params.id));
  if (!album) { res.apiError(404, 'NOT_FOUND', 'No such album'); return; }
  res.apiSuccess(view(album));
});

router.put('/:id', requireAdmin, (req: Request, res: Response) => {
  const parsed = AlbumPatchSchema.safeParse(req.body ?? {});
  if (!parsed.success) { res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid album'); return; }
  try { res.apiSuccess(view(updateAlbum(String(req.params.id), parsed.data))); } catch (err) { fail(res, err); }
});

/** Add one image at the end (the image viewer's "Add to album…"). */
router.post('/:id/images', requireAdmin, (req: Request, res: Response) => {
  const parsed = AlbumAddSchema.safeParse(req.body ?? {});
  if (!parsed.success) { res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid image'); return; }
  try { res.apiSuccess(view(addToAlbum(String(req.params.id), parsed.data.processedImageId))); } catch (err) { fail(res, err); }
});

/** Deleting an album also deletes its links. */
router.delete('/:id', requireAdmin, (req: Request, res: Response) => {
  if (!deleteAlbum(String(req.params.id))) { res.apiError(404, 'NOT_FOUND', 'No such album'); return; }
  res.apiSuccess({ deleted: true });
});
