/**
 * Edits of the library's linear FITS pictures (see routes/imageEdits.ts). One edit per source picture: the recipe is stored,
 * the source is only ever read, and an export is a new processed picture filed under the source's nights.
 */
import fs from 'fs';
import path from 'path';
import { createHash, randomUUID } from 'crypto';
import db from '../db.js';
import { invalidateAllImagesCache } from '../library/gallery.js';
import { acquireLibraryLock } from '../libraryBusy.js';
import { resolveContainedObjectDir, stmts as objectStmts } from '../library/objects.js';
import { addProcessedImage, getProcessedImageRecord, processedImageMimeType, type ProcessedImageRecord } from '../library/processed.js';
import { createProcessingRun } from '../library/processingRuns.js';
import { DATA_DIR } from '../paths.js';
import sharp from '../sharp-optional.js';
import { log } from '../logger.js';
import { listStacks } from '../stacking/stackJobs.js';
import { denoiseWithGraxpert, removeBackgroundWithGraxpert } from './graxpert.js';
import { toolStatus } from './tools.js';
import { sweepEdits, versionsDir } from './versions.js';
import { stackWorkerFile } from '../stacking/renderOffThread.js';
import { StackingError } from '../stacking/types.js';
import { WorkerPool } from '../stacking/workerPool.js';
import type { WorkerTasks } from '../stacking/stackWorker.js';
import { RecipeSchema, type Recipe, type Region } from './schemas.js';

export class EditError extends Error {
  constructor(readonly code: 'NOT_FOUND' | 'NOT_EDITABLE' | 'LIBRARY_BUSY' | 'TOOL_FAILED', message: string) {
    super(message);
  }
}

export interface EditView {
  imageId: string;
  objectId: string;
  objectName: string;
  name: string;
  width: number;
  height: number;
  color: boolean;
  /** False for a picture that is already stretched: it goes straight to Adjust. */
  linear: boolean;
  recipe: Recipe;
  /** What Auto sets. */
  autoRecipe: Recipe;
  /** Whether GraXpert can do the background and the noise on this server. */
  graxpert: boolean;
  /** What went into one of Nebulis's own stacks. Null for any other picture. */
  stack: StackFacts | null;
}

export interface StackFacts {
  exposureSec: number;
  framesUsed: number;
  framesTotal: number;
  filter: string | null;
  fwhmPx: number | null;
  solved: boolean;
  /** Calibration that was wanted and not found. */
  missing: ('dark' | 'flat' | 'bias')[];
}

function stackFacts(imageId: string): StackFacts | null {
  const run = listStacks().find(r => r.processedId === imageId);
  if (!run?.report) return null;
  const { exposureSec, framesUsed, framesTotal, fwhmPx, solved, calibration } = run.report;
  return {
    exposureSec, framesUsed, framesTotal, fwhmPx, solved, filter: run.filter,
    missing: (['dark', 'flat', 'bias'] as const).filter(kind => calibration[kind] === 'missing'),
  };
}

const stmts = {
  get: db.prepare<[string], { recipe: string }>('SELECT recipe FROM imageEdits WHERE imageId = ?'),
  save: db.prepare(`INSERT INTO imageEdits (imageId, objectId, recipe, updatedAt) VALUES (?, ?, ?, ?)
    ON CONFLICT(imageId) DO UPDATE SET recipe = excluded.recipe, updatedAt = excluded.updatedAt`),
};

export function autoRecipe(linear: boolean, color: boolean, graxpert: boolean, crop: Recipe['crop'] = null): Recipe {
  const calibrated = linear && color;
  return {
    crop,
    background: linear ? { method: graxpert ? 'graxpert' : 'native', smoothing: 0 } : null,
    color: calibrated ? { neutralSky: true, starBalance: true } : null,
    denoise: linear ? { method: graxpert ? 'graxpert' : 'native', strength: graxpert ? 0.5 : 0.7 } : null,
    // The Mac app's Auto sky and black point (StretchSettings.swift). Once the colors are calibrated they share one curve,
    // which keeps that balance; a curve each would undo it.
    stretch: linear ? { background: 0.12, blackSigma: 1.5, linked: calibrated } : null,
    adjust: { brightness: 0, contrast: 0, saturation: 1 },
  };
}

/** For one of Nebulis's own stacks: what cuts off the edges that few frames reached. */
function coveredCrop(imageId: string, bottomUp: boolean): Recipe['crop'] {
  const report = listStacks().find(r => r.processedId === imageId)?.report;
  if (!report?.coverage) return null;
  const { coverage: c, width, height } = report;
  const share = (pixels: number, of: number) => Math.min(0.45, Math.max(0, Math.ceil((pixels / of) * 1000) / 1000));
  // The area is in the file's rows, which are the picture's from the bottom when it is stored that way up.
  const first = share(c.y, height), last = share(height - c.y - c.height, height);
  const crop = { left: share(c.x, width), top: bottomUp ? last : first, right: share(width - c.x - c.width, width), bottom: bottomUp ? first : last };
  return Object.values(crop).some(v => v > 0) ? crop : null;
}

function sourceOf(imageId: string): { record: ProcessedImageRecord; file: string; objectName: string } {
  const record = getProcessedImageRecord(imageId);
  const object = record && objectStmts.getObject.get(record.objectId);
  if (!record || !object || object.deleted) throw new EditError('NOT_FOUND', 'Picture not found');
  if (!/\.fits?$/i.test(record.filename)) throw new EditError('NOT_EDITABLE', 'Only FITS pictures can be processed');
  const dir = resolveContainedObjectDir(record.objectId, 'processed');
  const file = dir && path.join(dir, record.filename);
  if (!file || !fs.existsSync(file)) throw new EditError('NOT_FOUND', 'The picture file is missing');
  return { record, file, objectName: object.objectName || record.objectId };
}

/** One worker, so two renders never run together. It holds the last picture it read, and is ended when left alone. */
let pool: WorkerPool | null = null;
let idle: NodeJS.Timeout | null = null;
let waiting = 0;
const IDLE_MS = 60_000;

async function inWorker<K extends 'editInfo' | 'editRender' | 'editInput' | 'editStages'>(kind: K, task: WorkerTasks[K]['task'], signal?: AbortSignal): Promise<WorkerTasks[K]['result']> {
  if (idle) clearTimeout(idle);
  if (!pool) {
    const workerFile = stackWorkerFile();
    if (!workerFile) throw new Error('The image worker is missing');
    pool = new WorkerPool(1, workerFile);
  }
  const mine = pool;
  waiting += 1;
  try {
    return await mine.run(kind, task, signal);
  } catch (err) {
    // A request that went away before its turn: the worker is fine.
    if (signal?.aborted && err === signal.reason) throw err;
    if (err instanceof StackingError && (err.code === 'unsupported' || err.code === 'invalidFits')) throw new EditError('NOT_EDITABLE', err.detail ?? err.code);
    // A worker that broke takes no more work, so the next call starts a new one.
    if (pool === mine) pool = null;
    void mine.close();
    throw err;
  } finally {
    // Only once nothing is left: one job ending does not make the worker idle while others wait for it.
    waiting -= 1;
    if (waiting === 0) {
      idle = setTimeout(() => { void pool?.close(); pool = null; }, IDLE_MS);
      idle.unref();
    }
  }
}

/** One outside program at a time, and one run for each version however many requests ask for it. */
let toolQueue: Promise<unknown> = Promise.resolve();
const running = new Map<string, Promise<string>>();
/** The version last asked for of each kind, so that a waiting run nobody wants any more is skipped. */
const wanted = new Map<string, string>();
/** A run that failed after its request had been answered, to be said at the next one. */
const failures = new Map<string, EditError>();

/** How long a request waits for a tool before it answers that the picture is still being worked on. */
const patienceMs = () => Number(process.env.EDIT_PATIENCE_MS) || 8000;

interface ToolStep {
  /** Versions of one kind replace each other. */
  kind: 'bg' | 'dn';
  /** Everything the result depends on. */
  from: unknown[];
  make: (input: string, work: string) => Promise<string>;
  /** Writes what the tool is given. */
  input: { path: string; recipe: Recipe };
  failed: string;
}

/** The version a step makes, running its tool when there is none yet. */
function toolVersion(imageId: string, step: ToolStep): { file: string; done: Promise<string> } {
  const key = createHash('sha1').update(JSON.stringify(step.from)).digest('hex').slice(0, 16);
  const dir = versionsDir(imageId);
  const made = path.join(dir, `${step.kind}-${key}.fit`);
  wanted.set(`${imageId}:${step.kind}`, made);
  if (fs.existsSync(made)) return { file: made, done: Promise.resolve(made) };
  const failure = failures.get(made);
  if (failure) { failures.delete(made); throw failure; }
  const already = running.get(made);
  if (already) return { file: made, done: already };
  if (listStacks().some(r => r.state === 'queued' || r.state === 'running')) {
    throw new EditError('LIBRARY_BUSY', 'A stack is being made. GraXpert runs when it is done.');
  }
  const job = toolQueue.catch(() => {}).then(async () => {
    if (wanted.get(`${imageId}:${step.kind}`) !== made) throw new EditError('LIBRARY_BUSY', 'Superseded by a later change');
    sweepEdits();
    const work = path.join(dir, `work-${step.kind}-${key}`);
    await fs.promises.mkdir(work, { recursive: true });
    try {
      // Room for what the tool is given and what it gives back, at 32 bits a value, with some to spare.
      const disk = await fs.promises.statfs(work);
      if (disk.bavail * disk.bsize < 4 * fs.statSync(step.input.path).size) throw new EditError('TOOL_FAILED', 'There is not enough free disk space for GraXpert.');
      const input = path.join(work, 'input.fit');
      await inWorker('editInput', { ...step.input, output: input });
      await fs.promises.rename(await step.make(input, work), made);
      // Only the version in use is kept: each is as large as the stack.
      for (const name of await fs.promises.readdir(dir)) {
        if (name.startsWith(`${step.kind}-`) && name !== path.basename(made)) await fs.promises.rm(path.join(dir, name), { force: true });
      }
      return made;
    } catch (err) {
      if (err instanceof EditError) throw err;
      log.warn({ err: err instanceof Error ? err.message : String(err), imageId }, `[image edit] ${step.failed}`);
      throw new EditError('TOOL_FAILED', `${step.failed}. Choose Built in, or see the system log.`);
    } finally {
      await fs.promises.rm(work, { recursive: true, force: true });
    }
  });
  toolQueue = job;
  running.set(made, job);
  void job.catch(err => { if (err instanceof EditError && err.code === 'TOOL_FAILED') failures.set(made, err); })
    .finally(() => running.delete(made));
  return { file: made, done: job };
}

/** The file once it is made, or null if `wait` is false and the tool is taking longer than a request should. */
async function ready({ file, done }: { file: string; done: Promise<string> }, wait: boolean): Promise<string | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>(resolve => { if (!wait) timer = setTimeout(resolve, patienceMs(), null); });
  try {
    const result = await Promise.race([done, late]);
    // A failure told to this request is not told again.
    return result && file;
  } catch (err) {
    failures.delete(file);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Renders a picture, running GraXpert first for the steps that ask for it. Null while GraXpert is still at work. */
async function rendered(imageId: string, file: string, recipe: Recipe, longSide: number | null, wait: boolean, region: Region | null = null, signal?: AbortSignal) {
  const useTool = recipe.background?.method === 'graxpert' || recipe.denoise?.method === 'graxpert';
  const program = useTool ? (await toolStatus('graxpert')).path : null;
  const changedAt = fs.statSync(file).mtimeMs;
  let source = file;
  let rest = recipe;
  const { background, denoise } = recipe;
  if (program && background?.method === 'graxpert') {
    const made = await ready(toolVersion(imageId, {
      kind: 'bg',
      from: [file, changedAt, recipe.crop, background.smoothing],
      input: { path: file, recipe: { ...recipe, background: null } },
      make: (input, work) => removeBackgroundWithGraxpert(program, input, work, background.smoothing),
      failed: 'GraXpert could not remove the background',
    }), wait);
    if (!made) return null;
    source = made;
    rest = { ...recipe, crop: null, background: null };
  }
  let denoised: string | null = null;
  if (program && denoise?.method === 'graxpert' && denoise.strength > 0) {
    denoised = await ready(toolVersion(imageId, {
      kind: 'dn',
      from: [file, changedAt, recipe.crop, recipe.background],
      input: { path: source, recipe: rest },
      make: (input, work) => denoiseWithGraxpert(program, input, work),
      failed: 'GraXpert could not remove the noise',
    }), wait);
    if (!denoised) return null;
  }
  return inWorker('editRender', { path: source, recipe: rest, denoised, longSide, region }, signal);
}

export async function getEdit(imageId: string): Promise<EditView> {
  const { record, file, objectName } = sourceOf(imageId);
  const [info, graxpert] = await Promise.all([inWorker('editInfo', { path: file }), toolStatus('graxpert')]);
  const { bottomUp, ...rest } = info;
  const stack = stackFacts(imageId);
  // A Nebulis stack is always linear. The sky test is only a guess, and a bright sky (city, Moon) can fool it.
  const picture = { ...rest, linear: rest.linear || stack !== null };
  const auto = autoRecipe(picture.linear, info.color, graxpert.found, coveredCrop(imageId, bottomUp));
  const saved = stmts.get.get(imageId);
  const stored = saved ? RecipeSchema.safeParse(JSON.parse(saved.recipe)) : null;
  return {
    imageId, objectId: record.objectId, objectName, name: record.title || record.originalName, stack,
    ...picture, // Denoising can take minutes, so a picture opens without it: Auto and the Denoise step turn it on.
    recipe: stored?.success ? stored.data : { ...auto, denoise: null }, autoRecipe: auto, graxpert: graxpert.found,
  };
}

export function saveRecipe(imageId: string, recipe: Recipe): void {
  const { record } = sourceOf(imageId);
  stmts.save.run(imageId, record.objectId, JSON.stringify(recipe), new Date().toISOString());
}

const jpegOf = ({ rgb, width, height }: { rgb: Uint16Array; width: number; height: number }) =>
  sharp(rgb, { raw: { width, height, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();

/** `signal` aborts when the page has moved on, so a preview nobody waits for any more is not drawn. */
export async function previewJpeg(imageId: string, recipe: Recipe, size: number, region: Region | null = null, signal?: AbortSignal): Promise<Buffer | null> {
  const { file } = sourceOf(imageId);
  const picture = await rendered(imageId, file, recipe, size, false, region, signal);
  return picture && jpegOf(picture);
}

/** A thumbnail for each step, as data URLs. */
export async function stageThumbs(imageId: string, recipe: Recipe): Promise<Record<string, string>> {
  const { file } = sourceOf(imageId);
  const made = await inWorker('editStages', { path: file, recipe });
  return Object.fromEntries(await Promise.all(Object.entries(made).map(async ([stage, picture]) =>
    [stage, `data:image/jpeg;base64,${(await jpegOf(picture)).toString('base64')}`] as const)));
}

export async function exportPicture(imageId: string, recipe: Recipe, format: 'jpeg' | 'tiff'): Promise<ProcessedImageRecord> {
  const { record, file } = sourceOf(imageId);
  saveRecipe(imageId, recipe);
  const full = await rendered(imageId, file, recipe, null, true);
  if (!full) throw new Error('The picture was not rendered');
  const { rgb, width, height } = full;
  const ext = format === 'jpeg' ? 'jpg' : 'tif';
  const scratch = path.join(DATA_DIR, 'edits');
  await fs.promises.mkdir(scratch, { recursive: true });
  const temp = path.join(scratch, `${randomUUID()}.${ext}`);
  try {
    const picture = sharp(rgb, { raw: { width, height, channels: 3 } });
    if (format === 'jpeg') await picture.jpeg({ quality: 93, chromaSubsampling: '4:4:4' }).toFile(temp);
    else await picture.toColourspace('rgb16').tiff({ compression: 'deflate' }).toFile(temp);

    const release = acquireLibraryLock('edit-save');
    if (!release) throw new EditError('LIBRARY_BUSY', 'The library is busy. Try again in a moment.');
    try {
      const nights = record.runDates ?? (record.date ? [record.date] : []);
      const saved = db.transaction(() => {
        const run = nights.length > 0 ? createProcessingRun(record.objectId, nights, '', '', 'Nebulis') : null;
        const name = `${record.originalName.replace(/\.fits?$/i, '')} edit.${ext}`;
        return addProcessedImage(record.objectId, record.date, temp, name, processedImageMimeType(name), '', '', run?.id ?? null);
      })();
      invalidateAllImagesCache();
      return saved;
    } finally {
      release();
    }
  } finally {
    await fs.promises.rm(temp, { force: true });
  }
}
