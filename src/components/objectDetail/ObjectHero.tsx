/**
 * The banner at the top of a library object.
 *
 * An object page is the record of a target you keep coming back to, so it opens
 * on the best picture you have of it and the totals that picture cost. The old
 * header set that picture as a 176px square beside a paragraph, with a 176px
 * rail of catalog values ruled off to the right and four equally loud buttons
 * in a row underneath. The picture now gets the room, the catalog values move
 * to a panel where they can be read at body size, and the actions are ranked:
 * one accent button for the thing you came to do, quiet glass for the rest.
 *
 * Built to match the observation hero deliberately: same mat, same ambient
 * blur, same rail. An object and one of its nights should feel like the same
 * page at two scales. Dark in every theme, like every other hero, which is why
 * it takes the bright `accent` hex rather than `accent-*` utilities.
 */
import { HeroShareMenu, type ShareMenuItem } from './HeroShareMenu';
import { Link } from 'react-router-dom';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  BookImage, BookPlus, CalendarDays, ChevronDown, Columns, Download, Eye, EyeOff, FileArchive, FolderOpen, Frame, Image as ImageIcon, Layers, Loader2, MoreHorizontal, SquareStack, PackageCheck, Pencil, Play, PlusCircle, Printer, RefreshCw, Shuffle, Star, Telescope, Trash2, Link2,
} from 'lucide-react';
import { useClickOutside } from '../../hooks/useClickOutside';
import { useImageFocalPoint } from '../../hooks/useImageFocalPoint';
import { useRevealColour } from '../../hooks/useRevealColour';
import { FileLocationModal } from '../ui/FileLocationModal';
import { DownloadConfirmModal } from './DownloadConfirmModal';
import { HeroBackdrop } from '../ui/HeroBackdrop';
import { ReferenceLabel } from '../ui/ReferenceLabel';
import { Tip } from '../ui/Tip';
import { useTheme } from '../../hooks/useTheme';
import { HERO_ALIAS_LIMIT } from '../../lib/formatDesignation';
import { nightSafeColor } from '../../lib/nightSafeColor';
import { HERO_IMAGES } from '../../lib/heroImagery';
import type { CaptureMetric } from '../../lib/captureMetrics';
import { PROCESSING_STATUS_ORDER, processingStatusLabel } from '../../lib/processingStatus';
import type { ConnectionType } from '../../lib/api/telescopes';
import type { ProcessingStatus } from '../../types';
import { usePopupKeys } from '../../hooks/usePopupKeys';

export interface HeroTelescope {
  id: string;
  name: string;
  color: string;
  /** Drives the "over Wi-Fi" vs "via USB" wording on Sync all sub-frames — a
   *  telescope configured local-only (a USB-mounted drive, no SMB/FTP
   *  transport at all) never reaches out over the network. */
  connectionType: ConnectionType;
}

interface Props {
  displayName: string;
  /** Catalog id, type and constellation, in whatever combination is known.
   *  Empty entries are dropped by the caller. */
  eyebrow: string[];
  /** The object's picture: its gallery image, or the catalog's reference shot.
   *  Null while the source is still being resolved, which renders as the mat
   *  with a spinner rather than as "no image". */
  imageSrc: string | null;
  /** Scale the picture up to the frame height. A framed crop is cut from a
   *  small region and comes back at its own pixel size, which would otherwise
   *  draw as a thumbnail-sized image. */
  imageFill?: boolean;
  /** True once the source resolved to nothing, or failed twice. */
  imageFailed: boolean;
  /** The picture is a catalog photo, not one of the user's own. */
  isReference?: boolean;
  /** The picture 404'd. The page owns what happens next (one silent refetch, in
   *  case the file simply moved, then give up), because it owns the query. */
  onImageError: () => void;
  /** Opens the picker that sets which image represents this object. Null for a
   *  viewer who may not change it. */
  onEditImage: (() => void) | null;

  telescopes: HeroTelescope[];
  metrics: CaptureMetric[];
  /** Integration done against the goals set for this object, drawn as a thin bar under the Integration cell.
   *  Null when no goal is set. */
  integrationGoal?: { doneSec: number; goalSec: number } | null;
  accent: string;

  /** Catalog numbers worth reading beside the title (magnitude, distance,
   *  angular size), as ready-made label/value pairs. Empty or absent renders
   *  nothing. */
  facts?: { label: string; value: string }[];
  /** Other catalog names for the target, shown as quiet chips under the facts. */
  alsoKnownAs?: string[];
  /** The catalog's description, cut to the room there is (three lines at least) under the meta
   *  line. Absent for an object with no write-up, in which case the column
   *  keeps its text at the top instead of leaving a gap. */
  description?: string | null;
  /** Opens the full write-up. When set, a "More" link appears under the
   *  description if (and only if) text was cut off. */
  onReadMore?: (() => void) | null;
  /** A panel for the third column on wide screens, stacked under the picture
   *  and text on narrower ones. The page passes tonight's visibility and the
   *  filter guidance, the two planning answers. */
  aside?: ReactNode;

  isFavorite: boolean;
  onToggleFavorite: () => void;

  processingStatus: ProcessingStatus;
  /** Null for a viewer who may not change it — renders a plain, non-interactive
   *  pill instead of a dropdown, same "null means read-only" convention
   *  `onEditImage`/`onEditDetails`/`onDelete` already use on this component. */
  onChangeProcessingStatus: ((status: ProcessingStatus) => void) | null;

  onAddObservation: (() => void) | null;
  /**
   * What the object needs next (decide the waiting frames, then export them for stacking). It is the banner's main
   * button; "Add observation" steps down to a quiet action beside it. Null when there is nothing to push the person to.
   */
  nextStep?: { kind: 'review' | 'export'; label: string; onClick: () => void } | null;
  /** Null when there are fewer than two observations to compare. Rendered as
   *  a disabled button with an explanatory title, not hidden — see
   *  `hideTargetActions` for the case where it should disappear entirely. */
  onCompare: (() => void) | null;
  onCombine: () => void;
  /** Opens the stacking export (kept lights + matching calibration). Null when the object has no FITS
   *  sub-frames to export. */
  /** Opens the Stack dialog. Null for a viewer. */
  onStack: (() => void) | null;
  onStackingExport: (() => void) | null;
  /** Opens the Framing & Mosaic planner. Null when the feature flag is off,
   *  in which case the button is omitted rather than shown disabled. */
  onFraming: (() => void) | null;
  /** Starts the whole-object ZIP download. Async under the hood (mints a signed
   *  URL, then triggers the browser download), so the page owns the pending and
   *  error state — see `downloadPending`. */
  onDownloadAll: () => void;
  downloadPending?: boolean;
  /** Pulls raw sub-frames for every night of this object from the telescope
   *  into the library. Null for a viewer who may not run a sync. */
  onSyncAllSubframes: (() => void) | null;
  /** Opens the planner with this object searched. Null when it has no
   *  coordinates to plan against. */
  onPlan: (() => void) | null;
  /** Opens the object's printable report. */
  onPrint?: (() => void) | null;
  /** Starts an album of this object's pictures. */
  onShareObject?: (() => void) | null;
  /** Why a link cannot be made right now, such as sharing being off. */
  shareUnavailable?: string;
  /** Opens the object as a page to keep: its picture, what it is, and the nights spent on it. */
  onPrintStory?: (() => void) | null;
  /** Starts a new book with this object on its cover. */
  onMakeBook?: (() => void) | null;
  /** Opens the Processing files tab. Given only where the page leaves that tab out of its row (a phone, while it is empty). */
  onProcessingFiles?: (() => void) | null;
  onEditDetails: (() => void) | null;
  onDelete: (() => void) | null;
  /** Opens the Reclassify modal: move everything under this object to a
   *  different catalog identity when the designation was wrong or ambiguous.
   *  Null for a viewer, same gating as onEditDetails/onDelete. */
  onReclassify: (() => void) | null;
  /** Library object id, for the "Show file location" panel. */
  objectId: string;
  /** True for the synthetic Star Trails object: it isn't a celestial target,
   *  so "Plan a night", "Compare" and "Combine subs" (which all assume one
   *  target shot across nights, with coordinates to plan against) don't apply
   *  and are omitted rather than shown disabled. */
  hideTargetActions?: boolean;
}

/** The height the picture is given when the hero is stacked (below `lg`). Fixed rather than derived from the image, so the hero is
 *  the same height before and after it loads and a portrait mosaic does not make the panel taller than a wide one. Matches the
 *  observation hero's steps. From `lg` the picture takes the height of the row instead (the text column has a 360px floor, and
 *  the Tonight card can be taller), and fills it, cropped at the sides when it has to be: the column's width then follows the
 *  picture's own shape (see `picColumn`), so a square catalog crop and a 16:9 mosaic both stand as tall as their neighbors. */
const SMALL_HEIGHT = 'h-[240px] sm:h-[300px]';
const SMALL_MAX_HEIGHT = 'max-h-[240px] sm:max-h-[300px]';
const PIC_PLACEHOLDER = `${SMALL_HEIGHT} aspect-square lg:aspect-auto lg:h-full lg:w-full`;
/** Narrowest the picture column goes on lg, when the row is short. */
const PIC_MIN_WIDTH = 160;
/** The narrowest shape the picture is shown in (width over height). A Seestar stack is a 9:16 portrait with the target in its middle
 *  third, so shown whole it was a thin strip with the object small in it; anything taller than square is cropped top and bottom,
 *  around the focal point, to this. Wider pictures keep their own shape. */
const PIC_MIN_ASPECT = 1;
/** What the action row gives up, one at a time, while it is wider than the banner. */
type RowConcession = 'download' | 'plan' | 'add-observation' | 'share-label';

export function ObjectHero({
  displayName, eyebrow, imageSrc, imageFill = false, imageFailed, isReference = false, onImageError, onEditImage,
  telescopes, metrics, integrationGoal = null, accent,
  facts = [], alsoKnownAs = [], description = null, onReadMore = null, aside = null,
  isFavorite, onToggleFavorite,
  processingStatus, onChangeProcessingStatus,
  onAddObservation, nextStep = null, onCompare, onCombine, onStack, onStackingExport, onFraming, onDownloadAll, downloadPending = false, onSyncAllSubframes,
  onPlan, onPrint = null, onPrintStory = null, onMakeBook = null, onShareObject = null, shareUnavailable, onProcessingFiles = null, onEditDetails, onDelete, onReclassify,
  objectId, hideTargetActions = false,
}: Props) {
  const { t } = useTranslation('library');
  const { t: tObs } = useTranslation('observations');
  const { isNight, isDark } = useTheme();
  const [revealed, toggleReveal] = useRevealColour();
  // On the pale light-theme panel the dissolved corners show the panel through a black sky and read as an oval blot, so the picture keeps a
  // plain rounded edge there.
  const onLight = !isDark && !isNight;
  const [showLocation, setShowLocation] = useState(false);
  const [showDownloadConfirm, setShowDownloadConfirm] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  // Changing the object's picture swaps the src on the same element, which
  // starts a fresh load while `imgLoaded` still describes the previous one.
  // Keyed on the src so the placeholder comes back for the new picture. Reset
  // during render rather than in an effect, which would paint one frame of the
  // old image at the new size first.
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  if (imgLoaded && loadedSrc !== imageSrc) {
    setImgLoaded(false);
    setLoadedSrc(imageSrc);
  }
  const noteLoaded = () => { setImgLoaded(true); setLoadedSrc(imageSrc); };

  const showImage = imageSrc !== null && !imageFailed;

  // An explicit button rather than making the whole picture a hidden edit
  // target: clicking a photograph should not silently open a file picker. Shown
  // on hover over the picture, and over its loading placeholder.
  const changeImageButton = onEditImage ? (
    <Tip text={t('objectDetail.hero.chooseImageTitle')} describe={false} className="absolute right-2.5 top-2.5 inline-flex">
      <button
        type="button"
        onClick={onEditImage}
        className="inline-flex items-center gap-1.5 rounded-lg bg-black/45 px-2.5 py-1.5
          text-[0.6875rem] font-medium text-white opacity-0 backdrop-blur-md transition hover:bg-black/70
          group-hover:opacity-100 touch:opacity-100 focus-visible:opacity-100 focus-visible:outline-none
          focus-visible:ring-2 focus-visible:ring-white/70"
      >
        <Pencil className="h-3 w-3" />
        {t('objectDetail.hero.changeImage')}
      </button>
    </Tip>
  ) : null;
  const focalPoint = useImageFocalPoint(showImage ? imageSrc : null);

  // ── The picture is as tall as the row, with the width its own shape needs ──────────────────────────────────────────
  // The picture is drawn absolutely inside its column, so it adds nothing to the row's height: the text column and the Tonight
  // card set that. The column is watched for its (stretched) height, and its width is that height times the picture's
  // aspect ratio (never narrower than square, `PIC_MIN_ASPECT`), so a portrait stack is cropped to a square and a wide mosaic is
  // cropped at the sides once it reaches the column's width cap. Only `lg` and up read the width (`lg:w-[var(--pic-w)]`); stacked, the old stepped heights apply.
  const picColumn = useRef<HTMLDivElement>(null);
  const [picHeight, setPicHeight] = useState(0);
  const [picAspect, setPicAspect] = useState<number | null>(null);
  useEffect(() => {
    const el = picColumn.current;
    if (!el) return undefined;
    const measure = () => setPicHeight(Math.round(el.getBoundingClientRect().height));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const picWidth = picHeight > 0 ? Math.max(PIC_MIN_WIDTH, Math.round(picHeight * Math.max(picAspect ?? 4 / 3, PIC_MIN_ASPECT))) : null;

  // ── The actions that fit on one row stay; the ones that would wrap go into ⋯ ───────────────────────────────────────
  // Download goes first, then Plan. When the object has a next step, that is the one button that must stay, so Add observation
  // follows them and then Share drops to its icon; without one, Add observation is the main button and never goes. The row is
  // measured, not guessed from the window: its width depends on the picture, the aside and the language. It starts from "all shown" whenever its width or its
  // content changes, and gives up one more action while it still overflows (before paint, so nothing flickers).
  const actionsRow = useRef<HTMLDivElement>(null);
  const hasPlanAction = !!(onPlan && !hideTargetActions);
  const hasShareMenu = !!(onShareObject || onPrint || onPrintStory || onMakeBook);
  const concessions: RowConcession[] = ['download'];
  if (hasPlanAction) concessions.push('plan');
  if (nextStep && onAddObservation) concessions.push('add-observation');
  if (nextStep && hasShareMenu) concessions.push('share-label');
  const maxDemoted = concessions.length;
  // The count belongs to the row's width (`epoch`, bumped when it changes) and to what the row holds; either changing starts
  // it again from "all shown" during render, so there is no frame with a stale count.
  const [epoch, setEpoch] = useState(0);
  const fitKey = `${epoch}|${nextStep?.label ?? ''}|${hasPlanAction}|${downloadPending}|${!!onAddObservation}|${hasShareMenu}`;
  const [fit, setFit] = useState({ key: fitKey, count: 0 });
  const demoted = fit.key === fitKey ? fit.count : 0;
  useLayoutEffect(() => {
    const row = actionsRow.current;
    if (row && demoted < maxDemoted && row.scrollWidth > row.clientWidth + 1) setFit({ key: fitKey, count: demoted + 1 });
  }, [demoted, maxDemoted, fitKey]);
  useEffect(() => {
    const row = actionsRow.current;
    if (!row) return undefined;
    let width = row.clientWidth;
    const observer = new ResizeObserver(() => {
      if (row.clientWidth !== width) { width = row.clientWidth; setEpoch(e => e + 1); }
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, []);
  const gaveUp = (what: RowConcession) => concessions.slice(0, demoted).includes(what);
  const demotedActions: MenuAction[] = [];
  if (gaveUp('add-observation') && onAddObservation) {
    demotedActions.push({ id: 'add-observation', icon: PlusCircle, label: t('objectDetail.hero.addObservation'), onSelect: onAddObservation });
  }
  if (gaveUp('plan') && onPlan) {
    demotedActions.push({ id: 'plan', icon: CalendarDays, label: t('objectDetail.hero.plan'), title: t('objectDetail.hero.planANightTitle'), onSelect: onPlan });
  }
  if (gaveUp('download')) {
    demotedActions.push({
      id: 'download', icon: Download,
      label: downloadPending ? t('objectDetail.hero.preparing') : t('objectDetail.hero.download'),
      title: t('objectDetail.hero.downloadTitle'),
      onSelect: downloadPending ? undefined : () => setShowDownloadConfirm(true),
    });
  }
  if (onProcessingFiles) {
    demotedActions.push({ id: 'processing-files', icon: FileArchive, label: t('objectMedia.tab.project'), onSelect: onProcessingFiles });
  }
  const shareItems: ShareMenuItem[] = [];
  if (onShareObject) {
    shareItems.push({ id: 'share', icon: Link2, label: t('sharing.menuLink'), title: t('objectDetail.hero.shareObjectTitle'), onSelect: onShareObject, unavailable: shareUnavailable });
  }
  if (onPrint) {
    shareItems.push({ id: 'print', icon: Printer, label: tObs('observationDetail.hero.print'), title: tObs('printReport.object.printTitle'), onSelect: onPrint });
  }
  if (onPrintStory) {
    shareItems.push({ id: 'print-story', icon: BookImage, label: tObs('objectStory.menu'), title: tObs('objectStory.menuTitle'), onSelect: onPrintStory });
  }
  if (onMakeBook) {
    shareItems.push({ id: 'make-book', icon: BookPlus, label: tObs('objectStory.makeBook'), title: tObs('objectStory.makeBookTitle'), onSelect: onMakeBook });
  }


  return (
    <section
      className="relative overflow-hidden rounded-3xl bg-slate-950 hero-panel hero-soft"
    >
      {/* Stock artwork only when the object has no picture of its own: one it
          does have is its own sky and always beats a stand-in. */}
      {!showImage && <HeroBackdrop image={HERO_IMAGES.westerlund} intensity={0.5} />}

      {/* Ambient: the picture itself, thrown out of focus, so the panel takes
          its color from the target and a narrow frame leaves no dead slab
          beside it. Cropped to the image's own brightest region
          (useImageFocalPoint) rather than its geometric center: most library
          pictures are a small bright subject in a mostly-black frame, and a
          center crop often lands on empty sky. Blur is deliberately lighter
          than a first pass at this used (64px): at that radius a starfield's
          own stars, which is most of what a raw/unprocessed frame actually
          is, get smeared into one flat gray wash with nothing left to look
          at. 28px keeps individual stars as soft points and a nebula's real
          structure as a gradient, so the panel still reads as "a photo" and
          not just a tinted rectangle; saturate/contrast/brightness then lift
          that dimmer, more detailed result back up to something visible
          against the panel's own dark scrims. */}
      {showImage && (
        <img
          src={imageSrc}
          alt=""
          aria-hidden="true"
          className={`object-hero-ambient absolute inset-0 h-full w-full scale-[2] object-cover blur-[28px]
            saturate-[180%] contrast-[120%] brightness-[130%]
            transition-opacity duration-700 ${imgLoaded ? (onLight ? 'opacity-25' : 'opacity-55') : 'opacity-0'}`}
          style={{ objectPosition: `${focalPoint.x}% ${focalPoint.y}%` }}
        />
      )}
      <div className="pointer-events-none absolute inset-0 bg-slate-950/60" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/75 to-slate-950/45" />
      <div
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{ background: `radial-gradient(80% 120% at 88% 10%, ${accent}1f 0%, transparent 65%)` }}
      />
      <div
        className="pointer-events-none absolute inset-0 rounded-3xl"
        style={{ boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.10)' }}
      />

      <div className="relative flex flex-col gap-5 p-5 sm:p-7">
        {/* Full-width row above the picture and text columns, so it sits at
            the true upper-left of the panel rather than starting wherever
            the text column happens to start (which, beside a wide picture,
            was well right of the panel's own left edge). */}
        <div className="flex items-start justify-between gap-3">
          <nav aria-label={t('objectDetail.hero.breadcrumb')} className="flex min-w-0 flex-wrap items-center gap-1.5 text-[0.8125rem]">
            <Link to="/library" className="text-slate-500 transition hover:text-white">{t('objectDetail.hero.library')}</Link>
            <span className="text-white/30">/</span>
            <span className="truncate text-white/70">{displayName}</span>
          </nav>
          <div className="flex shrink-0 items-center gap-2">
            {/* Red-light mode is the default beside a telescope; this is the one
                moment the frame's own colors are what is being examined. */}
            {isNight && (
              <Tip
                text={t(revealed ? 'objectDetail.hero.redLightTitle' : 'objectDetail.hero.revealColourTitle')}
                describe={false}
                className="inline-flex shrink-0"
              >
                <button
                  type="button"
                  onClick={toggleReveal}
                  aria-pressed={revealed}
                  className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-black/30 px-2 text-[0.6875rem] font-medium text-white/70 backdrop-blur-sm transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                >
                  {revealed ? <EyeOff className="h-3.5 w-3.5" aria-hidden="true" /> : <Eye className="h-3.5 w-3.5" aria-hidden="true" />}
                  {t(revealed ? 'objectDetail.hero.redLight' : 'objectDetail.hero.revealColour')}
                </button>
              </Tip>
            )}
          </div>
        </div>

        {/* Picture | identity, and a third column for the aside from 1440px. Below that
            the aside spans both columns underneath instead of squeezing them. */}
        <div className={`grid gap-6 lg:items-stretch lg:gap-9 lg:grid-cols-[auto_minmax(0,1fr)] ${
          aside ? 'hero:grid-cols-[auto_minmax(380px,1fr)_minmax(320px,400px)]' : ''
        }`}>
        {/* The picture, standing on the panel rather than sitting in a box.
            It was a bordered mat with the picture shadowed inside it, which on
            a wide export read as a frame inside a frame: the mat's ring drew
            one rectangle and the picture's own edge drew a second, with a band
            of dead surface between them.

            The column used to be a fixed 52% of the hero regardless of the
            picture's own shape, which left a dead band of empty panel between
            a square or portrait picture and the text next to it — fixing the
            frame-in-a-frame look just moved the same "why is there a box of
            nothing here" problem from around the picture to beside it. On
            `lg` the column now shrinks to whatever width the picture actually
            renders at (capped so a panoramic mosaic can't crowd out the
            text), so the gap the text starts at follows the picture's real
            edge instead of a fraction that assumes a particular aspect
            ratio. Below `lg` it stays full width: stacked above the text,
            there is no "beside it" gap to create. */}
        <div
          ref={picColumn}
          style={picWidth ? ({ '--pic-w': `${picWidth}px` } as React.CSSProperties) : undefined}
          className={`w-full shrink-0 lg:w-[var(--pic-w,auto)] lg:min-w-[160px] lg:max-w-[45vw] ${aside ? 'hero:max-w-[min(30vw,calc(100vw_-_916px))] 2xl:max-w-[34vw]' : ''}`}
        >
          {/* Top-anchored on lg: a wide picture capped by width is shorter than
              the frame, and centering it left its top edge halfway down the
              title block beside it. */}
          <div className={`relative flex ${SMALL_HEIGHT} w-full items-center justify-center lg:h-full lg:items-start`}>
            {showImage ? (
              <>
                {/* The button is here too: a picture that never loads (a file gone
                    from disk) must not leave the user without a way to replace it. */}
                {!imgLoaded && (
                  <div className={`group relative flex ${PIC_PLACEHOLDER} items-center justify-center`}>
                    <Loader2 className="h-5 w-5 animate-spin text-slate-500" />
                    {changeImageButton}
                  </div>
                )}
                <div className={`group relative items-center justify-center lg:absolute lg:inset-0 ${imgLoaded ? 'flex max-w-full' : 'hidden'}`}>
                  <img
                    src={imageSrc}
                    alt={displayName}
                    onLoad={e => {
                      noteLoaded();
                      const { naturalWidth, naturalHeight } = e.currentTarget;
                      if (naturalWidth > 0 && naturalHeight > 0) setPicAspect(naturalWidth / naturalHeight);
                    }}
                    // Deliberately does NOT call noteLoaded(): that would flip
                    // the wrapper from the loading placeholder to this <img>
                    // element while it is still broken, and a broken <img> with
                    // no forced box renders as the browser's tiny native icon.
                    // The placeholder keeps showing (spinning) until the page's
                    // retry either lands a working src (a real onLoad follows)
                    // or gives up and imageFailed flips true, which routes
                    // rendering to the "No image yet" branch instead.
                    onError={onImageError}
                    // Stacked: the picture whole, at the stepped heights. From lg it fills the column and is cropped to it,
                    // around the point the page found worth keeping.
                    style={{ objectPosition: `${focalPoint.x}% ${focalPoint.y}%` }}
                    className={`${imageFill ? SMALL_HEIGHT : SMALL_MAX_HEIGHT} max-w-full rounded-xl object-contain lg:h-full lg:max-h-none lg:w-full lg:max-w-none lg:object-cover`}
                    // Edges stay crisp: the picture's corners are not faded.
                  />

                  {isReference && <ReferenceLabel className="absolute bottom-2.5 left-2.5" />}
                  {changeImageButton}
                </div>
              </>
            ) : imageSrc === null ? (
              <div className={`flex ${PIC_PLACEHOLDER} items-center justify-center`}>
                <Loader2 className="h-5 w-5 animate-spin text-slate-500" />
              </div>
            ) : (
              // Nothing to stand on the panel, so the empty state supplies its
              // own surface. This is the one case a box is right: it says the
              // picture is missing rather than leaving a hole.
              <div className={`flex ${PIC_PLACEHOLDER} flex-col items-center justify-center gap-2.5
                rounded-2xl bg-white/[0.03] ring-1 ring-inset ring-white/10`}>
                <ImageIcon className="h-8 w-8 text-white/30" />
                <p className="text-sm font-medium text-slate-500">{t('objectDetail.hero.noImageYet')}</p>
                {onEditImage && (
                  <button
                    onClick={onEditImage}
                    className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-white/[0.07] px-2.5 py-1.5
                      text-[0.6875rem] font-medium text-white/80 ring-1 ring-inset ring-white/15 transition
                      hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2
                      focus-visible:ring-white/70"
                  >
                    <Pencil className="h-3 w-3" />
                    {t('objectDetail.hero.chooseImage')}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Identity and actions. Top-anchored (lg:self-start) rather than
            centered against the picture: on a tall portrait image (any
            Seestar stack) centering stranded the eyebrow/title mid-picture
            instead of at the top where they belong. Matches SessionHero's
            identical fix. */}
        {/* Four blocks, one style each: name, a quiet meta line, the numbers,
            then the actions. These were nine stacked rows in as many
            treatments (pill, stat tiles, label-left facts, chips, telescope
            row, filter grid), which read as a pile rather than a header. */}
        {/* As tall as the picture's frame on lg (FRAME_HEIGHT's lg step), with
            the numbers and actions pushed to the bottom: the name sits level
            with the top of the picture and the buttons with its bottom, so the
            column has no dead band under them. */}
        <div className="flex min-w-0 flex-1 flex-col gap-6 lg:min-h-[360px]">
            <div className="flex min-w-0 grow flex-col">
              {eyebrow.length > 0 && (
                <div className="truncate text-[0.6875rem] font-medium text-slate-500">
                  {eyebrow.join(' · ')}
                </div>
              )}

              <div className="mt-1.5 flex items-start gap-3">
                <h1 className="font-display min-w-0 text-3xl font-bold tracking-tight text-white sm:text-4xl lg:text-[2.625rem] lg:leading-[1.05]">
                  {displayName}
                </h1>
                <Tip
                  text={isFavorite ? t('objectDetail.hero.removeFromFavorites') : t('objectDetail.hero.addToFavorites')}
                  describe={false}
                  className="mt-1 inline-flex shrink-0"
                >
                  <button
                    type="button"
                    onClick={onToggleFavorite}
                    aria-pressed={isFavorite}
                    aria-label={isFavorite ? t('objectDetail.hero.removeFromFavorites') : t('objectDetail.hero.addToFavorites')}
                    className="rounded-full p-1.5 text-slate-500 transition hover:bg-white/10 hover:text-white
                      focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                  >
                    <Star
                      className={`h-5 w-5 ${isFavorite ? 'fill-accent-400 text-accent-400' : ''}`}
                    />
                  </button>
                </Tip>
              </div>

              {/* Status and the telescopes that have shot it on one line of small
                  text; its other names get their own line below, so the block
                  has the same shape on every object. */}
              <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[0.8125rem] text-slate-400">
                <ProcessingStatusPill status={processingStatus} onChange={onChangeProcessingStatus} />
                {telescopes.length > 0 && (
                  <>
                    <span aria-hidden="true" className="text-white/30">·</span>
                    {/* Which telescopes have been on this target. A target shot on
                        two rigs is worth knowing about before comparing nights. */}
                    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
                      <Telescope className="h-3.5 w-3.5 text-slate-500" />
                      {telescopes.map((tel, i) => (
                        <span key={tel.id} className="inline-flex items-center gap-1.5">
                          <span className="h-1.5 w-1.5 rounded-full" style={{ background: nightSafeColor(tel.color, isNight, i) }} />
                          {tel.name}
                        </span>
                      ))}
                    </span>
                  </>
                )}
              </div>

              {alsoKnownAs.length > 0 && (
                <p className="mt-1.5 min-w-0 text-[0.8125rem] text-slate-400">
                  <span className="text-slate-500">{tObs('observationDetail.objectPanel.alsoKnownAs')}</span>{' '}
                  <span className="text-white/80">{alsoKnownAs.slice(0, HERO_ALIAS_LIMIT).join(', ')}</span>
                </p>
              )}

              {/* Catalog figures are about the target, not about your data, so they read as a line of their own and stay out of the totals strip. */}
              {facts.length > 0 && (
                <p className="mt-1.5 flex min-w-0 flex-wrap gap-x-4 gap-y-0.5 text-[0.8125rem] text-slate-400">
                  {facts.map(f => (
                    <span key={f.label}>
                      <span className="text-slate-500">{f.label}</span>{' '}
                      <span className="text-white/80">{f.value}</span>
                    </span>
                  ))}
                </p>
              )}

              {/* Fills the room the picture's height leaves between the name
                  and the numbers, and answers "what is this" before anything
                  else on the page does. The full text lives in About. */}
              {description && (
                <HeroDescription text={description} onReadMore={onReadMore} />
              )}
            </div>

            {/* Every number in one style: the object's totals (they used to be
                a strip of wide, mostly empty cells along the base of the
                banner) and its catalog figures alike. */}
            {/* The totals strip and the actions are one group pinned to the bottom of the column, with a rule above the strip
                so the numbers read as their own band and 28px of air before the buttons. */}
            <div className="flex flex-col gap-7 lg:mt-auto">
            {metrics.length > 0 && (
              // The container is the wrapper: a container query cannot style the element that is the container.
              <div className="@container border-t border-white/10 pt-5">
              <dl className="grid grid-cols-2 items-start gap-y-4 @[20rem]:flex @[20rem]:justify-between @[36rem]:grid @[36rem]:auto-cols-fr @[36rem]:grid-flow-col @[36rem]:grid-cols-none">
                {metrics.map(({ key, value, label, hint, showHint }) => {
                  const goal = key === 'integration' && integrationGoal && integrationGoal.goalSec > 0 ? integrationGoal : null;
                  const pct = goal ? Math.min(100, Math.round((goal.doneSec / goal.goalSec) * 100)) : null;
                  return (
                    <div key={key} className="flex min-w-0 flex-col @[36rem]:border-l @[36rem]:border-white/10 @[36rem]:pl-7 @[36rem]:first:border-l-0 @[36rem]:first:pl-0" title={showHint ? undefined : hint}>
                      <dd className="font-display text-xl font-bold leading-none @[36rem]:text-[1.75rem] tracking-tight text-white tabular-nums">
                        {value}
                      </dd>
                      <dt className="mt-2 text-[0.6875rem] font-medium uppercase tracking-wide text-slate-500 @[36rem]:tracking-wider">
                        {label}
                        {hint && !showHint && <span className="sr-only">. {hint}</span>}
                      </dt>
                      {hint && showHint && <dd className="mt-1 max-w-36 text-[0.6875rem] tabular-nums text-slate-500">{hint}</dd>}
                      {/* The goal's progress rides under the number it measures, so "how much do I have" and "how much
                          is left" are one glance. */}
                      {pct !== null && goal && (
                        <div className="mt-1.5 w-24" title={t('objectDetail.hero.goalProgress', { pct, goal: formatGoal(goal.goalSec) })}>
                          <div
                            role="progressbar"
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={pct}
                            aria-label={t('objectDetail.hero.goalProgress', { pct, goal: formatGoal(goal.goalSec) })}
                            className="h-1 overflow-hidden rounded-full bg-white/15"
                          >
                            <div className={`h-full rounded-full ${pct >= 100 ? 'bg-emerald-400' : ''}`} style={{ width: `${pct}%`, background: pct >= 100 ? undefined : accent }} />
                          </div>
                          <div className="mt-1 text-[0.6875rem] tabular-nums text-slate-500">
                            {t('objectDetail.hero.goalOf', { pct, goal: formatGoal(goal.goalSec) })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </dl>
              </div>
            )}

          <div ref={actionsRow} className={`flex items-center gap-2 [&>*]:shrink-0 ${demoted >= maxDemoted ? 'flex-wrap' : 'flex-nowrap'}`}>
            {nextStep && (
              <button
                onClick={nextStep.onClick}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-action px-4 text-sm font-semibold text-action-ink
                  transition hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
              >
                {nextStep.kind === 'review' ? <Play className="h-4 w-4" /> : <Layers className="h-4 w-4" />}
                {nextStep.label}
              </button>
            )}
            {onAddObservation && !gaveUp('add-observation') && (nextStep ? (
              <HeroAction onClick={onAddObservation} icon={PlusCircle} label={t('objectDetail.hero.addObservation')} />
            ) : (
              <button
                onClick={onAddObservation}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-action px-4 text-sm font-semibold text-action-ink
                  transition hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
              >
                <PlusCircle className="h-4 w-4" />
                {t('objectDetail.hero.addObservation')}
              </button>
            ))}
            {/* The one action a visitor takes most after looking: it used to sit first in the overflow menu, which
                is where nobody looks for it. */}
            {hasPlanAction && onPlan && !gaveUp('plan') && (
              <HeroAction onClick={onPlan} icon={CalendarDays} label={t('objectDetail.hero.plan')} title={t('objectDetail.hero.planANightTitle')} />
            )}
            {!gaveUp('download') && (
              <HeroAction onClick={downloadPending ? undefined : () => setShowDownloadConfirm(true)} icon={Download}
                label={downloadPending ? t('objectDetail.hero.preparing') : t('objectDetail.hero.download')}
                title={t('objectDetail.hero.downloadTitle')} />
            )}

            <HeroShareMenu items={shareItems} iconOnly={gaveUp('share-label')} />

            {/* Everything else here is either occasional (Plan a night, Compare,
                sub-frames, Framing & Mosaic) or neither frequent nor reversible
                (edit, delete) — none of it earns a permanent slot next to Add
                observation and Download, so it all lives behind one button. */}
            <OverflowMenu
              leading={demotedActions}
              onCompare={hideTargetActions ? null : onCompare}
              onCombine={hideTargetActions ? null : onCombine}
              onStack={hideTargetActions ? null : onStack}
              onStackingExport={hideTargetActions ? null : onStackingExport}
              onFraming={onFraming}
              onSyncAllSubframes={hideTargetActions ? null : onSyncAllSubframes}
              // Explains what the action actually does (reach out to the
              // device) rather than repeating the label as a tooltip — this is
              // the one item here that depends on a device still being
              // reachable, unlike everything else in the menu. Wi-Fi vs USB
              // wording follows the telescope's actual transport rather than
              // assuming Wi-Fi: a USB-only profile never touches the network.
              syncAllSubframesTitle={telescopes.length === 1
                ? t(telescopes[0].connectionType === 'local'
                    ? 'objectDetail.hero.syncAllSubframesTitleForUsb'
                    : 'objectDetail.hero.syncAllSubframesTitleForWifi', { name: telescopes[0].name })
                : t('objectDetail.hero.syncAllSubframesTitle')}
              onEditDetails={onEditDetails}
              onReclassify={onReclassify}
              onDelete={onDelete}
              onShowLocation={() => setShowLocation(true)}
              showCompareDisabled={!hideTargetActions}
            />
          </div>
            </div>

        </div>

        {/* Stretched to the row (the card inside takes the whole height), so the card, the text column and the picture end together. */}
        {aside && <div className="@container min-w-0 lg:col-span-2 hero:col-span-1 [&>*]:h-full">{aside}</div>}
        </div>
      </div>

      {showLocation && (
        <FileLocationModal
          objectId={objectId}
          displayName={displayName}
          onClose={() => setShowLocation(false)}
        />
      )}

      {showDownloadConfirm && (
        <DownloadConfirmModal
          objectId={objectId}
          displayName={displayName}
          onClose={() => setShowDownloadConfirm(false)}
          onConfirm={() => { setShowDownloadConfirm(false); onDownloadAll(); }}
        />
      )}
    </section>
  );
}

/** Index just past the last sentence end (". ", "! ", "? ") at or before `limit`, or -1 when there is none. */
function lastSentenceEnd(text: string, limit: number): number {
  const head = text.slice(0, limit);
  const m = head.match(/[.!?](?=\s)(?![^]*[.!?]\s)/);
  return m?.index != null ? m.index + 1 : -1;
}

/** Hours wanted, as "6h" or "6.5h". */
function formatGoal(goalSec: number): string {
  const h = goalSec / 3600;
  return `${Number.isInteger(h) ? h : h.toFixed(1)}h`;
}

/** The description, cut to the room it has with "More" at the end when something was hidden: a one-sentence blurb has nothing more to read.
 *  It never makes the hero taller: it asks for three lines at most, and uses more only when the picture or the Tonight
 *  card already leaves the room. The visible text is taken out of the flow, so filling that room cannot add to it.
 *  The cut is made at a word boundary, found by measuring a hidden copy, so
 *  "More" sits inline instead of on a row of its own. */
function HeroDescription({ text, onReadMore }: { text: string; onReadMore: (() => void) | null }) {
  const { t } = useTranslation('library');
  const boxRef = useRef<HTMLDivElement>(null);
  const probeRef = useRef<HTMLParagraphElement>(null);
  const [minHeight, setMinHeight] = useState<number>();
  const [shown, setShown] = useState(text);
  const [truncated, setTruncated] = useState(false);
  const readMore = t('objectDetail.hero.readMore');

  useLayoutEffect(() => {
    const box = boxRef.current;
    const probe = probeRef.current;
    if (!box || !probe) return;
    const fit = () => {
      const lineHeight = parseFloat(getComputedStyle(probe).lineHeight);
      probe.textContent = text;
      const asked = Math.min(probe.scrollHeight, lineHeight * 3);
      setMinHeight(asked);
      const maxHeight = Math.max(asked, box.clientHeight) + 1;
      const fits = (n: number, cut: boolean) => {
        probe.textContent = `${text.slice(0, n).trimEnd()}${cut ? '… ' : ''}${cut && onReadMore ? readMore : ''}`;
        return probe.scrollHeight <= maxHeight;
      };
      if (fits(text.length, false)) { setShown(text); setTruncated(false); return; }
      let lo = 0;
      let hi = text.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (fits(mid, true)) lo = mid; else hi = mid - 1;
      }
      // Cut at the end of a sentence when one falls in the back half of what fits, so the blurb never stops
      // mid-thought ("It is on a slow collision… More"); otherwise at a word.
      const sentenceEnd = lastSentenceEnd(text, lo);
      const space = text.lastIndexOf(' ', lo);
      const cut = sentenceEnd > lo * 0.5 ? sentenceEnd : space > 0 && lo < text.length ? space : lo;
      setShown(text.slice(0, cut).trimEnd());
      setTruncated(true);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    // The cut depends on glyph widths, so measure again once the fonts land.
    // `ready` can resolve before a face has even been requested, so also listen for loads.
    const fonts = document.fonts;
    fonts?.addEventListener('loadingdone', fit);
    void fonts?.ready.then(fit);
    return () => { ro.disconnect(); fonts?.removeEventListener('loadingdone', fit); };
  }, [text, readMore, onReadMore]);

  return (
    <div ref={boxRef} style={{ minHeight }} className="relative mt-4 w-full max-w-prose grow">
      <p className="absolute inset-x-0 top-0 text-[0.8125rem] leading-relaxed text-slate-400">
        {shown}
        {truncated && (
          <>
            {/[.!?]$/.test(shown) ? ' ' : '… '}
            {onReadMore && (
              <button
                type="button"
                onClick={onReadMore}
                className="rounded-lg font-medium text-white/80 underline-offset-2 transition hover:text-white hover:underline
                  focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
              >
                {readMore}
              </button>
            )}
          </>
        )}
      </p>
      {/* Same box as the visible text, never shown: measures what fits. */}
      <p ref={probeRef} aria-hidden="true" className="invisible absolute inset-x-0 top-0 -z-10 text-[0.8125rem] leading-relaxed" />
    </div>
  );
}

/** Every action that isn't Add observation or Download: the occasional target
 *  actions (Plan a night, Compare, sub-frames, Framing & Mosaic) grouped above
 *  a divider from the rare, hard-to-undo ones (edit, delete). Drops back onto
 *  a solid surface once open: a translucent menu over a photograph is
 *  unreadable. */
/** An action that moved from the row into the ⋯ menu because the row had no room for it. */
interface MenuAction {
  id: string;
  icon: typeof Columns;
  label: string;
  /** Left out when the label says it all. */
  title?: string;
  /** Left out, the item shows but does nothing (Download while it is still preparing). */
  onSelect?: () => void;
}

function OverflowMenu({
  leading, onCompare, onCombine, onStack, onStackingExport, onFraming, onSyncAllSubframes, syncAllSubframesTitle,
  onEditDetails, onReclassify, onDelete, onShowLocation, showCompareDisabled,
}: {
  /** Actions the row had no room for, first in the menu. */
  leading: MenuAction[];
  onCompare: (() => void) | null;
  onCombine: (() => void) | null;
  /** Opens the Stack dialog. Null for a viewer. */
  onStack: (() => void) | null;
  onStackingExport: (() => void) | null;
  onFraming: (() => void) | null;
  onSyncAllSubframes: (() => void) | null;
  syncAllSubframesTitle: string;
  onEditDetails: (() => void) | null;
  onReclassify: (() => void) | null;
  onDelete: (() => void) | null;
  onShowLocation: () => void;
  /** Compare has fewer than two observations to work with, but stays visible
   *  (disabled, with an explanatory title) rather than disappearing, so a
   *  single-observation object still shows the action exists. */
  showCompareDisabled: boolean;
}) {
  const { t } = useTranslation('library');
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useClickOutside([wrapRef, menuRef], () => setOpen(false), { enabled: open, closeOnEscape: true });
  const onMenuKeyDown = usePopupKeys({ open, containerRef: menuRef, triggerRef, onClose: () => setOpen(false) });

  // Grown from four items to as many as nine, this now routinely runs taller
  // than the hero panel has room for below the trigger. The panel clips its
  // own overflow (for the blurred backdrop), so a menu left inside it gets
  // cut off rather than scrolling into view. Portaled to <body>, same fix and
  // same reason as SitePicker's menu.
  useLayoutEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const rect = wrapRef.current?.getBoundingClientRect();
      if (!rect) return;
      setMenuPos({ top: rect.bottom + 8, right: window.innerWidth - rect.right });
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open]);

  const hasTargetActions = onCompare || showCompareDisabled || onCombine || onStack || onStackingExport || onFraming || onSyncAllSubframes;

  return (
    <div ref={wrapRef} className="relative">
      <Tip text={t('objectDetail.hero.moreActions')} describe={false} className="inline-flex">
        <button
          ref={triggerRef}
          onClick={() => setOpen(o => !o)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={t('objectDetail.hero.moreActions')}
          className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white/[0.07] text-[0.8125rem] font-medium
            text-white/90 ring-1 ring-inset ring-white/15 transition-colors hover:bg-white/15
            hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </Tip>

      {open && menuPos && createPortal(
        <div
          ref={menuRef}
          onKeyDown={onMenuKeyDown}
          role="menu"
          // Fixed to the viewport, so a menu taller than the room under the
          // button is cut off and cannot be scrolled to. Cap it to what is
          // left and let it scroll instead.
          style={{
            position: 'fixed', top: menuPos.top, right: menuPos.right,
            maxHeight: Math.max(160, window.innerHeight - menuPos.top - 12),
          }}
          className="z-20 w-56 overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 py-1 shadow-2xl"
        >
          {leading.map(a => {
            const item = (
              <button
                key={a.id}
                role="menuitem"
                onClick={a.onSelect ? () => { setOpen(false); a.onSelect?.(); } : undefined}
                aria-disabled={!a.onSelect}
                className={`flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[0.8125rem] transition ${
                  a.onSelect ? 'text-slate-200 hover:bg-slate-800' : 'cursor-not-allowed text-slate-500'
                }`}
              >
                <a.icon className={`h-3.5 w-3.5 ${a.onSelect ? 'text-slate-400' : 'text-slate-600'}`} />
                {a.label}
              </button>
            );
            return a.title ? <Tip key={a.id} text={a.title} describe={false} className="block w-full">{item}</Tip> : item;
          })}
          {leading.length > 0 && <div role="separator" className="my-1 border-t border-slate-800" />}
          {showCompareDisabled && (
            <Tip
              text={onCompare ? t('objectDetail.hero.compareTitle') : t('objectDetail.hero.compareDisabledTitle')}
              describe={false}
              className="block w-full"
            >
              <button
                role="menuitem"
                onClick={onCompare ? () => { setOpen(false); onCompare(); } : undefined}
                aria-disabled={!onCompare}
                className={`flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[0.8125rem] transition ${
                  onCompare ? 'text-slate-200 hover:bg-slate-800' : 'cursor-not-allowed text-slate-500'
                }`}
              >
                <Columns className={`h-3.5 w-3.5 ${onCompare ? 'text-slate-400' : 'text-slate-600'}`} />
                {t('objectDetail.hero.compare')}
              </button>
            </Tip>
          )}
          {onSyncAllSubframes && (
            <button
              role="menuitem"
              onClick={() => { setOpen(false); onSyncAllSubframes(); }}
              className="flex w-full items-start gap-2.5 px-3.5 py-2 text-left transition hover:bg-slate-800"
            >
              <RefreshCw className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span className="flex flex-col">
                <span className="text-[0.8125rem] text-slate-200">{t('objectDetail.hero.syncAllSubframes')}</span>
                {/* A visible caption, not just a hover title: this is the one
                    item in the menu that depends on a network device still
                    being reachable, and that's easy to miss on a touch device
                    where nothing ever hovers. */}
                <span className="text-[0.6875rem] text-slate-500">{syncAllSubframesTitle}</span>
              </span>
            </button>
          )}
          {onCombine && (
            <Tip text={t('objectDetail.hero.combineSubsTitle')} describe={false} className="block w-full">
              <button
                role="menuitem"
                onClick={() => { setOpen(false); onCombine(); }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[0.8125rem] text-slate-200 transition hover:bg-slate-800"
              >
                <Layers className="h-3.5 w-3.5 text-slate-400" />
                {t('objectDetail.hero.combineSubs')}
              </button>
            </Tip>
          )}
          {onStack && (
            <Tip text={t('objectDetail.hero.stackTitle')} describe={false} className="block w-full">
              <button
                role="menuitem"
                onClick={() => { setOpen(false); onStack(); }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[0.8125rem] text-slate-200 transition hover:bg-slate-800"
              >
                <SquareStack className="h-3.5 w-3.5 text-slate-400" />
                {t('objectDetail.hero.stack')}
              </button>
            </Tip>
          )}
          {onStackingExport && (
            <Tip text={t('objectDetail.hero.stackingExportTitle')} describe={false} className="block w-full">
              <button
                role="menuitem"
                onClick={() => { setOpen(false); onStackingExport(); }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[0.8125rem] text-slate-200 transition hover:bg-slate-800"
              >
                <PackageCheck className="h-3.5 w-3.5 text-slate-400" />
                {t('objectDetail.hero.stackingExport')}
              </button>
            </Tip>
          )}
          {onFraming && (
            <Tip text={t('objectDetail.framingMosaicTitle')} describe={false} className="block w-full">
              <button
                role="menuitem"
                onClick={() => { setOpen(false); onFraming(); }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[0.8125rem] text-slate-200 transition hover:bg-slate-800"
              >
                <Frame className="h-3.5 w-3.5 text-slate-400" />
                {t('objectDetail.framingMosaic')}
              </button>
            </Tip>
          )}

          {hasTargetActions && <div role="separator" className="my-1 border-t border-slate-800" />}

          <button
            role="menuitem"
            onClick={() => { setOpen(false); onShowLocation(); }}
            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[0.8125rem] text-slate-200 transition hover:bg-slate-800"
          >
            <FolderOpen className="h-3.5 w-3.5 text-slate-400" />
            {t('objectDetail.hero.showFileLocation')}
          </button>
          {onEditDetails && (
            <button
              role="menuitem"
              onClick={() => { setOpen(false); onEditDetails(); }}
              className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[0.8125rem] text-slate-200 transition hover:bg-slate-800"
            >
              <Pencil className="h-3.5 w-3.5 text-slate-400" />
              {t('objectDetail.hero.editObjectDetails')}
            </button>
          )}
          {onReclassify && (
            <Tip text={t('objectDetail.hero.reclassifyObjectTitle')} describe={false} className="block w-full">
              <button
                role="menuitem"
                onClick={() => { setOpen(false); onReclassify(); }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[0.8125rem] text-slate-200 transition hover:bg-slate-800"
              >
                <Shuffle className="h-3.5 w-3.5 text-slate-400" />
                {t('objectDetail.hero.reclassifyObject')}
              </button>
            </Tip>
          )}
          {onDelete && (
            <>
              <div role="separator" className="my-1 border-t border-slate-800" />
              <button
                role="menuitem"
                onClick={() => { setOpen(false); onDelete(); }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[0.8125rem] text-red-300 transition hover:bg-red-500/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {t('objectDetail.hero.deleteObject')}
              </button>
            </>
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}

/**
 * Small colored dropdown pill next to the favorite star. Admin (onChange
 * non-null) gets a menu to change status; a viewer sees the same pill,
 * read-only, mirroring OverflowMenu's own dropdown structure above.
 */
function ProcessingStatusPill({ status, onChange, className = '' }: {
  status: ProcessingStatus;
  onChange: ((status: ProcessingStatus) => void) | null;
  className?: string;
}) {
  const { t } = useTranslation('library');
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useClickOutside(wrapRef, () => setOpen(false), { enabled: open, closeOnEscape: true });
  const onMenuKeyDown = usePopupKeys({ open, containerRef: menuRef, triggerRef, onClose: () => setOpen(false) });

  const TONE_CLASSES: Record<ProcessingStatus, string> = {
    unprocessed: 'bg-white/[0.07] text-slate-400 ring-white/15',
    processing: 'bg-amber-500/15 text-amber-300 ring-amber-400/30',
    processed: 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/30',
  };

  const pill = (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[0.6875rem] font-medium
        leading-none ring-1 ring-inset backdrop-blur-sm ${TONE_CLASSES[status]}`}
    >
      {processingStatusLabel(status, t)}
      {onChange && <ChevronDown className="-mr-0.5 h-3 w-3 opacity-70" aria-hidden="true" />}
    </span>
  );

  if (!onChange) {
    return <div className={className}>{pill}</div>;
  }

  return (
    <div ref={wrapRef} className={`relative ${className}`}>
      <Tip text={t('processingStatus.changeStatus')} describe={false} className="inline-flex">
        <button
          ref={triggerRef}
          onClick={() => setOpen(o => !o)}
          aria-haspopup="menu"
          aria-expanded={open}
          className="rounded-full transition hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
        >
          {pill}
        </button>
      </Tip>
      {open && (
        <div
          ref={menuRef}
          onKeyDown={onMenuKeyDown}
          role="menu"
          className="absolute left-0 z-20 mt-1.5 w-40 overflow-hidden rounded-xl border border-slate-700 bg-slate-900 py-1 shadow-2xl"
        >
          {PROCESSING_STATUS_ORDER.map(s => (
            <button
              key={s}
              role="menuitem"
              onClick={() => { setOpen(false); onChange(s); }}
              className={`flex w-full items-center gap-2 px-3.5 py-2 text-left text-[0.8125rem] transition hover:bg-slate-800 ${
                s === status ? 'text-white' : 'text-slate-300'
              }`}
            >
              {processingStatusLabel(s, t)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The quiet action style shared with the observation hero: glass on the panel,
 * never a second accent button competing with the primary one. Renders an
 * anchor when given an href, since a download must be a real link.
 */
function HeroAction({ onClick, href, icon: Icon, label, title, danger }: {
  onClick?: () => void;
  href?: string;
  icon: typeof Columns;
  label: string;
  title?: string;
  danger?: boolean;
}) {
  const disabled = !onClick && !href;
  const className = `inline-flex h-10 items-center gap-2 rounded-xl px-3.5 text-[0.8125rem] font-medium
    ring-1 ring-inset transition-colors
    focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${
    disabled
      ? 'cursor-not-allowed bg-white/[0.03] text-white/30 ring-white/10'
      : danger
        ? 'bg-red-500/10 text-red-300 ring-red-400/25 hover:bg-red-500/20 hover:text-red-200'
        : 'bg-white/[0.07] text-white/90 ring-white/15 hover:bg-white/15 hover:text-white'
  }`;

  const action = href ? (
    <a href={href} className={className}>
      <Icon className="h-4 w-4" />
      {label}
    </a>
  ) : (
    <button onClick={onClick} aria-disabled={disabled} className={className}>
      <Icon className="h-4 w-4" />
      {label}
    </button>
  );
  return title ? <Tip text={title} describe={false} className="inline-flex">{action}</Tip> : action;
}
