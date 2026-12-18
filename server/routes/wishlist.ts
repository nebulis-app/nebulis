import { Router, Request, Response } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import * as Wishlist from '../lib/wishlist.js';
import { WishlistPatchBodySchema, WishlistPostBodySchema } from '../lib/wishlistSchemas.js';
import { clearSkyDomeCache } from '../lib/skyDome.js';
import { getById as getDsoById } from '../lib/dsoCatalog.js';

const router = Router();

// The sky map marks wishlist objects, so any change to the list drops its cached dome.
router.use((req: Request, res: Response, next) => {
  if (req.method !== 'GET') res.on('finish', () => { if (res.statusCode < 400) clearSkyDomeCache(); });
  next();
});

// GET /api/v1/wishlist
router.get('/', (_req: Request, res: Response) => {
  // The short axis is read off the catalog, so items saved before it existed carry it too.
  res.apiSuccess(Wishlist.getAll().map(item => ({ ...item, minorAxisArcmin: getDsoById(item.objectId)?.minorAxisArcmin ?? null })));
});

// POST /api/v1/wishlist
router.post('/', requireAdmin, (req: Request, res: Response) => {
  const parsed = WishlistPostBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const { objectId, name, type, constellation, magnitude, majorAxisArcmin, priority, notes } = parsed.data;

  const item = Wishlist.add({
    objectId,
    name,
    type: type ?? '',
    constellation: constellation ?? null,
    magnitude: magnitude ?? null,
    majorAxisArcmin: majorAxisArcmin ?? null,
    priority,
    notes,
  });

  res.apiSuccess(item);
});

// PATCH /api/v1/wishlist/:id
router.patch('/:id', requireAdmin, (req: Request, res: Response) => {
  const parsed = WishlistPatchBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const { priority, notes } = parsed.data;
  const updated = Wishlist.update(String(req.params.id), { priority, notes });
  if (!updated) {
    res.apiError(404, 'NOT_FOUND', 'Wishlist item not found');
    return;
  }
  res.apiSuccess(updated);
});

// DELETE /api/v1/wishlist/:id
router.delete('/:id', requireAdmin, (req: Request, res: Response) => {
  const deleted = Wishlist.remove(String(req.params.id));
  if (!deleted) {
    res.apiError(404, 'NOT_FOUND', 'Wishlist item not found');
    return;
  }
  res.apiSuccess({ deleted: true });
});

// DELETE /api/v1/wishlist/object/:objectId  (remove by catalog ID)
router.delete('/object/:objectId', requireAdmin, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const deleted = Wishlist.removeByObjectId(objectId);
  res.apiSuccess({ deleted });
});

// The iOS and Android clients delete by catalog ID via /wishlist/by-object/:id.
// Keep that spelling working alongside /object/:id; the two are the same
// operation and the clients cannot be updated in lockstep with the server.
router.delete('/by-object/:objectId', requireAdmin, (req: Request, res: Response) => {
  const objectId = String(req.params.objectId);
  const deleted = Wishlist.removeByObjectId(objectId);
  res.apiSuccess({ deleted });
});

export { router as wishlistRouter };
