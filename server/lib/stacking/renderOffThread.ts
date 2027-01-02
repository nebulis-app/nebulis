/**
 * Draws the small picture of a large stack in a stacking worker. A worker is started for it and ended afterward: a stack is drawn
 * once or twice in its life, and how many are drawn at once is the caller's choice.
 */
import path from 'path';
import { fileURLToPath } from 'url';
import type { ReducedRender } from '../fitsReducedRender.js';
import { DATA_DIR } from '../paths.js';
import { resolveWorkerFile } from '../workerFile.js';
import { WorkerPool } from './workerPool.js';

/** Null when no worker can do it, so the caller draws it itself. Throws for a file that holds no picture. */
export async function renderOffThread(file: string, size: number, targetBg?: number): Promise<ReducedRender | null> {
  const drawn = await drawInWorker(file, size, targetBg);
  if (!drawn) return null;
  if ('problem' in drawn) throw new Error(drawn.problem);
  return { ...drawn, rgb: Buffer.from(drawn.rgb) };
}

/** The stacking worker, wherever this build keeps it. */
export const stackWorkerFile = (): string | null =>
  resolveWorkerFile(path.dirname(fileURLToPath(import.meta.url)), DATA_DIR, 'stackWorker', 'stack-worker');

async function drawInWorker(file: string, size: number, targetBg?: number) {
  let pool: WorkerPool | null = null;
  try {
    const workerFile = stackWorkerFile();
    if (!workerFile) return null;
    pool = new WorkerPool(1, workerFile);
    return await pool.run('picture', { path: file, size, targetBg });
  } catch {
    return null;
  } finally {
    await pool?.close();
  }
}
