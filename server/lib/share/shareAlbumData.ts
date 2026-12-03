/**
 * What an album share shows: the album's images that still exist and can be rendered, in its order, each seen
 * through the share's settings (blocks, size) as if it were shared alone. Visitors address an image by its place in
 * the album (1, 2, …), never by an id.
 */
import { getProcessedImageRecord } from '../library/processed.js';
import { albumImages, getAlbum, type Album } from './albums.js';
import { buildShareData, type SharePageData } from './shareData.js';
import { isShareableMime } from './shareImage.js';
import { shareFilterName } from './sharePage.js';
import { shareWords } from './shareI18n.js';
import type { ShareLang } from './shareConstants.js';
import type { AlbumPageData } from './albumPage.js';
import type { Share } from './shares.js';

export interface SharedAlbum {
  album: Album;
  /** Processed image ids, in the album's order: the image at place n is ids[n - 1]. */
  ids: string[];
}

export function sharedAlbum(share: Share): SharedAlbum | null {
  if (share.kind !== 'album' || !share.albumId) return null;
  const album = getAlbum(share.albumId);
  if (!album) return null;
  const ids = albumImages(album).filter(id => {
    const record = getProcessedImageRecord(id);
    return record ? isShareableMime(record.mimeType) : false;
  });
  return { album, ids };
}

/** The image at a place of the album (1-based), as its own share; null outside the album. */
export function albumItemShare(share: Share, shared: SharedAlbum, place: number): Share | null {
  if (!Number.isInteger(place) || place < 1 || place > shared.ids.length) return null;
  const id = shared.ids[place - 1]!;
  const record = getProcessedImageRecord(id);
  if (!record) return null;
  // The gallery's title and note belong to the gallery; each image keeps its own title.
  return { ...share, kind: 'image', albumId: null, processedImageId: id, objectId: record.objectId, title: '', note: '' };
}

/** The image the album opens with: its cover when still in it, else its first. */
export function albumCoverId(shared: SharedAlbum): string | null {
  return shared.album.coverImageId && shared.ids.includes(shared.album.coverImageId) ? shared.album.coverImageId : shared.ids[0] ?? null;
}

export function buildAlbumData(
  share: Share,
  shared: SharedAlbum,
  urls: { page: (place: number) => string; thumb: (place: number) => string },
  lang: ShareLang,
): AlbumPageData {
  const w = shareWords(lang);
  const items: AlbumPageData['items'] = [];
  shared.ids.forEach((_, i) => {
    const one = albumItemShare(share, shared, i + 1);
    const d: SharePageData | null = one ? buildShareData(one) : null;
    if (!d) return;
    const subtitle = [d.object.name !== d.title ? d.object.name : null, d.object.catalogId && d.object.catalogId !== d.object.name ? d.object.catalogId : null]
      .filter(Boolean).join(' · ');
    items.push({
      title: d.title,
      subtitle,
      integrationSec: d.acquisition && d.acquisition.exposureSec > 0 ? d.acquisition.exposureSec : null,
      filters: d.acquisition ? d.acquisition.rows.map(r => shareFilterName(r, w.noFilter)) : [],
      thumbUrl: urls.thumb(i + 1),
      pageUrl: urls.page(i + 1),
      width: null,
      height: null,
    });
  });
  return { title: share.title.trim() || shared.album.title, description: shared.album.description, note: share.note, items };
}
