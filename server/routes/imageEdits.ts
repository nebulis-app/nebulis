/** Processing a linear FITS picture in the web app. The work is in lib/imageEdit. */
import { Router, type Request, type Response } from 'express';
import type { z } from 'zod';
import { EditError, exportPicture, getEdit, previewJpeg, saveRecipe, stageThumbs } from '../lib/imageEdit/service.js';
import { listTools, forgetTools, saveToolPath, ToolPathError } from '../lib/imageEdit/tools.js';
import { ExportBodySchema, PreviewBodySchema, RecipeBodySchema, ToolIdSchema, ToolPathBodySchema } from '../lib/imageEdit/schemas.js';
import { isLibraryMigrating } from '../lib/libraryMaintenance.js';
import { isLibraryAvailable } from '../lib/libraryPath.js';
import { requireAdmin } from '../middleware/auth.js';
import { strictRateLimiter } from '../middleware/rateLimit.js';

const router = Router();

const STATUS = { NOT_FOUND: 404, NOT_EDITABLE: 422, LIBRARY_BUSY: 503, TOOL_FAILED: 502 } as const;

async function answer(res: Response, work: () => unknown, send: (result: unknown) => void = r => { res.apiSuccess(r); }): Promise<void> {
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
  const preview = async (): Promise<Buffer | null> => {
    try {
      return await previewJpeg(String(req.params.imageId), body.recipe, body.size, body.region, gone.signal);
    } catch (err) {
      if (gone.signal.aborted) return null;
      throw err;
    }
  };
  await answer(res, preview, jpeg => {
    if (gone.signal.aborted) return;
    // Null: GraXpert is still at work. The page asks again until the picture is there.
    if (jpeg) res.type('image/jpeg').set('Cache-Control', 'no-store').send(jpeg);
    else res.status(202).apiSuccess({ working: true });
  });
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
