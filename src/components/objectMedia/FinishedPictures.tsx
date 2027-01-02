import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import type { MediaItem } from '../../lib/api/library';
import { formatDuration } from '../../lib/captureMetrics';
import { formatDate } from '../../lib/formatLocale';
import { localDateKeyOfTimestamp } from '../../lib/nightWindow';
import { MediaTile } from './MediaTile';
import { useSunWording } from './solarObjectContext';
import { finishedColumns, TILE_WIDE_FROM, type TileSize } from './tileSizing';

const day = (date: string) => formatDate(new Date(`${date}T12:00:00`), { month: 'short', day: 'numeric', year: 'numeric' });

/** The Processed tab: large pictures, each over a caption with what went into it. A picture finished in another program
 *  shows only what is known. */
export function FinishedPictures({ items, size, grouped, onOpen, onToggleFavorite, onMarkUnprocessed, onDelete }: {
  items: MediaItem[];
  size: TileSize;
  /** The pictures are one of several groups, so a group with one picture keeps the size of the others. */
  grouped: boolean;
  onOpen: (item: MediaItem) => void;
  onToggleFavorite: (item: MediaItem) => void;
  onMarkUnprocessed?: (item: MediaItem) => void;
  onDelete?: (item: MediaItem) => void;
}) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const sun = useSunWording();

  const captionOf = (item: MediaItem) => {
    const nights = item.runDates?.length ?? 0;
    const night = nights > 1
      ? t(sun.context ? 'objectMedia.timeline.titleDays' : 'objectMedia.timeline.title', { count: nights })
      : item.date && day(item.date);
    const added = localDateKeyOfTimestamp(item.capturedAt);
    const time = item.integrationSec ? formatDuration(item.integrationSec) : null;
    const known = [night, time].filter(Boolean);
    // With no name of its own the picture goes by its nights, not by a file name.
    if (!item.title && night) return { heading: night, facts: time };
    return {
      heading: item.title || item.name,
      facts: known.length > 0 ? known.join(' · ') : added && t('objectMedia.picture.added', { date: day(added) }),
    };
  };

  return (
    <ul
      className={`grid gap-x-4 gap-y-6 ${!grouped && items.length === 1 ? 'max-w-[56rem]' : ''}`}
      style={{ gridTemplateColumns: finishedColumns(size, grouped) }}
    >
      {items.map(item => {
        const { heading, facts } = captionOf(item);
        return (
          <li key={item.id} className="min-w-0">
            <MediaTile
              item={item} size={TILE_WIDE_FROM} hiRes captioned
              onOpen={onOpen} onToggleFavorite={onToggleFavorite} onMarkUnprocessed={onMarkUnprocessed} onDelete={onDelete}
            />
            <p className={`mt-2 truncate text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>{heading}</p>
            {(facts || item.finalOf) && (
              <p className={`flex min-w-0 gap-1 text-sm tabular-nums ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                {facts && <span className="shrink-0">{facts}</span>}
                {facts && item.finalOf && <span aria-hidden="true">·</span>}
                {item.finalOf && (
                  <Link
                    to={`/projects/${item.finalOf.id}`}
                    className={`min-w-0 truncate rounded-lg underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${isDark ? 'text-accent-400' : 'text-accent-700'}`}
                  >
                    {item.finalOf.name}
                  </Link>
                )}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
