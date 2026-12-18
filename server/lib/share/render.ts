/**
 * Render one album picture into the JPEGs a shared album publishes.
 *
 * `sharp` re-encodes without `withMetadata()`, so EXIF, GPS (DWARF JPGs carry
 * it), XMP and ICC extras are dropped. The only bytes that leave the instance
 * are these re-encodings; the original is never sent.
 */
import fs from 'fs';
import sharp from '../sharp-optional.js';
import { fitsThumbnailPath, generateFitsThumbnail } from '../fitsThumbnail.js';
import { isFitsProcessedName, isRenderableProcessedName } from '../library/processed.js';
import { findSharePicture, sharePictureFile, type SharePicture } from './pictures.js';
import { ShareError } from './store.js';

export const DISPLAY_MAX = 2048;
export const THUMB_MAX = 720;
export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;
export const FULL_MAX = 8192;

export const MAX_DISPLAY_BYTES = 1_500_000;
export const MAX_THUMB_BYTES = 160_000;
export const MAX_CARD_BYTES = 400_000;
export const MAX_FULL_BYTES = 25_000_000;

export interface RenderedShareImage {
  picture: SharePicture;
  display: Buffer;
  thumb: Buffer;
  card: Buffer;
  full: Buffer | null;
  width: number;
  height: number;
}

function capOrThrow(label: string, bytes: Buffer, max: number): Buffer {
  if (bytes.length > max) {
    throw new ShareError('INVALID', `The ${label} is larger than the limit`);
  }
  return bytes;
}

async function encodeInside(source: string | Buffer, max: number, quality: number): Promise<Buffer> {
  return sharp(source)
    .rotate()
    .resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality, mozjpeg: true })
    .toBuffer();
}

async function encodeCard(source: string | Buffer): Promise<Buffer> {
  return sharp(source)
    .rotate()
    .resize({ width: CARD_WIDTH, height: CARD_HEIGHT, fit: 'cover', position: 'centre' })
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer();
}

/**
 * The bytes sharp can read. A FITS file has no browser preview of its own, so
 * the library's own renderer makes the 2048 preview first; that JPEG is then
 * re-encoded like any other. The FITS header is never touched here.
 */
async function sourceFor(abs: string, filename: string): Promise<string | Buffer> {
  if (!isFitsProcessedName(filename)) return abs;
  const preview = fitsThumbnailPath(abs, 'preview');
  await generateFitsThumbnail(abs, 'preview');
  return fs.promises.readFile(preview);
}

/** Smaller encodings, tried in turn when a picture is over its share of the album. */
const DISPLAY_STEPS = [[DISPLAY_MAX, 85], [DISPLAY_MAX, 74], [DISPLAY_MAX, 62], [1600, 62], [1280, 60], [1024, 55]] as const;

async function encodeDisplay(source: string | Buffer, max: number): Promise<Buffer> {
  let bytes: Buffer = Buffer.alloc(0);
  for (const [side, quality] of DISPLAY_STEPS) {
    bytes = await encodeInside(source, side, quality);
    if (bytes.length <= max) return bytes;
  }
  return capOrThrow('display picture', bytes, max);
}

/**
 * Render a picture by its album id. A missing picture, an id that resolves
 * nowhere, or a stored-only format (XISF today) is refused with a ShareError;
 * the album route turns that into a 4xx. `budget` is what the display, thumbnail
 * and card may weigh together.
 */
export async function renderShareImage(
  id: string,
  opts: { fullSize?: boolean; budget?: number } = {},
): Promise<RenderedShareImage> {
  const picture = findSharePicture(id);
  if (!picture) throw new ShareError('NOT_FOUND', 'Picture not found');
  if (!isRenderableProcessedName(picture.filename) && !isFitsProcessedName(picture.filename)) {
    throw new ShareError('INVALID', 'This picture has no browser preview');
  }
  const file = sharePictureFile(picture);
  if (!file) throw new ShareError('NOT_FOUND', 'Picture file not found');

  const source = await sourceFor(file, picture.filename);
  const meta = await sharp(source).metadata();
  if (!meta.width || !meta.height) {
    throw new ShareError('INVALID', 'The picture has no readable size');
  }

  const thumb = capOrThrow('thumbnail', await encodeInside(source, THUMB_MAX, 80), MAX_THUMB_BYTES);
  const card = capOrThrow('preview card', await encodeCard(source), MAX_CARD_BYTES);
  const displayMax = opts.budget
    ? Math.min(MAX_DISPLAY_BYTES, opts.budget - thumb.length - card.length)
    : MAX_DISPLAY_BYTES;
  const display = await encodeDisplay(source, displayMax);
  const full = opts.fullSize
    ? capOrThrow('full-size picture', await encodeInside(source, FULL_MAX, 90), MAX_FULL_BYTES)
    : null;

  return { picture, display, thumb, card, full, width: meta.width, height: meta.height };
}
