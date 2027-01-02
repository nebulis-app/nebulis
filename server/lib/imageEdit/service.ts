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
import { addProcessedImage, processedImageMimeType, type ProcessedImageRecord } from '../library/processed.js';
import { createProcessingRun } from '../library/processingRuns.js';
import { DATA_DIR } from '../paths.js';
import sharp from '../sharp-optional.js';
import { log } from '../logger.js';
import { listStacks } from '../stacking/stackJobs.js';
import { exposureSeconds, parseFilename } from '../telescopeFiles.js';
import { denoiseWithGraxpert, removeBackgroundWithGraxpert } from './graxpert.js';
import { readStarnetTiff, removeStarsWithStarnet, writeStarnetTiff } from './starnet.js';
import { getById } from '../dsoCatalog.js';
import { profileFor, SATURATION, STRETCH_PROFILES, type StretchProfile, type StretchProfileId } from './stretchProfile.js';
import { toolStatus } from './tools.js';
import { removesAllGreen, vividRecipe } from './vivid.js';
import { solve, SolveFailedError } from '../annotate/astap.js';
import { wcsFromFitsSolution } from '../annotate/wcs.js';
import { matchCatalogColor, type ColorMatch } from './colorMatch.js';
import { gaiaStars, GaiaLookupError, starColorLookupEnabled } from './gaia.js';
import { EditError } from './errors.js';
import { editSource } from './sources.js';
import { sweepEdits, versionsDir } from './versions.js';
import { stackWorkerFile } from '../stacking/renderOffThread.js';
import { StackingError } from '../stacking/types.js';
import { WorkerPool } from '../stacking/workerPool.js';
import type { WorkerTasks } from '../stacking/stackWorker.js';
import { RecipeSchema, type Recipe, type Region } from './schemas.js';

export { EditError };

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
  /** What Auto sets with the Vivid look. */
  vividRecipe: Recipe;
  /** The stretch profile Auto chose for this object, and every profile's numbers for the page's picker. */
  profile: StretchProfileId;
  profiles: Record<StretchProfileId, StretchProfile>;
  /** Whether GraXpert can do the background and the noise on this server. */
  graxpert: boolean;
  /** Whether the owner's own StarNet is set up, for Reduce stars. */
  starnet: boolean;
  /** What went into one of Nebulis's own stacks. Null for any other picture. */
  stack: StackFacts | null;
  /** Set for a telescope's stack, where `stack` is null. */
  capture: TelescopeStackFacts | null;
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

/** What a telescope's own stack says about itself in its file name. A DWARF's names carry neither figure. */
export interface TelescopeStackFacts {
  integrationSec: number;
  frames: number;
  filter: string | null;
}

function telescopeStackFacts(originalName: string): TelescopeStackFacts | null {
  const { type, frameCount, exposure, filter } = parseFilename(originalName);
  const exposureSec = exposureSeconds(exposure);
  if (type !== 'stacked' || !frameCount || !exposureSec) return null;
  return { integrationSec: frameCount * exposureSec, frames: frameCount, filter: filter ?? null };
}

const stmts = {
  get: db.prepare<[string], { recipe: string }>('SELECT recipe FROM imageEdits WHERE imageId = ?'),
  save: db.prepare(`INSERT INTO imageEdits (imageId, objectId, recipe, updatedAt) VALUES (?, ?, ?, ?)
    ON CONFLICT(imageId) DO UPDATE SET recipe = excluded.recipe, updatedAt = excluded.updatedAt`),
};

export function autoRecipe(linear: boolean, color: boolean, graxpert: boolean, crop: Recipe['crop'] = null, profile: StretchProfileId = 'standard', typeCode: string | null = null): Recipe {
  const calibrated = linear && color;
  return {
    crop,
    background: linear ? { method: graxpert ? 'graxpert' : 'native', smoothing: 0 } : null,
    color: calibrated ? { neutralSky: true, starBalance: true, greenCast: true, greenFull: removesAllGreen(typeCode), catalog: null } : null,
    stars: null,
    // Half strength for both: more turns the noise in a bright nebula into texture.
    sharpen: linear ? { objects: 0.5, stars: 0.5 } : null,
    denoise: linear ? { method: graxpert ? 'graxpert' : 'native', strength: graxpert ? 0.5 : 0.6, sky: 0 } : null,
    // The Mac app's Auto sky and black point (StretchSettings.swift). Once the colors are calibrated they share one curve,
    // which keeps that balance; a curve each would undo it.
    stretch: linear ? { ...STRETCH_PROFILES[profile], linked: calibrated } : null,
    adjust: { brightness: 0, contrast: 0, saturation: calibrated ? SATURATION[profile] : 1, localContrast: 0.3, veil: 0, skyCut: 0, skyDark: 0, starColor: calibrated ? 1 : 0, gasColor: calibrated ? 1 : 0 },
  };
}

/**
 * An Auto recipe for an owner who has StarNet: the stars are stretched by themselves and put back, so they stay small while the
 * faint parts come up. It takes the place of a look's built-in star reduction. A star cluster is left alone: its stars are the
 * subject. 0.7 is what the page's own checkbox starts at.
 */
export function withOwnStarStretch(recipe: Recipe, starnet: boolean, profile: StretchProfileId): Recipe {
  if (!starnet || !recipe.stretch || profile === 'cluster') return recipe;
  return { ...recipe, stars: { reduce: 0, method: 'starnet', putBack: 0.7 } };
}

/** What a picture opens with: the stretch that makes it visible, and nothing slow. Background removal, color calibration,
 *  sharpening and denoising can take minutes and are not needed to choose a crop, so Auto turns them on. The page's Reset goes back here. */
export function openingRecipe(auto: Recipe): Recipe {
  // Colors share one curve only to keep a calibration. With none, each stretches on its own, which also evens out the sky.
  return {
    ...auto, background: null, color: null, sharpen: null, denoise: null, stretch: auto.stretch && { ...auto.stretch, linked: false, coreProtect: 0, coreDetail: 0 },
    adjust: { ...auto.adjust, saturation: 1, localContrast: 0, veil: 0, starColor: 0, gasColor: 0 },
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

/** One worker, so two renders never run together. It holds the last picture it read, and is ended when left alone. */
let pool: WorkerPool | null = null;
let idle: NodeJS.Timeout | null = null;
let waiting = 0;
const IDLE_MS = 60_000;

async function inWorker<K extends 'editInfo' | 'editRender' | 'editInput' | 'editStages' | 'editStarInput' | 'editStarLayer' | 'editColorStars'>(kind: K, task: WorkerTasks[K]['task'], signal?: AbortSignal): Promise<WorkerTasks[K]['result']> {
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
interface ToolJob {
  imageId: string;
  done: Promise<string>;
  stop: AbortController;
  /** How many exports wait for it. Leaving the page does not end a job that one of them needs. */
  exports: number;
}
const running = new Map<string, ToolJob>();
/** The version last asked for of each kind, so that a waiting run nobody wants any more is skipped. */
const wanted = new Map<string, string>();
/** A run that failed after its request had been answered, to be said at the next one. */
const failures = new Map<string, EditError>();

/** How long a request waits for a tool before it answers that the picture is still being worked on. */
const patienceMs = () => Number(process.env.EDIT_PATIENCE_MS) || 8000;

interface ToolStep {
  /** Versions of one kind replace each other. */
  kind: 'bg' | 'dn' | 'sn';
  /** The program's name, for the messages. */
  tool: 'GraXpert' | 'StarNet';
  /** Everything the result depends on. */
  from: unknown[];
  /** Makes the version in `work` and returns its file. `input` is the FITS written from `input` below, when there is one. */
  make: (input: string | null, work: string, signal: AbortSignal) => Promise<string>;
  /** Writes what the tool is given as a FITS file. A step that writes its own (StarNet takes TIFF) leaves it out. */
  input?: { path: string; recipe: Recipe };
  /** The source picture, to know how much disk the run needs. */
  source: string;
  failed: string;
}

/** The version a step makes, running its tool when there is none yet, or null when there is none and `start` does not allow that. */
function toolVersion(imageId: string, step: ToolStep, start: boolean): { file: string; job: ToolJob | null } | null {
  const key = createHash('sha1').update(JSON.stringify(step.from)).digest('hex').slice(0, 16);
  const dir = versionsDir(imageId);
  const made = path.join(dir, `${step.kind}-${key}.fit`);
  if (fs.existsSync(made)) {
    if (start) wanted.set(`${imageId}:${step.kind}`, made);
    return { file: made, job: null };
  }
  const already = running.get(made);
  // One that was told to stop is on its way out: it is not the one to wait for.
  const joined = already && !already.stop.signal.aborted ? already : null;
  if (!start) return joined && { file: made, job: joined };
  wanted.set(`${imageId}:${step.kind}`, made);
  const failure = failures.get(made);
  if (failure) { failures.delete(made); throw failure; }
  if (joined) return { file: made, job: joined };
  if (listStacks().some(r => r.state === 'queued' || r.state === 'running')) {
    throw new EditError('LIBRARY_BUSY', `A stack is being made. ${step.tool} runs when it is done.`);
  }
  const stop = new AbortController();
  const done = toolQueue.catch(() => {}).then(async () => {
    if (stop.signal.aborted) throw new EditError('LIBRARY_BUSY', 'Stopped');
    if (wanted.get(`${imageId}:${step.kind}`) !== made) throw new EditError('LIBRARY_BUSY', 'Superseded by a later change');
    sweepEdits();
    const work = path.join(dir, `work-${step.kind}-${key}`);
    await fs.promises.mkdir(work, { recursive: true });
    try {
      // Room for what the tool is given and what it gives back, at 32 bits a value, with some to spare.
      const disk = await fs.promises.statfs(work);
      if (disk.bavail * disk.bsize < 4 * fs.statSync(step.source).size) throw new EditError('TOOL_FAILED', `There is not enough free disk space for ${step.tool}.`);
      let input: string | null = null;
      if (step.input) {
        input = path.join(work, 'input.fit');
        await inWorker('editInput', { ...step.input, output: input });
      }
      await fs.promises.rename(await step.make(input, work, stop.signal), made);
      // Only the version in use is kept: each is as large as the stack.
      for (const name of await fs.promises.readdir(dir)) {
        if (name.startsWith(`${step.kind}-`) && name !== path.basename(made)) await fs.promises.rm(path.join(dir, name), { force: true });
      }
      return made;
    } catch (err) {
      if (err instanceof EditError) throw err;
      if (stop.signal.aborted) throw new EditError('LIBRARY_BUSY', 'Stopped');
      log.warn({ err: err instanceof Error ? err.message : String(err), imageId }, `[image edit] ${step.failed}`);
      throw new EditError('TOOL_FAILED', `${step.failed}. Choose Built in, or see the system log.`);
    } finally {
      await fs.promises.rm(work, { recursive: true, force: true });
    }
  });
  const job: ToolJob = { imageId, done, stop, exports: 0 };
  toolQueue = done;
  running.set(made, job);
  void done.catch(err => { if (err instanceof EditError && err.code === 'TOOL_FAILED') failures.set(made, err); })
    .finally(() => { if (running.get(made) === job) running.delete(made); });
  return { file: made, job };
}

/** Ends the outside programs at work on a picture whose page was closed, unless an export waits for them. */
export function stopTools(imageId: string): void {
  for (const job of running.values()) if (job.imageId === imageId && job.exports === 0) job.stop.abort();
}

/** The file once it is made, or null if `wait` is false and the tool is taking longer than a request should. */
async function ready({ file, job }: { file: string; job: ToolJob | null }, wait: boolean): Promise<string | null> {
  if (!job) return file;
  if (wait) job.exports += 1;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>(resolve => { if (!wait) timer = setTimeout(resolve, patienceMs(), null); });
  try {
    const result = await Promise.race([job.done, late]);
    // A failure told to this request is not told again.
    return result && file;
  } catch (err) {
    failures.delete(file);
    throw err;
  } finally {
    if (wait) job.exports -= 1;
    clearTimeout(timer);
  }
}

/** A tool that is still at work, so the page can say which. */
export interface ToolWaiting { waiting: ToolStep['tool'] }

/**
 * Renders a picture, running GraXpert and StarNet first for the steps that ask for them, or says which is still at work.
 * Without `start` neither is run: a step whose result is not there yet is left out, and `notRun` names its tool.
 */
async function rendered(imageId: string, file: string, asked: Recipe, longSide: number | null, wait: boolean, region: Region | null = null, signal?: AbortSignal, startTools = true) {
  // The page may have gone while an earlier step's tool ran: then the next one is not started.
  const start = () => startTools && !signal?.aborted;
  let recipe = asked;
  let notRun: ToolStep['tool'] | null = null;
  const useTool = recipe.background?.method === 'graxpert' || recipe.denoise?.method === 'graxpert';
  const program = useTool ? (await toolStatus('graxpert')).path : null;
  const changedAt = fs.statSync(file).mtimeMs;
  let source = file;
  let rest = recipe;
  const { background } = recipe;
  if (program && background?.method === 'graxpert') {
    const version = toolVersion(imageId, {
      kind: 'bg',
      tool: 'GraXpert',
      source: file,
      from: [file, changedAt, recipe.crop, background.smoothing],
      input: { path: file, recipe: { ...recipe, background: null } },
      make: (input, work, stop) => removeBackgroundWithGraxpert(program, input as string, work, background.smoothing, stop),
      failed: 'GraXpert could not remove the background',
    }, start());
    if (version) {
      const made = await ready(version, wait);
      if (!made) return { waiting: 'GraXpert' } satisfies ToolWaiting;
      source = made;
      rest = { ...recipe, crop: null, background: null };
    } else {
      notRun = 'GraXpert';
      recipe = rest = { ...recipe, background: null };
    }
  }
  let denoised: string | null = null;
  const { denoise } = recipe;
  if (program && denoise?.method === 'graxpert' && denoise.strength > 0) {
    const version = toolVersion(imageId, {
      kind: 'dn',
      tool: 'GraXpert',
      source: file,
      from: [file, changedAt, recipe.crop, recipe.background],
      input: { path: source, recipe: rest },
      make: (input, work, stop) => denoiseWithGraxpert(program, input as string, work, stop),
      failed: 'GraXpert could not remove the noise',
    }, start());
    if (version) {
      denoised = await ready(version, wait);
      if (!denoised) return { waiting: 'GraXpert' } satisfies ToolWaiting;
    } else {
      notRun = 'GraXpert';
      rest = { ...rest, denoise: null };
    }
  }
  let starLayer: string | null = null;
  const stars = recipe.stars;
  const starnet = stars?.method === 'starnet' && (stars.reduce > 0 || stars.putBack !== null) ? (await toolStatus('starnet')).path : null;
  if (starnet) {
    // The star layer depends on the picture before denoise and the stars step, so moving the Reduce stars slider reuses it.
    const version = toolVersion(imageId, {
      kind: 'sn',
      tool: 'StarNet',
      source: file,
      from: [file, changedAt, source, rest.crop, rest.background, rest.color],
      make: async (_input, work, stop) => {
        const raw = path.join(work, 'input.bin'), tiff = path.join(work, 'input.tif');
        const out = path.join(work, 'starless.tif'), starless = path.join(work, 'starless.bin'), layer = path.join(work, 'layer.fit');
        const meta = await inWorker('editStarInput', { path: source, recipe: rest, output: raw });
        await writeStarnetTiff(raw, meta, tiff);
        await removeStarsWithStarnet(starnet, tiff, out, stop);
        const starlessChannels = await readStarnetTiff(out, starless);
        await inWorker('editStarLayer', { input: raw, starless, starlessChannels, meta, output: layer });
        return layer;
      },
      failed: 'StarNet could not remove the stars',
    }, start());
    if (version) {
      starLayer = await ready(version, wait);
      if (!starLayer) return { waiting: 'StarNet' } satisfies ToolWaiting;
    } else {
      notRun ??= 'StarNet';
      rest = { ...rest, stars: null };
    }
  }
  return { ...await inWorker('editRender', { path: source, recipe: rest, denoised, starLayer, longSide, region }, signal), notRun };
}

/**
 * Matches the picture's stars to the Gaia catalog and answers with the gains the color step can use (see colorMatch.ts). A match is
 * kept on disk beside the picture's other edit files, so the same picture is solved and fitted once.
 */
export async function catalogColor(imageId: string): Promise<ColorMatch> {
  const record = editSource(imageId);
  const { file } = record;
  const kept = path.join(versionsDir(imageId), 'catalog-color.json');
  const stamp = `${fs.statSync(file).mtimeMs}/${STAR_MEASURE_VERSION}`;
  try {
    const saved = JSON.parse(await fs.promises.readFile(kept, 'utf8')) as { stamp: string; match: ColorMatch };
    if (saved.stamp === stamp && saved.match.ok && starColorLookupEnabled()) return { ...saved.match, fromCache: true };
  } catch { /* none yet */ }
  const match = await matchCatalogColor({
    enabled: starColorLookupEnabled,
    info: async () => {
      const info = await inWorker('editInfo', { path: file });
      return { width: info.width, height: info.height, color: info.color };
    },
    solve: async () => {
      const info = await inWorker('editInfo', { path: file });
      const entry = getById(record.objectId);
      try {
        const wcs = await solve({ kind: 'fits', abs: file, width: info.width, height: info.height }, entry ? { raDeg: entry.ra * 15, decDeg: entry.dec } : {});
        return wcsFromFitsSolution(wcs);
      } catch (err) {
        if (err instanceof SolveFailedError) return err.reason === 'not-installed' ? 'not-installed' : 'no-solution';
        throw err;
      }
    },
    stars: () => inWorker('editColorStars', { path: file }),
    catalog: async (ra, dec, radius) => {
      try { return await gaiaStars(ra, dec, radius); } catch (err) { if (err instanceof GaiaLookupError) return 'offline'; throw err; }
    },
  });
  if (match.ok) {
    await fs.promises.mkdir(path.dirname(kept), { recursive: true });
    await fs.promises.writeFile(kept, JSON.stringify({ stamp, match }));
  }
  return match;
}

export async function getEdit(imageId: string): Promise<EditView> {
  const record = editSource(imageId);
  const { file, objectName } = record;
  const [info, graxpert, starnet] = await Promise.all([inWorker('editInfo', { path: file }), toolStatus('graxpert'), toolStatus('starnet')]);
  const { bottomUp, emptyEdges, ...rest } = info;
  const stack = stackFacts(imageId);
  // A stack made by Nebulis or by the telescope is always linear. The sky test is only a guess, and a bright sky (city, Moon, dawn) can fool it.
  const picture = { ...rest, linear: rest.linear || stack !== null || record.telescopeStack };
  const entry = getById(record.objectId);
  const profile = profileFor(entry);
  const auto = autoRecipe(picture.linear, info.color, graxpert.found, coveredCrop(imageId, bottomUp) ?? emptyEdges, profile, entry?.typeCode ?? null);
  const saved = stmts.get.get(imageId);
  const stored = saved ? RecipeSchema.safeParse(JSON.parse(saved.recipe)) : null;
  return {
    imageId, objectId: record.objectId, objectName, name: record.title || record.originalName, stack,
    capture: stack ? null : telescopeStackFacts(record.originalName),
    ...picture,
    recipe: stored?.success ? stored.data : openingRecipe(auto),
    // Added after the opening recipe is taken from `auto`: opening a picture starts nothing slow.
    autoRecipe: withOwnStarStretch(auto, starnet.found, profile), vividRecipe: withOwnStarStretch(vividRecipe(auto, profile, entry?.typeCode ?? null), starnet.found, profile), profile, profiles: STRETCH_PROFILES, graxpert: graxpert.found, starnet: starnet.found,
  };
}

export function saveRecipe(imageId: string, recipe: Recipe): void {
  const record = editSource(imageId);
  stmts.save.run(imageId, record.objectId, JSON.stringify(recipe), new Date().toISOString());
}

/** Raised when `measureStars` measures a star differently or `expectedRatios` expects another color of it, so a kept catalog match from before does not bring the old colors back. */
const STAR_MEASURE_VERSION = 4;

const jpegOf = ({ rgb, width, height }: { rgb: Uint16Array; width: number; height: number }) =>
  sharp(rgb, { raw: { width, height, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();

/** `signal` aborts when the page has moved on, so a preview nobody waits for any more is not drawn. `startTools`: see `rendered`. */
export async function previewJpeg(
  imageId: string, recipe: Recipe, size: number, region: Region | null = null, signal?: AbortSignal, startTools = true,
): Promise<{ jpeg: Buffer; notRun: ToolStep['tool'] | null } | ToolWaiting | null> {
  const { file } = editSource(imageId);
  const picture = await rendered(imageId, file, recipe, size, false, region, signal, startTools);
  return !('rgb' in picture) ? picture : { jpeg: await jpegOf(picture), notRun: picture.notRun };
}

/** A thumbnail for each step, as data URLs. */
export async function stageThumbs(imageId: string, recipe: Recipe): Promise<Record<string, string>> {
  const { file } = editSource(imageId);
  const made = await inWorker('editStages', { path: file, recipe });
  return Object.fromEntries(await Promise.all(Object.entries(made).map(async ([stage, picture]) =>
    [stage, `data:image/jpeg;base64,${(await jpegOf(picture)).toString('base64')}`] as const)));
}

/** `remember` keeps the recipe as the picture's own; a batch leaves each picture's saved recipe as it was. */
export async function exportPicture(imageId: string, recipe: Recipe, format: 'jpeg' | 'png' | 'tiff', remember = true): Promise<ProcessedImageRecord> {
  const record = editSource(imageId);
  const { file } = record;
  if (remember) saveRecipe(imageId, recipe);
  const full = await rendered(imageId, file, recipe, null, true);
  if (!('rgb' in full)) throw new Error('The picture was not rendered');
  const { rgb, width, height } = full;
  const ext = format === 'jpeg' ? 'jpg' : format === 'png' ? 'png' : 'tif';
  const scratch = path.join(DATA_DIR, 'edits');
  await fs.promises.mkdir(scratch, { recursive: true });
  const temp = path.join(scratch, `${randomUUID()}.${ext}`);
  try {
    const picture = sharp(rgb, { raw: { width, height, channels: 3 } });
    if (format === 'jpeg') await picture.jpeg({ quality: 93, chromaSubsampling: '4:4:4' }).toFile(temp);
    // 8 bits and lossless, for sharing. TIFF is the 16-bit one.
    else if (format === 'png') await picture.png().toFile(temp);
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
