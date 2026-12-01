/**
 * Minimal read-only zip reader: list an archive from its central directory
 * and stream one entry, without ever unpacking the archive.
 *
 * A processing-project archive can run to several GB (masters, intermediate
 * XISF stages), so "unzip to a temp folder, then look" is not an option: it
 * would double the disk use and take minutes. The central directory at the
 * end of a zip is small and says where every entry lives, so listing costs a
 * few reads at the tail of the file, and serving one entry reads only that
 * entry's bytes.
 *
 * Written here rather than pulled in as a dependency: the repo only depends
 * on `archiver`, which writes zips and cannot read them, and the subset
 * needed (stored + deflate, Zip64, no encryption, no multi-disk) fits in this
 * file on top of Node's own zlib.
 */
import fs from 'fs';
import zlib from 'zlib';
import { Transform, type Readable, type TransformCallback } from 'stream';

const EOCD_SIG = 0x06054b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const EOCD_MIN = 22;
// The end record is followed by a comment of at most 65535 bytes, so it
// always sits within this distance of the end of the file.
const EOCD_SEARCH = EOCD_MIN + 0xffff;

/** A central directory past this is not a processing project: refuse it rather than allocate it. */
export const MAX_CENTRAL_DIRECTORY_BYTES = 64 * 1024 * 1024;
/** Entries past this are not listed; the archive itself still downloads whole. */
export const MAX_ZIP_ENTRIES = 50_000;

export const METHOD_STORED = 0;
export const METHOD_DEFLATE = 8;

export class ZipFormatError extends Error {}

export interface ZipEntry {
  /** The name exactly as stored in the archive (not yet checked for safety). */
  name: string;
  /** Uncompressed size in bytes, as the central directory declares it. */
  size: number;
  compressedSize: number;
  method: number;
  /** General-purpose flag bits; bit 0 marks an encrypted entry. */
  flags: number;
  localHeaderOffset: number;
  isDirectory: boolean;
}

export interface ZipDirectory {
  entries: ZipEntry[];
  /** True when the archive holds more than MAX_ZIP_ENTRIES and the rest were not read. */
  truncated: boolean;
}

async function readAt(fh: fs.promises.FileHandle, position: number, length: number): Promise<Buffer> {
  const buf = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await fh.read(buf, done, length - done, position + done);
    if (bytesRead === 0) throw new ZipFormatError('Unexpected end of archive');
    done += bytesRead;
  }
  return buf;
}

/** A 64-bit field read as a JS number. Sizes and offsets in a real archive stay far below 2^53. */
function u64(buf: Buffer, at: number): number {
  const v = buf.readBigUInt64LE(at);
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new ZipFormatError('Zip64 field out of range');
  return Number(v);
}

/** List every entry of a zip from its central directory alone. */
export async function readZipDirectory(filePath: string): Promise<ZipDirectory> {
  const fh = await fs.promises.open(filePath, 'r');
  try {
    const fileSize = (await fh.stat()).size;
    if (fileSize < EOCD_MIN) throw new ZipFormatError('Not a zip archive');

    const tailLen = Math.min(fileSize, EOCD_SEARCH);
    const tailStart = fileSize - tailLen;
    const tail = await readAt(fh, tailStart, tailLen);
    let eocd = -1;
    for (let i = tail.length - EOCD_MIN; i >= 0; i--) {
      if (tail.readUInt32LE(i) === EOCD_SIG) { eocd = i; break; }
    }
    if (eocd < 0) throw new ZipFormatError('Not a zip archive');

    let entryCount = tail.readUInt16LE(eocd + 10);
    let cdSize = tail.readUInt32LE(eocd + 12);
    let cdOffset = tail.readUInt32LE(eocd + 16);

    // Any field at its maximum means the real value lives in the Zip64 end
    // record, which a 3-4 GB archive with many entries routinely needs.
    if (entryCount === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      const locatorAt = tailStart + eocd - 20;
      if (locatorAt < 0) throw new ZipFormatError('Missing Zip64 locator');
      const locator = await readAt(fh, locatorAt, 20);
      if (locator.readUInt32LE(0) !== ZIP64_LOCATOR_SIG) throw new ZipFormatError('Missing Zip64 locator');
      const zip64At = u64(locator, 8);
      if (zip64At + 56 > fileSize) throw new ZipFormatError('Zip64 end record out of range');
      const rec = await readAt(fh, zip64At, 56);
      if (rec.readUInt32LE(0) !== ZIP64_EOCD_SIG) throw new ZipFormatError('Bad Zip64 end record');
      entryCount = u64(rec, 32);
      cdSize = u64(rec, 40);
      cdOffset = u64(rec, 48);
    }

    if (cdOffset + cdSize > fileSize) throw new ZipFormatError('Central directory out of range');
    if (cdSize > MAX_CENTRAL_DIRECTORY_BYTES) throw new ZipFormatError('Central directory too large');

    const cd = await readAt(fh, cdOffset, cdSize);
    const entries: ZipEntry[] = [];
    let p = 0;
    for (let n = 0; n < entryCount; n++) {
      if (entries.length >= MAX_ZIP_ENTRIES) return { entries, truncated: true };
      if (p + 46 > cd.length || cd.readUInt32LE(p) !== CENTRAL_SIG) throw new ZipFormatError('Bad central directory entry');
      const flags = cd.readUInt16LE(p + 8);
      const method = cd.readUInt16LE(p + 10);
      let compressedSize = cd.readUInt32LE(p + 20);
      let size = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      let localHeaderOffset = cd.readUInt32LE(p + 42);
      const nameStart = p + 46;
      const extraStart = nameStart + nameLen;
      const next = extraStart + extraLen + commentLen;
      if (next > cd.length) throw new ZipFormatError('Bad central directory entry');

      // Bit 11 says the name is UTF-8; without it the spec says CP437, which
      // only differs above ASCII, and latin1 keeps such names readable enough.
      const name = cd.toString(flags & 0x800 ? 'utf8' : 'latin1', nameStart, extraStart);

      // The Zip64 extra field carries, in this order, only the values whose
      // 32-bit slot above is saturated.
      for (let e = extraStart; e + 4 <= extraStart + extraLen;) {
        const id = cd.readUInt16LE(e);
        const len = cd.readUInt16LE(e + 2);
        if (id === 0x0001) {
          let q = e + 4;
          const end = q + len;
          if (size === 0xffffffff && q + 8 <= end) { size = u64(cd, q); q += 8; }
          if (compressedSize === 0xffffffff && q + 8 <= end) { compressedSize = u64(cd, q); q += 8; }
          if (localHeaderOffset === 0xffffffff && q + 8 <= end) { localHeaderOffset = u64(cd, q); }
          break;
        }
        e += 4 + len;
      }

      entries.push({
        name, size, compressedSize, method, flags, localHeaderOffset,
        isDirectory: name.endsWith('/'),
      });
      p = next;
    }
    return { entries, truncated: false };
  } finally {
    await fh.close();
  }
}

/** True when the entry's bytes can be served: not encrypted, stored or deflated. */
export function isReadableEntry(entry: ZipEntry): boolean {
  return !entry.isDirectory
    && (entry.flags & 0x1) === 0
    && (entry.method === METHOD_STORED || entry.method === METHOD_DEFLATE);
}

/** Fails the stream once more bytes come out than the central directory
 *  declared, so a forged size cannot turn a small preview into a zip bomb. */
class SizeLimit extends Transform {
  private seen = 0;
  constructor(private readonly limit: number) { super(); }
  _transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback): void {
    this.seen += chunk.length;
    if (this.seen > this.limit) { cb(new ZipFormatError('Entry is larger than the archive declares')); return; }
    cb(null, chunk);
  }
}

/** Stream one entry's uncompressed bytes, reading only that entry from disk. */
export async function openZipEntryStream(filePath: string, entry: ZipEntry): Promise<Readable> {
  if (!isReadableEntry(entry)) throw new ZipFormatError('Entry cannot be read');
  const fh = await fs.promises.open(filePath, 'r');
  let dataStart: number;
  try {
    const header = await readAt(fh, entry.localHeaderOffset, 30);
    if (header.readUInt32LE(0) !== LOCAL_SIG) throw new ZipFormatError('Bad local header');
    // The local header's own name and extra lengths can differ from the
    // central directory's, so the data offset must come from here.
    dataStart = entry.localHeaderOffset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
    // A compressed size that runs past the end of the file would send a short
    // body under the full Content-Length: refuse it before anything is sent.
    if (dataStart + entry.compressedSize > (await fh.stat()).size) {
      throw new ZipFormatError('Entry runs past the end of the archive');
    }
  } finally {
    await fh.close();
  }

  const limit = new SizeLimit(entry.size);
  if (entry.compressedSize === 0) {
    limit.end();
    return limit;
  }
  const raw = fs.createReadStream(filePath, { start: dataStart, end: dataStart + entry.compressedSize - 1 });
  const source: Readable = entry.method === METHOD_DEFLATE ? raw.pipe(zlib.createInflateRaw()) : raw;
  const forward = (err: Error) => limit.destroy(err);
  raw.on('error', forward);
  if (source !== raw) source.on('error', forward);
  limit.on('close', () => raw.destroy());
  return source.pipe(limit);
}

/** Read at most `maxBytes` of an entry into memory, for small text such as a
 *  report or the head of a log. `truncated` says whether the entry had more. */
export async function readZipEntryHead(
  filePath: string,
  entry: ZipEntry,
  maxBytes: number,
): Promise<{ data: Buffer; truncated: boolean }> {
  const stream = await openZipEntryStream(filePath, entry);
  const chunks: Buffer[] = [];
  let total = 0;
  let truncated = false;
  await new Promise<void>((resolve, reject) => {
    stream.on('data', (chunk: Buffer) => {
      const room = maxBytes - total;
      if (chunk.length >= room) {
        chunks.push(chunk.subarray(0, room));
        total = maxBytes;
        truncated = chunk.length > room || entry.size > maxBytes;
        stream.destroy();
        resolve();
        return;
      }
      chunks.push(chunk);
      total += chunk.length;
    });
    stream.on('end', () => resolve());
    stream.on('error', reject);
  });
  return { data: Buffer.concat(chunks, total), truncated };
}
