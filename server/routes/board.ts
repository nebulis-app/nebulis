/** The board: projects by column of the processing flow. The work is in lib/board.ts. */
import { Router, type Request, type Response } from 'express';
import { isLibraryMigrating } from '../lib/libraryMaintenance.js';
import { isLibraryAvailable } from '../lib/libraryPath.js';
import { getBoard, moveProject, type BoardStage } from '../lib/board.js';
import { BoardMoveBodySchema } from '../lib/boardSchemas.js';
import { ProjectError } from '../lib/projects.js';
import { requireAdmin } from '../middleware/auth.js';

const router = Router();

/** As the projects routes: a project's figures come from the library's files. */
async function answer(res: Response, work: () => unknown): Promise<void> {
  if (isLibraryMigrating()) { res.apiError(503, 'LIBRARY_MIGRATING', 'The library is being moved to a new location. Try again once the move finishes.'); return; }
  if (!await isLibraryAvailable()) { res.apiError(503, 'LIBRARY_UNAVAILABLE', 'Your library drive is not connected. Reconnect it and try again.'); return; }
  try {
    res.apiSuccess(await work());
  } catch (err) {
    if (!(err instanceof ProjectError)) throw err;
    res.apiError(err.code === 'NOT_FOUND' ? 404 : 422, err.code, err.message);
  }
}

// GET /api/v1/board
router.get('/', async (_req: Request, res: Response) => {
  await answer(res, () => getBoard());
});

// PUT /api/v1/board/projects/:id  { stage }
router.put('/projects/:id', requireAdmin, async (req: Request, res: Response) => {
  const body = BoardMoveBodySchema.safeParse(req.body ?? {});
  if (!body.success) { res.apiError(422, 'VALIDATION_ERROR', body.error.issues[0]?.message ?? 'Invalid request body'); return; }
  await answer(res, () => moveProject(String(req.params.id), body.data.stage as Exclude<BoardStage, 'new'> | null));
});

export { router as boardRouter };
