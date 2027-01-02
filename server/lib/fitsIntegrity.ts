/**
 * Is a FITS file whole? Judged from its header and its size alone, so importing never reads the pixels.
 *
 * Only a file that is certainly broken is named. Anything unusual, and any read that fails, passes: the file may be fine,
 * and a file left out of an import is one the person has to go and find.
 */
import fs from 'fs';
import { withDeadline } from './deadline.js';
import { parseFitsHeader } from './fitsParser.js';

export type FitsProblem = 'empty' | 'not-fits' | 'truncated';

const BLOCK = 2880;
/** A stalled network mount must not hold up the import. */
const DEADLINE_MS = 30_000;
/** A header longer than this (about 13,000 cards) is not judged. */
const MAX_HEADER_BLOCKS = 360;
const BITPIX = new Set([8, 16, 32, 64, -32, -64]);

export const isFitsFileName = (name: string): boolean => /\.f(?:it|its|ts)$/i.test(name);

/**
 * A FITS file the index has read and found to hold nothing, so it counts as no frame, no time and no picture. A size
 * that has not been read yet (no `mtimeMs`, which leaves `bytes` at 0) says nothing about the file.
 */
export function isEmptyFits(name: string, stat: { size: number } | undefined): boolean {
  return stat?.size === 0 && isFitsFileName(name);
}

/** The offset just past the END card in `block`, or -1. */
function endOfCards(block: Buffer): number {
  for (let off = 0; off + 80 <= block.length; off += 80) {
    if (block.toString('ascii', off, off + 8) === 'END     ') return off + 80;
  }
  return -1;
}

/** Bytes of pixels (and table heap) the primary header says follow it, or null when it does not say in a usual way. */
function dataBytes(values: Record<string, string | number | boolean>): number | null {
  const count = (key: string, fallback?: number): number | null => {
    const v = values[key] ?? fallback;
    return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;
  };
  const bitpix = values.BITPIX;
  const naxis = count('NAXIS');
  if (values.SIMPLE !== true || values.GROUPS === true || typeof bitpix !== 'number' || !BITPIX.has(bitpix)) return null;
  if (naxis === null || naxis > 999) return null;
  if (naxis === 0) return 0;
  let pixels = 1;
  for (let i = 1; i <= naxis; i++) {
    const size = count(`NAXIS${i}`);
    if (size === null) return null;
    pixels *= size;
  }
  const pcount = count('PCOUNT', 0);
  const gcount = count('GCOUNT', 1);
  if (pcount === null || gcount === null) return null;
  return (Math.abs(bitpix) / 8) * gcount * (pcount + pixels);
}

/** What is certainly wrong with the file at `file`, or null. */
export async function fitsProblem(file: string): Promise<FitsProblem | null> {
  return withDeadline(judge(file), DEADLINE_MS, 'fits header').catch(() => null);
}

async function judge(file: string): Promise<FitsProblem | null> {
  let handle: fs.promises.FileHandle | null = null;
  try {
    handle = await fs.promises.open(file, 'r');
    const { size } = await handle.stat();
    if (size === 0) return 'empty';

    const blocks: Buffer[] = [];
    for (let i = 0; i < MAX_HEADER_BLOCKS; i++) {
      const want = Math.min(BLOCK, size - i * BLOCK);
      if (want <= 0) return 'truncated';
      const block = Buffer.alloc(want);
      const { bytesRead } = await handle.read(block, 0, want, i * BLOCK);
      if (bytesRead < want) return null; // a short read says nothing about the file
      if (i === 0) {
        if (block[0] === 0x1f && block[1] === 0x8b) return null; // gzip
        if (!'SIMPLE  '.startsWith(block.toString('ascii', 0, 8))) return 'not-fits';
      }
      blocks.push(block);
      const end = endOfCards(block);
      if (end < 0) continue;
      const data = dataBytes(parseFitsHeader(Buffer.concat(blocks)).values);
      if (data === null) return null;
      // Some writers leave out the padding after the last pixel, so only the pixels themselves are required.
      const needed = data > 0 ? (i + 1) * BLOCK + data : i * BLOCK + end;
      return size < needed ? 'truncated' : null;
    }
    return null;
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => { /* nothing to do about a failed close */ });
  }
}
