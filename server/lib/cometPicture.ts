/**
 * The picture for a comet where a deep-sky object would get its catalog thumbnail (GET /catalog/:id/image): the
 * owner's own picture of it when it is in the library, else a stock comet photo. A comet moves, so a sky survey plate
 * of its position would show the stars and no comet.
 */
import { COMET_JPEG_BASE64 } from '../data/cometImage.js';
import { listSmallBodies } from './cometPlanner.js';
import { assertSafeRaster } from './imageSniff.js';
import { resolveObjectImagePath } from './library/gallery.js';
import { cometKey } from './library/movingObject.js';
import sharp from './sharp-optional.js';

/** `id` is a designation ("C/2025 R3") or a library folder name ("C2025R3PANSTARRS"). Always answers with a JPEG. */
export async function cometPicture(
  id: string,
  size: { width: number; height: number; fit: 'inside' | 'cover' },
): Promise<Buffer> {
  const resize = (source: Buffer | string) => sharp(source)
    .rotate()
    .resize(size.width, size.height, { fit: size.fit, withoutEnlargement: size.fit === 'inside' })
    .jpeg({ quality: 82 })
    .toBuffer();

  const key = cometKey(id);
  const libraryId = key ? listSmallBodies().find(b => b.designation === key)?.libraryObjectId : null;
  const own = libraryId ? await resolveObjectImagePath(libraryId) : null;
  if (own) {
    try {
      await assertSafeRaster(own);
      return await resize(own);
    } catch (err) {
      console.warn('[comet] own picture of %s could not be read, using the stock one:', id, err);
    }
  }
  return resize(Buffer.from(COMET_JPEG_BASE64, 'base64'));
}
