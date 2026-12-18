/**
 * Reads one raw sub-frame a rectangle at a time, so a stack never holds a whole frame it does not need.
 * Synchronous on purpose: it only runs in the stacking workers.
 */
import fs from 'fs';
import path from 'path';
import { parseFitsHeader } from '../fitsParser.js';
import { StackingError, type BayerPattern, type FrameInfo, type PixelSource, type Rect, type RowOrder } from './types.js';

const BLOCK = 2880;
const MAX_HEADER_BLOCKS = 200;
const MAX_SIDE = 65_536;
const PATTERNS: readonly BayerPattern[] = ['RGGB', 'BGGR', 'GRBG', 'GBRG'];

const isFormat = (v: unknown): v is FrameInfo['bitpix'] => v === 8 || v === 16 || v === 32 || v === -32 || v === -64;
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const number = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** The header blocks up to and including the one holding END, or null when there is no END. */
function readHeader(fd: number): Buffer | null {
  let header = Buffer.alloc(0);
  for (let block = 0; block < MAX_HEADER_BLOCKS; block++) {
    const next = Buffer.alloc(BLOCK);
    if (fs.readSync(fd, next, 0, BLOCK, block * BLOCK) < BLOCK) return null;
    header = Buffer.concat([header, next]);
    for (let at = 0; at < BLOCK; at += 80) if (next.toString('latin1', at, at + 8) === 'END     ') return header;
  }
  return null;
}

function parseInfo(fd: number, name: string): FrameInfo {
  const header = readHeader(fd);
  if (!header) throw new StackingError('invalidFits', `${name}: the header never ends`);
  const v = parseFitsHeader(header).values;
  const naxis = number(v.NAXIS);
  if (!(naxis === 2 || (naxis === 3 && number(v.NAXIS3) === 1))) throw new StackingError('unsupported', `${name}: not a single-plane picture`);
  if (!isFormat(v.BITPIX)) throw new StackingError('unsupported', `${name}: BITPIX ${String(v.BITPIX)}`);
  const width = number(v.NAXIS1) ?? 0, height = number(v.NAXIS2) ?? 0;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) {
    throw new StackingError('invalidFits', `${name}: impossible image size`);
  }
  if (fs.fstatSync(fd).size < header.length + width * height * (Math.abs(v.BITPIX) / 8)) {
    throw new StackingError('invalidFits', `${name}: the pixel data is shorter than the header says`);
  }
  // BAYERPAT is used as written for every maker, the Seestar included (see BayerPattern in the Swift package).
  const named = text(v.BAYERPAT)?.toUpperCase();
  const bayer = PATTERNS.find(p => p === named) ?? null;
  const order = text(v.ROWORDER)?.toUpperCase();
  const rowOrder: RowOrder | null = order === 'TOP-DOWN' || order === 'BOTTOM-UP' ? order : null;
  return {
    width, height, bitpix: v.BITPIX, bzero: number(v.BZERO) ?? 0, bscale: number(v.BSCALE) ?? 1,
    bayer, channels: bayer ? 3 : 1, exposureSec: number(v.EXPTIME) ?? number(v.EXPOSURE),
    dateObs: text(v['DATE-OBS']), object: text(v.OBJECT), rowOrder, dataOffset: header.length,
  };
}

export class FrameReader implements PixelSource {
  readonly path: string;
  readonly info: FrameInfo;
  private readonly fd: number;
  private scratch = Buffer.alloc(0);

  private constructor(file: string, fd: number, info: FrameInfo) {
    this.path = file;
    this.fd = fd;
    this.info = info;
  }

  static open(file: string): FrameReader {
    const name = path.basename(file);
    let fd: number;
    try { fd = fs.openSync(file, 'r'); }
    catch (err) { throw new StackingError('frameGone', `${name}: ${message(err)}`); }
    try {
      return new FrameReader(file, fd, parseInfo(fd, name));
    } catch (err) {
      fs.closeSync(fd);
      throw err instanceof StackingError ? err : new StackingError('frameGone', `${name}: ${message(err)}`);
    }
  }

  /** The rectangle's pixels as floats, row by row. It must lie inside the frame. */
  read(rect: Rect, into: Float32Array): void {
    const { width, height, bitpix, dataOffset } = this.info;
    if (rect.x < 0 || rect.y < 0 || rect.x + rect.width > width || rect.y + rect.height > height) throw new RangeError('rectangle outside the frame');
    const bpp = Math.abs(bitpix) / 8;
    // A wide rectangle is read in one go; a narrow one row by row, so a tile does not pull in whole rows.
    if (rect.width * 2 >= width) {
      const rowBytes = width * bpp;
      const buf = this.fill(dataOffset + rect.y * rowBytes, rect.height * rowBytes);
      for (let r = 0; r < rect.height; r++) this.decode(buf, r * rowBytes + rect.x * bpp, into, r * rect.width, rect.width);
    } else {
      for (let r = 0; r < rect.height; r++) {
        const buf = this.fill(dataOffset + ((rect.y + r) * width + rect.x) * bpp, rect.width * bpp);
        this.decode(buf, 0, into, r * rect.width, rect.width);
      }
    }
  }

  private fill(position: number, bytes: number): Buffer {
    if (this.scratch.length < bytes) this.scratch = Buffer.alloc(bytes);
    let got = 0;
    try {
      while (got < bytes) {
        const n = fs.readSync(this.fd, this.scratch, got, bytes - got, position + got);
        if (n === 0) break;
        got += n;
      }
    } catch (err) {
      throw new StackingError('frameGone', `${path.basename(this.path)}: ${message(err)}`);
    }
    if (got < bytes) throw new StackingError('frameGone', `${path.basename(this.path)}: the file ended early`);
    return this.scratch;
  }

  private decode(buf: Buffer, from: number, out: Float32Array, at: number, n: number): void {
    const { bitpix, bscale, bzero } = this.info;
    if (bitpix === 16) {
      for (let i = 0, b = from; i < n; i++, b += 2) out[at + i] = (((buf[b] << 24) >> 16) | buf[b + 1]) * bscale + bzero;
    } else if (bitpix === 8) {
      for (let i = 0; i < n; i++) out[at + i] = buf[from + i] * bscale + bzero;
    } else if (bitpix === 32) {
      for (let i = 0; i < n; i++) out[at + i] = buf.readInt32BE(from + i * 4) * bscale + bzero;
    } else if (bitpix === -32) {
      for (let i = 0; i < n; i++) out[at + i] = buf.readFloatBE(from + i * 4) * bscale + bzero;
    } else {
      for (let i = 0; i < n; i++) out[at + i] = buf.readDoubleBE(from + i * 8) * bscale + bzero;
    }
  }

  close(): void { fs.closeSync(this.fd); }
}

/** Keeps a limited number of files open, closing the one used longest ago: a long night has more frames than a process may hold open. */
export class ReaderCache {
  private readonly open = new Map<string, FrameReader>();
  private readonly limit: number;
  constructor(limit = 64) { this.limit = limit; }

  get(file: string): FrameReader {
    const held = this.open.get(file);
    if (held) {
      this.open.delete(file);
      this.open.set(file, held);
      return held;
    }
    if (this.open.size >= this.limit) {
      const oldest = this.open.entries().next().value;
      if (oldest) { this.open.delete(oldest[0]); oldest[1].close(); }
    }
    const reader = FrameReader.open(file);
    this.open.set(file, reader);
    return reader;
  }

  closeAll(): void {
    for (const r of this.open.values()) r.close();
    this.open.clear();
  }
}
