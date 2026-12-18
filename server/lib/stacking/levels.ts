/** A frame's sky level and noise per color, so frames under a changing sky are brought to one level before they are averaged. */
import { patternColors } from './debayer.js';
import { medianOf } from './numeric.js';
import type { PixelSource } from './types.js';

export interface ChannelLevels { median: number[]; spread: number[] }
export type ChannelMap = { gain: number; offset: number }[];

const STRIDE = 8;

/** Median and 1.4826 x median absolute deviation per color, from a sparse grid of 2 x 2 cells. */
export function measureLevels(frame: PixelSource): ChannelLevels {
  const { width, height, bayer, channels } = frame.info;
  const colors = bayer ? patternColors(bayer) : [0, 0, 0, 0];
  const room = 4 * Math.ceil(width / STRIDE) * Math.ceil(height / STRIDE);
  const samples = Array.from({ length: channels }, () => new Float32Array(room)), counts = new Array<number>(channels).fill(0);
  const pair = new Float32Array(width * 2);
  for (let y = 0; y + 1 < height; y += STRIDE) {
    frame.read({ x: 0, y, width, height: 2 }, pair);
    for (let x = 0; x + 1 < width; x += STRIDE) {
      for (let k = 0; k < 4; k++) {
        const c = colors[k];
        samples[c][counts[c]++] = pair[(k >> 1) * width + x + (k & 1)];
      }
    }
  }
  const median: number[] = [], spread: number[] = [];
  for (let c = 0; c < channels; c++) {
    const n = counts[c], m = medianOf(samples[c], n);
    for (let i = 0; i < n; i++) samples[c][i] = Math.abs(samples[c][i] - m);
    median.push(m);
    spread.push(Math.max(1e-3, 1.4826 * medianOf(samples[c], n)));
  }
  return { median, spread };
}

/**
 * Brings a frame's sky and noise to the reference's. The gain is held within a factor of two: a nebula filling the frame makes
 * one frame's spread differ from the next for reasons that are not the sky. Kept for the comparison with the Swift engine.
 */
export function mapByNoise(frame: ChannelLevels, reference: ChannelLevels): ChannelMap {
  return frame.median.map((m, c) => {
    const gain = Math.min(2, Math.max(0.5, reference.spread[c] / frame.spread[c]));
    return { gain, offset: reference.median[c] - m * gain };
  });
}
