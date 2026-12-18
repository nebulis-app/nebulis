import { Router, Request, Response } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { isLibraryBusy } from '../lib/libraryBusy.js';
import { loopStats } from '../lib/eventLoopMonitor.js';
import { memoryReport } from '../lib/runtimeHealth.js';

const router = Router();

// The public `/health` says only that the server is up. How slow it has been and how much memory it holds belong to the
// admin: they help find a stall, and they say nothing a visitor to a shared album should learn about the machine.
router.use(requireAdmin);

router.get('/', (_req: Request, res: Response) => {
  res.apiSuccess({
    uptime: process.uptime(),
    nodeVersion: process.version,
    eventLoop: loopStats.report(),
    memory: memoryReport(),
    libraryBusy: isLibraryBusy(),
    timestamp: new Date().toISOString(),
  });
});

export { router as healthDetailsRouter };
