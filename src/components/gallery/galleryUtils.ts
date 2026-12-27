// Gallery timing constants and pure helpers, extracted from ImageGalleryPage.

import { getLibraryFileThumbnailUrl } from '../../lib/api/library';

const DISPLAY_MS = 9000;          // fully visible time per slide
export const FADE_MS = 2500;             // crossfade duration
export const TOTAL_MS = DISPLAY_MS + FADE_MS;
/** A Zoom out slide stays longer, so the pull back and the turn are slow. */
export const ZOOM_TOTAL_MS = 22_000;
export const KB_MS = TOTAL_MS * 2;       // Ken Burns runs for two full slide cycles

export function fisherYates<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function randomKenBurns() {
  const fromScale = (1.0 + Math.random() * 0.04).toFixed(4);
  const toScale = (1.1 + Math.random() * 0.08).toFixed(4);
  const fromX = ((Math.random() - 0.5) * 6).toFixed(2);
  const fromY = ((Math.random() - 0.5) * 4).toFixed(2);
  const toX = ((Math.random() - 0.5) * 6).toFixed(2);
  const toY = ((Math.random() - 0.5) * 4).toFixed(2);
  return {
    from: `scale(${fromScale}) translate(${fromX}%, ${fromY}%)`,
    to: `scale(${toScale})   translate(${toX}%,   ${toY}%)`,
  };
}

/** Warm the browser decode cache without blocking the main thread. */
export function preload(url: string): void {
  const img = new window.Image();
  img.src = url;
}

/**
 * Slideshow `<img>` src for a library image path, bounded regardless of the
 * source format or size.
 *
 * `LibraryImage.downloadUrl` serves the raw file. For a processed TIFF export
 * (`RENDERABLE_PROCESSED` in `server/lib/library/processed.ts` allows tif/tiff
 * because sharp can decode it server-side, not because a browser `<img>` can)
 * that is both undisplayable — Chrome/Firefox don't render TIFF inline — and,
 * on a Dwarf's ~100-200 MB stacked master, a payload big enough to stall the
 * slideshow or the tab. `/library/file/thumbnail` already solves exactly this
 * (see `src/lib/sessionImageSrc.ts` for the same fix applied to the
 * observation viewer): it converts via sharp and caps the output, so this is
 * always a bounded JPEG. Used for both the displayed slide and its preload,
 * so the preload actually warms the URL that gets shown.
 */
export const SLIDE_MAX_DIMENSION = 1200;
/** Zoom out enlarges the picture, so it asks for the server's largest tier. */
export const ZOOM_SLIDE_MAX_DIMENSION = 2048;
export function slideImageUrl(image: { path: string; downloadUrl: string }, max: number = SLIDE_MAX_DIMENSION): string {
  const url = getLibraryFileThumbnailUrl(image.path, max, max);
  const version = pictureVersion(image.downloadUrl);
  return version ? `${url}&v=${encodeURIComponent(version)}` : url;
}

/**
 * The `v` cache-buster the server stamped on one of a picture's URLs. The picture routes let a browser keep a
 * response for hours and the image editor saves over a file under its own path, so a URL built on the client must
 * carry the same stamp or it keeps showing the old pixels after a Save or a History restore.
 */
export function pictureVersion(stampedUrl: string): string | null {
  const query = stampedUrl.split('?')[1];
  return query ? new URLSearchParams(query).get('v') : null;
}

export interface GallerySummary {
  total: number;
  objects: number;
  processed: number;
  favorites: number;
  /** Earliest and latest `date` (YYYY-MM-DD), or null when no image carries one. */
  firstDate: string | null;
  lastDate: string | null;
}

/** Counts for the gallery header and its quick filters. Taken over the whole image set, so they do not move as the
 *  grid is narrowed. `baseId` folds a mosaic folder into its object (lib/variantFamily.ts), so the count agrees with the Library. */
export function summarizeGallery(
  images: readonly { objectId?: string | null; isProcessed?: boolean; isFavorite?: boolean; date?: string | null }[],
  baseId: (id: string) => string = id => id,
): GallerySummary {
  const objectIds = new Set<string>();
  let processed = 0;
  let favorites = 0;
  let firstDate: string | null = null;
  let lastDate: string | null = null;
  for (const img of images) {
    if (img.objectId) objectIds.add(baseId(img.objectId));
    if (img.isProcessed) processed += 1;
    if (img.isFavorite) favorites += 1;
    if (img.date) {
      if (firstDate === null || img.date < firstDate) firstDate = img.date;
      if (lastDate === null || img.date > lastDate) lastDate = img.date;
    }
  }
  return { total: images.length, objects: objectIds.size, processed, favorites, firstDate, lastDate };
}
