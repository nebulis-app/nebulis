import { Router, Request, Response } from 'express';
import archiver from 'archiver';
import path from 'path';
import { z } from 'zod';
import { requireAdmin } from '../middleware/auth.js';
import { ALBUM_MAX_IMAGES, ALBUM_TITLE_MAX, AlbumCreateSchema, AlbumFromObjectSchema, AlbumPatchSchema, AlbumSmartPreviewSchema } from '../lib/share/schemas.js';
import { revokeSharedAlbum } from '../lib/share/publish.js';
import { resolveSmartAlbum } from '../lib/share/smartAlbums.js';
import { findSharePicture, objectSharePictures, sharePictureFile, type SharePicture } from '../lib/share/pictures.js';
import { getCatalogEntry } from '../lib/catalogLookup.js';
import {
  ShareError,
  createAlbum,
  deleteAlbum,
  getAlbum,
  listAlbums,
  listShareLinksForAlbum,
  updateAlbum,
} from '../lib/share/store.js';

const router = Router();

function albumPictures(imageIds: string[]): SharePicture[] {
  return imageIds.map(findSharePicture).filter((picture): picture is SharePicture => !!picture);
}

/** A name for the download and its files that every filesystem accepts. */
function safeName(value: string): string {
  return value.replace(/[\p{Cc}<>:"/\\|?*]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Album';
}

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

// GET /api/v1/albums
router.get('/', (_req: Request, res: Response) => {
  // The page shows each album by its cover picture; the store keeps ids only.
  res.apiSuccess(listAlbums().map(album => {
    const cover = album.coverImageId ? findSharePicture(album.coverImageId) : null;
    return { ...album, coverUrl: cover?.previewUrl ?? cover?.thumbUrl ?? cover?.url ?? null };
  }));
});

// POST /api/v1/albums
router.post('/', requireAdmin, (req: Request, res: Response) => {
  const parsed = AlbumCreateSchema.safeParse(req.body ?? {});
  if (!parsed.success) return invalid(res, parsed.error);
  try { res.apiSuccess(createAlbum(parsed.data)); } catch (err) { fail(res, err); }
});

// POST /api/v1/albums/smart-preview
// How many pictures a set of rules holds, for the form that makes a smart album.
router.post('/smart-preview', requireAdmin, (req: Request, res: Response) => {
  const parsed = AlbumSmartPreviewSchema.safeParse(req.body ?? {});
  if (!parsed.success) return invalid(res, parsed.error);
  res.apiSuccess({ count: resolveSmartAlbum(parsed.data.rules).length });
});

// POST /api/v1/albums/from-object
// A new album of everything worth showing of one object, for the owner to trim.
router.post('/from-object', requireAdmin, (req: Request, res: Response) => {
  const parsed = AlbumFromObjectSchema.safeParse(req.body ?? {});
  if (!parsed.success) return invalid(res, parsed.error);
  const { objectId } = parsed.data;
  const pictures = objectSharePictures(objectId);
  if (pictures.length === 0) {
    res.apiError(422, 'VALIDATION_ERROR', 'This object has no pictures to share');
    return;
  }
  try {
    const album = createAlbum({
      title: (getCatalogEntry(objectId)?.name || objectId).slice(0, ALBUM_TITLE_MAX),
      imageIds: pictures.slice(0, ALBUM_MAX_IMAGES).map(picture => picture.id),
    });
    res.apiSuccess({ album, leftOut: Math.max(0, pictures.length - ALBUM_MAX_IMAGES) });
  } catch (err) { fail(res, err); }
});

// GET /api/v1/albums/:id
router.get('/:id', (req: Request, res: Response) => {
  const album = getAlbum(String(req.params.id));
  if (!album) {
    res.apiError(404, 'NOT_FOUND', 'Album not found');
    return;
  }
  // The editor shows the pictures themselves, so the detail read carries them
  // in album order. The store keeps ids only.
  const images = albumPictures(album.imageIds)
    .map(picture => ({ ...picture, objectName: getCatalogEntry(picture.objectId)?.name || picture.objectId }));
  res.apiSuccess({ ...album, images });
});

// GET /api/v1/albums/:id/download
// The album's original files in one ZIP, numbered in album order.
router.get('/:id/download', (req: Request, res: Response) => {
  const album = getAlbum(String(req.params.id));
  if (!album) {
    res.apiError(404, 'NOT_FOUND', 'Album not found');
    return;
  }
  const files = albumPictures(album.imageIds).flatMap(picture => {
    const file = sharePictureFile(picture);
    return file ? [{ file, name: picture.filename }] : [];
  });
  if (files.length === 0) {
    res.apiError(404, 'NOT_FOUND', 'This album has no files to download');
    return;
  }
  const name = safeName(album.title);
  res.attachment(`${name}.zip`);
  // Pictures are already compressed, so they are stored as they are.
  const archive = archiver('zip', { store: true });
  archive.on('error', () => res.destroy());
  archive.pipe(res);
  files.forEach(({ file, name: original }, index) => {
    archive.file(file, { name: `${name}/${String(index + 1).padStart(2, '0')} ${path.basename(original)}` });
  });
  void archive.finalize();
});

// PATCH /api/v1/albums/:id
router.patch('/:id', requireAdmin, (req: Request, res: Response) => {
  const parsed = AlbumPatchSchema.safeParse(req.body ?? {});
  if (!parsed.success) return invalid(res, parsed.error);
  try { res.apiSuccess(updateAlbum(String(req.params.id), parsed.data)); } catch (err) { fail(res, err); }
});

// DELETE /api/v1/albums/:id
router.delete('/:id', requireAdmin, async (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!getAlbum(id)) {
    res.apiError(404, 'NOT_FOUND', 'Album not found');
    return;
  }
  // Take the public links down first.
  for (const link of listShareLinksForAlbum(id)) await revokeSharedAlbum(link.id);
  deleteAlbum(id);
  res.apiSuccess({ deleted: true });
});

export { router as albumsRouter };
