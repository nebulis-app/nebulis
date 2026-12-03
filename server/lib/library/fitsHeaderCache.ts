/**
 * The FITS header keywords the stacking export plan reads, saved per file. On a network library each header is a round
 * trip, and a night can be hundreds of frames: read without blocking the server, and only once for a file whose size
 * and date have not changed.
 */
import fs from 'fs';
import db from '../db.js';
import { parseFitsHeader } from '../fitsParser.js';

export type HeaderValues = Record<string, string | number | boolean>;

const HEADER_BYTES = 2880 * 10;

/** The keywords the plan uses. Add one here and bump {@link KEYS_VERSION}, or saved files would never gain it. */
const KEYS = [
  'NAXIS1', 'NAXIS2', 'XPIXSZ', 'PIXSIZE1', 'XBINNING', 'INSTRUME', 'TELESCOP', 'PROC', 'CALSTAT',
  'EXPTIME', 'EXPOSURE', 'GAIN', 'CCD-TEMP', 'TEMPERAT', 'FILTER',
  'CREATOR', 'FOCALLEN', 'OFFSET', 'BLKLEVEL', 'ROTATOR',
];
const KEYS_VERSION = 2;

const getStmt = db.prepare<[string], { bytes: number; mtimeMs: number; version: number; keywords: string }>(
  'SELECT bytes, mtimeMs, version, keywords FROM fitsHeaderCache WHERE path = ?',
);
const putStmt = db.prepare(
  'INSERT OR REPLACE INTO fitsHeaderCache (path, bytes, mtimeMs, version, keywords) VALUES (?, ?, ?, ?, ?)',
);

/** The primary header's keywords from the file, or null when it cannot be read. */
async function readHeader(abs: string): Promise<HeaderValues | null> {
  try {
    const handle = await fs.promises.open(abs, 'r');
    try {
      const buf = Buffer.alloc(HEADER_BYTES);
      const { bytesRead } = await handle.read(buf, 0, HEADER_BYTES, 0);
      const all = parseFitsHeader(buf.subarray(0, bytesRead)).values;
      const kept: HeaderValues = {};
      for (const key of KEYS) if (all[key] !== undefined) kept[key] = all[key];
      return kept;
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

/** The saved keywords of a file, read again when `stamp` (its size and modification time) has changed. Empty when it
 *  has none or cannot be read; a failed read is not saved. */
export async function headerValuesOf(abs: string, stamp: { size: number; mtimeMs: number }): Promise<HeaderValues> {
  const mtimeMs = Math.floor(stamp.mtimeMs);
  const saved = getStmt.get(abs);
  if (saved && saved.bytes === stamp.size && saved.mtimeMs === mtimeMs && saved.version === KEYS_VERSION) {
    return JSON.parse(saved.keywords) as HeaderValues;
  }
  const values = await readHeader(abs);
  if (values === null) return {};
  putStmt.run(abs, stamp.size, mtimeMs, KEYS_VERSION, JSON.stringify(values));
  return values;
}

const getKeywordsStmt = db.prepare<[string, number], { keywords: string }>(
  'SELECT keywords FROM fitsHeaderCache WHERE path = ? AND version = ?',
);

/** The keywords already saved for a file, without reading it: for a list that must not open hundreds of files to show
 *  one field. Null when the file's header was never read. */
export function savedHeaderValues(abs: string): HeaderValues | null {
  const row = getKeywordsStmt.get(abs, KEYS_VERSION);
  return row ? (JSON.parse(row.keywords) as HeaderValues) : null;
}
