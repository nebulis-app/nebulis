/**
 * Minimal JPEG EXIF reader — extracts DateTimeOriginal (tag 0x9003) from the
 * EXIF APP1 header using only Node built-ins.
 *
 * Reads at most the first 64 KB of a file, which is always enough for EXIF.
 * Both functions return 'YYYY-MM-DD' or null; they never throw.
 */

import fs from 'node:fs';

const MAX_HEADER_BYTES = 65536;

/** Read DateTimeOriginal from a JPEG file on disk (reads first 64 KB only). */
export function exifDateFromFile(filePath: string): string | null {
  return exifDateTimeFromFile(filePath)?.date ?? null;
}

/** DateTimeOriginal as a date and, when written, an HHMMSS time: the time decides which observing night it is. */
export interface ExifDateTime { date: string; time: string | null }

export function exifDateTimeFromFile(filePath: string): ExifDateTime | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.allocUnsafe(MAX_HEADER_BYTES);
    const n = fs.readSync(fd, buf, 0, MAX_HEADER_BYTES, 0);
    return exifDateTimeFromBuffer(buf.subarray(0, n));
  } catch {
    return null;
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

/**
 * Extract DateTimeOriginal from a Buffer containing (part of) a JPEG.
 * Passing the full download buffer works — EXIF is always near the start.
 */
export function exifDateFromBuffer(buf: Buffer): string | null {
  return exifDateTimeFromBuffer(buf)?.date ?? null;
}

function exifDateTimeFromBuffer(buf: Buffer): ExifDateTime | null {
  if (buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8) return null;

  let pos = 2;
  while (pos + 4 <= buf.length) {
    if (buf[pos] !== 0xFF) return null;
    const marker = buf[pos + 1];
    if (marker === 0xDA) return null; // Start of scan — no more header markers

    const segLen = buf.readUInt16BE(pos + 2);
    if (segLen < 2) return null;

    if (
      marker === 0xE1 &&
      pos + 10 <= buf.length &&
      buf.toString('ascii', pos + 4, pos + 8) === 'Exif' &&
      buf[pos + 8] === 0 && buf[pos + 9] === 0
    ) {
      return parseTiff(buf, pos + 10);
    }

    pos += 2 + segLen;
  }
  return null;
}

// ── TIFF/EXIF internals ──────────────────────────────────────────────────────

function parseTiff(buf: Buffer, tiffStart: number): ExifDateTime | null {
  if (tiffStart + 8 > buf.length) return null;

  const order = buf.toString('ascii', tiffStart, tiffStart + 2);
  if (order !== 'II' && order !== 'MM') return null;
  const le = order === 'II';

  const r16 = le
    ? (o: number) => buf.readUInt16LE(o)
    : (o: number) => buf.readUInt16BE(o);
  const r32 = le
    ? (o: number) => buf.readUInt32LE(o)
    : (o: number) => buf.readUInt32BE(o);

  if (r16(tiffStart + 2) !== 0x002A) return null;

  const ifd0Off = r32(tiffStart + 4);
  const exifIfdOff = ifdLongValue(buf, tiffStart + ifd0Off, r16, r32, 0x8769);
  if (exifIfdOff === null) return null;

  return ifdAsciiValue(buf, tiffStart, tiffStart + exifIfdOff, r16, r32, 0x9003);
}

function ifdLongValue(
  buf: Buffer, ifdStart: number,
  r16: (o: number) => number, r32: (o: number) => number,
  tag: number,
): number | null {
  if (ifdStart + 2 > buf.length) return null;
  const count = r16(ifdStart);
  for (let i = 0; i < count; i++) {
    const e = ifdStart + 2 + i * 12;
    if (e + 12 > buf.length) break;
    if (r16(e) === tag) return r32(e + 8);
  }
  return null;
}

function ifdAsciiValue(
  buf: Buffer, tiffStart: number, ifdStart: number,
  r16: (o: number) => number, r32: (o: number) => number,
  tag: number,
): ExifDateTime | null {
  if (ifdStart + 2 > buf.length) return null;
  const count = r16(ifdStart);
  for (let i = 0; i < count; i++) {
    const e = ifdStart + 2 + i * 12;
    if (e + 12 > buf.length) break;
    if (r16(e) !== tag) continue;
    if (r16(e + 2) !== 2) return null; // Must be ASCII type

    const len = r32(e + 4);
    const valOrOff = r32(e + 8);
    const dataStart = len <= 4 ? e + 8 : tiffStart + valOrOff;
    if (dataStart + len > buf.length) return null;

    const raw = buf.toString('ascii', dataStart, dataStart + len - 1); // strip null terminator
    const m = raw.match(/^(\d{4}):(\d{2}):(\d{2})(?: ([01]\d|2[0-3]):([0-5]\d):([0-5]\d))?/);
    if (!m || m[1] === '0000') return null;
    // DateTimeOriginal is written by the camera, so the components are only
    // shape-checked by the regex above: "2024:02:30" would otherwise leave this
    // module as a real-looking session date and be baked into the canonical
    // filename by importNaming.ts. Re-derive through Date and reject anything it
    // has to roll over. Kept local (rather than sharing telescopeFiles'
    // helper) because this module must stay a dependency-free leaf: importing
    // telescopeFiles would pull the settings/DB layer in behind it.
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const probe = new Date(Date.UTC(year, month - 1, day));
    if (
      probe.getUTCFullYear() !== year ||
      probe.getUTCMonth() !== month - 1 ||
      probe.getUTCDate() !== day
    ) {
      return null;
    }
    return { date: `${m[1]}-${m[2]}-${m[3]}`, time: m[4] ? `${m[4]}${m[5]}${m[6]}` : null };
  }
  return null;
}
