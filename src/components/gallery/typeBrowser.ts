import type { LibraryImage, LibraryObjectFilter } from '../../lib/api/library';
import {
  ALL_FILTER_ID, FAVORITES_FILTER_ID, UNKNOWN_FILTER_ID, groupMatchesType,
} from '../../lib/objectTypeFilters';

/** One object-type tile on the Gallery's first screen: its name, how many pictures it covers, and the
 *  picture that stands for it. Mirrors `ImageTypeGroup` in the iPhone's ImageGalleryView. */
export interface GalleryTypeGroup {
  id: string;
  label: string;
  count: number;
  cover: LibraryImage;
}

function isMoon(image: LibraryImage): boolean {
  return /(^|\b)moon\b/i.test(`${image.objectId} ${image.objectName}`);
}

function isSun(image: LibraryImage): boolean {
  return /(^|\b)sun\b/i.test(`${image.objectId} ${image.objectName}`);
}

/** A finished picture makes the best cover, then a favorite, then whatever the server listed first (newest).
 *  Solar System pictures are mostly tiny points, so the Moon (then the Sun) stands in for the group when present. */
function coverRank(image: LibraryImage, groupId: string): number {
  const solarSystemBonus = groupId === 'solar-system' ? (isMoon(image) ? 100 : isSun(image) ? 50 : 0) : 0;
  return solarSystemBonus + (image.isProcessed ? 2 : 0) + (image.isFavorite ? 1 : 0);
}

/**
 * The object-type groups the Gallery's browse screen offers, built from the same curated groups and
 * matcher as the type filter so a tile and a filter never disagree about what a "Nebula" is.
 * Ordered like the iPhone screen: named types with the most pictures first, Unknown last.
 */
export function buildGalleryTypeGroups(
  images: readonly LibraryImage[],
  groups: readonly LibraryObjectFilter[],
): GalleryTypeGroup[] {
  const result: GalleryTypeGroup[] = [];
  for (const group of groups) {
    if (group.id === ALL_FILTER_ID || group.id === FAVORITES_FILTER_ID) continue;
    let count = 0;
    let cover: LibraryImage | null = null;
    let bestRank = -1;
    for (const image of images) {
      if (!groupMatchesType(group, image.objectType)) continue;
      count += 1;
      const rank = coverRank(image, group.id);
      if (rank > bestRank) {
        bestRank = rank;
        cover = image;
      }
    }
    if (count > 0 && cover) result.push({ id: group.id, label: group.label, count, cover });
  }
  return result.sort((a, b) => {
    const aUnknown = a.id === UNKNOWN_FILTER_ID;
    const bUnknown = b.id === UNKNOWN_FILTER_ID;
    if (aUnknown !== bUnknown) return aUnknown ? 1 : -1;
    return b.count - a.count || a.label.localeCompare(b.label);
  });
}
