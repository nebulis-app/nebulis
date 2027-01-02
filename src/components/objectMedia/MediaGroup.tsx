import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Button } from '../ui/Button';
import { Tip } from '../ui/Tip';
import { useTranslation } from 'react-i18next';
import { useSunWording } from './solarObjectContext';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { nightSafeColor } from '../../lib/nightSafeColor';
import { formatDuration } from '../../lib/captureMetrics';
import { formatDate } from '../../lib/formatLocale';
import type { MediaGroup as MediaGroupModel, MediaGroupBy, MediaItem, MediaTabId, MediaTelescope } from '../../lib/api/library';
import { MediaTile, ProjectCard } from './MediaTile';
import { FinishedPictures } from './FinishedPictures';
import { NightFrameReview } from '../frameReview/NightFrameReview';
import { gridColumns, MORE_PICTURES, TILE_COMPACT, type TileSize } from './tileSizing';
import { NightDetailsPanel } from './NightDetailsPanel';
import { isCompactNight, isMosaicPanelStack, isTelescopeFits } from './nightLayout';

interface Props {
  group: MediaGroupModel;
  items: MediaItem[];
  groupBy: MediaGroupBy;
  tab: MediaTabId;
  size: TileSize;
  /** False when there is only one group: a heading that never varies is noise. */
  showHeader: boolean;
  onOpen: (item: MediaItem) => void;
  onToggleFavorite: (item: MediaItem) => void;
  onMarkProcessed?: (item: MediaItem) => void;
  onMarkUnprocessed?: (item: MediaItem) => void;
  onDelete?: (item: MediaItem) => void;
  /** The FITS files block folds to its heading when hidden; the choice belongs to the viewer, so the page keeps it. */
  fitsHidden?: boolean;
  onToggleFits?: () => void;
  /** Folds the stacks of single mosaic panels under a heading of their own, below the pictures. */
  foldPanels?: boolean;
  /** Draws only this many pictures, with a button for more. Left out, the group draws all it has. */
  pictureLimit?: number;
  onShowMore?: () => void;
  /** Switch to the Sub-frames tab, scoped to this night. */
  onShowAllSubs: (date: string) => void;
  /** When set, a night's sub-frames render as the analysis list instead of tiles. */
  list?: {
    objectId: string;
    objectName: string;
    isAdmin: boolean;
    onFramesDeleted: () => void;
    /** Opens stacking export for one night, offered once the night's frames are all decided. */
    onExportNight?: (date: string) => void;
    onStackNight?: (date: string) => void;
    /** The night whose review the object banner asked for. */
    reviewNight?: string | null;
    onReviewStarted?: () => void;
  };
  /** Shown at the start of the heading row: the way back to every night and the arrows to the next one. */
  headerLead?: ReactNode;
  /** The pictures and videos this group lists, sub-frames and projects aside. */
  fileCount?: number;
  isAdmin?: boolean;
  /** False for the Sun, Moon and planets, which have no integration time to report. */
  showIntegration?: boolean;
}

/** The thumbnail of a one-row night. Under TILE_DATE_FROM, so the tile leaves its date badge off: the row names the date. */
const COMPACT_THUMB = 100;

function gridStyle(size: TileSize): React.CSSProperties {
  return { gridTemplateColumns: gridColumns(size) };
}

export const MediaGroupSection = memo(function MediaGroupSection({
  group, items, groupBy, tab, size, showHeader, onOpen, onToggleFavorite, onMarkProcessed, onMarkUnprocessed, onDelete, fitsHidden = false, onToggleFits, foldPanels = false, pictureLimit, onShowMore, onShowAllSubs, list,
  headerLead, isAdmin = false, fileCount, showIntegration = true,
}: Props) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [panelsOpen, setPanelsOpen] = useState(false);
  // The heading pins under the nav; whatever pins next (a night's filter strip) pins under the heading, so the heading's
  // height is handed down as a variable rather than guessed (it grows when the telescope names and totals wrap).
  const headerRef = useRef<HTMLElement>(null);
  const [headerHeight, setHeaderHeight] = useState(0);
  // Where the night's review draws its status and main actions, so the heading is the night's one row of controls.
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);
  const { t } = useTranslation('library');
  const sun = useSunWording();
  const { isDark, isNight } = useTheme();

  const { pictures, panels, fitsFiles, subs, projects, telescopes } = useMemo(() => {
    const seen = new Map<string, MediaTelescope>();
    for (const i of items) if (i.telescope) seen.set(i.telescope.id, i.telescope);
    const isPicture = (i: MediaItem) => i.kind !== 'sub' && i.kind !== 'project' && !(tab === 'all' && isTelescopeFits(i));
    // A night that shot nothing but panels shows them: folding them would leave its heading over nothing.
    const fold = foldPanels && (groupBy === 'none' || items.some(i => isPicture(i) && !isMosaicPanelStack(i)));
    const isPanel = (i: MediaItem) => fold && isMosaicPanelStack(i);
    return {
      // On the All tab the telescope's FITS files sit apart from the pictures: they are tall, dark
      // data files that would otherwise fill the grid. The Telescope tab keeps them together.
      pictures: items.filter(i => isPicture(i) && !isPanel(i)),
      panels: items.filter(i => isPicture(i) && isPanel(i)),
      fitsFiles: tab === 'all' ? items.filter(isTelescopeFits) : [],
      subs: items.filter(i => i.kind === 'sub'),
      projects: items.filter(i => i.kind === 'project'),
      telescopes: [...seen.values()],
    };
  }, [items, tab, foldPanels, groupBy]);
  const shownPictures = pictureLimit === undefined ? pictures : pictures.slice(0, pictureLimit);
  const nextPictures = Math.min(MORE_PICTURES, pictures.length - shownPictures.length);

  useEffect(() => {
    const el = headerRef.current;
    if (!el) { setHeaderHeight(0); return undefined; }
    const measure = () => setHeaderHeight(Math.round(el.getBoundingClientRect().height));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [showHeader]);

  const title = groupTitle(group, groupBy, (key, opts) => t(key, { ...opts, ...sun }));
  // The night page that owns this group's files. A group can span variants, so
  // use the object a file in it really lives under.
  const nightObjectId = items.find(i => i.kind !== 'processed' && i.kind !== 'project')?.objectId ?? items[0]?.objectId;
  const muted = 'text-slate-500';

  const meta: string[] = [];
  if (group.subCount > 0) {
    meta.push(group.exposure
      ? t('objectMedia.group.framesExposure', { count: group.frames, exposure: group.exposure })
      : t('objectMedia.group.frames', { count: group.frames }));
  }
  if (group.integrationSec && showIntegration) {
    meta.push(t('objectMedia.group.integration', { time: formatDuration(group.integrationSec) }));
  }
  // A night with no sub-frames still knows its frames from the stacked file's name.
  if (group.subCount === 0 && group.frames > 0) {
    meta.unshift(group.exposure
      ? t('objectMedia.group.framesExposure', { count: group.frames, exposure: group.exposure })
      : t('objectMedia.group.frames', { count: group.frames }));
  }

  // The light filters sit after the frames: the row's thumbnails are too small to say them on hover.
  if (groupBy === 'night') {
    const filters = [...new Set(items.flatMap(i => i.filter ? [i.filter] : []))];
    if (filters.length > 0) meta.splice(group.frames > 0 ? 1 : meta.length, 0, filters.join(', '));
  }

  // Frames are what went into the stacks, not what is listed below, so the heading says how many files that is.
  // The Sub-frames tab's frames are its files.
  if (fileCount && tab !== 'sub') meta.unshift(t('objectMedia.group.files', { count: fileCount }));

  // On a night's row the telescope's FITS files are a chip that opens them: a tile of one outsized the night's own
  // thumbnail and showed the same picture. Other groupings have no row to put it on, so they keep the block of tiles.
  const fitsAsChip = groupBy === 'night' && showHeader && !!group.date && fitsFiles.length > 0;

  const metaLine = (telescopes.length > 0 || meta.length > 0 || fitsAsChip) ? (
    <p className={`mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs ${muted}`}>
      {groupBy === 'night' && telescopes.map(scope => (
        <span key={scope.id} className="inline-flex items-center gap-1">
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: nightSafeColor(scope.color, isNight) }} />
          {scope.name}
        </span>
      ))}
      {meta.map(m => <span key={m}>{m}</span>)}
      {fitsAsChip && (
        // The pseudo-element makes the hit area taller than the chip without making the row taller.
        <Tip text={t('objectMedia.group.openFits', { count: fitsFiles.length })} describe={false} className="inline-flex">
          <button
            type="button"
            onClick={() => onOpen(fitsFiles[0])}
            aria-label={t('objectMedia.group.openFits', { count: fitsFiles.length })}
            className={`relative rounded-full border px-2 font-medium transition-colors before:absolute before:-inset-x-1 before:-inset-y-2.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
              isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {fitsFiles.length > 1 ? `FITS · ${fitsFiles.length}` : 'FITS'}
          </button>
        </Tip>
      )}
    </p>
  ) : null;

  const openNightButton = group.date && nightObjectId && tab !== 'sub' ? (
    <button
      type="button"
      onClick={() => setDetailsOpen(o => !o)}
      aria-expanded={detailsOpen}
      className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
        isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
      }`}
    >
      {t('objectMedia.group.openNight', sun)}
      {detailsOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
    </button>
  ) : null;

  const fitsToggle = fitsFiles.length > 0 && !fitsAsChip ? (
    onToggleFits ? (
      <FoldToggle label={t('objectMedia.group.fitsCount', { count: fitsFiles.length })} open={!fitsHidden} onToggle={onToggleFits} />
    ) : (
      <>{t('objectMedia.group.fitsCount', { count: fitsFiles.length })}</>
    )
  ) : null;

  const fitsGrid = fitsFiles.length > 0 && !fitsAsChip && !fitsHidden ? (
    <div className="grid gap-2" style={gridStyle(TILE_COMPACT)}>
      {fitsFiles.map(i => (
        <MediaTile key={i.id} item={i} size={TILE_COMPACT} onOpen={onOpen} onToggleFavorite={onToggleFavorite} onMarkProcessed={onMarkProcessed} />
      ))}
    </div>
  ) : null;

  // Most nights have one picture, maybe two. A heading band over a full-width grid spent a third of a screen on a
  // single 150px thumbnail, so such a night is one row: the pictures, then what the night was, then the way in.
  // A night with more pictures, with sub-frames or with projects keeps the heading and the grid.
  const compact = !headerLead && !!nightObjectId && isCompactNight(items, group, tab, groupBy, showHeader);

  if (compact) {
    // No `content-visibility` here. These rows flow through CSS columns (ObjectMediaView), which balance the columns
    // from each row's height: a skipped row counts as its 120px placeholder, then paints at its real, taller height
    // once scrolled into view, and the rows below it end up drawn over by the ones that shifted.
    return (
      <section aria-label={title} className={`min-w-0 break-inside-avoid border-b ${isDark ? 'border-slate-800/70' : 'border-slate-200'}`}>
        <div className="flex flex-wrap items-start gap-x-4 gap-y-3 py-3">
          <div className="flex shrink-0 gap-2">
            {pictures.map(i => (
              <div key={i.id} className="w-[100px]">
                <MediaTile item={i} size={COMPACT_THUMB} onOpen={onOpen} onToggleFavorite={onToggleFavorite} onMarkProcessed={onMarkProcessed} onMarkUnprocessed={onMarkUnprocessed} onDelete={onDelete} />
              </div>
            ))}
          </div>
          <div className="min-w-0 flex-1 basis-40 pt-1">
            <h3 className={`text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{title}</h3>
            {metaLine}
            {fitsToggle && <div className={`mt-2 text-xs font-medium ${muted}`}>{fitsToggle}</div>}
          </div>
          {openNightButton}
        </div>
        {detailsOpen && group.date && nightObjectId && (
          <NightDetailsPanel objectId={nightObjectId} date={group.date} isAdmin={isAdmin} />
        )}
        {fitsGrid && <div className="pb-4">{fitsGrid}</div>}
      </section>
    );
  }

  return (
    <section
      aria-label={title}
      className="[content-visibility:auto] [contain-intrinsic-size:auto_320px]"
      style={showHeader ? ({ '--frame-sticky-top': `calc(var(--nav-h) + ${headerHeight}px)` } as CSSProperties) : undefined}
    >
      {showHeader && (
        <header ref={headerRef} className={`sticky top-(--nav-h) z-20 -mx-1 flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 py-2.5 backdrop-blur-md ${
          isDark ? 'bg-slate-950/80' : 'bg-slate-50/85'
        }`}>
          {headerLead && (
            <div className={`flex shrink-0 items-center border-r pr-4 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>{headerLead}</div>
          )}
          <div className="min-w-0 flex-1">
            <h3 className={`truncate text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{title}</h3>
            {metaLine}
          </div>
          {/* One cluster of controls: the review's actions (drawn into the slot) and Night details, evenly spaced. Night
              details is secondary, so it is a quiet outline and the review's button stays the one accent on the row. */}
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:gap-2">
            {list && tab === 'sub' && group.date && <div ref={setActionsSlot} className="flex items-center" />}
            {/* The sub-frame view is for deciding frames, so it has no night details. */}
            {openNightButton}
          </div>
        </header>
      )}
      {showHeader && detailsOpen && group.date && nightObjectId && tab !== 'sub' && (
        <NightDetailsPanel objectId={nightObjectId} date={group.date} isAdmin={isAdmin} />
      )}

      <div className="space-y-4 pb-6">
        {projects.length > 0 && (
          <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
            {projects.map(p => <ProjectCard key={p.id} item={p} />)}
          </div>
        )}

        {pictures.length > 0 && tab === 'processed' && (
          <FinishedPictures items={shownPictures} size={size} grouped={showHeader} onOpen={onOpen} onToggleFavorite={onToggleFavorite} onMarkUnprocessed={onMarkUnprocessed} onDelete={onDelete} />
        )}

        {pictures.length > 0 && tab !== 'processed' && (
          <div className="grid gap-2" style={gridStyle(size)}>
            {shownPictures.map(i => (
              <MediaTile key={i.id} item={i} size={size} onOpen={onOpen} onToggleFavorite={onToggleFavorite} onMarkProcessed={onMarkProcessed} onMarkUnprocessed={onMarkUnprocessed} onDelete={onDelete} />
            ))}
          </div>
        )}

        {nextPictures > 0 && onShowMore && (
          <div className="flex justify-center">
            <Button variant="quiet" type="button" onClick={onShowMore}>{t('objectMedia.group.showMore', { n: nextPictures })}</Button>
          </div>
        )}

        {panels.length > 0 && (
          <div className="space-y-2">
            <h4 className={`text-xs font-medium ${muted}`}>
              <FoldToggle label={t('objectMedia.group.panelsCount', { count: panels.length })} open={panelsOpen} onToggle={() => setPanelsOpen(o => !o)} />
            </h4>
            {panelsOpen && (
              <div className="grid gap-2" style={gridStyle(TILE_COMPACT)}>
                {panels.map(i => (
                  <MediaTile key={i.id} item={i} size={TILE_COMPACT} onOpen={onOpen} onToggleFavorite={onToggleFavorite} onMarkProcessed={onMarkProcessed} />
                ))}
              </div>
            )}
          </div>
        )}

        {fitsToggle && (
          <div className="space-y-2">
            <h4 className={`text-xs font-medium ${muted}`}>{fitsToggle}</h4>
            {fitsGrid}
          </div>
        )}

        {subs.length > 0 && (
          <div className="space-y-2">
            {tab === 'all' && (
              <div className="flex items-center gap-2">
                <h4 className={`text-xs font-medium ${muted}`}>
                  {t('objectMedia.tab.sub')} · {group.subCount}
                </h4>
                {group.subCount > subs.length && group.date && (
                  <button
                    type="button"
                    onClick={() => { if (group.date) onShowAllSubs(group.date); }}
                    className={`rounded-lg text-xs font-medium hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${isDark ? 'text-accent-400' : 'text-accent-600'}`}
                  >
                    {t('objectMedia.group.showAllSubs')}
                  </button>
                )}
              </div>
            )}
            {list && tab === 'sub' && group.date ? (
              <NightFrameReview
                key={group.date}
                objectId={list.objectId}
                objectName={list.objectName}
                date={group.date}
                includeVariants
                isAdmin={list.isAdmin}
                onFramesDeleted={list.onFramesDeleted}
                onExportForStacking={list.onExportNight && group.date ? () => list.onExportNight?.(group.date as string) : undefined}
                onStack={list.onStackNight && group.date ? () => list.onStackNight?.(group.date as string) : undefined}
                headerSlot={showHeader ? actionsSlot : undefined}
                autoReview={list.reviewNight === group.date}
                onAutoReviewStarted={list.onReviewStarted}
                variant="embedded"
              />
            ) : (
              <div className="grid gap-2" style={gridStyle(tab === 'all' ? TILE_COMPACT : size)}>
                {subs.map(i => (
                  <MediaTile key={i.id} item={i} size={tab === 'all' ? TILE_COMPACT : size} onOpen={onOpen} onToggleFavorite={onToggleFavorite} />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
});

/** The heading of a block that folds: what is in it and how many. The chevron says that it opens. */
function FoldToggle({ label, open, onToggle }: { label: string; open: boolean; onToggle: () => void }) {
  return (
    // The pseudo-element gives a finger more to hit than the line of small text.
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className="relative inline-flex items-center gap-1 rounded-lg before:absolute before:-inset-x-1 before:-inset-y-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
    >
      {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
      {label}
    </button>
  );
}

type TFn = (key: string, opts?: Record<string, unknown>) => string;

function groupTitle(group: MediaGroupModel, groupBy: MediaGroupBy, t: TFn): string {
  switch (group.key) {
    case '_across': return t('objectMedia.group.across');
    case '_projects': return t('objectMedia.group.projects');
    case 'all': return t('objectMedia.group.all');
    case '_none':
      return groupBy === 'night' ? t('objectMedia.group.noNight')
        : groupBy === 'telescope' ? t('objectMedia.group.noTelescope')
          : groupBy === 'filter' ? t('objectMedia.group.noFilter')
            : groupBy === 'panel' ? t('objectMedia.group.noPanel')
              : t('objectMedia.group.all');
  }
  if (groupBy === 'night' && group.date) {
    // Short month, like the date in a tile's corner, so the page has one way of writing a night.
    return formatDate(new Date(`${group.date}T12:00:00`), { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' });
  }
  if (groupBy === 'type') return t(`objectMedia.tab.${group.key}`);
  if (groupBy === 'panel') return t('objectMedia.group.panel', { panel: group.label });
  return group.label;
}
