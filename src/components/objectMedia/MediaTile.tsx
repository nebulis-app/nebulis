import { memo, useState } from 'react';
import { ProcessLink } from '../ui/ProcessLink';
import { Tip } from '../ui/Tip';
import { useTranslation } from 'react-i18next';
import { Download, FileDown, Layers, Play, Sparkles, Star, Trash2, Undo2 } from 'lucide-react';
import { PublishedLinks } from '../share/PublishedLinks';
import { firstPublishedAt, publishedSites } from '../share/publishedSites';
import { FitsThumbnail } from '../FitsThumbnail';
import { StackBadge } from '../stacking/StackBadge';
import { useTheme } from '../../hooks/useTheme';
import { nightSafeColor } from '../../lib/nightSafeColor';
import { formatDate } from '../../lib/formatLocale';
import { localDateKeyOfTimestamp } from '../../lib/nightWindow';
import { formatBytes } from '../../lib/utils';
import { formatDuration } from '../../lib/captureMetrics';
import { variantBadgeClass, variantLabelOf } from '../../lib/variantLabel';
import type { MediaItem } from '../../lib/api/library';
import { canDeleteFromTile, canMarkAsProcessed, canUnmarkAsProcessed, isFinishedPicture, opensInViewer, TILE_DATE_FROM, TILE_WIDE_FROM, type TileSize } from './tileSizing';

function nightLabel(date: string | null): string | null {
  if (!date) return null;
  return formatDate(new Date(`${date}T12:00:00`), { month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * One picture in the grid. A caption on its lower edge gives the night and how
 * much light went into it (the format, for FITS and TIFF); a star marks a
 * favorite and an outline a finished image. The rest appears on hover.
 */
export const MediaTile = memo(function MediaTile({
  item, size, onOpen, onToggleFavorite, onMarkProcessed, onMarkUnprocessed, onDelete, fill = false, hiRes = false, captioned = false,
}: {
  item: MediaItem;
  size: TileSize;
  /** Draw the larger preview tier (2048 px) instead of the 400 px grid thumbnail, for tiles shown far bigger than
   *  a grid cell. Falls back to the thumbnail when the item has no preview. */
  hiRes?: boolean;
  /** Fill the grid cell's height instead of keeping the tile's own aspect, for the pictures that stand beside the
   *  featured one and take their height from its rows. */
  fill?: boolean;
  /** The date and name stand under the tile, so none is drawn on the picture. */
  captioned?: boolean;
  onOpen: (item: MediaItem) => void;
  onToggleFavorite: (item: MediaItem) => void;
  /** Admin only. Offered on the telescope's own pictures, which can be promoted to a processed image. */
  onMarkProcessed?: (item: MediaItem) => void;
  /** Admin only. The undo of the above, on a processed picture a telescope picture can go back to. */
  onMarkUnprocessed?: (item: MediaItem) => void;
  /** Admin only. Offered on a processed file the viewer cannot open (XISF, PSD...), whose Delete would otherwise be
   *  out of reach: its tile only downloads it. */
  onDelete?: (item: MediaItem) => void;
}) {
  const { t } = useTranslation('library');
  const { isDark, isNight } = useTheme();
  const [imgFailed, setImgFailed] = useState(false);

  const viewer = opensInViewer(item);
  const isVideo = item.kind === 'video';
  const aspect = fill ? 'h-full min-h-0' : size >= TILE_WIDE_FROM ? 'aspect-[4/3]' : 'aspect-square';
  const kindLabel = t(`objectMedia.kind.${item.kind}`);
  const night = nightLabel(item.date);
  // The small date in the corner: the night, else the day a processed file or project was added. Left off the compact tiles.
  const nightCorner = size >= TILE_DATE_FROM && !captioned ? nightLabel(item.date ?? localDateKeyOfTimestamp(item.capturedAt)) : null;
  // A published picture is dated by its first publication; any other by its night.
  const publishedAt = firstPublishedAt(item.processed?.publication);
  const cornerDate = nightCorner && publishedAt
    ? t('objectMedia.tile.publishedOn', { date: formatDate(new Date(publishedAt), { month: 'short', day: 'numeric', year: 'numeric' }) })
    : nightCorner;
  const seconds = item.frameCount && item.exposure ? item.frameCount * Number.parseFloat(item.exposure) : 0;
  const label = [kindLabel, night, item.telescope?.name].filter(Boolean).join(', ');
  const showFormat = item.format === 'FITS' || item.format === 'TIFF';
  const canMarkProcessed = !!onMarkProcessed && canMarkAsProcessed(item);
  const canMarkUnprocessed = !!onMarkUnprocessed && canUnmarkAsProcessed(item);
  // Both callbacks are only passed to an admin.
  const canProcess = !!(onMarkProcessed || onMarkUnprocessed) && item.isFits && (item.kind === 'telescope' || (item.kind === 'processed' && !!item.recordId));
  const canDelete = !!onDelete && canDeleteFromTile(item);
  // A variant is its own object (`M31_mosaic`, `M16_Ha`), so its pictures are known by the owning object's id.
  const variant = variantLabelOf(item.objectId);
  const isMosaic = variant === 'Mosaic';
  const canFavorite = item.kind !== 'video' && (item.isImage || item.isFits);
  // Sits left of whatever else is in the corner (the star, the move-back button), so none of them overlap.
  const deleteRight = canFavorite ? (canMarkUnprocessed ? 'right-16' : 'right-9') : 'right-1.5';

  const surface = isDark ? 'bg-slate-800' : 'bg-slate-100';
  // Where every picture is a finished one, the outline says nothing.
  const outline = isFinishedPicture(item) && !captioned ? 'border border-accent-500/50' : '';

  const fileCard = (
    <div className={`flex h-full w-full flex-col items-center justify-center gap-2 ${isDark ? 'bg-slate-800/60' : 'bg-slate-100'}`}>
      {isVideo
        ? <Play className={`h-7 w-7 ${isDark ? 'text-slate-300' : 'text-slate-600'}`} />
        : <FileDown className={`h-6 w-6 ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />}
      <span className={`font-mono text-[0.625rem] font-bold tracking-wide ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
        {item.format}
      </span>
    </div>
  );

  // A 400 px thumbnail stretched across a featured tile (about 1000 px wide, twice that on a retina screen) is soft.
  const pictureUrl = hiRes && item.previewUrl ? item.previewUrl : item.thumbUrl;

  let picture: React.ReactNode;
  if (item.isFits && pictureUrl) {
    picture = <FitsThumbnail url={item.downloadUrl} thumbUrl={pictureUrl} stretch={1.0} isDark={isDark} />;
  } else if (!isVideo && pictureUrl && !imgFailed && (item.isImage || item.previewable)) {
    picture = (
      <img
        src={pictureUrl}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() => setImgFailed(true)}
        className="h-full w-full object-cover"
      />
    );
  } else {
    picture = fileCard;
  }

  // One line on hover: which picture (title, else the night) and which light filter. Exposure, size and format are in
  // the viewer. A small tile gets no line at all: it sits in a night's row that already says these things, and has
  // room only for its buttons.
  const hoverName = item.title || nightCorner || item.name;
  const published = publishedSites(item.processed?.publication).length > 0;
  const hoverBar = size >= TILE_DATE_FROM && !captioned && (
    <div className={`pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-gradient-to-t from-black/75 to-transparent p-2 pt-6 ${published ? 'pr-14' : ''} text-[0.6875rem] leading-tight text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100`}>
      {item.telescope && (
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: nightSafeColor(item.telescope.color, isNight) }} />
      )}
      <span className="truncate font-medium">{[hoverName, item.filter].filter(Boolean).join(' · ')}</span>
    </div>
  );

  const tileClass = `relative block w-full overflow-hidden rounded-xl ${aspect} ${surface} ${outline} text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500`;
  const external = isVideo && item.videoUrl && !/\.avi$/i.test(item.name) ? item.videoUrl : item.downloadUrl;

  return (
    // Nothing in a tile is meant to be dragged out. The page is also an upload drop zone, so a dragged FITS preview
    // (an image the browser will hand over as a file) used to land on it and upload as a JPEG copy of the preview.
    <div className={`group relative ${fill ? 'h-full' : ''}`} onDragStart={e => e.preventDefault()}>
      {viewer ? (
        <button type="button" onClick={() => onOpen(item)} aria-label={label} className={tileClass}>
          {/* Filling a cell whose height the grid sets: the picture must not contribute a height of its own, or a
              portrait image grows its row to its full size. */}
          {fill ? <div className="absolute inset-0">{picture}</div> : picture}
          {hoverBar}
        </button>
      ) : (
        <a
          href={external}
          target="_blank"
          rel="noreferrer"
          download={isVideo ? undefined : item.name}
          aria-label={label}
          className={tileClass}
        >
          {fill ? <div className="absolute inset-0">{picture}</div> : picture}
          {hoverBar}
        </a>
      )}

      {cornerDate ? (
        <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-baseline justify-between gap-2 rounded-b-xl bg-gradient-to-t from-black/80 to-transparent px-2.5 pb-2 pt-7 text-xs leading-tight tabular-nums text-white/85 group-focus-within:opacity-0 group-hover:opacity-0">
          <span className="truncate font-semibold text-white">{cornerDate}</span>
          {(showFormat || seconds > 0) && <span className="shrink-0">{showFormat ? item.format : formatDuration(seconds)}</span>}
        </span>
      ) : showFormat && (
        <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-lg bg-black/55 px-1.5 py-0.5 font-mono text-[0.625rem] font-bold tracking-wide text-white/90 group-hover:opacity-0">
          {item.format}
        </span>
      )}

      {/* The sites the picture is published on, above the date band. The icons stay on hover, to be clicked. */}
      {published && (
        <span className={`absolute right-1.5 flex items-center gap-1 ${cornerDate ? 'bottom-8' : 'bottom-1.5'}`}>
          <PublishedLinks publication={item.processed?.publication} iconClassName="h-3.5 w-3.5" />
        </span>
      )}

      {variant && (
        <span className={`pointer-events-none absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 ${variantBadgeClass(variant)}`}>
          {isMosaic && <Layers className="h-3 w-3" />}
          {isMosaic ? t('objectMedia.tile.mosaic') : variant}
        </span>
      )}

      {item.processed?.source === 'nebulis-stack' && (
        <Tip text={t('stacking.badge', { ns: 'observations' })} describe={false} className={`absolute left-1.5 ${variant ? 'top-8' : 'top-1.5'} inline-flex`}>
          <StackBadge
            image={item.processed}
            iconOnly
            className="inline-flex rounded-full bg-black/55 p-1.5 text-white/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
          />
        </Tip>
      )}

      {canMarkProcessed && (
        <Tip text={t('objectMedia.tile.markProcessed')} describe={false} className="absolute right-9 top-1.5 inline-flex">
          <button
            type="button"
            onClick={() => onMarkProcessed(item)}
            aria-label={t('objectMedia.tile.markProcessed')}
            className="rounded-full bg-black/45 p-1.5 text-white opacity-0 transition-opacity focus:opacity-100 focus-visible:ring-2 focus-visible:ring-accent-500 group-hover:opacity-100 touch:opacity-100"
          >
            <Sparkles className="h-3.5 w-3.5" />
          </button>
        </Tip>
      )}

      {canProcess && (
        <ProcessLink
          picture={item}
          wrapClass={`absolute top-1.5 inline-flex ${canMarkProcessed || canMarkUnprocessed ? 'right-[66px]' : 'right-9'}`}
          className="rounded-full bg-black/45 p-1.5 text-white opacity-0 transition-opacity hover:bg-black/70 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-accent-500 group-hover:opacity-100 touch:opacity-100"
        />
      )}

      {canMarkUnprocessed && (
        <Tip text={t('objectMedia.tile.markUnprocessed')} describe={false} className="absolute right-9 top-1.5 inline-flex">
          <button
            type="button"
            onClick={() => onMarkUnprocessed(item)}
            aria-label={t('objectMedia.tile.markUnprocessed')}
            className="rounded-full bg-black/45 p-1.5 text-white opacity-0 transition-opacity focus:opacity-100 focus-visible:ring-2 focus-visible:ring-accent-500 group-hover:opacity-100 touch:opacity-100"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
        </Tip>
      )}

      {canDelete && (
        <Tip text={t('objectMedia.tile.delete')} describe={false} className={`absolute ${deleteRight} top-1.5 inline-flex`}>
          <button
            type="button"
            onClick={() => onDelete(item)}
            aria-label={t('objectMedia.tile.delete')}
            className="on-dark rounded-full bg-slate-950/80 p-1.5 text-red-400 opacity-0 transition-opacity hover:text-red-300 focus:opacity-100 focus-visible:ring-2 focus-visible:ring-accent-500 group-hover:opacity-100 touch:opacity-100 group-focus-within:opacity-100"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </Tip>
      )}

      {canFavorite && (
        <Tip text={item.isFavorite ? t('objectMedia.tile.unfavorite') : t('objectMedia.tile.favorite')} describe={false} className="absolute right-1.5 top-1.5 inline-flex">
          <button
            type="button"
            onClick={() => onToggleFavorite(item)}
            aria-pressed={item.isFavorite}
            aria-label={item.isFavorite ? t('objectMedia.tile.unfavorite') : t('objectMedia.tile.favorite')}
            className={`rounded-full bg-black/45 p-1.5 transition-opacity focus:opacity-100 focus-visible:ring-2 focus-visible:ring-accent-500 ${
              item.isFavorite ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 touch:opacity-100'
            }`}
          >
            <Star className={`h-3.5 w-3.5 ${item.isFavorite ? 'fill-accent-400 text-accent-400' : 'text-white'}`} />
          </button>
        </Tip>
      )}
    </div>
  );
});

/** A project archive is a bundle of files, not a picture, so it is a card. */
export function ProjectCard({ item }: { item: MediaItem }) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  return (
    <a
      href={item.downloadUrl}
      download={item.name}
      className={`group flex items-center gap-3 rounded-xl border p-3 transition-colors ${
        isDark ? 'border-slate-800 bg-slate-900 hover:border-slate-600' : 'border-slate-200 bg-white hover:border-slate-300'
      } focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500`}
    >
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg font-mono text-[0.625rem] font-bold ${
        isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-500'
      }`}>
        {item.format}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-sm font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
          {item.title || item.name}
        </span>
        <span className="block truncate text-xs text-slate-500">
          {[item.software, formatBytes(item.size), nightLabel(localDateKeyOfTimestamp(item.capturedAt))].filter(Boolean).join(' · ')}
        </span>
      </span>
      <Download
        aria-label={t('objectMedia.tile.download')}
        className={`h-4 w-4 shrink-0 ${isDark ? 'text-slate-500 group-hover:text-slate-300' : 'text-slate-400 group-hover:text-slate-600'}`}
      />
    </a>
  );
}
