import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Keyboard, Maximize2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { useTheme } from '../../hooks/useTheme';
import { useSwipeDownToClose } from '../../hooks/useSwipeDownToClose';
import { LightboxThumbStrip, type ThumbEntry } from './LightboxThumbStrip';
import { LB_SEGMENT, LB_BAR, LB_GROUP, LB_ICON_BTN, LB_TEXT_BTN, LB_ACTIVE, LB_CLOSE_BTN } from './chrome';
import { ShortcutsCard } from './ShortcutsCard';
import type { ZoomControls } from './zoomControls';
import { Tip } from '../ui/Tip';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  /** When set, Escape and a backdrop click run this instead of closing the
   *  viewer (the open annotation card dismisses itself first). */
  onEscape?: () => void;
  /** Accessible dialog name. */
  dialogTitle: string;

  titleIcon?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  /** What the frame was judged as: score, grade, flags, the reason. Only review surfaces pass it. */
  verdict?: ReactNode;
  /** The verdict's reason in words, and any note under it. Always in its own row. */
  verdictNote?: ReactNode;
  /**
   * The next few frames' grades, so the person can see the queue ending rather than discovering it.
   * `null` is a frame that has not been measured.
   */
  upcoming?: Array<'good' | 'fair' | 'bad' | null>;
  /** Frames still waiting for a decision, shown beside the position. */
  remaining?: number;
  /** Adds K / X / Z to the first-run hint. */
  reviewHints?: boolean;
  /** The `?` card. The caller owns the state so its Escape and key handlers can close the card first. */
  shortcuts?: { open: boolean; onToggle: () => void; edit?: boolean; favorite?: boolean };

  index: number;
  count: number;
  onPrev: () => void;
  onNext: () => void;
  onSelectIndex: (i: number) => void;

  zoom?: ZoomControls;
  /** Controls specific to the content type, e.g. the FITS stretch slider. */
  extraControls?: ReactNode;
  /** Share / download / edit / delete buttons. */
  actions?: ReactNode;
  /** Buttons that change how the picture is shown (the annotation overlay), grouped with fullscreen. */
  viewActions?: ReactNode;

  /**
   * Fullscreen (AstroBin-style) mode: strips the header, zoom toolbar, and
   * thumbnail strip down to just the picture, edge-to-edge, with a floating
   * exit button. Both `immersive` and `onToggleImmersive` are controlled by
   * the caller so its own zoom/pan state (`children`) carries over unchanged
   * across the transition. Omitting `onToggleImmersive` hides the expand
   * button entirely (used for content with no zoom engine to hand off to,
   * e.g. the FITS viewer).
   */
  immersive?: boolean;
  onToggleImmersive?: () => void;

  thumbs?: ThumbEntry[];
  /** Disables swipe-to-close, e.g. while the image is zoomed and pannable. */
  swipeDisabled?: boolean;
  /** Transient message shown over the pane (share results, and similar). */
  status?: string | null;
  /**
   * Small already-loaded version of the current item, thrown far out of focus
   * behind the whole panel. A frame of the Veil should not sit on a flat slab
   * of gray, and a portrait stack leaves a lot of panel either side of itself.
   * A thumbnail is the right source: it is in cache from the grid behind the
   * viewer, and it is about to be blurred to nothing anyway.
   */
  ambientSrc?: string | null;
  /**
   * Width / height of the item being shown, once it is known.
   *
   * The panel is sized to the picture rather than to the screen. Every Seestar
   * stack is portrait, and in a fixed 1400px panel that left the frame as a
   * column down the middle with two thirds of the viewer as bare black either
   * side of it, the title stranded in one far corner and the toolbar in the
   * other. See the width calculation below for why this cannot feed back into
   * the fit zoom.
   */
  contentAspect?: number | null;
  /**
   * The narrowest the panel may get, in rem. 54 suits viewers whose toolbar carries extra controls
   * (the observation viewer's FITS stretch and review verdict); a viewer with only the standard
   * tools can pass less so a portrait picture is not left in a sea of empty stage.
   */
  minPanelRem?: number;
  /**
   * Compact header: the title, these buttons together in one toolbar, and Close on its own. Replaces the second row of
   * zoom / view / action groups, which move to a zoom readout on the picture and an overflow menu that the caller builds.
   * On a narrow panel the toolbar takes its own row under the title. Omit it for the full toolbar (the catalog picture
   * viewer uses that).
   */
  compactHeader?: ReactNode;
  /**
   * The zoom readout (`LightboxZoomPill`). Docked at the left of the thumbnail row so zoom, strip and count share
   * one line; with no strip (one item) it floats at the foot of the picture instead. Hidden in fullscreen.
   */
  zoomPill?: ReactNode;

  children: ReactNode;
}

/**
 * How wide the panel is allowed to be for a picture of a given aspect ratio.
 *
 * `95dvh * aspect` is the width the frame would need if the stage were the full
 * height of the panel. The stage is shorter than that (the header and the rail
 * take their cut), so the pane always ends up wider than the fitted picture,
 * which is what keeps this out of a feedback loop: the fit zoom for a portrait
 * frame is decided by the pane's height, and narrowing the panel never touches
 * it. A landscape frame is capped by the 88rem ceiling long before the width
 * could bind. The 54rem floor is the point below which the header's own
 * controls would start to crowd the title.
 */
function panelMaxWidth(aspect: number | null | undefined, minRem: number): string | undefined {
  if (!aspect || !Number.isFinite(aspect) || aspect <= 0) return undefined;
  return `min(88rem, max(${minRem}rem, calc(95dvh * ${aspect.toFixed(3)} + 8rem)))`;
}

/**
 * Chrome shared by the observation viewer and the gallery viewer: the
 * accessible dialog, header layout, navigation, zoom toolbar, thumbnail strip,
 * and swipe-to-close.
 *
 * Both viewers previously reimplemented all of this separately and had drifted
 * apart, so a fix in one never reached the other. Content-specific behavior
 * (FITS rendering, per-item actions) stays with the caller through slots.
 *
 * The surface is night-side in every theme (see `./chrome`), so nothing in here
 * takes an `isDark`. The old viewer was a white card in light mode, which put a
 * sheet of paper around an astrophoto and blew out the eye's adaptation the
 * moment you opened a frame.
 */
export function LightboxFrame({
  isOpen, onClose, onEscape, dialogTitle,
  titleIcon, title, subtitle, verdict, verdictNote, upcoming, remaining, reviewHints, shortcuts,
  index, count, onPrev, onNext, onSelectIndex,
  zoom, extraControls, actions, viewActions,
  immersive, onToggleImmersive,
  thumbs, swipeDisabled, status, ambientSrc, contentAspect, minPanelRem = 54, compactHeader, zoomPill, children,
}: Props) {
  const { t } = useTranslation('library');
  const { isDark, isNight } = useTheme();
  // In the light theme the viewer is pale like the rest of the app (`hero-soft` mirrors the colors for everything inside it); the photo
  // keeps its own dark sky, and the controls drawn over it are `on-photo` glass.
  const light = !isDark && !isNight;
  // Escape and a backdrop click both route through Modal's own `onClose`.
  // While immersive, that should back out to the windowed view rather than
  // tear down the whole viewer — the same one-level-at-a-time behavior the
  // delete confirmation already gets by suspending the outer key handler.
  const effectiveOnClose = onEscape ?? (immersive ? (onToggleImmersive ?? onClose) : onClose);
  const { handlers: swipe, dy, dragging } = useSwipeDownToClose(onClose, { disabled: swipeDisabled || immersive });

  // The keyboard hint used to be permanent, hardcoded white, and positioned
  // over the thumbnail strip. It is a first-run nudge, so it now says its piece
  // and leaves: after four seconds, or as soon as the user navigates and has
  // plainly worked it out.
  const [hintDismissed, setHintDismissed] = useState(false);
  useEffect(() => {
    if (!isOpen || count <= 1) return;
    const timer = setTimeout(() => setHintDismissed(true), 4000);
    return () => clearTimeout(timer);
  }, [isOpen, count]);

  const [seenIndex, setSeenIndex] = useState(index);
  if (seenIndex !== index) {
    setSeenIndex(index);
    setHintDismissed(true);
  }
  const showHint = isOpen && count > 1 && !hintDismissed;

  /**
   * The last shape we were told about, kept until a new one arrives.
   *
   * A frame's dimensions are only known once it has decoded, so on every
   * navigation the live value is null for a moment. Sizing off that directly
   * made the panel snap out to full width and back on each step through a
   * session, which is far more distracting than the mat it was there to
   * remove. Frames from one session are all the same shape anyway.
   */
  const [stickyAspect, setStickyAspect] = useState(contentAspect ?? null);
  if (contentAspect && contentAspect !== stickyAspect) setStickyAspect(contentAspect);

  if (!isOpen) return null;

  const shortcutsButton = shortcuts ? (
    <Tip text={t('lightboxFrame.shortcutsToggle')} describe={false} className="inline-flex">
      <button
        type="button"
        onClick={shortcuts.onToggle}
        aria-label={t('lightboxFrame.shortcutsToggle')}
        aria-pressed={shortcuts.open}
        className={`${LB_ICON_BTN} ${shortcuts.open ? LB_ACTIVE : ''}`}
      >
        <Keyboard className="h-4 w-4" />
      </button>
    </Tip>
  ) : null;

  const upcomingText = upcoming && upcoming.length > 0
    ? t('lightboxFrame.upcomingTitle', {
        count: upcoming.length,
        grades: upcoming.map(g => g
          ? t(`observationDetail.frameAnalysisModal.grades.${g}`, { ns: 'observations' })
          : t('galleryModal.notMeasured')).join(', '),
      })
    : undefined;

  const stripShown = !!thumbs && thumbs.length > 1 && !immersive;
  // A review queue's count says more than the total ("56 left", the next grades), so it stays even when
  // every tile is on screen. A plain "2 / 7" shows only while the strip is windowed.
  const positionCarriesMore = (remaining !== undefined && remaining > 0 && remaining < count) || (!!upcoming && upcoming.length > 0);

  /* Position in the list, next to the arrows and thumbnails that move through it, which leaves the title room for its file name. */
  // The pill holds the width of the last position from the start, so it does not grow between frame 9 and frame 10.
  // The digits not there yet are padding split over both ends, which keeps the contents centered.
  const padCh = (String(count).length - String(index + 1).length) / 2;
  const position = (
    <span style={{ paddingInline: `calc(0.625rem + ${padCh}ch)` }} className="pointer-events-none inline-flex h-7 select-none items-center gap-1 rounded-full
      bg-black/30 text-[0.75rem] font-medium tabular-nums text-white/85 ring-1 ring-inset ring-white/10 backdrop-blur-sm">
      {index + 1}
      <span className="text-white/30">/</span>
      {count}
      {/* Only once it says something the total does not: "68 / 68 left" on an untouched night is noise. */}
      {remaining !== undefined && remaining > 0 && remaining < count && (
        <>
          <span className="text-white/30">·</span>
          <span className="text-white/55">{t('lightboxFrame.leftToDecide', { count: remaining })}</span>
        </>
      )}
      {upcoming && upcoming.length > 0 && (
        // Where the queue ends. Five dots, the same colors as the timeline behind the list. The
        // pill ignores the pointer so it never blocks a pan; the dots take it back for their tooltip.
        <Tip text={upcomingText} describe={false} className="pointer-events-auto ml-1.5 inline-flex">
          <span
            className="flex items-center gap-0.5"
            role="img"
            aria-label={upcomingText}
          >
            {upcoming.map((grade, i) => (
              <span
                key={i}
                className={`h-1.5 w-1.5 rounded-full ${
                  grade === 'good' ? 'bg-emerald-400' : grade === 'fair' ? 'bg-amber-400'
                    : grade === 'bad' ? 'bg-red-400' : 'bg-white/25'
                }`}
              />
            ))}
          </span>
        </Tip>
      )}
    </span>
  );

  return (
    <Modal
      isOpen
      onClose={effectiveOnClose}
      title={dialogTitle}
      focusOnOpen="dialog"
      backdropStyle={immersive ? undefined : { backgroundColor: light ? `rgba(15,23,42,${0.55 * Math.max(0, 1 - dy / 400)})` : `rgba(0,0,0,${0.92 * Math.max(0, 1 - dy / 400)})` }}
      backdropClassName={immersive ? (light ? 'bg-slate-100' : 'bg-black') : ' '}
      edgeToEdge={immersive}
      className={immersive
        ? `flex h-full w-full max-w-none flex-col overflow-hidden hero-soft ${light ? 'bg-slate-950' : 'bg-black'}`
        : `w-full max-w-[88rem] h-[95dvh] max-h-full flex flex-col rounded-3xl bg-slate-950
          hero-panel hero-soft overflow-hidden touch-pan-y overscroll-contain
          transition-[max-width] duration-300 ease-out`}
      style={immersive ? undefined : { maxWidth: panelMaxWidth(stickyAspect, minPanelRem) }}
    >
      <div
        {...swipe}
        className="relative flex h-full min-h-0 flex-col"
        style={{
          transform: dy ? `translateY(${dy}px)` : undefined,
          transition: dragging ? 'none' : 'transform 200ms ease-out',
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        {/* Ambient. Scaled well past the panel so the blur's own soft edge is
            cropped away rather than feathering to transparent inside it, the
            same treatment SessionHero gives its frame. */}
        {/* Not in the light theme: a blurred dark sky behind a pale panel only reads as a gray cast, and it fades in after each picture loads. */}
        {ambientSrc && !light && (
          <img
            key={ambientSrc}
            src={ambientSrc}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full scale-[1.6] object-cover
              blur-[80px] saturate-150 opacity-40 transition-opacity duration-500"
          />
        )}
        {!immersive && <div className="pointer-events-none absolute inset-0 bg-slate-950/70" />}
        {!immersive && (
          <div className="hero-ring pointer-events-none absolute inset-0 rounded-3xl" />
        )}

        {/* Header. Stacks on narrow screens: the toolbar carries up to a dozen
            controls and cannot share a single row with the title on a phone.
            No rule underneath it, unlike the old card: the scrim behind the
            text is what separates it from the picture, so the panel reads as
            one dark surface rather than three boxes stacked up. Swapped out
            entirely for a single floating exit button in immersive mode —
            see below. */}
        {!immersive && compactHeader && (
          // A container query, not a viewport one, for the same reason as the full toolbar below.
          <div className="@container relative z-30 flex-shrink-0">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2.5 bg-gradient-to-b from-black/50 to-transparent
              px-4 py-3 @[32rem]:grid-cols-[minmax(0,1fr)_auto_auto] sm:px-5">
              <div className="col-start-1 row-start-1 min-w-0">
                <span
                  className="font-display block truncate text-[0.9375rem] font-semibold tracking-tight text-white"
                  title={typeof title === 'string' ? title : undefined}
                >
                  {title}
                </span>
                {subtitle && (
                  <span className="mt-0.5 block truncate text-[0.75rem] text-white/70">{subtitle}</span>
                )}
              </div>
              {/* No overflow or clipping here: the more menu opens out of this bar. */}
              <div className={`${LB_GROUP} col-span-2 row-start-2 justify-self-center @[32rem]:col-span-1 @[32rem]:col-start-2 @[32rem]:row-start-1`}>
                {compactHeader}
              </div>
              <button type="button" onClick={onClose} aria-label={t('lightboxFrame.closeAria')}
                className={`${LB_CLOSE_BTN} col-start-2 row-start-1 @[32rem]:col-start-3`}>
                <X className="h-4.5 w-4.5" />
              </button>
            </div>
          </div>
        )}

        {/* A compact header replaces the toolbar row, not the review verdict: the score, its flags and
            the reason still sit on their own line under the title. */}
        {!immersive && compactHeader && (verdict || verdictNote) && (
          <div className="relative z-10 space-y-1 px-4 pb-2 sm:px-5">
            {verdict}
            {verdictNote}
          </div>
        )}

        {!immersive && !compactHeader && (
        // A container query, not a viewport one: the panel is sized to the picture, so a portrait frame
        // gives a narrow panel on a wide screen. Narrow, the title takes its own row with Close beside it
        // and the tools sit underneath; wide, all three share one row.
        <div className="@container relative z-10 flex-shrink-0">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2.5 bg-gradient-to-b from-black/50 to-transparent
          px-3 py-3 @[64rem]:grid-cols-[minmax(0,1fr)_auto_auto] sm:px-5 sm:py-4">
          <div className="col-start-1 row-start-1 flex min-w-0 items-center gap-3">
            {titleIcon && (
              <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl
                bg-white/[0.06] ring-1 ring-inset ring-white/10">
                {titleIcon}
              </div>
            )}
            <div className="min-w-0">
              <span
                className="font-display block truncate text-[0.875rem] font-semibold tracking-tight text-white"
                title={typeof title === 'string' ? title : undefined}
              >
                {title}
              </span>
              {subtitle && (
                // The detail line ends in the filename, which is the first
                // thing to be truncated once the panel sizes itself to the
                // picture. Hovering gives it back rather than losing it.
                <span
                  className="mt-0.5 block truncate text-[0.75rem] text-white/50"
                  title={typeof subtitle === 'string' ? subtitle : undefined}
                >
                  {subtitle}
                </span>
              )}
            </div>
          </div>

          {/* Close sits outside the scrolling group row. On a phone the tools
              overflow and scroll sideways, and the one control that gets you
              out of the viewer must never be the one that scrolled away. */}
          <div className="contents">
          {/* Stacked (narrow panel) the tools sit on the picture's centre line rather than hugging the left edge. */}
          <div className="col-span-2 row-start-2 -mx-1 flex min-w-0 items-center gap-2 overflow-x-auto px-1 sm:mx-0 sm:justify-center sm:overflow-visible sm:px-0 @[64rem]:col-span-1 @[64rem]:col-start-2 @[64rem]:row-start-1 @[64rem]:justify-start">
            {/* One glass bar from sm up (three separate pills of different widths looked ragged); below sm each
                segment stays its own pill so the row can still scroll sideways on a phone. */}
            <div className={LB_BAR}>
            {zoom && (
              <div className={LB_SEGMENT}>
                <Tip text={t('lightboxFrame.zoomOutTitle')} describe={false} className="inline-flex">
                  <button type="button" onClick={zoom.zoomOut} disabled={!zoom.canZoomOut}
                    aria-label={t('lightboxFrame.zoomOutAria')} className={LB_ICON_BTN}>
                    <ZoomOut className="h-4 w-4" />
                  </button>
                </Tip>
                <Tip text={t('lightboxFrame.fitTitle')} describe={false} className="inline-flex">
                  <button
                    type="button"
                    onClick={zoom.setFit}
                    className={`${LB_TEXT_BTN} min-w-[3.25rem] tabular-nums ${zoom.isFit ? LB_ACTIVE : ''}`}
                  >
                    {zoom.isFit ? t('lightboxFrame.fitLabel') : `${zoom.zoomPercent}%`}
                  </button>
                </Tip>
                <Tip text={t('lightboxFrame.zoomInTitle')} describe={false} className="inline-flex">
                  <button type="button" onClick={zoom.zoomIn} disabled={!zoom.canZoomIn}
                    aria-label={t('lightboxFrame.zoomInAria')} className={LB_ICON_BTN}>
                    <ZoomIn className="h-4 w-4" />
                  </button>
                </Tip>
                {/* True 1:1. The single most useful zoom for judging star shape
                    and noise, and previously unreachable. */}
                <Tip text={t('lightboxFrame.actualSizeTitle')} describe={false} className="inline-flex">
                  <button
                    type="button"
                    onClick={zoom.setActualSize}
                    aria-label={t('lightboxFrame.actualSizeAria')}
                    className={`${LB_TEXT_BTN} ${!zoom.isFit && zoom.zoomPercent === 100 ? LB_ACTIVE : ''}`}
                  >
                    1:1
                  </button>
                </Tip>
                {/* With the zoom keys rather than in a pill of its own: it is pressed once, then known. */}
                {shortcutsButton}
              </div>
            )}

            {(viewActions || onToggleImmersive || (shortcutsButton && !zoom)) && (
              <div className={LB_SEGMENT}>
                {viewActions}
                {!zoom && shortcutsButton}
                {onToggleImmersive && (
                  <Tip text={t('lightboxFrame.fullscreenTitle')} describe={false} className="inline-flex">
                    <button
                      type="button"
                      onClick={onToggleImmersive}
                      aria-label={t('lightboxFrame.fullscreenAria')}
                      className={LB_ICON_BTN}
                    >
                      <Maximize2 className="h-4 w-4" />
                    </button>
                  </Tip>
                )}
              </div>
            )}

            {extraControls && <div className={LB_SEGMENT}>{extraControls}</div>}
            {/* On a phone this row overflows sideways, and the first thing in it should be the
                decision, not the zoom buttons: Fit, 1:1 and pinch are the same gesture there. */}
            {actions && <div className={`${LB_SEGMENT} order-first sm:order-none`}>{actions}</div>}
            </div>
            {/* Narrow panel: the verdict fills the right of the tools row instead of taking a row of its
                own, so the picture keeps that height. Wide panel: the row is shared with the title, so
                the verdict drops to the note row below (the duplicate there is shown instead). */}
            {verdict && <div className="ml-auto flex-shrink-0 pl-3 @[64rem]:hidden">{verdict}</div>}
          </div>

          <button type="button" onClick={onClose} aria-label={t('lightboxFrame.closeAria')}
            className={`${LB_CLOSE_BTN} col-start-2 row-start-1 @[64rem]:col-start-3`}>
            <X className="h-4.5 w-4.5" />
          </button>
          </div>
        </div>

        {/* The reason in words, and on a wide panel the verdict too. Its own row rather than a line under
            the title: the title column is the one part of the header a wide toolbar can squeeze, and a
            sentence set in a 150px column runs down the picture. */}
        {(verdict || verdictNote) && (
          <div className={`relative z-10 space-y-1 px-3 pb-2 sm:px-5 sm:pb-3 ${verdictNote ? '' : 'hidden @[64rem]:block'}`}>
            {verdict && <div className="hidden @[64rem]:block">{verdict}</div>}
            {verdictNote}
          </div>
        )}
        </div>
        )}

        {immersive && (
          <div className="absolute right-3 top-3 z-20 flex items-center gap-2 sm:right-4 sm:top-4">
            <button
              type="button"
              onClick={onToggleImmersive}
              aria-label={t('lightboxFrame.exitFullscreenAria')}
              className={LB_CLOSE_BTN}
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>
        )}

        {/* Content pane. The inner element is the one measured by the zoom
            engine, so its box is exactly the visible area with no padding to
            account for. */}
        <div className="relative z-10 min-h-0 flex-1">
          {children}

          {shortcuts?.open && (
            <ShortcutsCard
              review={!!reviewHints}
              edit={shortcuts.edit}
              favorite={shortcuts.favorite}
              onClose={shortcuts.onToggle}
            />
          )}

          {count > 1 && (
            <>
              <EdgeNav side="left" onClick={onPrev} disabled={index <= 0} />
              <EdgeNav side="right" onClick={onNext} disabled={index >= count - 1} />
            </>
          )}

          {/* No strip (or fullscreen): the zoom and the position float at the foot of the picture. With a strip they
              dock into its row instead, below. */}
          {!stripShown && !immersive && zoomPill && (
            <div className="on-photo absolute bottom-3 left-3 z-20">{zoomPill}</div>
          )}
          {!stripShown && count > 1 && !immersive && (
            <div className="on-photo absolute bottom-3 right-3 z-20">{position}</div>
          )}

          {status && (
            <div className="pointer-events-none absolute bottom-3 left-1/2 z-20 -translate-x-1/2" role="status">
              <span className="on-photo rounded-full bg-black/75 px-3.5 py-1.5 text-xs text-white/90
                ring-1 ring-inset ring-white/15 backdrop-blur-md">
                {status}
              </span>
            </div>
          )}

          {showHint && !status && (
            // Keyboard-only advice, so it is not shown at phone widths: there
            // is no keyboard to nudge anyone towards, and wrapped onto three
            // lines it covered the bottom of the frame.
            <div className="pointer-events-none absolute bottom-3 left-1/2 z-20 hidden -translate-x-1/2 sm:block">
              <span className="on-photo flex items-center gap-2 whitespace-nowrap rounded-full bg-black/30 px-3 py-1.5 text-[0.6875rem]
                text-white/80 ring-1 ring-inset ring-white/10 backdrop-blur-sm">
                {reviewHints ? (
                  <>
                    <Key>K</Key> {t('lightboxFrame.keepHint')}
                    <span className="text-white/30">·</span>
                    <Key>X</Key> {t('lightboxFrame.rejectHint')}
                    <span className="text-white/30">·</span>
                    <Key>Z</Key> {t('lightboxFrame.undoHint')}
                    <span className="text-white/30">·</span>
                    <Key>{t('lightboxFrame.spaceKey')}</Key> {t('lightboxFrame.nextHint')}
                    <span className="text-white/30">·</span>
                    <Key>?</Key> {t('lightboxFrame.helpHint')}
                  </>
                ) : (
                  <>
                    <Key>←</Key><Key>→</Key> {t('lightboxFrame.browseHint')}
                    <span className="text-white/30">·</span>
                    <Key>F</Key> {t('lightboxFrame.fitHint')}
                    <span className="text-white/30">·</span>
                    <Key>1</Key> {t('lightboxFrame.actualSizeHint')}
                    <span className="text-white/30">·</span>
                    <Key>?</Key> {t('lightboxFrame.helpHint')}
                  </>
                )}
              </span>
            </div>
          )}
        </div>

        {thumbs && !immersive && (
          <LightboxThumbStrip
            entries={thumbs}
            index={index}
            onSelect={onSelectIndex}
            compact={!!compactHeader}
            start={zoomPill}
            end={position}
            endOnlyWhenWindowed={!positionCarriesMore}
          />
        )}
      </div>
    </Modal>
  );
}

/** One key in the first-run hint. */
function Key({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded-lg bg-white/10 px-1.5 py-0.5 font-sans text-[0.625rem] font-medium text-white/90">
      {children}
    </kbd>
  );
}

/**
 * Navigation on the picture's own edge.
 *
 * The chevrons used to sit in the header beside the counter, which put the
 * two most-used controls in the viewer as far from the picture as the layout
 * allowed. Here they land where the pointer already is, and they disappear
 * rather than gray out at the ends of the list, so the frame is never framed
 * by two dead buttons.
 */
function EdgeNav({ side, onClick, disabled }: {
  side: 'left' | 'right';
  onClick: () => void;
  disabled: boolean;
}) {
  const { t } = useTranslation('library');
  const Icon = side === 'left' ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={side === 'left' ? t('lightboxFrame.previousImageAria') : t('lightboxFrame.nextImageAria')}
      className={`on-photo absolute top-1/2 z-20 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full
        bg-black/30 text-white/75 opacity-70 ring-1 ring-inset ring-white/15 backdrop-blur-sm outline-none
        transition hover:bg-black/70 hover:text-white hover:opacity-100 focus-visible:opacity-100
        focus-visible:ring-2 focus-visible:ring-white/60 disabled:pointer-events-none disabled:opacity-0
        sm:h-11 sm:w-11 ${side === 'left' ? 'left-1.5 sm:left-3' : 'right-1.5 sm:right-3'}`}
    >
      <Icon className="h-5 w-5" />
    </button>
  );
}

/** Pane wrapper that the zoom engine measures. Use inside `LightboxFrame`. */
export function LightboxPane({
  zpRef, isPanning, canPan, handlers, flush, reserve, children,
}: {
  /** Callback ref from `useZoomPan`, so the pane is measured whenever it mounts. */
  zpRef: (el: HTMLDivElement | null) => void;
  isPanning: boolean;
  canPan: boolean;
  handlers: Record<string, unknown>;
  /** No inset — the picture should be the only thing on screen. Used by the
   *  fullscreen mode; the windowed view keeps a small margin so the picture
   *  doesn't touch the panel's own rounded corners. */
  flush?: boolean;
  /** Space kept free along the left or top edge, in px, for a panel that must not sit over the picture. The
   *  pane itself shrinks, so the picture can neither fit nor zoom under it: the pane clips at its own edge. */
  reserve?: { left: number; top: number };
  children: ReactNode;
}) {
  return (
    <div
      ref={zpRef}
      {...handlers}
      data-lightbox-pane=""
      className={`absolute flex touch-none items-center justify-center overflow-hidden ${
        flush ? 'inset-0' : 'inset-2 sm:inset-4'
      }`}
      style={{
        cursor: canPan ? (isPanning ? 'grabbing' : 'grab') : undefined,
        // Margins shrink an absolutely positioned box that has all four insets, whatever the breakpoint's inset is.
        marginLeft: reserve?.left || undefined,
        marginTop: reserve?.top || undefined,
      }}
    >
      {children}
    </div>
  );
}
