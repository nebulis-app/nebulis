/**
 * What a link shows of its album: the album's images that still exist and can be rendered, in its order, each seen
 * through the link's settings (blocks, size). Visitors address an image by its place in the album (1, 2, …), never by
 * an id. An album of one is that image's page, with the link's title and note.
 */
import { getProcessedImageRecord } from '../library/processed.js';
import { albumImages, getAlbum, type Album } from './albums.js';
import { buildShareData, type SharedImage, type SharePageData } from './shareData.js';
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
  const album = getAlbum(share.albumId);
  if (!album) return null;
  const ids = albumImages(album).filter(id => {
    const record = getProcessedImageRecord(id);
    return record ? isShareableMime(record.mimeType) : false;
  });
  return { album, ids };
}

/** The gallery's title: the link's own, else the album's. */
export function sharedTitle(share: Share, shared: SharedAlbum): string {
  return share.title.trim() || shared.album.title;
}

/**
 * The image at a place of the album (1-based) as its page shows it; null outside the album. In a gallery each image
 * keeps its own title and the note stays on the gallery; an album of one is the image, with the link's title and note.
 */
export function albumItem(share: Share, shared: SharedAlbum, place: number): SharedImage | null {
  if (!Number.isInteger(place) || place < 1 || place > shared.ids.length) return null;
  const single = shared.ids.length === 1;
  return {
    processedImageId: shared.ids[place - 1]!,
    blocks: share.blocks,
    title: single ? share.title : '',
    note: single ? share.note : '',
  };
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
    const one = albumItem(share, shared, i + 1);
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
  return { title: sharedTitle(share, shared), description: shared.album.description, note: share.note, items };
}
