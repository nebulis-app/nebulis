import fs from 'fs';
import { parseFitsHeader } from './fitsParser.js';

/** Enough header for the OBJECT card of anything a camera or an editor writes. */
const HEADER_BYTES = 4 * 2880;

/** The OBJECT a FITS file's header names, or null when it names none or cannot be read. */
export function fitsObjectName(file: string): string | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, 'r');
    const buffer = Buffer.alloc(HEADER_BYTES);
    const read = fs.readSync(fd, buffer, 0, HEADER_BYTES, 0);
    const value = parseFitsHeader(buffer.subarray(0, read)).values.OBJECT;
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  } catch {
    return null;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}
