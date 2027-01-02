/** Projects: a named set of nights of one object. The work is in lib/projects.ts. */
import { Router, type Request, type Response } from 'express';
import type { z } from 'zod';
import { isLibraryMigrating } from '../lib/libraryMaintenance.js';
import { isLibraryAvailable } from '../lib/libraryPath.js';
import { createProject, deleteProject, getProject, listLooseObjects, listProjects, ProjectError, setProjectNights, updateProject } from '../lib/projects.js';
import { ProjectNightsBodySchema, ProjectPatchBodySchema, ProjectPostBodySchema } from '../lib/projectSchemas.js';
import { requireAdmin } from '../middleware/auth.js';
import { syncBoardWithFinished } from '../lib/board.js';

const router = Router();

/** Answers `work`'s result, or the reason it could not be done. A project's figures come from the library's files. */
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

function parsed<T extends z.ZodType>(schema: T, req: Request, res: Response): z.infer<T> | undefined {
  const body = schema.safeParse(req.body ?? {});
  if (body.success) return body.data;
  res.apiError(422, 'VALIDATION_ERROR', body.error.issues[0]?.message ?? 'Invalid request body');
  return undefined;
}

// GET /api/v1/projects[?objectId=]
router.get('/', async (req: Request, res: Response) => {
  const { objectId } = req.query;
  await answer(res, async () => ({ projects: await listProjects(typeof objectId === 'string' && objectId ? objectId : undefined) }));
});

// GET /api/v1/projects/unassigned. Registered before /:id so the word is not read as an id.
router.get('/unassigned', async (req: Request, res: Response) => {
  const limit = Math.min(500, Math.max(1, Number.parseInt(String(req.query.limit ?? ''), 10) || 20));
  await answer(res, () => listLooseObjects(limit));
});

router.get('/:id', async (req: Request, res: Response) => {
  await answer(res, () => getProject(String(req.params.id)));
});

router.post('/', requireAdmin, async (req: Request, res: Response) => {
  const body = parsed(ProjectPostBodySchema, req, res);
  if (body) await answer(res, () => createProject(body));
});

router.patch('/:id', requireAdmin, async (req: Request, res: Response) => {
  const body = parsed(ProjectPatchBodySchema, req, res);
  if (body) await answer(res, async () => {
    const id = String(req.params.id);
    const project = await updateProject(id, body);
    if (body.finished === undefined) return project;
    // The board shows the project's state: finishing or reopening here moves its card too.
    await syncBoardWithFinished(id, body.finished);
    return getProject(id);
  });
});

router.put('/:id/nights', requireAdmin, async (req: Request, res: Response) => {
  const body = parsed(ProjectNightsBodySchema, req, res);
  if (body) await answer(res, () => setProjectNights(String(req.params.id), body.dates, body.included));
});

router.delete('/:id', requireAdmin, (req: Request, res: Response) => {
  if (!deleteProject(String(req.params.id))) { res.apiError(404, 'NOT_FOUND', 'Project not found'); return; }
  res.apiSuccess({ deleted: true });
});

export { router as projectsRouter };
