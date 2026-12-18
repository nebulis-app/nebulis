/**
 * Builds one square piece of the stack from every frame.
 *
 * Every frame is read only where the tile lands in it, debayered, leveled and moved into place, so each pixel has one sample
 * from every frame in memory at once and outliers can be judged exactly. Squares rather than strips: the field turns through a
 * night, and a strip of the result would be a long, thin, slanted band of each frame. Ported from `Stacker.swift`.
 */
import { apply, type Similarity } from './align.js';
import { debayerBilinear, debayerGradient, debayerRcd, type DebayerKind } from './debayer.js';
import type { ChannelMap } from './levels.js';
import { combine, type RejectRule } from './reject.js';
import { sampleAll, type ResampleKind } from './resample.js';
import type { PixelSource, Rect } from './types.js';

export interface TileFrame {
  path: string;
  /** From the stack's pixels to the frame's. */
  inverse: Similarity;
  map: ChannelMap;
  weight: number;
  /** Which masters calibrate it; -1 for none. */
  calibration: number;
}

export interface TileJob {
  rect: Rect;
  frames: TileFrame[];
  /** The frames' size, which is the stack's. */
  width: number;
  height: number;
  rule: RejectRule;
  debayer: DebayerKind;
  resample: ResampleKind;
  /** On the stack's scale: next to anything brighter (a clipped star), the gradient debayer falls back to the plain one. */
  clampAbove: number;
  /** Frames that must reach a pixel for it to count as fully covered. */
  fullCount: number;
}

/** Side, in pixels, of the squares the coverage is kept in. Tiles are multiples of it. */
export const COVER_CELL = 8;

/** Which squares of `COVER_CELL` pixels of a tile every one of their pixels is fully covered in, row by row. */
export interface CoverCells { col: number; row: number; cols: number; rows: number; full: Uint8Array }

export interface TileResult {
  planes: Float32Array[];
  /** The smallest rectangle, in the stack's pixels, holding the tile's fully covered ones. */
  covered: Rect | null;
  cells: CoverCells;
}

/**
 * Pixels kept around the part of a frame a tile needs: ten for the RCD debayer to be exact (its red and blue lean on values its
 * earlier steps only work out seven in), three for the widest resampling, made even. Less, and the stack would change with the
 * tile size.
 */
const MARGIN = 14;

/**
 * Working arrays kept from one tile to the next, one per use. A tile needs tens of megabytes, and leaving a set of them per tile
 * for the garbage collector doubled the memory a stack took.
 */
const kept = new Map<string, Float32Array>();
function buffer(use: string, length: number): Float32Array {
  let held = kept.get(use);
  if (!held || held.length < length) {
    held = new Float32Array(length);
    kept.set(use, held);
  }
  return held.subarray(0, length);
}

export function stackTile(job: TileJob, source: (f: TileFrame) => PixelSource): TileResult {
  const { rect, frames } = job, pixels = rect.width * rect.height, n = frames.length;
  const channels = frames[0]?.map.length ?? 1;
  // One pixel's samples lie side by side, missing ones as NaN.
  const samples = Array.from({ length: channels }, (_, c) => buffer(`samples${c}`, pixels * n).fill(NaN));
  frames.forEach((f, i) => { placeFrame(job, f, source(f), samples, i, n); });

  const planes = samples.map(() => new Float32Array(pixels));
  const values = new Float32Array(n), weights = new Float32Array(n), scratch = new Float32Array(n);
  let minX = Infinity, maxX = -1, minY = Infinity, maxY = -1;
  const cols = Math.ceil(rect.width / COVER_CELL), rows = Math.ceil(rect.height / COVER_CELL);
  const short = new Uint16Array(cols * rows);
  for (let c = 0; c < channels; c++) {
    const from = samples[c], to = planes[c];
    for (let p = 0; p < pixels; p++) {
      let count = 0;
      for (let f = 0, at = p * n; f < n; f++, at++) {
        const v = from[at];
        if (v === v) { values[count] = v; weights[count] = frames[f].weight; count++; }
      }
      to[p] = combine(values, weights, scratch, count, job.rule);
      if (c === 0 && count < job.fullCount) {
        const x = p % rect.width, y = (p - x) / rect.width;
        short[Math.floor(y / COVER_CELL) * cols + Math.floor(x / COVER_CELL)]++;
      } else if (c === 0) {
        const x = p % rect.width, y = (p - x) / rect.width;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  // A cell counts as covered with at most one line of it short, so a frame that misses the picture's edge row by a
  // fraction of a pixel does not take eight rows with it.
  const full = Uint8Array.from(short, k => (k <= COVER_CELL ? 1 : 0));
  return {
    planes,
    covered: maxX < 0 ? null : { x: rect.x + minX, y: rect.y + minY, width: maxX - minX + 1, height: maxY - minY + 1 },
    cells: { col: Math.floor(rect.x / COVER_CELL), row: Math.floor(rect.y / COVER_CELL), cols, rows, full },
  };
}

function placeFrame(job: TileJob, frame: TileFrame, source: PixelSource, samples: Float32Array[], index: number, n: number): void {
  const { rect, width: W, height: H } = job, t = frame.inverse;
  const right = rect.x + rect.width - 1, bottom = rect.y + rect.height - 1;
  const corners = [apply(t, rect.x, rect.y), apply(t, right, rect.y), apply(t, rect.x, bottom), apply(t, right, bottom)];
  const us = corners.map(p => p[0]), vs = corners.map(p => p[1]);
  // Even edges keep the color pattern's phase.
  const x0 = Math.max(0, Math.floor(Math.min(...us)) - MARGIN) & ~1, y0 = Math.max(0, Math.floor(Math.min(...vs)) - MARGIN) & ~1;
  const x1 = Math.min(W, Math.ceil(Math.max(...us)) + MARGIN + 1), y1 = Math.min(H, Math.ceil(Math.max(...vs)) + MARGIN + 1);
  if (!(x1 > x0 && y1 > y0)) return;

  const part = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, size = part.width * part.height;
  const mosaic = buffer('mosaic', size);
  source.read(part, mosaic);
  let planes: Float32Array[] = [mosaic];
  if (source.info.bayer) {
    const rgb: [Float32Array, Float32Array, Float32Array] = [buffer('red', size), buffer('green', size), buffer('blue', size)];
    const raw = Math.min(...frame.map.map(m => (job.clampAbove - m.offset) / m.gain));
    // RCD is left to work on clipped stars too: it leaves no dark spots there, and a plain average beside them widened every bright star.
    if (job.debayer === 'rcd') debayerRcd(mosaic, part, source.info.bayer, Infinity, rgb);
    else if (job.debayer === 'gradient') debayerGradient(mosaic, part, source.info.bayer, raw, rgb, buffer('over', size));
    else debayerBilinear(mosaic, part, source.info.bayer, rgb);
    planes = rgb;
  }
  planes.forEach((plane, c) => {
    const { gain, offset } = frame.map[c];
    if (gain !== 1 || offset !== 0) for (let i = 0; i < size; i++) plane[i] = plane[i] * gain + offset;
  });

  const out = new Float32Array(planes.length), maxX = W - 1, maxY = H - 1;
  for (let y = 0, p = 0; y < rect.height; y++) {
    const oy = rect.y + y;
    for (let x = 0; x < rect.width; x++, p++) {
      const ox = rect.x + x;
      const u = t.a * ox - t.b * oy + t.tx, v = t.b * ox + t.a * oy + t.ty;
      if (!(u >= 0 && u <= maxX && v >= 0 && v <= maxY)) continue;
      sampleAll(planes, part.width, part.height, u - x0, v - y0, job.resample, out);
      for (let c = 0; c < planes.length; c++) samples[c][p * n + index] = out[c];
    }
  }
}
