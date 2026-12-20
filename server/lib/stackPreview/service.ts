/**
 * Stacked previews (jjmartres/nebulis#105): which frames go in, the jobs, the cache, and color composites.
 *
 * A preview stacks one **group**: the kept frames of an object, over one night or several, that share a filter, a
 * camera and optical train, a frame size and (in a mosaic) a panel. Exposures may differ: each frame is normalized
 * to the reference. So a color camera gets one preview per filter it used (none, a dual-band...), and a mono camera
 * one per filter, which `compose.ts` then lays together in color (RGB, LRGB, SHO, HOO).
 *
 * The frame with the most stars is the reference; at most `MAX_FRAMES` go in, the most stars first. The JPEG and
 * the linear planes are kept under the data folder's cache, named after the frames and their sizes, so keeping or
 * rejecting a frame gives a new preview and an unchanged group is served from the cache. Nothing is written beside
 * the frames. One preview is made at a time, in a worker thread.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Worker } from 'worker_threads';
import sharp from 'sharp';
import { DATA_DIR } from '../paths.js';
import { resolveLibraryFile } from '../library/fileResolver.js';
import { getLibraryFilesForObject, sessionDateForRow } from '../library/libraryFiles.js';
import { buildSessionReport, type FrameAnalysisRow } from '../frameAnalysis/service.js';
import { stackFrames, type StackProgress, type StackResult } from './stack.js';
import { compose, filterBand, presetsFor, PRESETS, type CompositePreset, type FilterBand, type MonoStack } from './compose.js';
import { log } from '../logger.js';

/** Long side of the preview, pixels. Frames binned differently come out the same size, so they compose. */
export const PREVIEW_SIZE = 1600;
/** More frames than this add little to a preview and only cost time: the ones with the most stars are used. */
export const MAX_FRAMES = 300;
const VERSION = 'v2';

const CACHE_DIR = path.join(DATA_DIR, 'cache', 'stack-previews');

export interface StackPreviewMeta {
  key: string;
  frames: number;
  used: number;
  skipped: number;
  reference: string;
  width: number;
  height: number;
  channels: number;
  flip: boolean;
  createdAt: string;
}

export interface StackGroupState {
  /** Stable id of the group: filter, camera or train, size, panel. */
  group: string;
  filter: string | null;
  /** The band the filter stands for (L, R, G, B, Ha, OIII, SII), null for none or a dual-band. */
  band: FilterBand | null;
  camera: string | null;
  panel: string | null;
  /** Color camera (true), mono (false), or not known before a stack is made (null). */
  color: boolean | null;
  exposures: string[];
  /** Nights that bring kept frames to this group. */
  nights: string[];
  /** Kept frames that go in (at most MAX_FRAMES). */
  frames: number;
  /** Kept frames past MAX_FRAMES, left out because they have fewer stars. */
  capped: number;
  /** Frames of the group left out because they are rejected. */
  rejected: number;
  state: 'none' | 'queued' | 'running' | 'ready' | 'failed';
  progress: StackProgress | null;
  preview: StackPreviewMeta | null;
  error: string | null;
}

export interface CompositeOption {
  /** The groups' common part: same camera, size and panel, filters apart. */
  family: string;
  /** The family's camera, to tell two families apart. */
  camera: string | null;
  panel: string | null;
  preset: CompositePreset;
  /** The groups it needs, by band. */
  groups: Partial<Record<FilterBand, string>>;
  /** True once every one of them has a preview. */
  ready: boolean;
}

export interface StackPreviewReport {
  /** Every night of the object with FITS sub-frames, newest first. */
  available: string[];
  /** The nights asked for (all of them when none were). */
  nights: string[];
  groups: StackGroupState[];
  composites: CompositeOption[];
}

interface Row extends FrameAnalysisRow { night: string }

/** The group a frame's comparison set belongs to: the set without its exposure. Exported for tests. */
export function groupOf(comparisonSet: string): { group: string; family: string; filter: string | null; panel: string | null } {
  // comparisonKey (frameAnalysis/ranking.ts) writes filter|exposure|...rig...|WxH[|panel:N].
  const parts = comparisonSet.split('|');
  const filter = parts[0] || null;
  const rest = parts.slice(2);
  const panel = rest.find(p => p.startsWith('panel:'))?.slice(6) ?? null;
  return { group: [parts[0] ?? '', ...rest].join('|'), family: rest.join('|'), filter, panel };
}

/**
 * Whether a camera name reads as a color (one-shot color) camera: ZWO's and Player One's "MC", QHY's "C", the smart
 * telescopes. Only a guess until a stack is made, which tells from the frames themselves. Exported for tests.
 */
export function looksColor(camera: string | null | undefined): boolean {
  const n = (camera ?? '').toLowerCase();
  return /\d+\s*(mc|c)(\b|pro|air|duo)/.test(n) || /seestar|dwarf|vespera|stellina|origin/.test(n);
}

/** Nights of the objects with FITS sub-frames, newest first. */
export function nightsOf(objectIds: string[]): string[] {
  const nights = new Set<string>();
  for (const id of objectIds) {
    for (const row of getLibraryFilesForObject(id)) {
      if (!/\.fits?$/i.test(row.fileName)) continue;
      const night = sessionDateForRow(row);
      if (night) nights.add(night);
    }
  }
  return [...nights].sort().reverse();
}

interface Group {
  meta: Omit<StackGroupState, 'state' | 'progress' | 'preview' | 'error' | 'frames' | 'capped' | 'rejected' | 'color'>;
  family: string;
  kept: Row[];
  rejected: number;
}

/** The groups of the rows asked for. Exported for tests. */
export function groupRows(rows: Row[]): Group[] {
  const groups = new Map<string, Group>();
  for (const r of rows) {
    if (!/\.fits?$/i.test(r.name) || !r.metrics || !r.comparisonSet) continue;
    const g = groupOf(r.comparisonSet);
    let entry = groups.get(g.group);
    if (!entry) {
      entry = {
        meta: { group: g.group, filter: g.filter, band: filterBand(g.filter), camera: r.metrics.rig?.camera ?? null, panel: g.panel, exposures: [], nights: [] },
        family: g.family, kept: [], rejected: 0,
      };
      groups.set(g.group, entry);
    }
    const exposure = r.comparisonSet.split('|')[1] ?? '';
    if (exposure && !entry.meta.exposures.includes(exposure)) entry.meta.exposures.push(exposure);
    if (r.kept) {
      entry.kept.push(r);
      if (!entry.meta.nights.includes(r.night)) entry.meta.nights.push(r.night);
    } else entry.rejected++;
  }
  const list = [...groups.values()].filter(g => g.kept.length > 0);
  for (const g of list) {
    g.kept.sort((p, q) => (q.metrics?.starCount ?? 0) - (p.metrics?.starCount ?? 0));
    g.meta.exposures.sort((a, b) => parseFloat(a) - parseFloat(b));
    g.meta.nights.sort().reverse();
  }
  // One camera's filters together (the camera with the most frames first), in the usual order: L, R, G, B, then the
  // narrowband ones, then the rest by frame count.
  const familyFrames = new Map<string, number>();
  for (const g of list) familyFrames.set(g.family, (familyFrames.get(g.family) ?? 0) + g.kept.length);
  const rank = (g: Group) => (g.meta.band ? BAND_ORDER.indexOf(g.meta.band) : BAND_ORDER.length);
  return list.sort((p, q) => (familyFrames.get(q.family)! - familyFrames.get(p.family)!) || p.family.localeCompare(q.family)
    || rank(p) - rank(q) || q.kept.length - p.kept.length);
}

const BAND_ORDER: FilterBand[] = ['L', 'R', 'G', 'B', 'Ha', 'OIII', 'SII'];

interface Selection { key: string; abs: string[] }

function selectionOf(g: Group): Selection {
  const rows = g.kept.slice(0, MAX_FRAMES);
  const abs: string[] = [];
  const hash = crypto.createHash('sha1').update(`${VERSION}|${PREVIEW_SIZE}|${g.meta.group}`);
  for (const r of rows) {
    const file = resolveLibraryFile(r.path)?.abs;
    if (!file) continue;
    abs.push(file);
    let stat = '';
    try { const st = fs.statSync(file); stat = `${st.size}|${st.mtimeMs}`; } catch { /* gone: still part of the key */ }
    hash.update(`|${r.path}|${stat}`);
  }
  return { abs, key: hash.digest('hex').slice(0, 24) };
}

const metaPath = (key: string) => path.join(CACHE_DIR, `${key}.json`);
const planesPath = (key: string) => path.join(CACHE_DIR, `${key}.f32`);
export const previewPath = (key: string) => path.join(CACHE_DIR, `${key}.jpg`);
export const isPreviewKey = (key: string) => /^[0-9a-f]{24}$/.test(key);

function readMeta(key: string): StackPreviewMeta | null {
  try {
    const m = JSON.parse(fs.readFileSync(metaPath(key), 'utf8')) as StackPreviewMeta;
    return fs.existsSync(previewPath(key)) ? m : null;
  } catch { return null; }
}

interface Job { key: string; state: 'queued' | 'running' | 'failed'; progress: StackProgress | null; error: string | null; abs: string[] }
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
      else if (m.type === 'done' && m.result) {
        resolve({ ...m.result, rgb: Buffer.from(m.result.rgb), planes: m.result.planes.map(p => new Float32Array(p)) });
        void worker.terminate();
      } else if (m.type === 'failed') { reject(new Error(m.message)); void worker.terminate(); }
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
    const r = await stackOffThread(job.abs, p => { job.progress = p; });
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    await sharp(r.rgb, { raw: { width: r.width, height: r.height, channels: 3 } }).jpeg({ quality: 88 }).toFile(previewPath(job.key));
    const planes = Buffer.concat(r.planes.map(p => Buffer.from(p.buffer, p.byteOffset, p.byteLength)));
    fs.writeFileSync(planesPath(job.key), planes);
    const meta: StackPreviewMeta = {
      key: job.key, frames: job.abs.length, used: r.used, skipped: r.skipped.length,
      reference: path.basename(r.reference), width: r.width, height: r.height, channels: r.channels, flip: r.flip,
      createdAt: new Date().toISOString(),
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

/** Short-lived cache of the groups, so a page polling every 2 s does not re-read every night and stat every frame. */
const groupCache = new Map<string, { at: number; groups: Array<Group & Selection> }>();
const GROUP_TTL_MS = 15_000;

function groupsFor(objectIds: string[], nights: string[]): Array<Group & Selection> {
  const key = `${objectIds.join(',')}|${nights.join(',')}`;
  const now = Date.now();
  const hit = groupCache.get(key);
  if (hit && now - hit.at < GROUP_TTL_MS) return hit.groups;
  for (const [k, v] of groupCache) if (now - v.at >= GROUP_TTL_MS) groupCache.delete(k);
  const rows: Row[] = [];
  for (const night of nights) for (const r of buildSessionReport(objectIds, night).frames) rows.push({ ...r, night });
  const groups = groupRows(rows).map(g => ({ ...g, ...selectionOf(g) }));
  groupCache.set(key, { at: now, groups });
  return groups;
}

function stateOf(g: Group & Selection): StackGroupState {
  const job = jobs.get(g.key);
  const preview = readMeta(g.key);
  return {
    ...g.meta,
    color: preview ? preview.channels === 3 : looksColor(g.meta.camera) ? true : null,
    frames: g.abs.length,
    capped: Math.max(0, g.kept.length - MAX_FRAMES),
    rejected: g.rejected,
    state: preview ? 'ready' : job ? job.state : 'none',
    progress: job?.progress ?? null,
    preview,
    error: job?.error ?? null,
  };
}

function compositesOf(groups: Array<Group & Selection>, states: StackGroupState[]): CompositeOption[] {
  const out: CompositeOption[] = [];
  const families = new Map<string, Array<{ g: Group & Selection; s: StackGroupState }>>();
  groups.forEach((g, i) => {
    // A color camera's stack is already in color: only mono stacks (or ones not made yet) take part.
    if (!g.meta.band || states[i].color === true) return;
    const list = families.get(g.family) ?? [];
    list.push({ g, s: states[i] });
    families.set(g.family, list);
  });
  for (const [family, list] of families) {
    const byBand = new Map<FilterBand, { g: Group & Selection; s: StackGroupState }>();
    for (const e of list) if (!byBand.has(e.g.meta.band!)) byBand.set(e.g.meta.band!, e);
    for (const preset of presetsFor(byBand.keys())) {
      const groupsByBand: Partial<Record<FilterBand, string>> = {};
      let ready = true;
      const { r, g, b, l } = PRESETS[preset];
      const used: FilterBand[] = [...(l ? [l] : []), r, g, b];
      for (const band of used) {
        const e = byBand.get(band);
        if (!e || groupsByBand[band]) continue;
        groupsByBand[band] = e.g.meta.group;
        if (e.s.state !== 'ready') ready = false;
      }
      const first = [...byBand.values()][0].g.meta;
      out.push({ family, camera: first.camera, panel: first.panel, preset, groups: groupsByBand, ready });
    }
  }
  return out;
}

/** The object's groups over the nights asked for (all its nights when none), and the composites they allow. */
export function stackPreviewReport(objectIds: string[], nights: string[] | null): StackPreviewReport {
  const available = nightsOf(objectIds);
  const asked = nights && nights.length > 0 ? available.filter(n => nights.includes(n)) : available;
  const groups = groupsFor(objectIds, asked);
  const states = groups.map(stateOf);
  return { available, nights: asked, groups: states, composites: compositesOf(groups, states) };
}

/** Starts the previews of the groups named, unless ready or on their way. Returns the report. */
export function startStackPreviews(objectIds: string[], nights: string[] | null, groupIds: string[]): StackPreviewReport {
  const available = nightsOf(objectIds);
  const asked = nights && nights.length > 0 ? available.filter(n => nights.includes(n)) : available;
  for (const g of groupsFor(objectIds, asked)) {
    if (!groupIds.includes(g.meta.group) || g.abs.length === 0 || readMeta(g.key)) continue;
    const existing = jobs.get(g.key);
    if (existing && existing.state !== 'failed') continue;
    const job: Job = { key: g.key, state: 'queued', progress: null, error: null, abs: g.abs };
    jobs.set(g.key, job);
    queue.push(job);
  }
  void runNext();
  return stackPreviewReport(objectIds, nights);
}

function readStack(key: string, band: FilterBand): MonoStack {
  const meta = readMeta(key);
  if (!meta) throw new Error('The stack is not made yet');
  const buf = fs.readFileSync(planesPath(key));
  const plane = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + meta.width * meta.height * 4));
  return { band, plane, width: meta.width, height: meta.height, flip: meta.flip };
}

/** Builds (or reads from the cache) a color composite of ready mono stacks. Returns its key and size. */
export async function compositePreview(objectIds: string[], nights: string[] | null, family: string, preset: CompositePreset):
  Promise<{ key: string; width: number; height: number } | null> {
  const report = stackPreviewReport(objectIds, nights);
  const option = report.composites.find(c => c.family === family && c.preset === preset);
  if (!option || !option.ready) return null;
  const byGroup = new Map(report.groups.map(g => [g.group, g]));
  const parts = Object.entries(option.groups).map(([band, group]) => ({ band: band as FilterBand, state: byGroup.get(group!)! }));
  const key = crypto.createHash('sha1').update(`${VERSION}|${preset}|${parts.map(p => `${p.band}:${p.state.preview!.key}`).sort().join('|')}`).digest('hex').slice(0, 24);
  const cached = readMeta(key);
  if (cached) return { key, width: cached.width, height: cached.height };
  const out = compose(parts.map(p => readStack(p.state.preview!.key, p.band)), preset);
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  await sharp(out.rgb, { raw: { width: out.width, height: out.height, channels: 3 } }).jpeg({ quality: 88 }).toFile(previewPath(key));
  const meta: StackPreviewMeta = {
    key, frames: parts.reduce((n, p) => n + (p.state.preview?.used ?? 0), 0), used: parts.reduce((n, p) => n + (p.state.preview?.used ?? 0), 0),
    skipped: 0, reference: parts[0].state.preview!.reference, width: out.width, height: out.height, channels: 3, flip: false,
    createdAt: new Date().toISOString(),
  };
  fs.writeFileSync(metaPath(key), JSON.stringify(meta));
  return { key, width: out.width, height: out.height };
}

/** For tests: wait until nothing is queued or running. */
export async function settleStackPreviewsForTests(): Promise<void> {
  while (running || queue.length > 0) await new Promise(r => setTimeout(r, 10));
}
