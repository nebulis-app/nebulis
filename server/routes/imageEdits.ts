/** Processing a linear FITS picture in the web app. The work is in lib/imageEdit. */
import { Router, type Request, type Response } from 'express';
import type { z } from 'zod';
import { catalogColor, EditError, exportPicture, getEdit, previewJpeg, saveRecipe, stageThumbs, stopTools } from '../lib/imageEdit/service.js';
import { getBatch, startBatch } from '../lib/imageEdit/batch.js';
import { addSnapshot, deleteSnapshot, listSnapshots, MAX_SNAPSHOTS } from '../lib/imageEdit/snapshots.js';
import { editObjectId, idForLibraryFile } from '../lib/imageEdit/sources.js';
import { listTools, forgetTools, saveToolPath, ToolPathError } from '../lib/imageEdit/tools.js';
import { BatchBodySchema, ExportBodySchema, FromFileBodySchema, SnapshotBodySchema, PreviewBodySchema, RecipeBodySchema, ColorLookupBodySchema, ToolIdSchema, ToolPathBodySchema } from '../lib/imageEdit/schemas.js';
import { isLibraryMigrating } from '../lib/libraryMaintenance.js';
import { isLibraryAvailable } from '../lib/libraryPath.js';
import { setStarColorLookup } from '../lib/imageEdit/gaia.js';
import { requireAdmin } from '../middleware/auth.js';
import { strictRateLimiter } from '../middleware/rateLimit.js';

const router = Router();

const STATUS = { NOT_FOUND: 404, NOT_EDITABLE: 422, LIBRARY_BUSY: 503, TOOL_FAILED: 502 } as const;

async function answer<T>(res: Response, work: () => T | Promise<T>, send: (result: T) => void = r => { res.apiSuccess(r); }): Promise<void> {
  if (isLibraryMigrating()) { res.apiError(503, 'LIBRARY_MIGRATING', 'The library is being moved to a new location. Try again once the move finishes.'); return; }
  if (!await isLibraryAvailable()) { res.apiError(503, 'LIBRARY_UNAVAILABLE', 'Your library drive is not connected. Reconnect it and try again.'); return; }
  try {
    send(await work());
  } catch (err) {
    if (!(err instanceof EditError)) throw err;
    res.apiError(STATUS[err.code], err.code, err.message);
  }
}

function parsed<T extends z.ZodType>(schema: T, req: Request, res: Response): z.infer<T> | undefined {
  const body = schema.safeParse(req.body ?? {});
  if (body.success) return body.data;
  res.apiError(422, 'VALIDATION_ERROR', body.error.issues[0]?.message ?? 'Invalid request body');
  return undefined;
}

// The tool routes come before /:imageId so the word is not read as a picture's id.
router.get('/tools', requireAdmin, async (_req: Request, res: Response) => {
  res.apiSuccess(await listTools());
});

router.post('/tools/check', requireAdmin, async (_req: Request, res: Response) => {
  forgetTools();
  res.apiSuccess(await listTools());
});

router.put('/tools/color-lookup', strictRateLimiter, requireAdmin, async (req: Request, res: Response) => {
  const body = parsed(ColorLookupBodySchema, req, res);
  if (!body) return;
  setStarColorLookup(body.enabled);
  res.apiSuccess(await listTools());
});

router.put('/tools/:tool', strictRateLimiter, requireAdmin, async (req: Request, res: Response) => {
  const tool = ToolIdSchema.safeParse(req.params.tool);
  if (!tool.success) { res.apiError(404, 'NOT_FOUND', 'No such tool'); return; }
  const body = parsed(ToolPathBodySchema, req, res);
  if (!body) return;
  try {
    saveToolPath(tool.data, body.path);
  } catch (err) {
    if (!(err instanceof ToolPathError)) throw err;
    res.apiError(422, 'VALIDATION_ERROR', err.message);
    return;
  }
  res.apiSuccess(await listTools());
});

router.post('/batch', strictRateLimiter, requireAdmin, async (req: Request, res: Response) => {
  const body = parsed(BatchBodySchema, req, res);
  if (body) await answer(res, () => startBatch(body));
});

router.get('/batch/:jobId', requireAdmin, (req: Request, res: Response) => {
  const job = getBatch(String(req.params.jobId));
  if (job) res.apiSuccess(job);
  else res.apiError(404, 'NOT_FOUND', 'Batch not found');
});

// A FITS picture that is still among its night's files, such as a telescope's own stack.
router.post('/from-file', requireAdmin, async (req: Request, res: Response) => {
  const body = parsed(FromFileBodySchema, req, res);
  if (body) await answer(res, () => ({ imageId: idForLibraryFile(body.path) }));
});

router.get('/:imageId/snapshots', requireAdmin, async (req: Request, res: Response) => {
  await answer(res, () => listSnapshots(String(req.params.imageId)));
});

router.post('/:imageId/snapshots', requireAdmin, async (req: Request, res: Response) => {
  const body = parsed(SnapshotBodySchema, req, res);
  if (!body) return;
  const imageId = String(req.params.imageId);
  const objectId = editObjectId(imageId);
  if (!objectId) { res.apiError(404, 'NOT_FOUND', 'Picture not found'); return; }
  await answer(res, () => {
    const made = addSnapshot(imageId, objectId, body.name, body.recipe);
    if (!made) throw new EditError('NOT_EDITABLE', `A picture keeps at most ${MAX_SNAPSHOTS} snapshots. Delete one first.`);
    return made;
  });
});

router.delete('/:imageId/snapshots/:id', requireAdmin, async (req: Request, res: Response) => {
  if (deleteSnapshot(String(req.params.imageId), String(req.params.id))) res.apiSuccess({ deleted: true });
  else res.apiError(404, 'NOT_FOUND', 'Snapshot not found');
});

router.get('/:imageId', requireAdmin, async (req: Request, res: Response) => {
  await answer(res, () => getEdit(String(req.params.imageId)));
});

router.put('/:imageId', requireAdmin, async (req: Request, res: Response) => {
  const body = parsed(RecipeBodySchema, req, res);
  if (body) await answer(res, () => { saveRecipe(String(req.params.imageId), body.recipe); return { saved: true }; });
});

router.post('/:imageId/preview', requireAdmin, async (req: Request, res: Response) => {
  const body = parsed(PreviewBodySchema, req, res);
  if (!body) return;
  // The editor asks for a new preview on every change and drops the last request; its render is taken off the queue.
  const gone = new AbortController();
  res.on('close', () => { if (!res.writableFinished) gone.abort(); });
  const preview = async (): Promise<Awaited<ReturnType<typeof previewJpeg>>> => {
    try {
      return await previewJpeg(String(req.params.imageId), body.recipe, body.size, body.region, gone.signal, body.startTools);
    } catch (err) {
      if (gone.signal.aborted) return null;
      throw err;
    }
  };
  await answer(res, preview, picture => {
    if (gone.signal.aborted) return;
    // A tool (GraXpert, StarNet) is still at work: the page says which, and asks again until the picture is there.
    if (picture && 'jpeg' in picture) {
      if (picture.notRun) res.set('X-Nebulis-Not-Run', picture.notRun);
      res.type('image/jpeg').set('Cache-Control', 'no-store').send(picture.jpeg);
    } else res.status(202).apiSuccess(picture ? { working: true, tool: picture.waiting } : { working: true });
  });
});

// The page was left: GraXpert and StarNet stop working on its picture.
router.post('/:imageId/stop-tools', requireAdmin, (req: Request, res: Response) => {
  stopTools(String(req.params.imageId));
  res.apiSuccess({ stopped: true });
});

// Looks the picture's stars up in the Gaia catalog and answers with color gains, or the reason it could not.
router.post('/:imageId/catalog-color', strictRateLimiter, requireAdmin, async (req: Request, res: Response) => {
  await answer(res, () => catalogColor(String(req.params.imageId)));
});

router.post('/:imageId/stages', requireAdmin, async (req: Request, res: Response) => {
  const body = parsed(RecipeBodySchema, req, res);
  if (body) await answer(res, () => stageThumbs(String(req.params.imageId), body.recipe));
});

router.post('/:imageId/export', strictRateLimiter, requireAdmin, async (req: Request, res: Response) => {
  const body = parsed(ExportBodySchema, req, res);
  if (body) await answer(res, () => exportPicture(String(req.params.imageId), body.recipe, body.format));
});

export { router as imageEditsRouter };
