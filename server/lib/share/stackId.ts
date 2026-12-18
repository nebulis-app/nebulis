/**
 * The album id of a telescope's own stacked picture. A stack has no database id, so its album id carries a hash of
 * its library path and the object it belongs to (resolved only by matching it against the library's own listing,
 * see pictures.ts). Its own module so the gallery listing can name a stack without importing the sharing code.
 */
import { createHash } from 'crypto';

export const stackHash = (libraryPath: string) => createHash('sha256').update(libraryPath).digest('hex').slice(0, 16);

export const stackAlbumId = (libraryPath: string, objectId: string) => `stack:${stackHash(libraryPath)}:${objectId}`;

/** The formats a stack listing offers (getStackedImages); a TIFF master cannot go in an album. */
export const isAlbumStackName = (name: string) => /\.(jpe?g|png)$/i.test(name);
