/**
 * Processes every FITS picture of an object the same way and files each as a new processed picture. One job at a time;
 * it runs in the background and the page asks how far it got.
 */
import { randomUUID } from 'crypto';
import { getAllProcessedImagesForObject } from '../library/processed.js';
import { log } from '../logger.js';
import { EditError, exportPicture, getEdit } from './service.js';
import { getSnapshot } from './snapshots.js';
import type { Recipe } from './schemas.js';

export interface BatchItem { imageId: string; name: string; state: 'waiting' | 'working' | 'done' | 'failed'; error?: string; savedId?: string }
export interface BatchJob { id: string; objectId: string; format: 'jpeg' | 'png' | 'tiff'; items: BatchItem[]; finished: boolean }

export interface BatchRequest { objectId: string; imageIds?: string[]; use: 'auto' | 'vivid' | { snapshotId: string }; format: 'jpeg' | 'png' | 'tiff' }

const jobs = new Map<string, BatchJob>();
let running: BatchJob | null = null;
const KEEP_JOBS = 5;

export const getBatch = (id: string): BatchJob | null => jobs.get(id) ?? null;

/** The recipe for one picture: Auto's own in either look, or a snapshot's settings with this picture's own crop (edges differ per stack). */
export async function batchRecipe(imageId: string, use: BatchRequest['use']): Promise<Recipe> {
  const edit = await getEdit(imageId);
  if (use === 'auto') return edit.autoRecipe;
  if (use === 'vivid') return edit.vividRecipe;
  const snapshot = getSnapshot(use.snapshotId);
  if (!snapshot) throw new EditError('NOT_FOUND', 'Snapshot not found');
  const { recipe } = snapshot;
  // A picture that is already stretched gets none of the linear steps, as Auto would give it, and a gray one no color fix.
  if (!edit.linear) return { ...recipe, crop: edit.autoRecipe.crop, background: null, color: null, stars: null, sharpen: null, denoise: null, stretch: null };
  return { ...recipe, crop: edit.autoRecipe.crop, color: edit.color ? recipe.color : null, stretch: recipe.stretch && { ...recipe.stretch, linked: recipe.stretch.linked && edit.color } };
}

export function startBatch(request: BatchRequest): BatchJob {
  if (running && !running.finished) throw new EditError('LIBRARY_BUSY', 'A batch is already running. Wait for it to finish.');
  if (typeof request.use !== 'string' && !getSnapshot(request.use.snapshotId)) throw new EditError('NOT_FOUND', 'Snapshot not found');
  const wanted = request.imageIds && new Set(request.imageIds);
  const pictures = getAllProcessedImagesForObject(request.objectId)
    .filter(r => /\.fits?$/i.test(r.filename) && (!wanted || wanted.has(r.id)));
  if (pictures.length === 0) throw new EditError('NOT_FOUND', 'No FITS pictures to process');
  const job: BatchJob = {
    id: randomUUID(), objectId: request.objectId, format: request.format, finished: false,
    items: pictures.map(r => ({ imageId: r.id, name: r.title || r.originalName, state: 'waiting' as const })),
  };
  jobs.set(job.id, job);
  for (const id of [...jobs.keys()].slice(0, Math.max(0, jobs.size - KEEP_JOBS))) jobs.delete(id);
  running = job;
  void (async () => {
    for (const item of job.items) {
      item.state = 'working';
      try {
        const saved = await exportPicture(item.imageId, await batchRecipe(item.imageId, request.use), request.format, false);
        item.state = 'done';
        item.savedId = saved.id;
      } catch (err) {
        item.state = 'failed';
        item.error = err instanceof Error ? err.message : 'Failed';
        log.warn({ imageId: item.imageId, err: item.error }, '[image edit] batch picture failed');
      }
    }
    job.finished = true;
  })();
  return job;
}
