/**
 * Is a picture from an import whole? FITS files are judged by `fitsIntegrity.ts`; this adds JPEG and other pictures.
 *
 * As there, only a file that is certainly broken is named, and any read that fails passes.
 */
import fs from 'fs';
import { withDeadline } from './deadline.js';
import { fitsProblem, isFitsFileName } from './fitsIntegrity.js';

export type DamageReason = 'damaged-fits' | 'damaged-image';

const PICTURE = /\.(?:jpe?g|png|tiff?)$/i;
const JPEG = /\.jpe?g$/i;
const DEADLINE_MS = 30_000;
const CHUNK = 64 * 1024;

/** Why the file at `file`, named `name`, cannot be imported, or null when nothing is certainly wrong with it. */
export async function damageReason(name: string, file: string): Promise<DamageReason | null> {
  if (isFitsFileName(name)) return await fitsProblem(file) ? 'damaged-fits' : null;
  if (!PICTURE.test(name)) return null;
  const broken = await withDeadline(pictureIsBroken(name, file), DEADLINE_MS, 'picture check').catch(() => false);
  return broken ? 'damaged-image' : null;
}

/** The first bytes of a JPEG, PNG, TIFF (either byte order, and BigTIFF) or WebP file. */
const PICTURE_STARTS = [[0xff, 0xd8, 0xff], [0x89, 0x50, 0x4e, 0x47], [0x49, 0x49, 0x2a, 0x00], [0x4d, 0x4d, 0x00, 0x2a],
  [0x49, 0x49, 0x2b, 0x00], [0x4d, 0x4d, 0x00, 0x2b], [0x52, 0x49, 0x46, 0x46]].map(bytes => Buffer.from(bytes));

/**
 * Should a picture added by hand be refused? Stricter than an import, which takes files as the telescope left them: here a
 * `.jpg` that is not a picture at all is refused too. Formats the app only stores (XISF, PSD, RAW) are judged empty or not.
 */
export async function isUnreadablePicture(name: string, file: string): Promise<boolean> {
  if ((await fs.promises.stat(file)).size === 0) return true;
  if (await damageReason(name, file)) return true;
  if (!PICTURE.test(name)) return false;
  const handle = await fs.promises.open(file, 'r');
  try {
    const head = Buffer.alloc(4);
    await handle.read(head, 0, 4, 0);
    return !PICTURE_STARTS.some(start => head.subarray(0, start.length).equals(start));
  } finally {
    await handle.close();
  }
}

/** Empty, or a JPEG that stops before its end marker. */
async function pictureIsBroken(name: string, file: string): Promise<boolean> {
  let handle: fs.promises.FileHandle | null = null;
  try {
    handle = await fs.promises.open(file, 'r');
    const { size } = await handle.stat();
    if (size === 0) return true;
    return JPEG.test(name) && await jpegIsCutShort(handle, size);
  } finally {
    await handle?.close().catch(() => { /* nothing to do about a failed close */ });
  }
}

/**
 * Steps over the header segments to the image data, then looks for the end marker after it. The small preview a camera
 * stores in a header segment has an end marker of its own, which is why a plain search of the whole file is not enough.
 */
async function jpegIsCutShort(handle: fs.promises.FileHandle, size: number): Promise<boolean> {
  const head = Buffer.alloc(4);
  const read = async (at: number): Promise<number> => (await handle.read(head, 0, 4, at)).bytesRead;
  if (await read(0) < 2 || head.readUInt8(0) !== 0xff || head.readUInt8(1) !== 0xd8) return false; // not a JPEG inside: not judged
  let at = 2;
  for (let i = 0; i < 10_000; i++) {
    if (at >= size) return true;
    const got = await read(at);
    if (got < 2) return true;
    if (head.readUInt8(0) !== 0xff) return false; // an unusual layout is not judged
    const marker = head.readUInt8(1);
    if (marker === 0xff) { at += 1; continue; }
    if (marker === 0xd9) return false;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue; }
    if (got < 4) return true;
    if (marker === 0xda) return !await hasEndMarker(handle, at, size);
    at += 2 + head.readUInt16BE(2);
  }
  return false;
}

/** Is there an end marker after `from`? Read from the end, where a whole file has it. */
async function hasEndMarker(handle: fs.promises.FileHandle, from: number, size: number): Promise<boolean> {
  const chunk = Buffer.alloc(CHUNK);
  for (let end = size; end > from; end -= CHUNK - 1) {
    const start = Math.max(from, end - CHUNK);
    const { bytesRead } = await handle.read(chunk, 0, end - start, start);
    if (bytesRead < end - start) return true; // a short read says nothing about the file
    if (chunk.subarray(0, bytesRead).lastIndexOf(Buffer.from([0xff, 0xd9])) >= 0) return true;
    if (start === from) break;
  }
  return false;
}
