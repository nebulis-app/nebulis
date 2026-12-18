/**
 * Takes the dark and the flat off a light frame as it is read, and averages calibration files into masters.
 *
 * Calibration happens on the raw mosaic, before the debayer, and inside `read`, so finding stars, measuring the sky and
 * building tiles all see the same calibrated pixels.
 */
import { patternColors } from './debayer.js';
import { openFloatFits } from './fitsWriter.js';
import type { FrameReader } from './frameReader.js';
import { measureLevels, type ChannelLevels } from './levels.js';
import { medianOf } from './numeric.js';
import { combine, type RejectRule } from './reject.js';
import type { BayerPattern, PixelSource, Rect } from './types.js';

const HOT_DEVIATIONS = 10;
/** The least share of the light a flat pixel may claim; anything lower would blow the pixel's noise up. */
const FLAT_FLOOR = 0.05;
const MASTER_RULE: RejectRule = { kind: 'sigma', low: 3, high: 3, iterations: 3 };
const STRIP = 64;

/** Indexes, in order, of the pixels more than 10 robust deviations over the dark's median. */
export function findHotPixels(dark: FrameReader): Uint32Array {
  const { width, height } = dark.info;
  const { median, spread } = measureLevels(plain(dark));
  // The floor is one step of the camera's counts: 1 in ADU, 1/65535 for a dark saved scaled to 0..1, where a floor of 1
  // would set the limit above every pixel and find none.
  const step = median[0] < 1 ? 1 / 65535 : 1;
  const limit = median[0] + HOT_DEVIATIONS * Math.max(step, spread[0]);
  const rows = new Float32Array(width * STRIP), hot: number[] = [];
  for (let y = 0; y < height; y += STRIP) {
    const n = Math.min(STRIP, height - y);
    dark.read({ x: 0, y, width, height: n }, rows);
    for (let i = 0; i < n * width; i++) if (rows[i] > limit) hot.push(y * width + i);
  }
  return Uint32Array.from(hot);
}

/** A frame seen as one color, whatever its header says. */
const plain = (f: PixelSource): PixelSource => ({ info: { ...f.info, bayer: null, channels: 1 }, read: (r, into) => { f.read(r, into); } });

const sameSize = (a: PixelSource, b: PixelSource): boolean => a.info.width === b.info.width && a.info.height === b.info.height;

/** The first place in a sorted list at or after `value`. */
function lowerBound(list: Uint32Array, value: number): number {
  let lo = 0, hi = list.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid] < value) lo = mid + 1; else hi = mid; }
  return lo;
}

/**
 * `(light - dark) / flat`, with hot pixels taken from their neighbors of the same color. The masters must already have their
 * rows in the light's order. One of another size is ignored: `buildMasters` never makes one, so it belongs to a stray frame
 * that the stack leaves out for its size.
 */
export function calibratedSource(frame: FrameReader, masters: { dark: FrameReader | null; flat: FrameReader | null; hot: Uint32Array | null }): PixelSource {
  const dark = masters.dark && sameSize(masters.dark, frame) ? masters.dark : null;
  const flat = masters.flat && sameSize(masters.flat, frame) ? masters.flat : null;
  const hot = dark && masters.hot && masters.hot.length > 0 ? masters.hot : null;
  if (!dark && !flat) return frame;
  const { width, height, bayer } = frame.info;
  let other = new Float32Array(0);

  const readPlain = (rect: Rect, into: Float32Array): void => {
    const n = rect.width * rect.height;
    frame.read(rect, into);
    if (other.length < n) other = new Float32Array(n);
    if (dark) { dark.read(rect, other); for (let i = 0; i < n; i++) into[i] -= other[i]; }
    if (flat) { flat.read(rect, other); for (let i = 0; i < n; i++) into[i] /= other[i]; }
  };
  if (!hot) return { info: frame.info, read: readPlain };

  // The nearest pixels of one color sit two apart on a Bayer sensor. The rectangle is read that much wider than asked, in one
  // go: a warm sensor has tens of thousands of hot pixels, and a read for each would take longer than the stack.
  const step = bayer ? 2 : 1, near = new Float32Array(8);
  let wide = new Float32Array(0);
  const isHot = (x: number, y: number): boolean => hot[lowerBound(hot, y * width + x)] === y * width + x;
  return {
    info: frame.info,
    read(rect, into) {
      const x0 = Math.max(0, rect.x - step), y0 = Math.max(0, rect.y - step);
      const w = Math.min(width, rect.x + rect.width + step) - x0, h = Math.min(height, rect.y + rect.height + step) - y0;
      if (wide.length < w * h) wide = new Float32Array(w * h);
      readPlain({ x: x0, y: y0, width: w, height: h }, wide);
      for (let r = 0; r < rect.height; r++) {
        const y = rect.y + r, from = (y - y0) * w + rect.x - x0, to = r * rect.width, first = y * width + rect.x;
        into.set(wide.subarray(from, from + rect.width), to);
        for (let k = lowerBound(hot, first); k < hot.length && hot[k] < first + rect.width; k++) {
          const x = hot[k] % width;
          let n = 0;
          for (let dy = -step; dy <= step; dy += step) {
            for (let dx = -step; dx <= step; dx += step) {
              const nx = x + dx, ny = y + dy;
              if ((dx === 0 && dy === 0) || nx < 0 || ny < 0 || nx >= width || ny >= height || isHot(nx, ny)) continue;
              near[n++] = wide[(ny - y0) * w + nx - x0];
            }
          }
          if (n > 0) into[to + x - rect.x] = medianOf(near, n);
        }
      }
    },
  };
}

/** One calibration file as it goes into a master. */
export interface MasterSource {
  path: string;
  /** Its rows are in the opposite order to the light's. */
  flip: boolean;
  /** Multiplied in after the subtraction. */
  scale: number;
}

/** The file with its rows turned over, another master taken off and scaled, in that order. */
function prepared(reader: FrameReader, source: MasterSource, subtract: FrameReader | null): PixelSource {
  const { height } = reader.info;
  let other = new Float32Array(0);
  return {
    info: { ...reader.info, bayer: null, channels: 1 },
    read(rect, into) {
      const { width: w, height: h } = rect, n = w * h;
      reader.read(source.flip ? { ...rect, y: height - rect.y - h } : rect, into);
      if (source.flip) {
        for (let a = 0, b = h - 1; a < b; a++, b--) {
          const row = into.slice(a * w, (a + 1) * w);
          into.copyWithin(a * w, b * w, (b + 1) * w);
          into.set(row, b * w);
        }
      }
      if (subtract) {
        if (other.length < n) other = new Float32Array(n);
        subtract.read(rect, other);
        for (let i = 0; i < n; i++) into[i] -= other[i];
      }
      if (source.scale !== 1) for (let i = 0; i < n; i++) into[i] *= source.scale;
    },
  };
}

export function levelOf(reader: FrameReader, source: MasterSource, subtract: FrameReader | null): ChannelLevels {
  return measureLevels(prepared(reader, source, subtract));
}

/** Averages one tile of the files into the master. */
export function masterTile(rect: Rect, sources: MasterSource[], open: (path: string) => FrameReader, subtract: string | null, output: string): void {
  const n = sources.length, pixels = rect.width * rect.height;
  const samples = new Float32Array(pixels * n), one = new Float32Array(pixels), out = new Float32Array(pixels);
  sources.forEach((s, f) => {
    prepared(open(s.path), s, subtract ? open(subtract) : null).read(rect, one);
    for (let p = 0; p < pixels; p++) samples[p * n + f] = one[p];
  });
  const weights = new Float32Array(n), scratch = new Float32Array(n);
  for (let p = 0; p < pixels; p++) {
    weights.fill(1);
    out[p] = combine(samples.subarray(p * n, (p + 1) * n), weights, scratch, n, MASTER_RULE);
  }
  const file = openFloatFits(output);
  try { file.writeRect(0, rect, out); } finally { file.close(); }
}

/** Scales an averaged flat to a median of 1 in each color, in place. False when some color has no light in it. */
export function finishFlat(reader: FrameReader, pattern: BayerPattern | null): boolean {
  const { width, height } = reader.info;
  const { median } = measureLevels({ info: { ...reader.info, bayer: pattern, channels: pattern ? 3 : 1 }, read: (r, into) => { reader.read(r, into); } });
  if (median.some(m => !(m > 0))) return false;
  const colors = pattern ? patternColors(pattern) : [0, 0, 0, 0], rows = new Float32Array(width * STRIP);
  const file = openFloatFits(reader.path);
  try {
    for (let y = 0; y < height; y += STRIP) {
      const rect = { x: 0, y, width, height: Math.min(STRIP, height - y) };
      reader.read(rect, rows);
      for (let r = 0; r < rect.height; r++) {
        for (let x = 0; x < width; x++) {
          const i = r * width + x, v = rows[i] / median[colors[(((y + r) & 1) << 1) | (x & 1)]];
          // A dead pixel in the flat says nothing about the light, so it changes nothing.
          rows[i] = v > 0 ? Math.max(FLAT_FLOOR, v) : 1;
        }
      }
      file.writeRect(0, rect, rows);
    }
  } finally { file.close(); }
  return true;
}
