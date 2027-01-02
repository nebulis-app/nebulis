/**
 * The worker thread that does a stack's pixel work. A message names one piece of it: the stars and levels of one frame, the
 * alignment of one frame, one tile of the result or of a master. Tiles are written straight into the output file, so no pixels
 * travel between threads. Started by `workerPool.ts`.
 */
import fs from 'fs';
import { parentPort } from 'worker_threads';
import { renderFits } from '../fitsRender.js';
import { emptyEdgeCrop } from '../imageEdit/emptyEdges.js';
import { colorStarList, isStretched, prepare, preparedKey, readLinearImage, render, shrink, writeFits, type LinearImage, type Rendered } from '../imageEdit/pipeline.js';
import type { StarFlux } from '../imageEdit/starPhotometry.js';
import type { Recipe, Region } from '../imageEdit/schemas.js';
import { stages, type Stage } from '../imageEdit/stages.js';
import { starLayer, stretchedForStarnet, type StarnetStretch } from '../imageEdit/starnetStretch.js';
import { alignStars, type Alignment } from './align.js';
import { calibratedSource, findHotPixels, finishFlat, levelOf, masterTile, type MasterSource } from './calibrate.js';
import { openFloatFits } from './fitsWriter.js';
import { FrameReader, ReaderCache } from './frameReader.js';
import { measureLevels, type ChannelLevels } from './levels.js';
import { findStars, type Star, type StarField } from './stars.js';
import { stackTile, type CoverCells, type TileJob } from './tile.js';
import { StackingError, type BayerPattern, type CalibrationMasters, type FrameInfo, type PixelSource, type Rect, type StackErrorCode } from './types.js';

export interface FrameStars {
  info: FrameInfo;
  field: StarField;
  levels: ChannelLevels;
  /** The brightest pixel. */
  peak: number;
}

export interface WorkerTasks {
  stars: { task: { path: string; masters: CalibrationMasters | null }; result: FrameStars };
  align: { task: { frame: Star[]; reference: Star[]; maxRms: number }; result: Alignment | null };
  tile: { task: { job: TileJob; calibrations: CalibrationMasters[]; output: string }; result: { cells: CoverCells } };
  info: { task: { path: string }; result: FrameInfo };
  level: { task: { source: MasterSource; subtract: string | null }; result: ChannelLevels };
  masterTile: { task: { rect: Rect; sources: MasterSource[]; subtract: string | null; output: string }; result: null };
  /** A small picture of a finished stack. `problem` is what is wrong with the file. */
  picture: { task: { path: string; size: number; targetBg?: number }; result: { rgb: Uint8Array; width: number; height: number } | { problem: string } };
  finishFlat: { task: { path: string; pattern: BayerPattern | null }; result: boolean };
  editInfo: { task: { path: string }; result: { width: number; height: number; color: boolean; linear: boolean; bottomUp: boolean; emptyEdges: Recipe['crop'] } };
  editRender: { task: { path: string; recipe: Recipe; denoised: string | null; starLayer?: string | null; longSide: number | null; region?: Region | null }; result: Rendered };
  editStages: { task: { path: string; recipe: Recipe }; result: Record<Stage, Rendered> };
  editInput: { task: { path: string; recipe: Recipe; output: string }; result: null };
  /** The stars of a color picture with their light in red, green and blue, for matching to a star catalog. */
  editColorStars: { task: { path: string }; result: StarFlux[] };
  /** The picture as StarNet should get it: stretched by a curve that can be undone, as raw 16-bit values. */
  editStarInput: { task: { path: string; recipe: Recipe; output: string }; result: StarnetStretch };
  /** What StarNet took away, back in linear values, written as a FITS file. */
  editStarLayer: { task: { input: string; starless: string; starlessChannels: number; meta: StarnetStretch; output: string }; result: null };
}

export type WorkerMessage = { [K in keyof WorkerTasks]: { kind: K; task: WorkerTasks[K]['task'] } }[keyof WorkerTasks];
export type WorkerReply =
  | { ok: true; result: WorkerTasks[keyof WorkerTasks]['result'] }
  | { ok: false; code: StackErrorCode; detail: string | undefined };

const readers = new ReaderCache();
/** Masters stay open and their hot pixels stay found for the whole run: every tile of every frame needs them. */
const masterFiles = new Map<string, FrameReader>();
const hotPixels = new Map<string, Uint32Array>();

function masterOf(file: string | null): FrameReader | null {
  if (!file) return null;
  const reader = masterFiles.get(file) ?? FrameReader.open(file);
  masterFiles.set(file, reader);
  return reader;
}

function hotOf(dark: FrameReader | null): Uint32Array | null {
  if (!dark) return null;
  const hot = hotPixels.get(dark.path) ?? findHotPixels(dark);
  hotPixels.set(dark.path, hot);
  return hot;
}

function lightOf(file: string, masters: CalibrationMasters | null | undefined): PixelSource {
  const frame = readers.get(file);
  if (!masters) return frame;
  const dark = masterOf(masters.dark);
  return calibratedSource(frame, { dark, flat: masterOf(masters.flat), hot: hotOf(dark) });
}

function starsOf(task: WorkerTasks['stars']['task']): FrameStars {
  const source = lightOf(task.path, task.masters);
  let peak = -Infinity;
  // Star finding reads every pixel, so the brightest one is noted on the way past.
  const watched: PixelSource = {
    info: source.info,
    read(rect, into) {
      source.read(rect, into);
      for (let i = 0, n = rect.width * rect.height; i < n; i++) if (into[i] > peak) peak = into[i];
    },
  };
  return { info: source.info, field: findStars(watched), levels: measureLevels(source), peak };
}

function tileOf({ job, calibrations, output }: WorkerTasks['tile']['task']): { cells: CoverCells } {
  const { planes, cells } = stackTile(job, f => lightOf(f.path, calibrations[f.calibration]));
  const out = openFloatFits(output);
  try { planes.forEach((plane, c) => { out.writeRect(c, job.rect, plane); }); } finally { out.close(); }
  return { cells };
}

/** The picture being edited: every slider move renders it again. */
let edited: { key: string; image: LinearImage } | null = null;

function editedImage(path: string): LinearImage {
  const key = `${path}:${fs.statSync(path).mtimeMs}`;
  if (edited?.key !== key) edited = { key, image: readLinearImage(path) };
  return edited.image;
}

/**
 * The picture with its linear steps done, so a stretch or color slider does not redo them. Two are kept: the page asks for
 * the edited picture and the untouched one it is compared with.
 */
const prepared = new Map<string, LinearImage>();

function preparedImage(path: string, recipe: Recipe, denoised: string | null, layer: string | null): LinearImage {
  const source = editedImage(path);
  const key = `${edited?.key}:${preparedKey(recipe)}:${JSON.stringify([denoised, layer])}`;
  const image = prepared.get(key) ?? prepare(source, recipe, denoised ? readLinearImage(denoised, true) : undefined, layer ? readLinearImage(layer, true) : undefined);
  prepared.delete(key);
  prepared.set(key, image);
  for (const oldest of prepared.keys()) {
    if (prepared.size <= 2) break;
    prepared.delete(oldest);
  }
  return image;
}

/** The reduced copy the step thumbnails are made from. */
let small: { key: string; image: LinearImage } | null = null;

function work(message: WorkerMessage): WorkerTasks[keyof WorkerTasks]['result'] {
  switch (message.kind) {
    case 'stars': return starsOf(message.task);
    case 'align': return alignStars(message.task.frame, message.task.reference, { maxRms: message.task.maxRms });
    case 'tile': return tileOf(message.task);
    case 'info': return readers.get(message.task.path).info;
    case 'level': return levelOf(readers.get(message.task.source.path), message.task.source, masterOf(message.task.subtract));
    case 'masterTile': {
      const { rect, sources, subtract, output } = message.task;
      masterTile(rect, sources, p => readers.get(p), subtract, output);
      return null;
    }
    case 'picture': {
      try { return renderFits(fs.readFileSync(message.task.path), message.task.size, false, message.task.targetBg); }
      catch (err) { return { problem: err instanceof Error ? err.message : String(err) }; }
    }
    case 'editInfo': {
      const image = editedImage(message.task.path);
      return { width: image.width, height: image.height, color: image.planes.length === 3, linear: !isStretched(image), bottomUp: !!image.bottomUp, emptyEdges: emptyEdgeCrop(image) };
    }
    case 'editRender':
      return render(preparedImage(message.task.path, message.task.recipe, message.task.denoised, message.task.starLayer ?? null), message.task.recipe, message.task.longSide, message.task.region);
    case 'editStages': {
      const source = editedImage(message.task.path);
      if (!small || small.key !== edited?.key) small = { key: edited?.key ?? '', image: shrink(source, 600) };
      return stages(small.image, message.task.recipe);
    }
    case 'editColorStars': return colorStarList(editedImage(message.task.path));
    case 'editInput':
      // Color and denoise come after a tool has had the picture.
      writeFits(prepare(editedImage(message.task.path), { ...message.task.recipe, color: null, denoise: null }), message.task.output);
      return null;
    case 'editStarInput': {
      // Stars are found before denoise, which would soften them, and with the colors fixed, as they will be shown.
      const { data, meta } = stretchedForStarnet(prepare(editedImage(message.task.path), { ...message.task.recipe, stars: null, denoise: null }));
      fs.writeFileSync(message.task.output, new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
      return meta;
    }
    case 'editStarLayer': {
      const raw = (file: string) => {
        const bytes = fs.readFileSync(file);
        return bytes.byteOffset % 2 ? new Uint16Array(Uint8Array.from(bytes).buffer) : new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
      };
      const { input, starless, starlessChannels, meta, output } = message.task;
      writeFits(starLayer(raw(input), raw(starless), starlessChannels, meta), output);
      return null;
    }
    case 'finishFlat': {
      // Opened for this alone: the file is renamed next, and Windows does not rename an open one.
      const reader = FrameReader.open(message.task.path);
      try { return finishFlat(reader, message.task.pattern); } finally { reader.close(); }
    }
  }
}

if (parentPort) {
  const port = parentPort;
  port.on('message', (message: WorkerMessage) => {
    let reply: WorkerReply;
    try {
      reply = { ok: true, result: work(message) };
    } catch (err) {
      reply = err instanceof StackingError
        ? { ok: false, code: err.code, detail: err.detail }
        : { ok: false, code: 'internal', detail: err instanceof Error ? err.message : String(err) };
    }
    port.postMessage(reply);
  });
}
