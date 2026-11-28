/**
 * Just enough of a ZIP reader to look inside an APK, or an XAPK (a zip of APKs).
 *
 * It reads the central directory from the end of the file and pulls single entries out, so a 150 MB APK costs a few megabytes of
 * reads, never a full unpack. Stored and deflated entries only, which is everything an APK uses. ZIP64 sizes and offsets are
 * understood because an XAPK can pass 4 GB.
 */
import fs from 'node:fs';
import { createInflateRaw, inflateRaw } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

const inflateRawAsync = promisify(inflateRaw);

const EOCD_SIG = 0x06054b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
/** The end record sits in the last 22 bytes, or up to 65535 bytes of archive comment before them. */
const EOCD_SEARCH = 22 + 0xffff;
const MAX_ENTRIES = 200_000;

export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipError';
  }
}

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

export interface ZipArchive {
  entries: ZipEntry[];
  /** The whole entry, inflated. Refuses an entry bigger than `maxBytes`. */
  read(entry: ZipEntry, maxBytes: number): Promise<Buffer>;
  /** Streams the entry to a file, for one too big to hold in memory. Refuses one bigger than `maxBytes`. */
  extractTo(entry: ZipEntry, destPath: string, maxBytes: number): Promise<void>;
  close(): Promise<void>;
}

async function readAt(handle: fs.promises.FileHandle, position: number, length: number): Promise<Buffer> {
  const buf = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buf, 0, length, position);
  if (bytesRead !== length) throw new ZipError('The file ends early. It is not a complete zip.');
  return buf;
}

function toNumber(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new ZipError('The archive is too large to read.');
  return Number(value);
}

interface Directory {
  offset: number;
  size: number;
  count: number;
}

async function locateDirectory(handle: fs.promises.FileHandle, fileSize: number): Promise<Directory> {
  const tailLength = Math.min(fileSize, EOCD_SEARCH);
  const tail = await readAt(handle, fileSize - tailLength, tailLength);
  let at = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === EOCD_SIG) {
      at = i;
      break;
    }
  }
  if (at < 0) throw new ZipError('This is not a zip file.');

  let count = tail.readUInt16LE(at + 10);
  let size = tail.readUInt32LE(at + 12);
  let offset = tail.readUInt32LE(at + 16);

  const needsZip64 = count === 0xffff || size === 0xffffffff || offset === 0xffffffff;
  if (needsZip64) {
    const locatorAt = fileSize - tailLength + at - 20;
    if (locatorAt < 0) throw new ZipError('The zip64 directory is missing.');
    const locator = await readAt(handle, locatorAt, 20);
    if (locator.readUInt32LE(0) !== ZIP64_LOCATOR_SIG) throw new ZipError('The zip64 directory is missing.');
    const recordAt = toNumber(locator.readBigUInt64LE(8));
    const record = await readAt(handle, recordAt, 56);
    if (record.readUInt32LE(0) !== ZIP64_EOCD_SIG) throw new ZipError('The zip64 directory is damaged.');
    count = toNumber(record.readBigUInt64LE(32));
    size = toNumber(record.readBigUInt64LE(40));
    offset = toNumber(record.readBigUInt64LE(48));
  }

  if (count > MAX_ENTRIES) throw new ZipError('The archive has too many files.');
  if (offset + size > fileSize) throw new ZipError('The zip directory points past the end of the file.');
  return { offset, size, count };
}

/** Applies a zip64 extra field (id 0x0001) to the fields that were set to their 32-bit maximum. */
function applyZip64(extra: Buffer, entry: ZipEntry, needs: { size: boolean; compressed: boolean; offset: boolean }): void {
  let p = 0;
  while (p + 4 <= extra.length) {
    const id = extra.readUInt16LE(p);
    const len = extra.readUInt16LE(p + 2);
    if (id === 0x0001) {
      let q = p + 4;
      if (needs.size && q + 8 <= p + 4 + len) { entry.size = toNumber(extra.readBigUInt64LE(q)); q += 8; }
      if (needs.compressed && q + 8 <= p + 4 + len) { entry.compressedSize = toNumber(extra.readBigUInt64LE(q)); q += 8; }
      if (needs.offset && q + 8 <= p + 4 + len) { entry.localOffset = toNumber(extra.readBigUInt64LE(q)); }
      return;
    }
    p += 4 + len;
  }
}

function parseDirectory(dir: Buffer, count: number): ZipEntry[] {
  const entries: ZipEntry[] = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > dir.length || dir.readUInt32LE(p) !== CENTRAL_SIG) throw new ZipError('The zip directory is damaged.');
    const method = dir.readUInt16LE(p + 10);
    const compressedSize = dir.readUInt32LE(p + 20);
    const size = dir.readUInt32LE(p + 24);
    const nameLength = dir.readUInt16LE(p + 28);
    const extraLength = dir.readUInt16LE(p + 30);
    const commentLength = dir.readUInt16LE(p + 32);
    const localOffset = dir.readUInt32LE(p + 42);
    const end = p + 46 + nameLength + extraLength + commentLength;
    if (end > dir.length) throw new ZipError('The zip directory is damaged.');
    const entry: ZipEntry = {
      name: dir.toString('utf8', p + 46, p + 46 + nameLength),
      method,
      compressedSize,
      size,
      localOffset,
    };
    const needs = { size: size === 0xffffffff, compressed: compressedSize === 0xffffffff, offset: localOffset === 0xffffffff };
    if (needs.size || needs.compressed || needs.offset) {
      applyZip64(dir.subarray(p + 46 + nameLength, p + 46 + nameLength + extraLength), entry, needs);
    }
    entries.push(entry);
    p = end;
  }
  return entries;
}

export async function openZip(filePath: string): Promise<ZipArchive> {
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const { size: fileSize } = await handle.stat();
    if (fileSize < 22) throw new ZipError('This is not a zip file.');
    const { offset, size, count } = await locateDirectory(handle, fileSize);
    const entries = parseDirectory(await readAt(handle, offset, size), count);

    /** Where an entry's data starts: past the local header, whose own name and extra lengths can differ from the directory's. */
    async function dataStart(entry: ZipEntry): Promise<number> {
      const header = await readAt(handle, entry.localOffset, 30);
      if (header.readUInt32LE(0) !== LOCAL_SIG) throw new ZipError(`The entry ${entry.name} is damaged.`);
      return entry.localOffset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
    }

    function assertReadable(entry: ZipEntry, maxBytes: number): void {
      if (entry.method !== 0 && entry.method !== 8) throw new ZipError(`The entry ${entry.name} uses an unsupported compression.`);
      if (entry.size > maxBytes) throw new ZipError(`The entry ${entry.name} is too large.`);
    }

    return {
      entries,
      async read(entry, maxBytes) {
        assertReadable(entry, maxBytes);
        const raw = await readAt(handle, await dataStart(entry), entry.compressedSize);
        const data = entry.method === 0 ? raw : await inflateRawAsync(raw, { maxOutputLength: maxBytes });
        if (data.length !== entry.size) throw new ZipError(`The entry ${entry.name} is damaged.`);
        return data;
      },
      async extractTo(entry, destPath, maxBytes) {
        assertReadable(entry, maxBytes);
        const start = await dataStart(entry);
        const source = fs.createReadStream(filePath, { start, end: start + entry.compressedSize - 1 });
        const sink = fs.createWriteStream(destPath, { mode: 0o600 });
        if (entry.method === 0) await pipeline(source, sink);
        else await pipeline(source, createInflateRaw(), sink);
      },
      close: () => handle.close(),
    };
  } catch (err) {
    await handle.close();
    throw err;
  }
}
