import net from 'node:net';
import zlib from 'node:zlib';

/** The Seestar's imaging port: it answers `get_stacked_img` with the picture its own app is stacking. */
export const IMAGING_PORT = 4800;
/** The wide-angle camera's imaging port. It speaks the same framing as the main camera's. */
export const WIDE_IMAGING_PORT = 4804;

const HEADER_BYTES = 80;
/** Replies smaller than this carry no picture (an acknowledgment, or "nothing stacked yet"). */
const MIN_PICTURE_BYTES = 1000;
const MAX_ZIP_BYTES = 120 * 1024 * 1024;
const MAX_RAW_BYTES = 200 * 1024 * 1024;

export interface ScopeStack {
  width: number;
  height: number;
  /** 16-bit samples as the scope sends them: width x height x 3 (R, G, B interleaved) or width x height (a Bayer mosaic). */
  raw: Buffer;
  channels: 3 | 1;
}

/** A picture the firmware already stretched and encoded. Its real size is inside the JPEG; the header's may be zero. */
export interface ScopeJpeg {
  jpeg: Buffer;
}

export type ScopePicture = ScopeStack | ScopeJpeg;

export const isScopeJpeg = (picture: ScopePicture): picture is ScopeJpeg => 'jpeg' in picture;

export class ScopeStackError extends Error {}

/** The magic number every image frame starts with. */
const FRAME_MAGIC = 0x03c3;
const MAX_HEADER_BYTES = 4096;
/** The image type the firmware gives a picture it has stretched and encoded as a JPEG. */
const IMAGE_TYPE_JPEG = 4;
/** The picture the scope's own app is building, and the one it is looking at right now. */
export const STACKED_IMAGE = 'get_stacked_img';
export const CURRENT_IMAGE = 'get_current_img';

/** Turns a complete payload into a picture, or says why it cannot. */
function pictureFromPayload(payload: Buffer, imageType: number, width: number, height: number): ScopePicture {
  if (imageType === IMAGE_TYPE_JPEG || (payload[0] === 0xff && payload[1] === 0xd8)) {
    return { jpeg: Buffer.from(payload) };
  }
  const raw = payload[0] === 0x50 && payload[1] === 0x4b ? readSingleEntryZip(payload) : Buffer.from(payload);
  const planes = raw.length === width * height * 6 ? 3 : raw.length === width * height * 2 ? 1 : 0;
  if (!planes || width < 16 || height < 16) throw new ScopeStackError(`The picture has an unexpected size (${raw.length} bytes for ${width} by ${height}).`);
  return { width, height, raw, channels: planes };
}

/**
 * A frame reader that consumes the stream as it arrives instead of re-scanning everything it has seen. It keeps only the small prefix it
 * has not parsed yet, and copies a picture's payload once, straight into its final buffer, so a 50 MB reply costs one pass rather than
 * one copy per network chunk. Text replies (an acknowledgment, a refusal) can sit between frames and are skipped, and a stream that does
 * not start at a frame is resynchronized on the magic number rather than trusted.
 * Header: magic at 0, header size at 4, payload size at 6, image type at 13, width at 16, height at 18, all big endian.
 */
class FrameStream {
  /** Bytes not yet resolved into a header: a JSON line, noise, or an incomplete header. Never the payload. */
  private scan = Buffer.alloc(0);
  private payload: Buffer | null = null;
  private filled = 0;
  private width = 0;
  private height = 0;
  private imageType = 0;
  private settled = false;

  /**
   * Feeds one network chunk. Returns `{ picture }` once the reply is complete (`null` when the scope has nothing to give), or undefined
   * while more bytes are needed.
   */
  push(chunk: Buffer): { picture: ScopePicture | null } | undefined {
    if (this.settled) return undefined;
    let rest = chunk;
    if (this.payload) {
      const take = Math.min(this.payload.length - this.filled, rest.length);
      rest.copy(this.payload, this.filled, 0, take);
      this.filled += take;
      rest = rest.subarray(take);
      if (this.filled < this.payload.length) return undefined;
      const payload = this.payload;
      this.payload = null;
      this.settled = true;
      return { picture: pictureFromPayload(payload, this.imageType, this.width, this.height) };
    }

    // The prefix is small (a JSON line, a little noise, an 80-byte header); appending it is not the cost of the picture.
    if (this.scan.length === 0) this.scan = Buffer.from(rest);
    else if (rest.length > 0) this.scan = Buffer.concat([this.scan, rest]);

    let at = 0;
    for (;;) {
      if (at >= this.scan.length) {
        this.scan = Buffer.alloc(0);
        return undefined;
      }
      if (this.scan[at] === 0x7b) { // "{": a JSON line
        const newline = this.scan.indexOf(0x0a, at);
        if (newline < 0) {
          this.scan = this.scan.subarray(at);
          return undefined;
        }
        at = newline + 1;
        continue;
      }
      if (at + 2 > this.scan.length) {
        this.scan = this.scan.subarray(at);
        return undefined;
      }
      if (this.scan.readUInt16BE(at) !== FRAME_MAGIC) {
        at++;
        continue;
      }
      break;
    }

    if (this.scan.length - at < HEADER_BYTES) {
      this.scan = this.scan.subarray(at);
      return undefined;
    }
    const declared = this.scan.readUInt16BE(at + 4);
    const headerSize = declared >= 34 && declared <= MAX_HEADER_BYTES ? declared : HEADER_BYTES;
    const size = this.scan.readUInt32BE(at + 6);
    const imageType = this.scan[at + 13];
    const width = this.scan.readUInt16BE(at + 16);
    const height = this.scan.readUInt16BE(at + 18);
    // An acknowledgment, or "nothing to give": the scope is not stacking. Its body is not worth waiting for.
    if (size < MIN_PICTURE_BYTES) {
      this.scan = Buffer.alloc(0);
      this.settled = true;
      return { picture: null };
    }
    if (size > MAX_ZIP_BYTES) throw new ScopeStackError('The telescope sent a picture larger than expected.');
    if (this.scan.length - at < headerSize) {
      this.scan = this.scan.subarray(at);
      return undefined;
    }

    const payload = Buffer.allocUnsafe(size);
    const from = at + headerSize;
    const take = Math.min(size, this.scan.length - from);
    this.scan.copy(payload, 0, from, from + take);
    this.scan = Buffer.alloc(0);
    this.width = width;
    this.height = height;
    this.imageType = imageType;
    this.filled = take;
    if (take < size) {
      this.payload = payload;
      return undefined;
    }
    this.settled = true;
    return { picture: pictureFromPayload(payload, imageType, width, height) };
  }
}

/** One request on one short-lived connection: the scope serves one reply and the picture is tens of megabytes, so nothing is kept open. */
function requestPicture(host: string, port: number, method: string, timeoutMs: number): Promise<ScopePicture | null> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (err: Error | null, value: ScopePicture | null = null): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err); else resolve(value);
    };
    socket.setTimeout(timeoutMs, () => finish(new ScopeStackError('The telescope did not send its picture in time.')));
    socket.on('error', err => finish(new ScopeStackError(`Could not reach the telescope's imaging port: ${err.message}`)));
    socket.on('connect', () => socket.write(`{"id": 23, "method": "${method}"}\r\n`));
    const stream = new FrameStream();
    let received = 0;
    socket.on('data', data => {
      received += data.length;
      // A host that is not the telescope (or a damaged reply) could otherwise grow this without limit.
      if (received > MAX_ZIP_BYTES + HEADER_BYTES + 65536) {
        finish(new ScopeStackError('The picture is larger than expected.'));
        return;
      }
      try {
        const got = stream.push(data);
        if (got) finish(null, got.picture);
      } catch (err) {
        finish(err instanceof Error ? err : new ScopeStackError(String(err)));
      }
    });
    socket.on('close', () => finish(new ScopeStackError('The telescope closed the connection before sending its picture.')));
  });
}

export interface FetchScopeOptions {
  /** What to ask for when the first request has no picture to give. The live view uses the current frame, as the Mac app does. */
  fallback?: string;
  method?: string;
}

/**
 * Asks the scope for the stack it is building and returns it, or null when it has none to give. With a `fallback`, a scope that is not
 * stacking is asked for the frame it is looking at instead, so the view shows what it sees even when nothing is being stacked.
 * The reply is a frame (see `readFrame`) holding a zip of raw pixels, raw pixels, or a finished JPEG. The stacked picture's format is
 * the one Seestar_alp's imager reads.
 */
export async function fetchScopeStack(host: string, timeoutMs = 45_000, port = IMAGING_PORT, options: FetchScopeOptions = {}): Promise<ScopePicture | null> {
  const first = await requestPicture(host, port, options.method ?? STACKED_IMAGE, timeoutMs);
  if (first || !options.fallback) return first;
  return requestPicture(host, port, options.fallback, Math.min(timeoutMs, 20_000));
}

/**
 * The bytes of the one entry in a zip. Sizes come from the central directory (the local header may leave them zero when the
 * writer streamed), and both the packed and the unpacked size are capped so a damaged reply cannot fill memory.
 */
export function readSingleEntryZip(zip: Buffer): Buffer {
  if (zip.length < 22 || zip.readUInt32LE(0) !== 0x04034b50) throw new ScopeStackError('The picture is not a zip file.');
  // End of central directory: the last 22+ bytes, searched backwards past an optional comment.
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65535); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ScopeStackError('The picture zip is incomplete.');
  const count = zip.readUInt16LE(eocd + 10);
  const dirOffset = zip.readUInt32LE(eocd + 16);
  if (count < 1 || dirOffset + 46 > zip.length || zip.readUInt32LE(dirOffset) !== 0x02014b50) throw new ScopeStackError('The picture zip is damaged.');
  const method = zip.readUInt16LE(dirOffset + 10);
  const packed = zip.readUInt32LE(dirOffset + 20);
  const unpacked = zip.readUInt32LE(dirOffset + 24);
  const localOffset = zip.readUInt32LE(dirOffset + 42);
  if (unpacked > MAX_RAW_BYTES || unpacked === 0xffffffff || packed === 0xffffffff) throw new ScopeStackError('The picture is larger than expected.');
  if (localOffset + 30 > zip.length || zip.readUInt32LE(localOffset) !== 0x04034b50) throw new ScopeStackError('The picture zip is damaged.');
  const start = localOffset + 30 + zip.readUInt16LE(localOffset + 26) + zip.readUInt16LE(localOffset + 28);
  if (start + packed > zip.length) throw new ScopeStackError('The picture zip is incomplete.');
  const data = zip.subarray(start, start + packed);
  if (method === 0) return Buffer.from(data);
  if (method !== 8) throw new ScopeStackError('The picture zip uses a compression this reader does not know.');
  const out = zlib.inflateRawSync(data, { maxOutputLength: unpacked + 1 });
  if (out.length !== unpacked) throw new ScopeStackError('The picture zip did not unpack to the size it declares.');
  return out;
}

/**
 * Whether the scope has a stack to give right now, which means its own app is imaging. Reads only the reply's 80 byte header and
 * hangs up, so it costs a moment, not the 35 MB picture. False on any failure to reach it.
 */
export function scopeIsStacking(host: string, timeoutMs = 20_000, port = IMAGING_PORT): Promise<boolean> {
  return new Promise(resolve => {
    const socket = net.createConnection({ host, port });
    let received = Buffer.alloc(0);
    const finish = (value: boolean): void => { socket.destroy(); resolve(value); };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.on('error', () => finish(false));
    socket.on('connect', () => socket.write('{"id": 23, "method": "get_stacked_img"}\r\n'));
    socket.on('data', data => {
      received = Buffer.concat([received, data]);
      if (received.length >= HEADER_BYTES) finish(received.readUInt32BE(6) >= MIN_PICTURE_BYTES);
    });
  });
}
