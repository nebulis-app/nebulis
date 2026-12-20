/**
 * Stacked previews (jjmartres/nebulis#105): which frames go in, the one job running at a time, and the cached JPEG.
 *
 * A preview stacks the frames a night keeps, from its main set (the comparison set with the most frames, so one
 * filter, exposure and rig) and, in a mosaic, one panel. The frame with the most stars is the reference. The JPEG
 * is kept under the data folder's cache, named after the frames and their sizes, so a new import, a reject or a keep
 * gives a new preview and an unchanged night is served from the cache. Nothing is written next to the frames.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Worker } from 'worker_threads';
import sharp from 'sharp';
import { DATA_DIR } from '../paths.js';
import { resolveLibraryFile } from '../library/fileResolver.js';
import { buildSessionReport, type FrameAnalysisRow } from '../frameAnalysis/service.js';
import { stackFrames, type StackProgress, type StackResult } from './stack.js';
import { log } from '../logger.js';

/** Long side of the preview, pixels. */
export const PREVIEW_SIZE = 1600;
/** More frames than this add little to a preview and only cost time: the best ones by star count are used. */
export const MAX_FRAMES = 300;

const CACHE_DIR = path.join(DATA_DIR, 'cache', 'stack-previews');

export interface StackPreviewMeta {
  key: string;
  frames: number;
  used: number;
  skipped: number;
  reference: string;
  width: number;
  height: number;
  createdAt: string;
  set: string | null;
  panel: string | null;
}

export interface StackPreviewState {
  /** none: never made for these frames. running: being made. ready: the picture is there. failed: see `error`. */
  state: 'none' | 'queued' | 'running' | 'ready' | 'failed';
  /** Frames that would go in: the kept frames of the main set (and panel). */
  frames: number;
  /** Frames the night has that are left out because they are rejected. */
  rejected: number;
  progress: StackProgress | null;
  preview: StackPreviewMeta | null;
  error: string | null;
}

interface Selection { key: string; abs: string[]; rows: FrameAnalysisRow[]; rejected: number; set: string | null; panel: string | null }

/** The frames that go into the night's preview. Exported for tests. */
export function selectFrames(rows: FrameAnalysisRow[], panel: string | null = null): Omit<Selection, 'key' | 'abs'> {
  const fits = rows.filter(r => /\.fits?$/i.test(r.name) && r.metrics);
  const bySet = new Map<string, FrameAnalysisRow[]>();
  for (const r of fits) {
    const k = `${r.comparisonSet ?? ''}|${panel ?? r.panel ?? ''}`;
    if (panel !== null && r.panel !== panel) continue;
    const list = bySet.get(k);
    if (list) list.push(r); else bySet.set(k, [r]);
  }
  const main = [...bySet.values()].sort((p, q) => q.filter(r => r.kept).length - p.filter(r => r.kept).length)[0] ?? [];
  const kept = main.filter(r => r.kept).sort((p, q) => (q.metrics?.starCount ?? 0) - (p.metrics?.starCount ?? 0)).slice(0, MAX_FRAMES);
  return { rows: kept, rejected: main.length - main.filter(r => r.kept).length, set: main[0]?.comparisonSet ?? null, panel: main[0]?.panel ?? null };
}

function selection(objectIds: string[], date: string, panel: string | null): Selection {
  const report = buildSessionReport(objectIds, date);
  const s = selectFrames(report.frames, panel);
  const abs: string[] = [];
  const hash = crypto.createHash('sha1').update(`v1|${PREVIEW_SIZE}`);
  for (const r of s.rows) {
    const file = resolveLibraryFile(r.path)?.abs;
    if (!file) continue;
    abs.push(file);
    let stat = '';
    try { const st = fs.statSync(file); stat = `${st.size}|${st.mtimeMs}`; } catch { /* gone: still part of the key */ }
    hash.update(`|${r.path}|${stat}`);
  }
  return { ...s, abs, key: hash.digest('hex').slice(0, 24) };
}

const metaPath = (key: string) => path.join(CACHE_DIR, `${key}.json`);
export const previewPath = (key: string) => path.join(CACHE_DIR, `${key}.jpg`);

function readMeta(key: string): StackPreviewMeta | null {
  try { return JSON.parse(fs.readFileSync(metaPath(key), 'utf8')) as StackPreviewMeta; } catch { return null; }
}

interface Job { key: string; state: 'queued' | 'running' | 'failed'; progress: StackProgress | null; error: string | null; sel: Selection }
const jobs = new Map<string, Job>();
const queue: Job[] = [];
let running = false;

/** Where the worker file is, from source (tsx) or beside a bundle; null runs the stack on this thread. */
function workerFile(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const name of ['stackWorker.js', 'stackWorker.cjs', 'stackWorker.ts']) {
    const p = path.join(here, name);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function stackOffThread(paths: string[], onProgress: (p: StackProgress) => void): Promise<StackResult> {
  const file = workerFile();
  if (!file || process.env.VITEST) return Promise.resolve(stackFrames(paths, { size: PREVIEW_SIZE }, onProgress));
  return new Promise((resolve, reject) => {
    // Under tsx (source, Docker) a worker inherits the loader, as the frame-measure worker does.
    const worker = new Worker(file);
    worker.on('message', (m: { type: string; message?: string; result?: StackResult } & StackProgress) => {
      if (m.type === 'progress') onProgress({ phase: m.phase, done: m.done, total: m.total });
      else if (m.type === 'done' && m.result) { resolve({ ...m.result, rgb: Buffer.from(m.result.rgb) }); void worker.terminate(); }
      else if (m.type === 'failed') { reject(new Error(m.message)); void worker.terminate(); }
    });
    worker.on('error', reject);
    worker.postMessage({ paths, size: PREVIEW_SIZE });
  });
}

async function runNext(): Promise<void> {
  if (running) return;
  const job = queue.shift();
  if (!job) return;
  running = true;
  job.state = 'running';
  try {
    const r = await stackOffThread(job.sel.abs, p => { job.progress = p; });
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    await sharp(r.rgb, { raw: { width: r.width, height: r.height, channels: 3 } }).jpeg({ quality: 88 }).toFile(previewPath(job.key));
    const meta: StackPreviewMeta = {
      key: job.key, frames: job.sel.abs.length, used: r.used, skipped: r.skipped.length,
      reference: path.basename(r.reference), width: r.width, height: r.height, createdAt: new Date().toISOString(),
      set: job.sel.set, panel: job.sel.panel,
    };
    fs.writeFileSync(metaPath(job.key), JSON.stringify(meta));
    jobs.delete(job.key);
  } catch (err) {
    job.state = 'failed';
    job.error = err instanceof Error ? err.message : String(err);
    log.warn({ err: job.error }, 'stack preview failed');
  } finally {
    running = false;
    void runNext();
  }
}

/** The preview's state for a night, without starting anything. */
export function stackPreviewState(objectIds: string[], date: string, panel: string | null = null): StackPreviewState {
  const sel = selection(objectIds, date, panel);
  const job = jobs.get(sel.key);
  const preview = readMeta(sel.key);
  return {
    state: preview && fs.existsSync(previewPath(sel.key)) ? 'ready' : job ? job.state : 'none',
    frames: sel.abs.length,
    rejected: sel.rejected,
    progress: job?.progress ?? null,
    preview,
    error: job?.error ?? null,
  };
}

/** Starts the night's preview unless it is ready or already on its way. */
export function startStackPreview(objectIds: string[], date: string, panel: string | null = null): StackPreviewState {
  const sel = selection(objectIds, date, panel);
  if (sel.abs.length === 0) return stackPreviewState(objectIds, date, panel);
  const existing = jobs.get(sel.key);
  if (!readMeta(sel.key) && (!existing || existing.state === 'failed')) {
    const job: Job = { key: sel.key, state: 'queued', progress: null, error: null, sel };
    jobs.set(sel.key, job);
    queue.push(job);
    void runNext();
  }
  return stackPreviewState(objectIds, date, panel);
}

/** For tests: wait until nothing is queued or running. */
export async function settleStackPreviewsForTests(): Promise<void> {
  while (running || queue.length > 0) await new Promise(r => setTimeout(r, 10));
}
