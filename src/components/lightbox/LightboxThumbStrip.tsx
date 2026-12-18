import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, X } from 'lucide-react';
import { useMediaQuery } from '../../hooks/useMediaQuery';

export interface ThumbEntry {
  key: string;
  /** Rendered inside the 56px tile. */
  content: ReactNode;
  /** Accessible label for the tile button. */
  label: string;
  /** A review decision, shown as a small mark on the tile. */
  mark?: 'keep' | 'reject' | null;
}

interface Props {
  entries: ThumbEntry[];
  index: number;
  onSelect: (index: number) => void;
  /** Tiles rendered either side of the current one, before the strip's
   *  rendered width has been measured. Once ResizeObserver reports a real
   *  width this is ignored in favor of however many tiles actually fit. */
  window?: number;
  /** Smaller tiles and tighter padding, so the picture above keeps more of the panel's height. */
  compact?: boolean;
  /** Docked at the left end of the row, on the strip's own line (the zoom readout). */
  start?: ReactNode;
  /** Docked at the right end of the row (the position count). */
  end?: ReactNode;
  /** Show `end` only while the strip is windowed: when every tile is on screen the highlighted tile
   *  already says where you are, and "2 / 7" under seven tiles only repeats it. */
  endOnlyWhenWindowed?: boolean;
}

/** Below `sm` the docked ends float just above the strip, over the foot of the picture: a phone has no room
 *  for them beside it. From `sm` up they sit in the row and the scroller keeps clear of them. */
const SM_QUERY = '(min-width: 640px)';

/** The pixel sizes below are at a 16px root. Tiles, gaps and padding are rem, so they are scaled by the actual root:
 *  the Interface size setting and very wide windows both raise it. */
/** Tile width (`w-16` = 64px) plus the row's `gap-2` (8px). */
const TILE_SLOT_PX = 72;
/** What the row adds beyond its tiles' slots: its 16px of padding less the gap after the last tile. */
const ROW_EXTRA_PX = 8;
/** An overflow marker is narrower than a tile, but budgeting it a full slot
 *  keeps the fit math simple and guarantees the row never overflows. */
const MARKER_SLOTS = 1;

/**
 * Thumbnail strip, windowed around the current index so an observation with
 * several hundred sub-frames does not mount several hundred `<img>` elements.
 *
 * The window size is not a fixed number: a strip on a phone and a strip on a
 * living-room TV have very different amounts of room, so a constant either
 * under-fills the TV or overflows the phone. A ResizeObserver reports the
 * strip's actual rendered width, which converts directly to a tile count via
 * TILE_SLOT_PX. Below that count, every entry is shown and no windowing
 * happens at all — most observations are well under it.
 *
 * The overflow markers are buttons, not labels. Previously they were plain
 * spans reading "+253", which told the user there were more frames and gave
 * them no way to reach them; they now page the window by a screenful.
 */
export function LightboxThumbStrip({
  entries,
  index,
  onSelect,
  window: fallbackSide = 10,
  compact = false,
  start: startSlot,
  end: endSlot,
  endOnlyWhenWindowed = false,
}: Props) {
  const [rootScale, setRootScale] = useState(1);
  // Tile (`h-16 w-16` = 64px, or `h-11 w-11` = 44px compact) plus the row's 8px gap, and the row's own padding.
  const slotPx = (compact ? 52 : TILE_SLOT_PX) * rootScale;
  const rowExtraPx = (compact ? 4 : ROW_EXTRA_PX) * rootScale;
  const { t } = useTranslation('library');
  const stripRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const startRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  /** Room kept free on both sides of the scroller for the docked ends, the same on both so the tiles stay centered.
   *  It only grows while the viewer is open: a narrower count must not make room for one more tile. */
  const [sideWidest, setSideWidest] = useState(0);
  /** From `sm` up the ends sit in the row; below it they float over the picture and wear `on-photo` glass. */
  const docked = useMediaQuery(SM_QUERY);

  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setContainerWidth(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The observer reports after the fact, and the panel resizes (it eases its width as the frame changes), so the
  // width is also read on every commit: a window counted against a stale, wider strip overflowed it.
  // `clientWidth` includes the scroller's padding (the side reserve), which tiles cannot use.
  useLayoutEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    setRootScale((parseFloat(getComputedStyle(el.ownerDocument.documentElement).fontSize) || 16) / 16);
    const cs = getComputedStyle(el);
    const width = el.clientWidth - parseFloat(cs.paddingLeft || '0') - parseFloat(cs.paddingRight || '0');
    if (width > 0) setContainerWidth(prev => (Math.abs(prev - width) < 1 ? prev : width));
  }, [index, entries.length, sideWidest, docked, containerWidth]);

  // Before the first ResizeObserver callback lands, fall back to the `window`
  // prop rather than a guessed width, so there's no flash of an under-filled
  // strip while measurement spins up.
  // The row is `n` tiles with a gap between each, plus its own padding, so it needs `n * 72 + 8`: counting a bare
  // `width / 72` let a full row run a few pixels past the strip and show a scrollbar.
  const maxTiles = containerWidth > 0
    // Never more than fits, down to the current tile alone: a floor of several tiles ran under the docked ends.
    ? Math.max(1, Math.floor((containerWidth - rowExtraPx) / slotPx))
    : fallbackSide * 2 + 1;

  /**
   * The window, centered on the current tile but always spending its full tile
   * budget.
   *
   * The previous version took `side` tiles either side of the index and
   * stopped, so at the start or end of a long list half the window fell
   * outside the array and the rail rendered half empty: frame 1 of 300 showed
   * six tiles in a strip with room for eleven. Sliding the window back inside
   * the array instead keeps it the same size wherever you are in the list.
   */
  let start = 0;
  let end = entries.length;
  const windowed = entries.length > maxTiles;
  if (windowed) {
    // Every slot is filled and there are always `maxTiles` of them, so the row never changes width as you step through
    // a night. In the middle two are overflow markers; at either end the one not needed holds another frame instead.
    const between = Math.max(1, maxTiles - 2 * MARKER_SLOTS);
    const atAnEnd = Math.max(1, maxTiles - MARKER_SLOTS);
    const centered = index - Math.floor((between - 1) / 2);
    if (centered <= 0) end = atAnEnd;
    else if (centered + between >= entries.length) start = entries.length - atAnEnd;
    else {
      start = centered;
      end = centered + between;
    }
  }
  /** How far the overflow markers jump: one screenful of tiles. */
  const page = end - start;
  const showEnd = !!endSlot && (!endOnlyWhenWindowed || windowed);

  // The docked ends change width (the zoom readout goes from "Fit" to "250%", the count comes and goes), so they
  // are watched rather than measured once. Below `sm` they float above the strip and need no room in it.
  // ResizeObserver reports each element once on observe, so this needs no first measurement of its own. With
  // neither end shown there is nothing to observe, and the reserve below ignores the stale width.
  const hasStart = !!startSlot;
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      const widest = Math.max(startRef.current?.offsetWidth ?? 0, endRef.current?.offsetWidth ?? 0);
      setSideWidest(prev => (widest - prev < 1 ? prev : widest));
    });
    if (startRef.current) observer.observe(startRef.current);
    if (endRef.current) observer.observe(endRef.current);
    return () => observer.disconnect();
  }, [showEnd, hasStart]);
  const sideReserve = docked && (hasStart || showEnd) && sideWidest > 0 ? sideWidest + 12 : 0;

  useEffect(() => {
    const thumb = activeRef.current;
    const strip = stripRef.current;
    if (!thumb || !strip) return;
    // Measured against the scroller's own box rather than `offsetLeft`, which
    // is relative to the nearest positioned ancestor and so silently picked up
    // the rail's padding once the tiles moved inside a centering wrapper.
    const thumbBox = thumb.getBoundingClientRect();
    const stripBox = strip.getBoundingClientRect();
    strip.scrollTo({
      left: Math.max(
        0,
        strip.scrollLeft + (thumbBox.left - stripBox.left) - strip.clientWidth / 2 + thumbBox.width / 2,
      ),
      behavior: 'smooth',
    });
  }, [index]);

  if (entries.length <= 1) return null;

  // A marker is exactly a tile wide, so it and a frame can swap places without the row moving.
  const markerClass = `${compact ? 'w-11' : 'w-16'} flex-shrink-0 rounded-full py-1.5 text-center text-[0.625rem] font-medium tabular-nums `
    + 'text-white/50 outline-none transition hover:bg-white/10 hover:text-white '
    + 'focus-visible:ring-2 focus-visible:ring-white/60';

  return (
    // No rule above the rail: the panel is one dark surface, and a hairline
    // across it read as a second card bolted to the bottom of the first. The
    // strip separates itself by sitting on a slightly deeper black instead.
    <div className={`relative z-20 flex-shrink-0 px-3 ${compact ? 'pb-2.5' : 'pb-3 pt-1'}`}>
      <div className="relative">
      {/* Centered, and only as wide as the tiles it holds. A two-frame session
          used to leave a full-width bar with two tiles huddled in the corner of
          it, which read as a rail that had failed to load. `w-max mx-auto`
          inside the scroller is what centers a short row without stranding the
          left end of a long one out of reach, which plain `justify-center`
          does. The rail also no longer paints its own darker band: with the
          tiles centered there is nothing to separate, and the band was drawing
          a box around mostly empty space. */}
      <div
        ref={stripRef}
        data-thumb-scroller=""
        className="no-scrollbar overflow-x-auto pb-1"
        style={sideReserve ? { paddingLeft: sideReserve, paddingRight: sideReserve } : undefined}
      >
        <div className={`mx-auto flex w-max items-center gap-2 rounded-2xl bg-white/[0.04] ${compact ? 'p-1.5' : 'p-2'}
          ring-1 ring-inset ring-white/[0.08] backdrop-blur-md`}>
        {start > 0 && (
          <button
            type="button"
            onClick={() => onSelect(Math.max(0, index - page))}
            aria-label={t('lightboxThumbStrip.jumpBack', { count: Math.min(start, page) })}
            className={markerClass}
          >
            +{start}
          </button>
        )}

        {entries.slice(start, end).map((entry, i) => {
          const idx = start + i;
          const isActive = idx === index;
          return (
            <button
              key={entry.key}
              type="button"
              ref={isActive ? activeRef : null}
              onClick={() => onSelect(idx)}
              aria-label={entry.label}
              aria-current={isActive ? 'true' : undefined}
              // Ring rather than a 2px border, so the tile's picture keeps the
              // full 64px instead of losing four of them to the frame and
              // reflowing by a pixel as the selection moves. Unselected tiles
              // are held back to 55%: with every tile at full strength the
              // strip competed with the picture it is there to navigate.
              // The current tile is a choice that always has one, so it takes
              // the neutral selected look (white, docs/DESIGN.md 2.5 and the
              // overlay rule in 6), not amber: a 2px amber ring means "picked
              // for a bulk action". `white` remaps to ink in Light and to the
              // night red in Night.
              className={`relative ${compact ? 'h-11 w-11' : 'h-16 w-16'} flex-shrink-0 overflow-hidden rounded-lg outline-none transition
                focus-visible:ring-2 focus-visible:ring-white/70 ${
                isActive
                  ? 'opacity-100 ring-2 ring-white'
                  : 'opacity-55 ring-1 ring-inset ring-white/10 hover:opacity-100 hover:ring-white/30'
              }`}
            >
              {entry.content}
              {entry.mark && (
                <span
                  aria-hidden="true"
                  data-thumb-mark={entry.mark}
                  className={`absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full text-white ring-1 ring-black/40 ${
                    entry.mark === 'keep' ? 'bg-emerald-500' : 'bg-red-500'
                  }`}
                >
                  {entry.mark === 'keep' ? <Check className="h-2.5 w-2.5" strokeWidth={3} /> : <X className="h-2.5 w-2.5" strokeWidth={3} />}
                </span>
              )}
            </button>
          );
        })}

        {end < entries.length && (
          <button
            type="button"
            onClick={() => onSelect(Math.min(entries.length - 1, index + page))}
            aria-label={t('lightboxThumbStrip.jumpForward', { count: Math.min(entries.length - end, page) })}
            className={markerClass}
          >
            +{entries.length - end}
          </button>
        )}
        </div>
      </div>
      {startSlot && (
        <div ref={startRef} className={`${docked ? '' : 'on-photo '}absolute bottom-full left-0 mb-2 flex items-center sm:inset-y-0 sm:mb-0 sm:pb-1`}>
          {startSlot}
        </div>
      )}
      {showEnd && (
        <div ref={endRef} className={`${docked ? '' : 'on-photo '}absolute bottom-full right-0 mb-2 flex items-center sm:inset-y-0 sm:mb-0 sm:pb-1`}>
          {endSlot}
        </div>
      )}
      </div>
    </div>
  );
}
