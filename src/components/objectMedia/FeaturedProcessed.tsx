import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import type { MediaItem } from '../../lib/api/library';
import { MediaTile } from './MediaTile';
import type { TileSize } from './tileSizing';

/** Wide enough that MediaTile switches to 4:3, so a finished picture is not cropped hard. */
const FEATURED_TILE: TileSize = 260;

/** The first picture is the one to look at; this many more stand beside it, half its height each. */
export const FEATURED_MAX = 3;

/** Width ceiling for the multi-picture layouts, so the showcase does not grow with the whole page column on a wide
 *  monitor. 64rem reaches the edge of the grid below it beside the cards, at the widest the page gets. */
const FEATURED_MAX_WIDTH = 'max-w-[64rem]';

/**
 * The finished pictures, large, above the grid of the telescope's own: of everything an object has, these are the
 * ones to look at first. One picture gets the room (two columns and two rows), and up to two more stand beside it
 * at half its height, so the showcase reads as a showcase rather than as a third row of equal thumbnails. With
 * only two pictures they share the width; with one it stands alone at a sensible width. The grid below no longer
 * repeats them.
 */
export function FeaturedProcessed({ items, total, onOpen, onToggleFavorite, onMarkUnprocessed, onDelete, onShowAll }: {
  items: MediaItem[];
  /** Every processed picture the object has, so "See all" appears only when more exist than shown. */
  total: number;
  onOpen: (item: MediaItem) => void;
  onToggleFavorite: (item: MediaItem) => void;
  onMarkUnprocessed?: (item: MediaItem) => void;
  onDelete?: (item: MediaItem) => void;
  onShowAll: () => void;
}) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  if (items.length === 0) return null;
  const [lead, ...rest] = items;

  // The lead picture keeps its 4:3 and sets the height of both rows; the pictures beside it fill half each. Letting
  // the side pictures set the rows instead made a portrait lead grow to its own full height.
  const layout = items.length === 1
    ? 'max-w-[640px]'
    : items.length === 2
      ? `grid grid-cols-2 ${FEATURED_MAX_WIDTH}`
      : `grid grid-cols-2 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] md:grid-rows-[repeat(2,minmax(0,1fr))] ${FEATURED_MAX_WIDTH}`;

  return (
    <section aria-label={t('objectMedia.featured.title')} className="space-y-2 pb-2">
      <div className="flex items-center gap-2">
        <h3 className={`text-xs font-medium ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          {t('objectMedia.featured.title')}
        </h3>
        {total > items.length && (
          <button
            type="button"
            onClick={onShowAll}
            className={`rounded-lg text-xs font-medium hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${isDark ? 'text-accent-400' : 'text-accent-600'}`}
          >
            {t('objectMedia.featured.seeAll', { count: total })}
          </button>
        )}
      </div>
      <div className={`gap-3 ${layout}`}>
        <div className={items.length > 2 ? 'col-span-2 md:col-span-1 md:row-span-2' : ''}>
          <MediaTile
            item={lead}
            size={FEATURED_TILE} hiRes
            onOpen={onOpen}
            onToggleFavorite={onToggleFavorite}
            onMarkUnprocessed={onMarkUnprocessed}
            onDelete={onDelete}
          />
        </div>
        {rest.map(i => (
          <div key={i.id} className="min-h-0">
            <MediaTile item={i} size={FEATURED_TILE} hiRes fill={items.length > 2} onOpen={onOpen} onToggleFavorite={onToggleFavorite} onMarkUnprocessed={onMarkUnprocessed} onDelete={onDelete} />
          </div>
        ))}
      </div>
    </section>
  );
}
