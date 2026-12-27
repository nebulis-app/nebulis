/**
 * A library picture's size in pixels, for the book editor's resolution check (routes/books.ts). Only the file's
 * header is read, so asking about a 30 MB stack costs a few kilobytes, also on a network share.
 */
import sharp from './sharp-optional.js';
import { resolveLocalFileForServe } from './library/objects.js';
import { locateStoredFile, statLibraryFileForServe, LIBRARY_SERVE_IO_TIMEOUT_MS } from './libraryPath.js';
import { assertSafeRaster } from './imageSniff.js';
import { withDeadline } from './deadline.js';
import { headerValuesOf } from './library/fitsHeaderCache.js';

export interface PictureSize { width: number; height: number }

/**
 * The size a picture shows at, upright: a photo turned by its EXIF orientation reports its sides swapped. Null when
 * the path is outside the library, missing, or not a picture. A FITS file's sides come from its header.
 */
export async function bookPictureSize(relPath: string): Promise<PictureSize | null> {
  const resolved = resolveLocalFileForServe(relPath);
  if (!resolved) return null;
  try {
    const abs = await locateStoredFile(resolved.abs);
    const { size, mtimeMs } = await statLibraryFileForServe(abs);
    if (/\.f(?:it|its|ts)$/i.test(abs)) {
      const head = await headerValuesOf(abs, { size, mtimeMs });
      const width = Number(head.NAXIS1), height = Number(head.NAXIS2);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    await assertSafeRaster(abs);
    const meta = await withDeadline(sharp(abs).metadata(), LIBRARY_SERVE_IO_TIMEOUT_MS, 'Reading a picture header');
    if (!meta.width || !meta.height) return null;
    const turned = (meta.orientation ?? 1) >= 5;
    return turned ? { width: meta.height, height: meta.width } : { width: meta.width, height: meta.height };
  } catch {
    return null;
  }
}
