import type { MediaGroup, MediaGroupBy, MediaItem, MediaTabId } from '../../lib/api/library';

/** The telescope's own FITS data file, which the All tab keeps apart from the pictures. */
export function isTelescopeFits(i: MediaItem): boolean {
  return i.kind === 'telescope' && i.isFits;
}

/**
 * Whether the "Tile size" slider changes anything for this group. It drives the picture grid, and the sub-frame grid
 * outside the All tab. A one-row night has a fixed thumbnail, the All tab's sub-frames and FITS files have a fixed size,
 * and the Sub-frames tab's night review is a list. The View menu enables the slider only when some group shows tiles.
 */
export function groupUsesTileSize(items: MediaItem[], group: MediaGroup, tab: MediaTabId, groupBy: MediaGroupBy, showHeader: boolean): boolean {
  if (isCompactNight(items, group, tab, groupBy, showHeader)) return false;
  const hasPictures = items.some(i => i.kind !== 'sub' && i.kind !== 'project' && !(tab === 'all' && isTelescopeFits(i)));
  const hasSizedSubs = tab !== 'all' && !(tab === 'sub' && group.date) && items.some(i => i.kind === 'sub');
  return hasPictures || hasSizedSubs;
}

/** A night that fits on one row: the All tab, grouped by night, one or two pictures and nothing else. The page asks this
 *  too, so it can flow such nights down two columns and give a full night the whole line. */
export function isCompactNight(items: MediaItem[], group: MediaGroup, tab: MediaTabId, groupBy: MediaGroupBy, showHeader: boolean): boolean {
  if (tab !== 'all' || groupBy !== 'night' || !showHeader || !group.date) return false;
  let pictures = 0;
  for (const i of items) {
    if (i.kind === 'sub' || i.kind === 'project') return false;
    // The telescope's FITS files sit apart from the pictures on the All tab.
    if (!(i.kind === 'telescope' && i.isFits)) pictures += 1;
  }
  return pictures > 0 && pictures <= 2;
}
