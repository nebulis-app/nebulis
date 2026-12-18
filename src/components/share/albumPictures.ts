import type { TFunction } from 'i18next';
import { getLibraryFileThumbnailUrl, type LibraryImage } from '../../lib/api/library';
import type { SharedAlbumImage } from '../../lib/api/shares';
import { formatDate } from '../../lib/formatLocale';
import { dateFromKey } from '../../lib/nightWindow';

/** The server's limits (server/lib/share/schemas.ts): what an album holds, and how many of them a share link shows. */
export const ALBUM_MAX_IMAGES = 100;
export const SHARE_MAX_IMAGES = 15;

const shortDate = (key: string) => formatDate(dateFromKey(key), { month: 'short', day: 'numeric', year: 'numeric' });

/** The owner's title, else what the picture is of, without the date. Never the internal id. */
export function pictureLabel(picture: SharedAlbumImage, t: TFunction): string {
  if (picture.title) return picture.title;
  const parts = [picture.objectName || picture.objectId];
  if (picture.kind === 'stacked') parts.push(t('sharing.telescopeStack'));
  return parts.join(' \u00b7 ');
}

/** When the picture was taken, short in the app's language; '' when it is not known. */
export function pictureDate(picture: SharedAlbumImage): string {
  return picture.date ? shortDate(picture.date) : '';
}

/** The owner's title, else what it is a picture of, with the date. Never the internal id. */
export function pictureName(picture: SharedAlbumImage, t: TFunction): string {
  const date = pictureDate(picture);
  return date ? `${pictureLabel(picture, t)} \u00b7 ${date}` : pictureLabel(picture, t);
}

/** An album's picture in the shape the picture viewer and the slideshow take. */
export function toLibraryImage(picture: SharedAlbumImage, t: TFunction): LibraryImage {
  const processed = picture.kind !== 'stacked';
  // A stack has no thumbnail of its own; without one the grid would load the full file.
  const thumbUrl = picture.thumbUrl ?? getLibraryFileThumbnailUrl(picture.path, 600, 600);
  const previewUrl = processed ? picture.previewUrl ?? picture.url : getLibraryFileThumbnailUrl(picture.path, 2048, 2048);
  return {
    name: pictureName(picture, t),
    path: picture.path,
    date: picture.date ?? 'unknown',
    objectId: picture.objectId,
    objectName: picture.objectName || picture.objectId,
    objectType: null,
    distanceLy: null,
    downloadUrl: picture.url,
    thumbUrl,
    previewUrl,
    isFavorite: false,
    isProcessed: processed,
    isEdited: false,
    hasHistory: false,
    recordId: processed ? picture.id : null,
    albumImageId: picture.id,
  };
}

/** What "Add to album" is asked for: album ids, or a library path still to be looked up. */
export interface AlbumTarget {
  ids?: string[];
  path?: string;
  /** Offered as the name of a new album. */
  title: string;
}

/** The target for one picture in a viewer, or null when it cannot go in an album. */
export function albumTarget(picture: { albumImageId?: string | null; recordId?: string | null; path?: string; name: string }): AlbumTarget | null {
  const id = picture.albumImageId ?? picture.recordId;
  if (id) return { ids: [id], title: picture.name };
  if (picture.albumImageId !== null && picture.path && /\.(jpe?g|png)$/i.test(picture.path) && !/_thn\./i.test(picture.path)) return { path: picture.path, title: picture.name };
  return null;
}

/** Opens the one "Add to album" dialog (AddToAlbumHost). */
export function openAddToAlbum(target: AlbumTarget): void {
  window.dispatchEvent(new CustomEvent<AlbumTarget>('nebulis:add-to-album', { detail: target }));
}
