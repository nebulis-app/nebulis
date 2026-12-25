/**
 * Runs the owner's own StarNet command-line program (it is not shipped with Nebulis; its license does not allow that).
 * StarNet reads and writes TIFF. The stretch before it and the star layer after it are worked out in the image worker
 * (starnetStretch.ts); this file only moves pictures between raw 16-bit values and TIFF, which sharp does off the main thread.
 */
import fs from 'fs';
import path from 'path';
import { runTool } from './runTool.js';
import sharp from '../sharp-optional.js';
import type { StarnetStretch } from './starnetStretch.js';

/** Without a graphics processor StarNet takes minutes on a large stack. */
const TIMEOUT_MS = 30 * 60_000;

/** The 16-bit values of a raw file, as written by the worker. */
async function readRaw(file: string): Promise<Uint16Array> {
  const bytes = await fs.promises.readFile(file);
  // A view needs an even start; copy when the buffer does not have one.
  return bytes.byteOffset % 2 ? new Uint16Array(Uint8Array.from(bytes).buffer) : new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
}

export async function writeStarnetTiff(raw: string, meta: StarnetStretch, tiff: string): Promise<void> {
  const data = await readRaw(raw);
  await sharp(data, { raw: { width: meta.paddedWidth, height: meta.paddedHeight, channels: meta.channels as 1 | 3 } })
    .toColourspace(meta.channels === 3 ? 'rgb16' : 'grey16')
    .tiff({ compression: 'none' })
    .toFile(tiff);
}

/** StarNet's picture as raw 16-bit values in `raw`, and how many colors it has. */
export async function readStarnetTiff(tiff: string, raw: string): Promise<number> {
  // Without naming the 16-bit colorspace sharp reads the file through 8 bits and loses the low byte.
  const { channels } = await sharp(tiff).metadata();
  const gray = (channels ?? 3) < 3;
  const { data, info } = await sharp(tiff)
    .removeAlpha()
    .toColourspace(gray ? 'grey16' : 'rgb16')
    .raw({ depth: 'ushort' })
    .toBuffer({ resolveWithObject: true });
  await fs.promises.writeFile(raw, data);
  return info.channels;
}

async function attempt(program: string, args: string[], output: string, signal?: AbortSignal): Promise<string | null> {
  // StarNet looks for its model files next to itself, so it runs in its own folder.
  const { error, stderr } = await runTool(program, args, { timeout: TIMEOUT_MS, cwd: path.dirname(program) }, signal);
  if (fs.existsSync(output) && !signal?.aborted) return null;
  return stderr.trim().split('\n').slice(-4).join(' | ') || error?.message || 'no output file';
}

/**
 * Takes the stars out of `input` (a TIFF) into `output`. StarNet 2 takes `-i` and `-o`; StarNet++ takes the two files in
 * order. The form that fits the program's name goes first, the other if it wrote nothing.
 */
export async function removeStarsWithStarnet(program: string, input: string, output: string, signal?: AbortSignal): Promise<void> {
  const flagged = ['-i', input, '-o', output];
  const plain = [input, output];
  const forms = /\+\+/.test(path.basename(program)) ? [plain, flagged] : [flagged, plain];
  const problems: string[] = [];
  for (const args of forms) {
    const problem = await attempt(program, args, output, signal);
    if (!problem) return;
    if (signal?.aborted) break;
    problems.push(problem);
  }
  throw new Error(`StarNet failed: ${problems.join(' / ')}`);
}
