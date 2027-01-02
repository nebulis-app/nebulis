/**
 * One night's raw sub-frames, as the single place they are read and decided on. Given `dates`, it lists several nights
 * together (a project's Review all frames), with the same filters, order and actions.
 *
 * Mounted twice: under the observation page's Subframes tab (one night, `variant="panel"`), and on
 * the object page under each night's heading (`variant="embedded"`). Both mounts run exactly this
 * component, so the columns, the counts, the order and the actions cannot drift apart again.
 *
 * Opening it measures the night: the server queues every frame it has not measured and works
 * through them on a background worker, and the list polls its own report while that runs. Frames
 * already measured show at once.
 */
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, Ban, CheckCircle2, ChevronDown, ChevronUp, Download, Image as ImageIcon, Info, Layers, Link2, Loader2, Maximize2, MoreHorizontal, Play,
  RefreshCw, RotateCw, SquareStack,
} from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { Tip } from '../ui/Tip';
import { Checkbox } from '../ui/Checkbox';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { formatDate, formatNumber, formatTimeAuto } from '../../lib/formatLocale';
import { dateFromKey } from '../../lib/nightWindow';
import { formatDuration } from '../../lib/captureMetrics';
import { formatObservationDate } from '../../lib/observationDisplay';
import {
  measureAllFrames, queueFrameMeasuring, retryFrame, setFrameReview,
  downloadFrameAnalysisCsv,
  type FrameAnalysisRow, type FrameFlag, type FrameGrade,
} from '../../lib/api/frameAnalysis';
import { GalleryModal, type GalleryItem } from '../GalleryModal';
import { FitsHeaderModal } from '../FitsHeaderModal';
import type { SessionFile } from '../../types';
import { FrameActionBar } from './FrameActionBar';
import { FrameDeleteDialog } from './FrameDeleteDialog';
import { setReviewsChunked } from '../../lib/frameReview/bulk';
import { frameReportKey, useFrameReports } from '../../lib/frameReview/useFrameReports';
import { FrameChoiceMenu } from './FrameChoiceMenu';
import { FrameSelectMenu } from './FrameSelectMenu';
import { FrameMoreMenu, type FrameMoreItem } from './FrameMoreMenu';
import { ConfirmModal } from '../ConfirmModal';
import {
  FLAG_ICONS, VERDICT_BASE, gradeBar, gradeColor, n0, n1, reasonText, targetLevelText,
} from '../../lib/frameReview/verdict';
import {
  FRAME_FILTERS, SORT_KEYS, captureTime, clickSelection, countByFilter, filterRows, isRejected, longestGap, needsDecision, orderRows,
  sharedPrefixLength, summaryOf, timelineTicks, type FrameFilter, type SortKey,
} from '../../lib/frameReview/logic';
import { setUiSetting } from '../../lib/uiSettings';
import { notGradedKey } from '../../lib/solarObject';
import { usePopupKeys } from '../../hooks/usePopupKeys';

const PREVIEWS_KEY = 'nebulis_frame_list_previews';
/** Above this many rows the list scrolls, so the bar is worth pinning; below it, it sits in the flow. */
const PINNED_BAR_AFTER_ROWS = 12;
/** What a night that is not graded (discs and wide captures) can still be listed and ordered by. */
const UNGRADED_FILTERS: FrameFilter[] = ['all', 'notRejected', 'rejected'];
/** Graded nights leave these two off the row of buttons: Flagged already holds every bad frame, and Not rejected is All
 *  less Rejected. They stay in the Select menu, and one shows while it is the list on screen. */
const SPARE_FILTERS: FrameFilter[] = ['bad', 'notRejected'];
const UNGRADED_SORT_KEYS: SortKey[] = ['time', 'file'];
/** Measured on the frame itself, so they can be read across nights. The score and flags are each night's own judgment. */
const MEASURED_SORT_KEYS: SortKey[] = ['stars', 'fwhm', 'round', 'noise', 'snr', 'target', 'sky'];
/** Rows drawn at first when several nights are listed, and how many more each time the end comes near. */
const ROWS_AT_ONCE = 200;
const BASE = 'observationDetail.frameReview';
const COLUMN = 'observationDetail.frameList';
const MODAL = 'observationDetail.frameAnalysisModal';

/** Somebody has to remember whether previews were on; it is a per-viewer convenience, never a setting. */
function readPreviews(): boolean {
  try { return localStorage.getItem(PREVIEWS_KEY) === '1'; } catch { return false; }
}

interface Props {
  objectId: string;
  objectName: string;
  /** The night, or '' when `dates` lists several. */
  date: string;
  /** Several nights in one list. Keep the array's identity between renders. */
  dates?: string[];
  /** Fold in the object's mosaic and filter variants. The object page does; one night's page does not. */
  includeVariants?: boolean;
  isAdmin: boolean;
  /** Called after frames were deleted, so the page behind can refresh its own lists and counts. */
  onFramesDeleted?: () => void;
  /** `panel` draws its own card; `embedded` sits inside a night group that already has one. */
  variant?: 'panel' | 'embedded';
  /** Buttons the page adds to the header row, before the "⋯" menu (the night page's Sync Subs). */
  extraActions?: ReactNode;
  /** Items the page adds to the "⋯" menu, after the list's own. */
  moreItems?: FrameMoreItem[];
  /** Opens stacking export for this night. Offered in place of Review once every frame is decided. */
  onExportForStacking?: () => void;
  /** Opens the Stack dialog on this night. Offered in the same place; export is then the quieter of the two. */
  onStack?: () => void;
  /** News about this night's work, shown between the header row and the filters. */
  status?: ReactNode;
  /**
   * Where the status and the main actions go when the page already has a heading for this night (the object page):
   * they are drawn into it, so the night has one row of controls. An element draws them there; `null` is a slot that
   * is not mounted yet (nothing is drawn meanwhile); leaving the prop out keeps them in place, above the filters.
   */
  headerSlot?: HTMLElement | null;
  /** A review asked for from outside the list (the object banner): the viewer opens as soon as the frames are in. */
  autoReview?: boolean;
  onAutoReviewStarted?: () => void;
  /** Another night with frames to decide, offered when this night's queue is finished. */
  nextNight?: { date: string; toDecide: number; onGo: () => void };
}

export function FrameReview({
  objectId, objectName, date, dates, includeVariants = false, isAdmin, onFramesDeleted, variant = 'panel',
  extraActions, moreItems = [], onExportForStacking, onStack, status, headerSlot, autoReview = false, onAutoReviewStarted, nextNight,
}: Props) {
  const { t } = useTranslation('observations');
  const { t: tLibrary } = useTranslation('library');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const several = dates !== undefined;
  const listed = useMemo(() => dates ?? [date], [dates, date]);
  const { nights, data, isLoading, failed } = useFrameReports(objectId, listed, includeVariants);
  const nightOf = useMemo(() => new Map(nights.flatMap(n => n.report.frames.map(f => [f.path, n.date] as const))), [nights]);
  // A decision changes its night's report and the object's all-nights queue, which the banner's next step (Review N
  // frames, then Export for stacking) reads under its own key. Invalidating only the night left the banner stale.
  // Given the frames that changed, only their nights are read again.
  const invalidateReports = useCallback((paths?: string[]) => {
    const touched = paths && several ? new Set(paths.map(path => nightOf.get(path))) : null;
    return Promise.all([
      ...listed.filter(d => !touched || touched.has(d))
        .map(d => queryClient.invalidateQueries({ queryKey: frameReportKey(objectId, d, includeVariants) })),
      queryClient.invalidateQueries({ queryKey: ['frame-analysis', objectId, 'nights'] }),
    ]);
  }, [queryClient, several, listed, nightOf, objectId, includeVariants]);
  const graded = data?.graded !== false;

  // ── Measuring: start it once per opening, for admins (measuring is CPU work the server rations). ──
  const requested = useRef(new Set<string>());
  const failureCount = data ? Object.keys(data.failures).length : 0;
  useEffect(() => {
    if (!isAdmin) return;
    for (const { date: night, report } of nights) {
      const missing = report.total - report.measured - Object.keys(report.failures).length;
      const key = frameReportKey(objectId, night, includeVariants).join('|');
      if (report.graded === false || missing <= 0 || report.pending > 0 || requested.current.has(key)) continue;
      requested.current.add(key);
      void queueFrameMeasuring(objectId, night, { includeVariants })
        .then(() => invalidateReports(report.frames.map(f => f.path)))
        .catch(() => { requested.current.delete(key); });
    }
  }, [isAdmin, nights, objectId, includeVariants, invalidateReports]);

  const measureAgain = useCallback(() => {
    void Promise.all(listed.map(d => queueFrameMeasuring(objectId, d, { includeVariants, force: true })))
      .then(() => invalidateReports());
  }, [objectId, listed, includeVariants, invalidateReports]);

  // ── What is shown ─────────────────────────────────────────────────────────
  const allRows = useMemo(() => data?.frames ?? [], [data]);
  // A mosaic's panels, each its own star field: reviewed one at a time if wanted, as the server grades them.
  const panels = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of allRows) if (r.panel) counts.set(r.panel, (counts.get(r.panel) ?? 0) + 1);
    return [...counts].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
  }, [allRows]);
  const [panel, setPanel] = useState<string | null>(null);
  // Over several nights: one night at a time, and one filter at a time, since each filter has its own star counts and sky.
  const [pickedNight, setPickedNight] = useState<string | null>(null);
  const night = pickedNight !== null && nights.some(n => n.date === pickedNight) ? pickedNight : null;
  const lightFilters = useMemo(
    () => (several ? [...new Set(allRows.flatMap(r => (r.file.filter ? [r.file.filter] : [])))].sort((a, b) => a.localeCompare(b)) : []),
    [several, allRows],
  );
  const [lightFilter, setLightFilter] = useState<string | null>(null);
  const rows = useMemo(() => allRows.filter(r =>
    (!panel || r.panel === panel) && (!night || nightOf.get(r.path) === night) && (!lightFilter || r.file.filter === lightFilter),
  ), [allRows, panel, night, nightOf, lightFilter]);
  /** How many frames a night and a filter would leave, so each choice counts within the other. */
  const countOf = (inNight: string | null, withFilter: string | null) => allRows.filter(r =>
    (!inNight || nightOf.get(r.path) === inNight) && (!withFilter || r.file.filter === withFilter)).length;
  /** Several nights are on screen: rows need their date, and one time axis would be mostly empty days. */
  const mixed = several && night === null;
  const [sortKey, setSortKey] = useState<SortKey>('time');
  const [ascending, setAscending] = useState(true);
  const [filter, setFilter] = useState<FrameFilter>('toDecide');
  const [previews, setPreviews] = useState(readPreviews);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [headerFile, setHeaderFile] = useState<SessionFile | null>(null);
  const [peek, setPeek] = useState<{ row: FrameAnalysisRow; rect: DOMRect; x: number } | null>(null);
  const [menu, setMenu] = useState<{ row: FrameAnalysisRow; x: number; y: number } | null>(null);
  // What the viewer just marked, shown at once; the report behind it catches up when it refetches.
  const [reviewed, setReviewed] = useState<Record<string, 'keep' | 'reject' | null>>({});
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewReport, setReviewReport] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  /** The frame whose retry is in flight, so its button shows a spinner and cannot be pressed twice. */
  const [retrying, setRetrying] = useState<string | null>(null);
  const [measuringAll, setMeasuringAll] = useState(false);
  /** Asking before rejecting every bad frame at once. */
  const [confirmRejectBad, setConfirmRejectBad] = useState(false);
  /** Asking before keeping a selection that holds frames the analyzer graded bad. */
  const [confirmKeepBad, setConfirmKeepBad] = useState(false);
  /** The frames the last "Reject bad" marked, so its result line can offer to put them back. */
  const [bulkUndo, setBulkUndo] = useState<string[] | null>(null);

  const counts = useMemo(() => countByFilter(rows), [rows]);
  /** In time order the nights follow each other, so each gets a heading; in any other order a row says its own date. */
  const headings = mixed && sortKey === 'time';
  const shown = useMemo(() => {
    const ordered = orderRows(filterRows(rows, filter), { sortKey, ascending });
    if (!headings) return ordered;
    // The newest night first, as the page lists them; the order chosen runs within each night.
    const place = new Map(listed.map((d, i) => [d, i]));
    const placeOf = (r: FrameAnalysisRow) => place.get(nightOf.get(r.path) ?? '') ?? listed.length;
    return ordered.sort((a, b) => placeOf(a) - placeOf(b));
  }, [rows, filter, sortKey, ascending, headings, listed, nightOf]);
  // ".fit" on every name is not worth the room it takes.
  const trimEnd = useMemo(() => sharedExtensionLength(rows.map(r => r.name)), [rows]);
  const summary = useMemo(() => summaryOf(rows), [rows]);
  // A project can hold thousands of frames; the list grows as it is scrolled instead of drawing them all.
  const [rowLimit, setRowLimit] = useState(several ? ROWS_AT_ONCE : Infinity);
  const drawn = useMemo(() => (shown.length > rowLimit ? shown.slice(0, rowLimit) : shown), [shown, rowLimit]);
  const moreRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const end = moreRef.current;
    if (!end) return undefined;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) setRowLimit(n => n + ROWS_AT_ONCE);
    }, { rootMargin: '1200px' });
    observer.observe(end);
    return () => observer.disconnect();
  }, [drawn, shown]);
  const perNight = useMemo(() => {
    const byNight = new Map<string, NightGroup>();
    if (!headings) return byNight;
    const groupOf = (r: FrameAnalysisRow) => {
      const at = nightOf.get(r.path) ?? '';
      let group = byNight.get(at);
      if (!group) byNight.set(at, group = { paths: [], toDecide: 0, kept: 0, rejected: 0 });
      return group;
    };
    for (const r of shown) groupOf(r).paths.push(r.path);
    // The whole night, whatever the list is filtered to.
    for (const r of rows) {
      const group = groupOf(r);
      if (needsDecision(r)) group.toDecide++;
      if (r.review === 'keep') group.kept++;
      else if (isRejected(r)) group.rejected++;
    }
    return byNight;
  }, [headings, shown, rows, nightOf]);
  const trim = useMemo(() => sharedPrefixLength(rows.map(r => r.name)), [rows]);
  const gap = useMemo(() => (mixed ? null : longestGap(rows)), [mixed, rows]);
  // A night with nothing left to decide opens on All, not on an empty list with a button to widen it, and a night that
  // finishes being decided moves to All once the viewer is closed. Only until the person picks a filter themselves, and
  // never while the viewer is open: the frames under it must not change place.
  const [filterPicked, setFilterPicked] = useState(false);
  if (
    !filterPicked && filter === 'toDecide' && viewerIndex === null && data && data.total > 0
    && data.measured + failureCount >= data.total && summary.toDecide === 0
  ) setFilter('all');
  if (!graded && !UNGRADED_FILTERS.includes(filter)) setFilter('all');
  const filters = graded ? FRAME_FILTERS : UNGRADED_FILTERS;
  // The angle column only when a frame of the night was shot on a rotator: everyone else would see a column of dashes.
  const withAngle = rows.some(r => r.cameraAngleDeg != null);
  const sortKeys = withAngleKey(graded ? SORT_KEYS : UNGRADED_SORT_KEYS, withAngle);

  const chooseSort = (key: SortKey) => {
    if (sortKey === key) setAscending(a => !a);
    else { setSortKey(key); setAscending(true); }
  };
  const togglePreviews = () => {
    setPreviews(p => {
      try { setUiSetting(PREVIEWS_KEY, p ? '0' : '1'); } catch { /* per-viewer convenience only */ }
      return !p;
    });
  };
  // ── The viewer's side of the review ───────────────────────────────────────
  // What the person decided, including a decision made this second and not yet refetched.
  const currentState = useCallback((path: string): 'keep' | 'reject' | null =>
    path in reviewed ? reviewed[path] : rows.find(r => r.path === path)?.review ?? null,
  [reviewed, rows]);

  /**
   * The last decisions, newest last, so `Z` can put one back. Each entry carries an id: a request
   * that fails must remove its own entry, not whichever one happens to be on top (a slow failure
   * for one frame would otherwise eat the undo of the next one).
   */
  const undoStack = useRef<Array<{ id: number; path: string; previous: 'keep' | 'reject' | null }>>([]);
  const decisionSeq = useRef(0);

  /** Resolves true when the server took the decision, false when it did not. */
  const decideFrame = useCallback((path: string, which: 'keep' | 'reject' | null): Promise<boolean> => {
    const previous = currentState(path);
    if (previous === which) return Promise.resolve(true);
    const id = ++decisionSeq.current;
    undoStack.current.push({ id, path, previous });
    setReviewed(prev => ({ ...prev, [path]: which }));
    return setFrameReview(path, which === null ? null : which === 'keep')
      .then(() => { void invalidateReports([path]); return true; })
      .catch(() => {
        undoStack.current = undoStack.current.filter(entry => entry.id !== id);
        // Only undo the overlay if it still holds what this call wrote.
        setReviewed(prev => (prev[path] === which ? { ...prev, [path]: previous } : prev));
        void invalidateReports([path]);
        return false;
      });
  }, [currentState, invalidateReports]);

  /** Resolves true when the server took the undo. */
  const undoDecision = useCallback((): Promise<boolean> => {
    const last = undoStack.current.pop();
    if (!last) return Promise.resolve(false);
    setReviewed(prev => ({ ...prev, [last.path]: last.previous }));
    return setFrameReview(last.path, last.previous === null ? null : last.previous === 'keep')
      .then(() => { void invalidateReports([last.path]); return true; })
      .catch(() => {
        // The frame keeps whatever the server has; say so rather than showing a decision that
        // never saved.
        void invalidateReports([last.path]);
        setReviewReport(t(`${BASE}.action.undoFailed`));
        return false;
      });
  }, [invalidateReports, t]);

  /** Deleting from the viewer goes through the list's one dialog, so there is one confirmation. */
  /**
   * Deleting from the viewer goes through the list's one dialog. The viewer and the selection are
   * remembered so cancelling puts the person back where they were instead of dropping them out of
   * the viewer with a stray row ticked.
   */
  const beforeDelete = useRef<{ viewer: number | null; selection: Set<string> } | null>(null);
  const deleteFromViewer = useCallback((path: string) => {
    beforeDelete.current = { viewer: viewerIndex, selection };
    setViewerIndex(null);
    setSelection(new Set([path]));
    setReviewReport(null);
    setDeleting(true);
  }, [viewerIndex, selection]);

  /**
   * Applies one decision to the whole selection, a few requests at a time. A night with hundreds of
   * frames must not open hundreds of connections, and a frame that fails keeps itself selected so
   * the reader can see exactly which ones did not save.
   */
  const markPaths = useCallback(async (paths: string[], keep: boolean | null): Promise<string[]> => {
    if (paths.length === 0) return [];
    setReviewBusy(true);
    setBulkUndo(null);
    setReviewReport(null);
    const failed = await setReviewsChunked(paths, keep);
    // The viewer's optimistic state must not outlive a bulk decision.
    setReviewed(prev => {
      if (Object.keys(prev).length === 0) return prev;
      const next = { ...prev };
      for (const path of paths) delete next[path];
      return next;
    });
    await invalidateReports(paths);
    setSelection(new Set(failed));
    setReviewBusy(false);
    setReviewReport(failed.length > 0
      ? `${t(`${BASE}.action.markFailures`, { count: failed.length, total: paths.length })} ${namesOf(failed)}`
      : t(`${BASE}.action.saved`, { count: paths.length }));
    return failed;
  }, [invalidateReports, t]);

  const markSelection = useCallback((keep: boolean | null) => markPaths([...selection], keep), [markPaths, selection]);

  /**
   * Every bad frame nobody has decided on yet, rejected in one go. Most of a cloudy night is not a
   * judgment call, and paging through sixty frames scored 10 to press X on each is busywork; what is
   * left in the queue afterwards is the frames that really need a look.
   */
  const badToDecide = useMemo(
    () => rows.filter(r => r.verdict?.grade === 'bad' && currentState(r.path) === null).map(r => r.path),
    [rows, currentState],
  );
  /** Selected frames graded bad: keeping them puts them in a stack, so that is asked about first. */
  const badInSelection = useMemo(() => rows.filter(r => selection.has(r.path) && r.verdict?.grade === 'bad').length, [rows, selection]);
  const rejectBad = useCallback(async () => {
    setConfirmRejectBad(false);
    const paths = badToDecide;
    const failed = await markPaths(paths, false);
    const saved = paths.filter(p => !failed.includes(p));
    if (failed.length === 0) setReviewReport(t(`${BASE}.action.rejectedBad`, { count: saved.length }));
    setBulkUndo(saved.length > 0 ? saved : null);
  }, [badToDecide, markPaths, t]);
  const undoRejectBad = useCallback(async () => {
    if (!bulkUndo) return;
    const paths = bulkUndo;
    const failed = await markPaths(paths, null);
    if (failed.length === 0) setReviewReport(t(`${BASE}.action.rejectBadUndone`, { count: paths.length }));
  }, [bulkUndo, markPaths, t]);

  /** Open the viewer on the queue: the frames still waiting for a decision, in the list's order. */
  const startReview = useCallback(() => {
    setFilter('toDecide');
    setViewerIndex(0);
  }, []);
  // A review asked for from outside starts once the report is in. The caller then clears the request, so closing the
  // viewer does not open it again.
  const [autoStarted, setAutoStarted] = useState(false);
  if (autoReview !== autoStarted && (!autoReview || data)) {
    setAutoStarted(autoReview);
    if (autoReview && isAdmin && summary.toDecide > 0) startReview();
  }
  useEffect(() => {
    if (autoReview && autoStarted) onAutoReviewStarted?.();
  }, [autoReview, autoStarted, onAutoReviewStarted]);

  /**
   * Try one frame again. The server clears its stored attempt count, which is what makes the next
   * attempt real; the report then polls itself back to life when the frame lands.
   */
  const retryOne = useCallback((path: string) => {
    setRetrying(path);
    void retryFrame(path)
      .then(() => invalidateReports([path]))
      .catch(() => setReviewReport(t(`${BASE}.action.retryFailed`)))
      .finally(() => setRetrying(null));
  }, [invalidateReports, t]);

  /** Put the whole backlog in front of the background pass, for a library imported in one go. */
  const measureBacklog = useCallback(() => {
    setMeasuringAll(true);
    void measureAllFrames()
      .then(result => {
        setReviewReport(t(`${BASE}.action.queued`, { count: result.queued }));
        void invalidateReports();
      })
      .catch(() => setReviewReport(t(`${BASE}.action.measureAllFailed`)))
      .finally(() => setMeasuringAll(false));
  }, [invalidateReports, t]);

  // Shift + click ticks the frames between the last one clicked and this one, as shown (nebulis-app/nebulis#156).
  const anchor = useRef<string | null>(null);
  const toggle = useCallback((path: string, shift = false) => {
    // Read now: the updater runs later, after the anchor has moved to this frame.
    const from = anchor.current;
    const paths = shown.map(r => r.path);
    setSelection(prev => clickSelection(prev, paths, from, path, shift));
    anchor.current = path;
  }, [shown]);

  /** Ticks or clears every frame a night has in the list, drawn yet or not. */
  const selectNight = (paths: string[], on: boolean) => {
    setReviewReport(null);
    setSelection(prev => {
      const next = new Set(prev);
      for (const path of paths) if (on) next.add(path); else next.delete(path);
      return next;
    });
  };

  // ── Viewer: the frames as listed (filtered and ordered), so paging matches what is on screen ──
  const galleryItems = useMemo<GalleryItem[]>(() => shown.map(r => ({ kind: 'file', file: r.file })), [shown]);
  const openFrame = useCallback((path: string) => {
    const i = shown.findIndex(r => r.path === path);
    if (i >= 0) setViewerIndex(i);
  }, [shown]);

  // ── The pinned strip ──────────────────────────────────────────────────────
  // A night can be hundreds of rows. The filters, Select and the night's map stay in view while the list scrolls, with
  // the column header pinned under them, so nothing needs a trip back to the top. They pin below whatever the page
  // already pins (`--frame-sticky-top`: the nav, and the night heading on the object page).
  const stripRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const [stripHeight, setStripHeight] = useState(0);
  /** The rows in view, as indexes into `shown`, for the window drawn on the map. */
  const [seen, setSeen] = useState<{ from: number; to: number } | null>(null);
  /** The frame the map last jumped to, ringed for a moment so the eye finds it. */
  const [flash, setFlash] = useState<string | null>(null);
  const loaded = !!data && data.total > 0;

  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return undefined;
    const measure = () => setStripHeight(Math.round(strip.getBoundingClientRect().height));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [loaded]);

  useEffect(() => {
    // Only the map draws this window, and several nights have no map.
    if (!loaded || mixed) return undefined;
    let frame = 0;
    const update = () => {
      frame = 0;
      const list = listRef.current;
      const first = list?.firstElementChild;
      if (!list || !first) { setSeen(null); return; }
      const rowHeight = first.getBoundingClientRect().height;
      if (rowHeight < 1) return;
      const top = list.getBoundingClientRect().top;
      // Rows under the pinned header are behind it, so they are not in view.
      const covered = headerRef.current?.getBoundingClientRect().bottom ?? 0;
      const from = Math.max(0, Math.ceil((covered - top) / rowHeight));
      const to = Math.min(list.children.length - 1, Math.floor((window.innerHeight - top) / rowHeight) - 1);
      setSeen(prev => (to < from ? null : prev && prev.from === from && prev.to === to ? prev : { from, to }));
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    schedule();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [loaded, mixed, shown, previews, stripHeight]);

  /** The capture times of the first and last row in view. Only meaningful while the list runs in time order. */
  const seenSpan = useMemo(() => {
    if (!seen || mixed || sortKey !== 'time') return null;
    const a = captureTime(shown[seen.from]?.timestamp ?? null)?.getTime();
    const b = captureTime(shown[seen.to]?.timestamp ?? null)?.getTime();
    return a === undefined || b === undefined ? null : { from: Math.min(a, b), to: Math.max(a, b) };
  }, [seen, mixed, shown, sortKey]);

  /** A click on the map: show that frame, switching to All when the filter has hidden it. */
  const jumpTo = useCallback((path: string) => {
    setFilter(current => (filterRows(rows, current).some(r => r.path === path) ? current : 'all'));
    // The frame may be past the rows drawn so far.
    setRowLimit(Infinity);
    setFlash(path);
  }, [rows]);
  useEffect(() => {
    if (!flash) return undefined;
    const row = Array.from(listRef.current?.children ?? []).find(li => (li as HTMLElement).dataset.framePath === flash);
    row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const timer = setTimeout(() => setFlash(null), 1600);
    return () => clearTimeout(timer);
  }, [flash, shown]);

  const text = isDark ? 'text-slate-200' : 'text-slate-700';
  const muted = isDark ? 'text-slate-500' : 'text-slate-400';
  const border = isDark ? 'border-slate-800' : 'border-slate-200';
  const container = variant === 'panel'
    ? `rounded-2xl border ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'} p-3`
    : '';
  // The minimums add up to 55.5rem with previews on, which is what the table has beside the object page's
  // sidebar. Widening one past that cuts off the right-hand columns there. The flags wrap rather than spill.
  // Written out twice so Tailwind can see both class names.
  // Set inline rather than as a Tailwind class: the optional preview and angle columns would need a class name written
  // out for every combination.
  const columns = gridColumns(graded, previews, withAngle, mixed && !headings);
  // Kept between renders, so ticking one frame of a thousand draws one row again and not all of them.
  const onPeek = useCallback((r: FrameAnalysisRow, rect: DOMRect | null, x?: number) => setPeek(rect ? { row: r, rect, x: x ?? rect.left } : null), []);
  const onMenu = useCallback((r: FrameAnalysisRow, x: number, y: number) => { setPeek(null); setMenu({ row: r, x, y }); }, []);
  const grid = 'grid items-center gap-2 px-3';

  if (isLoading) {
    return <div className="flex justify-center py-8"><Loader2 className={`h-5 w-5 animate-spin ${muted}`} /></div>;
  }
  if (!data) {
    return (
      <div className="flex items-center gap-2 py-6 text-sm text-red-500" role="alert">
        <AlertTriangle className="h-4 w-4" />
        {t(`${MODAL}.loadFailed`)}
      </div>
    );
  }
  if (data.total === 0) {
    return (
      <div className="space-y-3">
        {reviewReport && (
          <p role="status" aria-live="polite" className={`rounded-lg border px-3 py-2 text-xs ${border} ${muted}`}>
            {reviewReport}
          </p>
        )}
        <p className={`py-6 text-center text-sm ${muted}`}>{t(`${MODAL}.noFrames`)}</p>
      </div>
    );
  }

  const measuring = data.pending > 0;
  // The bar stays after an action so its result can be read, so "visible" is wider than "selected".
  const barVisible = isAdmin && (selection.size > 0 || reviewReport !== null);
  // A night is only "checked" once every frame is measured or known unreadable. Until then the
  // header says how far it got, because an unmeasured night must never read as "all decided".
  const fullyChecked = data.measured + failureCount >= data.total;
  const queueText = !fullyChecked
    ? t(`${BASE}.queue.checking`, { measured: data.measured, total: data.total })
    : summary.toDecide === 0
      ? t(`${BASE}.queue.none`, { count: summary.total })
      : t(`${BASE}.queue.some`, { count: summary.toDecide });
  const queueClear = fullyChecked && summary.toDecide === 0;
  const readyToStack = !graded || (queueClear && data.measured > 0);
  // One picked night is judged by its own typical frame and sky.
  const judged = night ? nights.find(n => n.date === night)?.report ?? data : data;
  const reference = judged.reference;
  const nightSky = judged.sky ?? null;
  const compareNote = !mixed || !graded ? null
    : sortKey === 'score' || sortKey === 'flags' ? t(`${BASE}.nights.scoreNote`)
    : lightFilters.length > 1 && !lightFilter && MEASURED_SORT_KEYS.includes(sortKey) ? t(`${BASE}.nights.filterNote`)
    : null;
  // The sky's own brightness, from a matching dark (absent when the library has none for this camera): a line of its
  // own under the filters read as part of the list, so it sits with the other note on how the night is judged.
  const skyNote = graded && nightSky
    ? [
      nightSky.electronsPerSecond !== null
        ? t(`${MODAL}.nightSky`, { value: formatNumber(nightSky.electronsPerSecond, { maximumFractionDigits: 2 }) })
        : t(`${MODAL}.nightSkyAdu`, { value: formatNumber(nightSky.aduPerSecond, { maximumFractionDigits: 1 }) }),
      nightSky.electronsPerSecondPerArcsec2 !== null ? t(`${MODAL}.nightSkyArcsec`, { value: formatNumber(nightSky.electronsPerSecondPerArcsec2, { maximumFractionDigits: 3 }) }) : '',
      nightSky.darkest && nightSky.magnitudesBrighter !== null
        ? (nightSky.magnitudesBrighter > 0.05
          ? t(`${MODAL}.nightSkyBrighter`, { mag: formatNumber(nightSky.magnitudesBrighter, { maximumFractionDigits: 1 }), night: formatObservationDate(nightSky.darkest.night) })
          : t(`${MODAL}.nightSkyDarkest`))
        : '',
    ].filter(Boolean).join(' ')
    : '';

  // The status as a short pill, for a heading that already names the night and its size.
  const pillText = !fullyChecked
    ? t(`${BASE}.queue.pillChecking`, { measured: data.measured, total: data.total })
    : summary.toDecide === 0
      ? t(`${BASE}.queue.pillNone`)
      : t(`${BASE}.queue.pillSome`, { count: summary.toDecide });
  const pill = (
    <p
      role="status"
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
        queueClear
          ? isDark ? 'bg-emerald-500/15 text-emerald-300' : 'bg-emerald-50 text-emerald-700'
          : !fullyChecked
            ? isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
            : isDark ? 'bg-accent-500/15 text-accent-300' : 'bg-accent-50 text-accent-700'
      }`}
    >
      {queueClear
        ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        : measuring && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />}
      {pillText}
    </p>
  );

  // What a night offers, in one set so it reads the same wherever it is drawn.
  const actions = (
    <>
          {/* Everything decided: the next step is stacking, so it takes Review's place as the main button. */}
          {onStack && readyToStack && (
            <Tip text={t('stacking.intro')} describe={false} className="inline-flex">
              <button
                type="button"
                onClick={onStack}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ring-1 ring-inset transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                  isDark ? 'bg-accent-500/15 text-accent-400 ring-accent-500/30 hover:bg-accent-500/25' : 'bg-accent-50 text-accent-700 ring-accent-200 hover:bg-accent-100'
                }`}
              >
                <SquareStack className="h-3.5 w-3.5" />
                {t('stacking.stack')}
              </button>
            </Tip>
          )}
          {onExportForStacking && readyToStack && (
            <button
              type="button"
              onClick={onExportForStacking}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                onStack
                  ? isDark ? 'text-slate-200 ring-1 ring-inset ring-slate-700 hover:bg-slate-800' : 'text-slate-700 ring-1 ring-inset ring-slate-200 hover:bg-slate-50'
                  : 'bg-action text-action-ink hover:bg-action-hover'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              {t(`${BASE}.exportForStacking`)}
            </button>
          )}
          {isAdmin && summary.toDecide > 0 && (
            <button
              type="button"
              onClick={startReview}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                'bg-action text-action-ink hover:bg-action-hover'
              }`}
            >
              <Play className="h-3.5 w-3.5" />
              {t(`${BASE}.review`, { count: summary.toDecide })}
            </button>
          )}
          {isAdmin && badToDecide.length > 0 && (
            <Tip text={t(`${BASE}.rejectBadTitle`)} describe={false} className="inline-flex">
              <button
                type="button"
                onClick={() => setConfirmRejectBad(true)}
                disabled={reviewBusy}
                className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                  isDark ? 'border-red-500/30 text-red-300 hover:bg-red-500/10' : 'border-red-200 text-red-700 hover:bg-red-50'
                }`}
              >
                <Ban className="h-3.5 w-3.5" />
                {t(`${BASE}.rejectBad`, { count: badToDecide.length })}
              </button>
            </Tip>
          )}
          {/* Nothing is queued and frames are still unmeasured: the background pass has stopped short
              (its own budget), so offer to put the rest in front of it. */}
          {isAdmin && graded && !measuring && data.pending === 0 && data.measured + failureCount < data.total && (
            <Tip text={t(`${BASE}.measureAllTitle`)} describe={false} className="inline-flex">
              <button
                type="button"
                onClick={measureBacklog}
                disabled={measuringAll}
                className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 disabled:opacity-60 ${
                  isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {measuringAll ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                {t(`${BASE}.measureAll`)}
              </button>
            </Tip>
          )}
          {extraActions}
          <FrameMoreMenu
            items={[
              ...(several ? [] : [{
                id: 'csv',
                label: t(`${COLUMN}.exportCsv`),
                title: t(`${COLUMN}.exportCsvTitle`),
                icon: Download,
                onSelect: () => {
                  void downloadFrameAnalysisCsv(objectId, date, includeVariants)
                    .catch(() => setReviewReport(t(`${BASE}.action.csvFailed`)));
                },
              }]),
              ...(isAdmin && data.measured > 0 ? [{
                id: 'measure',
                label: t(`${MODAL}.measureAgain`),
                title: t(`${MODAL}.measureAgainTitle`),
                icon: RotateCw,
                disabled: measuring,
                onSelect: measureAgain,
              }] : []),
              ...moreItems,
            ]}
          />
    </>
  );

  return (
    <div data-testid="frame-review" className={`space-y-3 ${container}`} style={{ '--frame-strip-h': `${stripHeight}px` } as CSSProperties}>
      {/* Under a heading that holds the actions, the note has its own line. Otherwise it shares the actions' row. */}
      {!graded && headerSlot !== undefined && <p role="status" className={`text-sm ${muted}`}>{t(notGradedKey(objectId))}</p>}

      {headerSlot !== undefined ? (
        // Drawn into the night's own heading, so the night has one row of controls.
        // The pill only while it says something the buttons do not: checking progress, or that the night is done.
        // With frames to decide, Review already carries the count. Over several nights the page's own line says it is done.
        headerSlot && createPortal(
          <div data-frame-actions className="flex flex-wrap items-center gap-1.5 sm:gap-2">{graded && (!fullyChecked || (queueClear && !several)) && pill}{actions}</div>,
          headerSlot,
        )
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {!graded && <p role="status" className={`min-w-0 flex-1 text-sm ${muted}`}>{t(notGradedKey(objectId))}</p>}
          {graded && <p
            role="status"
            className={`flex items-center gap-1.5 text-sm font-medium ${
              queueClear ? (isDark ? 'text-emerald-400' : 'text-emerald-600') : text
            }`}
          >
            {queueClear
              ? <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              : measuring && <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />}
            {queueText}
          </p>}
          {/* Wraps rather than scrolls: on a phone the last button would otherwise be clipped off the
              edge, which is a button nobody can press. */}
          <div data-frame-actions className="flex flex-wrap items-center gap-1.5 sm:shrink-0 sm:gap-2">{actions}</div>
        </div>
      )}

      {status}

      {/* The pinned strip: filters (the counts ARE the summary), Select, and the night's map. */}
      <div
        ref={stripRef}
        data-testid="frame-strip"
        className={`z-10 -mx-1 space-y-2 px-1 pb-2 pt-1 sm:sticky sm:backdrop-blur-md ${isDark ? 'sm:bg-slate-950/85' : 'sm:bg-slate-50/90'}`}
        style={{ top: 'var(--frame-sticky-top, var(--nav-h))' }}
      >
        {panels.length > 1 && (
          <ChoiceChips
            label={t(`${BASE}.panel.label`)}
            testId="frame-panels"
            value={panel}
            onChange={p => { setPanel(p); setSelection(new Set()); }}
            options={[
              { value: null, label: t(`${BASE}.panel.all`), count: allRows.length },
              ...panels.map(([p, count]) => ({ value: p, label: t(`${BASE}.panel.one`, { panel: p }), count })),
            ]}
          />
        )}
        <div role="group" aria-label={t(`${BASE}.filter.label`)} className="flex flex-wrap items-center gap-1.5">
          {several && nights.length > 1 && (
            <FrameChoiceMenu
              label={t(`${BASE}.nights.label`)}
              value={night}
              onChange={d => { setPickedNight(d); setSelection(new Set()); }}
              options={[
                { value: null, label: t(`${BASE}.nights.all`), count: countOf(null, lightFilter) },
                ...nights.map(n => ({ value: n.date, label: formatObservationDate(n.date), count: countOf(n.date, lightFilter) })),
              ]}
            />
          )}
          {lightFilters.length > 1 && (
            <FrameChoiceMenu
              label={t(`${BASE}.lightFilter.label`)}
              value={lightFilter}
              onChange={f => { setLightFilter(f); setSelection(new Set()); }}
              options={[
                { value: null, label: t(`${BASE}.lightFilter.all`), count: countOf(night, null) },
                ...lightFilters.map(f => ({ value: f, label: f, count: countOf(night, f) })),
              ]}
            />
          )}
          {several && <span aria-hidden="true" className={`mx-1 h-5 w-px max-sm:hidden ${isDark ? 'bg-slate-700' : 'bg-slate-300'}`} />}
          {filters.filter(id => !graded || !SPARE_FILTERS.includes(id) || id === filter).map(id => {
            const active = filter === id;
            return (
              <Tip key={id} text={t(`${BASE}.filterHint.${id}`)} below>
              <button
                type="button"
                onClick={() => { setFilter(id); setFilterPicked(true); }}
                aria-pressed={active}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium tabular-nums transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                  active
                    ? isDark ? 'border-accent-500/50 bg-accent-500/15 text-accent-300' : 'border-accent-400 bg-accent-50 text-accent-700'
                    : isDark ? 'border-slate-700 text-slate-400 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {t(`${BASE}.filter.${id}`)}
                <span className={`ml-1.5 ${active ? '' : muted}`}>{formatNumber(counts[id])}</span>
              </button>
              </Tip>
            );
          })}
          {/* How a frame is judged, one hover away instead of a sentence on the page. */}
          {(reference || skyNote) && (
            <Tip
              text={[
                reference && t(`${MODAL}.typicalFrame`, {
                  stars: n0(reference.stars), fwhm: n1(reference.fwhm),
                  elongation: formatNumber(reference.elongation, { maximumFractionDigits: 2 }),
                }),
                skyNote,
              ].filter(Boolean).join(' ')}
              focusable
              below
            >
              <Info className={`h-4 w-4 ${muted}`} aria-hidden="true" />
            </Tip>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            {isAdmin && (
              <FrameSelectMenu
                counts={counts}
                filters={filters}
                flagPaths={summary.flagPaths}
                shownCount={shown.length}
                selectedCount={selection.size}
                onSelectAllShown={() => { setReviewReport(null); setSelection(new Set(shown.map(r => r.path))); }}
                onSelectFilter={f => { setReviewReport(null); setSelection(new Set(filterRows(rows, f).map(r => r.path))); }}
                onSelectFlag={flag => { setReviewReport(null); setSelection(new Set(summary.flagPaths[flag])); }}
                onClear={() => { setReviewReport(null); setSelection(new Set()); }}
              />
            )}
            {/* A display choice for the table, so it sits with the table's other controls rather than among the actions. */}
            <button
              type="button"
              onClick={togglePreviews}
              aria-pressed={previews}
              className={`flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium transition max-sm:hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                previews ? (isDark ? 'text-slate-100' : 'text-slate-800') : muted
              } ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}
            >
              <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
              {t(`${COLUMN}.previews`)}
              <span
                aria-hidden="true"
                className={`relative inline-flex h-3.5 w-6 items-center rounded-full transition ${previews ? 'bg-accent-500' : isDark ? 'bg-slate-700' : 'bg-slate-300'}`}
              >
                <span className={`absolute h-2.5 w-2.5 rounded-full bg-white transition ${previews ? 'left-3' : 'left-0.5'}`} />
              </span>
            </button>
          </div>
        </div>

        {/* Timeline: one tick per frame, the whole night whatever the filter shows. A click shows that frame. */}
        {!mixed && <Timeline rows={rows} isDark={isDark} seen={seenSpan} onJump={jumpTo} />}
      </div>
      {gap && (
        <p className={`-mt-1 text-xs ${muted}`}>
          {t(`${COLUMN}.longestGap`, { duration: formatDuration(gap.seconds), time: formatTimeAuto(gap.at, { hour: '2-digit', minute: '2-digit' }) })}
        </p>
      )}
      {failed > 0 && <p role="alert" className="text-sm text-red-500">{t(`${MODAL}.loadFailed`)}</p>}
      {compareNote && <p role="status" className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{compareNote}</p>}
      {/* Scrolls sideways only where the columns do not fit (under 1000 px): a scroll container would stop the header
          below from pinning to the window. */}
      <div className={`rounded-xl border min-[1000px]:overflow-x-clip max-[999px]:overflow-x-auto ${border}`}>
        <div className={graded ? (mixed ? 'sm:min-w-[58.75rem]' : 'sm:min-w-[55.5rem]') : ''}>
          {/* Column headers: every one sorts. Pinned under the strip while the rows scroll. */}
          <div
            ref={headerRef}
            role="row"
            data-testid="frame-columns"
            style={{ gridTemplateColumns: columns, top: 'calc(var(--frame-sticky-top, var(--nav-h)) + var(--frame-strip-h, 0px))' }}
            className={`${grid} z-10 rounded-t-xl border-b py-2 text-[0.625rem] font-semibold uppercase tracking-wide max-sm:hidden sm:sticky ${border} ${
              isDark ? 'bg-slate-900' : 'bg-slate-50'
            }`}
          >
            <span />
            {previews && <span />}
            {sortKeys.map(key => {
              const active = sortKey === key;
              const right = key === 'angle' || key === 'stars' || key === 'fwhm' || key === 'round' || key === 'noise' || key === 'snr' || key === 'target' || key === 'sky' || (graded && key === 'file');
              return (
                // What a column measures is one hover (or tap) away, in the app's own tooltip rather than a native title.
                <Tip key={key} text={t(`${COLUMN}.sortHint.${key}`)} below className={`flex min-w-0 ${right ? 'justify-end' : 'justify-start'} ${key === 'flags' ? 'pl-2' : ''}`}>
                  <button
                    type="button"
                    role="columnheader"
                    aria-sort={active ? (ascending ? 'ascending' : 'descending') : 'none'}
                    onClick={() => chooseSort(key)}
                    className={`flex items-center gap-0.5 uppercase focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                      active ? (isDark ? 'text-slate-100' : 'text-slate-900') : muted
                    }`}
                  >
                    {t(`${COLUMN}.column.${key}`)}
                    {active && (ascending ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />)}
                  </button>
                </Tip>
              );
            })}
          </div>

          <ul ref={listRef}>
            {drawn.map((row, i) => (
              <Fragment key={row.path}>
              {headings && (i === 0 || nightOf.get(drawn[i - 1].path) !== nightOf.get(row.path)) && (
                <NightHeading
                  date={nightOf.get(row.path) ?? ''}
                  group={perNight.get(nightOf.get(row.path) ?? '')}
                  selection={selection}
                  onSelect={selectNight}
                  isDark={isDark}
                  border={border}
                />
              )}
              <FrameLine
                night={mixed && !headings ? nightOf.get(row.path) : undefined}
                graded={graded}
                row={row}
                flashed={flash === row.path}
                failure={data.failures[row.path]}
                retrying={retrying === row.path}
                onRetry={retryOne}
                trim={trim}
                trimEnd={trimEnd}
                undated={mixed}
                previews={previews}
                selected={selection.has(row.path)}
                gridClass={grid}
                columns={columns}
                withAngle={withAngle}
                pendingMeasure={measuring}
                isDark={isDark}
                border={border}
                onToggle={toggle}
                onOpen={openFrame}
                onPeek={onPeek}
                onMenu={onMenu}
              />
              </Fragment>
            ))}
            {drawn.length < shown.length && (
              <li ref={moreRef} className="flex justify-center py-4"><Loader2 className={`h-4 w-4 animate-spin ${muted}`} aria-hidden="true" /></li>
            )}
            {shown.length === 0 && (
              <li className={`flex flex-col items-center gap-2 py-8 text-sm ${muted}`}>
                <span>{t(`${BASE}.empty.filtered`)}</span>
                {filter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setFilter('all')}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${isDark ? 'border-slate-700' : 'border-slate-300'}`}
                  >
                    {t(`${BASE}.empty.showAll`, { count: formatNumber(summary.total) })}
                  </button>
                )}
              </li>
            )}
          </ul>
        </div>
      </div>

      {/* Room for a pinned bar, so it covers empty space instead of the last rows. A bar that is not
          pinned sits after the table and needs none. */}
      {barVisible && shown.length > PINNED_BAR_AFTER_ROWS && (
        <div className="h-14" aria-hidden="true" />
      )}

      {isAdmin && (
        <FrameActionBar
          pinned={shown.length > PINNED_BAR_AFTER_ROWS}
          selectedCount={selection.size}
          hiddenCount={selection.size - shown.filter(r => selection.has(r.path)).length}
          busy={reviewBusy}
          report={reviewReport}
          onKeep={() => (badInSelection > 0 ? setConfirmKeepBad(true) : void markSelection(true))}
          onReject={() => void markSelection(false)}
          onFollowGrade={() => void markSelection(null)}
          onDelete={() => { setReviewReport(null); setDeleting(true); }}
          onClear={() => { setReviewReport(null); setBulkUndo(null); setSelection(new Set()); }}
          onUndo={bulkUndo ? () => void undoRejectBad() : undefined}
        />
      )}

      {confirmKeepBad && (
        <ConfirmModal
          title={t(`${BASE}.keepBad.title`, { count: badInSelection })}
          message={t(`${BASE}.keepBad.message`, { count: badInSelection, total: selection.size })}
          confirmLabel={t(`${BASE}.keepBad.confirm`)}
          onCancel={() => setConfirmKeepBad(false)}
          onConfirm={() => { setConfirmKeepBad(false); void markSelection(true); }}
        />
      )}

      {confirmRejectBad && (
        <ConfirmModal
          title={t(`${BASE}.rejectBadConfirmTitle`, { count: badToDecide.length })}
          message={t(`${BASE}.rejectBadConfirmMessage`)}
          confirmLabel={t(`${BASE}.rejectBad`, { count: badToDecide.length })}
          onCancel={() => setConfirmRejectBad(false)}
          onConfirm={() => void rejectBad()}
        />
      )}

      {deleting && selection.size > 0 && (
        <FrameDeleteDialog
          paths={[...selection]}
          onCancel={() => {
            setDeleting(false);
            if (!beforeDelete.current) return;
            setSelection(beforeDelete.current.selection);
            setViewerIndex(beforeDelete.current.viewer);
            beforeDelete.current = null;
          }}
          onFinished={(removed, failures) => {
            setDeleting(false);
            beforeDelete.current = null;
            if (removed.length > 0) {
              setSelection(new Set(failures.map(f => f.path)));
              void invalidateReports();
              onFramesDeleted?.();
            }
            setReviewReport(failures.length > 0
              ? `${t(`${BASE}.action.deleteFailures`, { removed: removed.length, count: failures.length })} ${namesOf(failures.map(f => f.path))}`
              : t(`${BASE}.action.deleted`, { count: removed.length }));
          }}
        />
      )}

      <GalleryModal
        isOpen={viewerIndex !== null}
        items={galleryItems}
        defaultIndex={viewerIndex ?? 0}
        objectId={objectId}
        date={date}
        isAdmin={isAdmin}
        objectName={objectName}
        frameReview={{
          stateFor: currentState,
          decide: decideFrame,
          undo: undoDecision,
          deleteFrame: deleteFromViewer,
          verdictFor: path => {
            const row = rows.find(r => r.path === path);
            if (!row) return null;
            // The person's own call replaces it, so it is only said while there is none.
            const refused = row.telescopeRejected && currentState(path) === null ? t(`${COLUMN}.review.telescope`) : null;
            if (!row.verdict) {
              return {
                ungraded: !graded,
                measured: false,
                score: null,
                grade: null,
                flags: [],
                reason: data.failures[path] ? t(`${MODAL}.unreadable`, { reason: data.failures[path] }) : refused,
              };
            }
            return {
              measured: true,
              score: row.verdict.score,
              grade: row.verdict.grade,
              flags: row.verdict.flags,
              flagReasons: Object.fromEntries(row.verdict.reasons.map(r => [r.flag, reasonText(t, r)])),
              reason: refused,
            };
          },
          upcomingFor: path => {
            const at = shown.findIndex(r => r.path === path);
            return at < 0 ? [] : shown.slice(at + 1, at + 6).map(r => r.verdict?.grade ?? null);
          },
          allDecided: summary.toDecide === 0 && fullyChecked && data.measured > 0,
          toDecide: summary.toDecide,
          finish: {
            total: summary.total,
            kept: summary.kept,
            rejected: summary.rejected,
            keptBad: rows.filter(r => r.verdict?.grade === 'bad' && currentState(r.path) === 'keep').length,
            onExport: onExportForStacking,
            next: nextNight && {
              label: tLibrary('galleryModal.finished.next', { date: formatObservationDate(nextNight.date), count: nextNight.toDecide }),
              onNext: nextNight.onGo,
            },
          },
        }}
        onClose={() => {
          setViewerIndex(null);
          // A delete in the viewer must show up behind it.
          void invalidateReports();
          onFramesDeleted?.();
        }}
        onEditImage={() => {}}
        onHeaderFileClick={setHeaderFile}
        onSetAsGallery={() => {}}
        onDeleteProcessed={() => {}}
        settingGalleryId={null}
        deletingProcessedId={null}
        hideEditButton
      />
      {headerFile && (
        <FitsHeaderModal filePath={headerFile.path} fileName={headerFile.name} onClose={() => setHeaderFile(null)} />
      )}
      {peek && !menu && <FramePeek row={peek.row} rect={peek.rect} pointerX={peek.x} isDark={isDark} />}
      {menu && (
        <FrameMenu
          row={menu.row}
          x={menu.x}
          y={menu.y}
          isDark={isDark}
          onOpen={() => openFrame(menu.row.path)}
          onClose={() => setMenu(null)}
        />
      )}
      <span className={`sr-only ${text}`}>{objectName}</span>
    </div>
  );
}

/** The last path segment of each, for naming failed frames in a result line. */
function namesOf(paths: string[]): string {
  return paths.map(path => path.split('/').pop() ?? path).join(', ');
}

/** One choice out of a few, each with its count: a mosaic's panels. */
function ChoiceChips({ label, testId, value, options, onChange }: {
  label: string;
  testId: string;
  /** null is the "all" choice. */
  value: string | null;
  options: { value: string | null; label: string; count: number }[];
  onChange: (value: string | null) => void;
}) {
  const { isDark } = useTheme();
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5" data-testid={testId}>
      {options.map(o => {
        const active = value === o.value;
        return (
          <button
            key={o.value ?? 'all'}
            type="button"
            onClick={() => onChange(o.value)}
            aria-pressed={active}
            className={`rounded-lg border px-2.5 py-1 text-xs font-medium tabular-nums transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
              active
                ? isDark ? 'border-accent-500/50 bg-accent-500/15 text-accent-300' : 'border-accent-400 bg-accent-50 text-accent-700'
                : isDark ? 'border-slate-700 text-slate-400 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {o.label}
            <span className={`ml-1.5 ${active ? '' : isDark ? 'text-slate-500' : 'text-slate-400'}`}>{formatNumber(o.count)}</span>
          </button>
        );
      })}
    </div>
  );
}

interface NightGroup {
  /** The night's frames in the list as filtered. */
  paths: string[];
  /** Of the whole night. */
  toDecide: number;
  kept: number;
  rejected: number;
}

/** Where one night starts in a list of several: what was decided on it, and a box that ticks all its listed frames. */
function NightHeading({ date, group, selection, onSelect, isDark, border }: {
  date: string;
  group: NightGroup | undefined;
  selection: ReadonlySet<string>;
  onSelect: (paths: string[], on: boolean) => void;
  isDark: boolean;
  border: string;
}) {
  const { t } = useTranslation('observations');
  if (!group) return null;
  const all = group.paths.every(path => selection.has(path));
  const counts = [
    formatNumber(group.paths.length),
    group.kept > 0 && `${t(`${BASE}.filter.kept`)} ${formatNumber(group.kept)}`,
    group.rejected > 0 && `${t(`${BASE}.filter.rejected`)} ${formatNumber(group.rejected)}`,
  ].filter(Boolean).join(' · ');
  return (
    <li
      data-testid={`frame-night-${date}`}
      className={`flex items-center gap-2 border-b px-3 py-2 text-xs tabular-nums ${border} ${isDark ? 'bg-slate-800/60' : 'bg-slate-100'}`}
    >
      <Checkbox
        ariaLabel={t(`${BASE}.nights.select`, { date: formatObservationDate(date) })}
        checked={all}
        onChange={() => onSelect(group.paths, !all)}
        className="!m-0 !min-h-0 w-5 shrink-0"
      />
      <span className={`text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{formatObservationDate(date)}</span>
      <span className={isDark ? 'text-slate-400' : 'text-slate-500'}>{counts}</span>
      {group.toDecide > 0 && (
        <span className={`ml-auto font-medium ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>{t(`${BASE}.queue.pillSome`, { count: group.toDecide })}</span>
      )}
    </li>
  );
}

/** `LP_20261116-221146` as `LP 221146`. A name without a date and time stays as it is. */
function withoutDate(name: string): string {
  return name.replace(/[-_ ]?20\d{6}[-_T]?(?=\d{6})/, ' ').trim();
}

// ─── Rows ──────────────────────────────────────────────────────────────────

/** The length of the extension every name ends in, or 0 when they differ. */
function sharedExtensionLength(names: string[]): number {
  if (names.length === 0) return 0;
  const ext = (name: string) => /\.[A-Za-z0-9]{1,5}$/.exec(name)?.[0] ?? null;
  const first = ext(names[0]);
  return first && names.every(name => ext(name) === first) ? first.length : 0;
}

/** The sort keys with the angle right after the capture time, when the night has one. */
function withAngleKey(keys: SortKey[], withAngle: boolean): SortKey[] {
  if (!withAngle) return keys;
  const at = keys.indexOf('time') + 1;
  return [...keys.slice(0, at), 'angle', ...keys.slice(at)];
}

/** The list's columns: select, preview, time, angle, then the measurements (or, ungraded, the flags) and the name.
 *  The minimums add up to 55.5rem graded with previews on, which is what the table has beside the object page's
 *  sidebar; the angle column takes its 3.25rem from the flags, which wrap, and the file name has the room that a
 *  whole clock-time name needs. Rows that carry their date (`dated`) take 3.25rem more, in a list with the page's width. */
function gridColumns(graded: boolean, previews: boolean, withAngle: boolean, dated: boolean): string {
  const lead = ['1.25rem', ...(previews ? ['2.75rem'] : []), dated ? '8.5rem' : '5.25rem', ...(withAngle ? ['3.25rem'] : [])];
  const rest = graded
    ? ['minmax(4.5rem,1.8fr)', 'minmax(3rem,1fr)', 'minmax(3.75rem,1fr)', 'minmax(3.25rem,1fr)', 'minmax(3.25rem,1fr)', 'minmax(3.25rem,1fr)',
      'minmax(3.25rem,1fr)', 'minmax(3rem,1fr)', withAngle ? 'minmax(3.75rem,3fr)' : 'minmax(7rem,3fr)', 'minmax(4.5rem,2.2fr)']
    : ['5.5rem', 'minmax(0,1fr)'];
  return [...lead, ...rest].join(' ');
}

/** A camera angle on a rotator, to the tenth of a degree the ASIAIR writes. */
function formatAngle(deg: number): string {
  return `${formatNumber(deg, { maximumFractionDigits: 1 })}°`;
}

interface LineProps {
  /** The night, on a row that has to say it: several nights listed in an order that mixes them. */
  night?: string;
  graded: boolean;
  row: FrameAnalysisRow;
  failure: string | undefined;
  retrying: boolean;
  onRetry: (path: string) => void;
  trim: number;
  /** How much of the end of every name they all share, left off. */
  trimEnd: number;
  /** Leave the capture date out of the name: the heading or the time beside it has it. */
  undated: boolean;
  previews: boolean;
  flashed: boolean;
  selected: boolean;
  gridClass: string;
  /** The list's column widths. */
  columns: string;
  /** The night has an angle column. */
  withAngle: boolean;
  pendingMeasure: boolean;
  isDark: boolean;
  border: string;
  /** `shift`: Shift was held, to tick the range from the last frame clicked. */
  onToggle: (path: string, shift?: boolean) => void;
  onOpen: (path: string) => void;
  /** The pointer rested on the row (with its box and where it was), or left it (null). */
  onPeek: (row: FrameAnalysisRow, rect: DOMRect | null, pointerX?: number) => void;
  onMenu: (row: FrameAnalysisRow, x: number, y: number) => void;
}

const FrameLine = memo(function FrameLine({ night, graded, row, failure, retrying, onRetry, trim, trimEnd, undated, previews, flashed, selected, gridClass, columns, withAngle, pendingMeasure, isDark, border, onToggle, onOpen, onPeek, onMenu }: LineProps) {
  const { t } = useTranslation('observations');
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerX = useRef(0);
  useEffect(() => () => { if (hoverTimer.current) clearTimeout(hoverTimer.current); }, []);
  const m = row.metrics;
  const v = row.verdict;
  const muted = isDark ? 'text-slate-500' : 'text-slate-400';
  const strong = isDark ? 'text-slate-100' : 'text-slate-900';
  const body = isDark ? 'text-slate-300' : 'text-slate-600';
  // The measurements are read for the one that stands out, so the ones that do not sit back.
  const quietNum = isDark ? 'text-slate-400' : 'text-slate-500';
  const bad = v?.grade === 'bad';
  // A mark down the row's left edge, not a filled row: a cloudy night was a wall of red. The flag chip says why.
  const tinted = bad ? 'shadow-[inset_3px_0_0_var(--color-red-500)]' : (v && v.flags.length > 0) ? 'shadow-[inset_3px_0_0_var(--color-accent-500)]' : '';
  const tint = bad ? (isDark ? 'text-red-300' : 'text-red-700') : (isDark ? 'text-accent-300' : 'text-accent-700');
  const tintBg = bad ? (isDark ? 'bg-red-500/15' : 'bg-red-100') : (isDark ? 'bg-accent-500/15' : 'bg-accent-100');
  const when = captureTime(row.timestamp);
  const trailing = v?.flags.includes('trails') === true;
  const clock = when ? formatTimeAuto(when, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '–';
  const time = night ? `${formatDate(dateFromKey(night), { month: 'short', day: 'numeric' })}, ${clock}` : clock;
  const ownName = row.name.slice(Math.min(trim, row.name.length), Math.max(Math.min(trim, row.name.length), row.name.length - trimEnd));
  const shortName = undated ? withoutDate(ownName) : ownName;
  // One row in the DOM, chosen rather than duplicated: a hidden copy would still be in the
  // accessibility tree and would still match a test's `.first()` selector.
  const phone = useMediaQuery('(max-width: 639px)');
  const flags = v?.flags ?? [];
  const shownState = row.review ?? (row.telescopeRejected ? 'telescope' as const : null);

  return (
    <li
      data-frame-path={row.path}
      className={`border-b last:border-b-0 transition-shadow ${border} ${flashed ? 'ring-2 ring-inset ring-accent-400' : ''}`}
    >
      {!phone && (
      <div
        style={{ gridTemplateColumns: columns }}
        className={`${gridClass} py-1.5 text-xs transition ${tinted} ${selected ? 'bg-accent-500/15' : ''} ${isDark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-50'}`}
        onMouseMove={e => { pointerX.current = e.clientX; }}
        onMouseEnter={e => {
          // Resting on a row for a moment shows the frame, so looking costs nothing. Not for touch, which has no rest.
          const el = e.currentTarget;
          pointerX.current = e.clientX;
          if (hoverTimer.current) clearTimeout(hoverTimer.current);
          hoverTimer.current = setTimeout(() => onPeek(row, el.getBoundingClientRect(), pointerX.current), 450);
        }}
        onMouseLeave={() => {
          if (hoverTimer.current) clearTimeout(hoverTimer.current);
          onPeek(row, null);
        }}
        onContextMenu={e => {
          e.preventDefault();
          if (hoverTimer.current) clearTimeout(hoverTimer.current);
          onMenu(row, e.clientX, e.clientY);
        }}
      >
        <Checkbox
          ariaLabel={t(`${MODAL}.selectFrame`, { name: row.name })}
          checked={selected}
          onChange={() => onToggle(row.path, false)}
          onChangeEvent={e => onToggle(row.path, (e.nativeEvent as MouseEvent).shiftKey === true)}
          inputProps={{ onMouseDown: e => { if (e.shiftKey) e.preventDefault(); } }}
          className="!m-0 !min-h-0 shrink-0"
        />
        {previews && (
          <button
            type="button"
            onClick={() => onOpen(row.path)}
            tabIndex={-1}
            aria-hidden
            className={`h-11 w-11 overflow-hidden rounded-lg ${isDark ? 'bg-black' : 'bg-slate-100'}`}
          >
            {row.thumbUrl && <img src={row.thumbUrl} alt="" loading="lazy" className="h-full w-full object-contain" />}
          </button>
        )}
        <button
          type="button"
          onClick={() => onOpen(row.path)}
          // The cell shows a clock time; the name is what tells a screen reader (and a test) which
          // frame this opens.
          aria-label={`${t(`${COLUMN}.openFrame`)} ${row.name}`}
          className={`col-span-1 text-left tabular-nums focus:outline-none focus-visible:underline ${strong}`}
        >
          {time}
        </button>
        {withAngle && <span className={`text-right tabular-nums ${body}`}>{row.cameraAngleDeg != null ? formatAngle(row.cameraAngleDeg) : '–'}</span>}

        {graded && <>
        <span className="flex items-center gap-2">
          {v ? (
            <>
              <span className={`w-6 text-right tabular-nums ${strong}`}>{v.score}</span>
              <span className={`h-1.5 max-w-40 flex-1 overflow-hidden rounded-full ${isDark ? 'bg-slate-700' : 'bg-slate-200'}`}>
                <span className={`block h-full rounded-full ${gradeBar[v.grade]}`} style={{ width: `${Math.max(0, Math.min(100, v.score))}%` }} />
              </span>
            </>
          ) : failure ? (
            <span className="flex items-center gap-1.5" title={t(`${MODAL}.unreadable`, { reason: failure })}>
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-500" aria-hidden="true" />
              {/* The reason is in the tooltip; the row offers the one thing worth doing about it. */}
              <button
                type="button"
                disabled={retrying}
                onClick={() => onRetry(row.path)}
                // The reason has to reach a keyboard and a screen reader, not only the tooltip.
                aria-label={`${t(`${BASE}.unreadableRetry`)}: ${t(`${MODAL}.unreadable`, { reason: failure })}`}
                className={`inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[0.6875rem] font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                  isDark ? 'text-red-300 hover:bg-red-500/15' : 'text-red-700 hover:bg-red-100'
                }`}
              >
                {retrying ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                {t(`${BASE}.unreadableRetry`)}
              </button>
            </span>
          ) : pendingMeasure ? (
            <Loader2 className={`h-3 w-3 animate-spin ${muted}`} />
          ) : (
            <span className={muted}>{t(`${COLUMN}.notMeasured`)}</span>
          )}
        </span>

        <span className={`text-right tabular-nums ${quietNum}`}>{m ? n0(m.starCount) : '–'}</span>
        <span className={`text-right tabular-nums ${quietNum}`}>{m?.fwhm != null ? formatNumber(m.fwhm, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '–'}</span>
        <span className={`text-right tabular-nums ${trailing ? `font-semibold ${tint}` : quietNum}`}>
          {m?.elongation != null ? formatNumber(m.elongation, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '–'}
        </span>
        <span className={`text-right tabular-nums ${quietNum}`}>{m ? formatNumber(m.noise, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '–'}</span>
        <span className={`text-right tabular-nums ${quietNum}`}>{m?.peakSNR != null ? `${n0(m.peakSNR)}×` : '–'}</span>
        <Tip
          text={m ? (m.target ? targetLevelText(t, m.target.snr) : t(`${COLUMN}.targetEmpty`)) : null}
          className={`flex justify-end tabular-nums ${quietNum}`}
        >
          {m?.target ? formatNumber(m.target.snr, { maximumFractionDigits: m.target.snr < 10 ? 1 : 0 }) : '–'}
        </Tip>
        {/* The column is the raw level, which sorts; the sky's own rate, when a matching dark gave one, is a hover away. */}
        <Tip
          text={m?.sky ? `${m.sky.electronsPerSecond !== null
            ? t(`${MODAL}.sky.value`, { value: formatNumber(m.sky.electronsPerSecond, { maximumFractionDigits: 2 }) })
            : t(`${MODAL}.sky.adu`, { value: formatNumber(m.sky.aduPerSecond, { maximumFractionDigits: 1 }) })}. ${t(`${MODAL}.sky.title`, { bundle: m.sky.darkBundle })}` : null}
          className={`flex justify-end tabular-nums ${quietNum}`}
        >
          {m ? n0(m.background) : '–'}
        </Tip>
        </>}
        <span className="flex min-w-0 flex-wrap items-center gap-1 pl-2" title={v?.reasons.length ? flags.map(f => t(`${MODAL}.flags.${f}`)).join(', ') : undefined}>
          {flags.slice(0, 2).map(f => <FlagChip key={f} flag={f} tint={tint} bg={tintBg} label={t(`${MODAL}.flags.${f}`)} />)}
          {flags.length > 2 && <span className={`text-[0.6875rem] font-medium ${tint}`}>{t(`${COLUMN}.moreFlags`, { count: flags.length - 2 })}</span>}
          {/* The peek shows the reason on hover only. This is the same sentence for a screen reader,
              and for anyone who never rests a pointer on the row. */}
          {v?.reasons[0] && <span className="sr-only">{reasonText(t, v.reasons[0])}</span>}
          {shownState && (
            <span className={`whitespace-nowrap rounded-full px-1.5 py-0.5 text-[0.6875rem] font-medium ${
              shownState === 'keep'
                ? isDark ? 'bg-emerald-500/15 text-emerald-300' : 'bg-emerald-50 text-emerald-700'
                : isDark ? 'bg-red-500/15 text-red-300' : 'bg-red-50 text-red-700'
            }`}>
              {t(`${COLUMN}.review.${shownState}`)}
            </span>
          )}
        </span>

        <span className={`truncate ${graded ? 'text-right' : 'pl-2'} ${muted}`} title={row.name}>{shortName}</span>
      </div>
      )}

      {phone && (
        // Phone: the same row as a card. Twelve columns need 55.5rem, and a table scrolled sideways on a
        // phone loses the row you were deciding (the file name and the score are the two things that
        // tell you which one that was). The numbers stay in the viewer, one tap away.
        <div className={`flex flex-col gap-1 px-3 py-2 text-xs ${tinted} ${selected ? 'bg-accent-500/15' : ''}`}>
        <div className="flex items-center gap-2">
          <Checkbox
            ariaLabel={t(`${MODAL}.selectFrame`, { name: row.name })}
            checked={selected}
            onChange={() => onToggle(row.path, false)}
            onChangeEvent={e => onToggle(row.path, (e.nativeEvent as MouseEvent).shiftKey === true)}
            className="!m-0 !min-h-0 shrink-0"
          />
          <button
            type="button"
            onClick={() => onOpen(row.path)}
            // Named the same as the table's opener, so the card is the same control in a different shape.
            aria-label={`${t(`${COLUMN}.openFrame`)} ${row.name}`}
            className="flex min-w-0 flex-1 items-center gap-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
          >
            <span className={`tabular-nums ${muted}`}>{time}</span>
            {row.cameraAngleDeg != null && <span className={`tabular-nums ${muted}`}>{formatAngle(row.cameraAngleDeg)}</span>}
            <span className={`truncate font-medium ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{shortName}</span>
            {!graded ? null : v ? (
              <span className={`ml-auto flex flex-shrink-0 items-center gap-1.5 font-semibold tabular-nums ${gradeColor(v.grade, isDark)}`}>
                {v.score}
                <span className={`h-1.5 w-8 overflow-hidden rounded-full ${isDark ? 'bg-slate-700' : 'bg-slate-200'}`}>
                  <span className={`block h-full rounded-full ${gradeBar[v.grade]}`} style={{ width: `${Math.max(0, Math.min(100, v.score))}%` }} />
                </span>
              </span>
            ) : failure ? (
              <span className={`ml-auto flex-shrink-0 text-red-500`}>{t(`${COLUMN}.notMeasured`)}</span>
            ) : pendingMeasure ? (
              <Loader2 className={`ml-auto h-3.5 w-3.5 flex-shrink-0 animate-spin ${muted}`} />
            ) : (
              <span className={`ml-auto flex-shrink-0 ${muted}`}>{t(`${COLUMN}.notMeasured`)}</span>
            )}
            {graded && <span className={`flex-shrink-0 font-semibold ${tint}`}>{t(`${MODAL}.grades.${v?.grade ?? 'fair'}`) }</span>}
          </button>
          <button
            type="button"
            aria-label={t(`${COLUMN}.menu`)}
            onClick={e => {
              const rect = e.currentTarget.getBoundingClientRect();
              onMenu(row, rect.right, rect.bottom);
            }}
            className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
              isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'
            }`}
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {(flags.length > 0 || shownState || v?.reasons[0] || failure) && (
          <div className="pl-6">
            <div className="flex flex-wrap items-center gap-1.5">
              {flags.map(f => <FlagChip key={f} flag={f} tint={tint} bg={tintBg} label={t(`${MODAL}.flags.${f}`)} />)}
              {shownState && (
                <span className={`whitespace-nowrap rounded-full px-1.5 py-0.5 text-[0.6875rem] font-medium ${
                  shownState === 'keep'
                    ? isDark ? 'bg-emerald-500/15 text-emerald-300' : 'bg-emerald-50 text-emerald-700'
                    : isDark ? 'bg-red-500/15 text-red-300' : 'bg-red-50 text-red-700'
                }`}>
                  {t(`${COLUMN}.review.${shownState}`)}
                </span>
              )}
            </div>
            {failure ? (
              <p className={`mt-0.5 text-[0.6875rem] leading-snug ${isDark ? 'text-red-300' : 'text-red-700'}`}>
                {t(`${MODAL}.unreadable`, { reason: failure })}
              </p>
            ) : v?.reasons[0] ? (
              <p className={`mt-0.5 line-clamp-2 text-[0.6875rem] leading-snug ${muted}`}>{reasonText(t, v.reasons[0])}</p>
            ) : null}
          </div>
        )}
      </div>
      )}
    </li>
  );
});

function FlagChip({ flag, tint, bg, label }: { flag: FrameFlag; tint: string; bg: string; label: string }) {
  const Icon = FLAG_ICONS[flag];
  return (
    <span className={`flex items-center gap-1 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[0.6875rem] font-medium ${tint} ${bg}`}>
      <Icon className="h-3 w-3" />
      {label}
    </span>
  );
}

// ─── Timeline ──────────────────────────────────────────────────────────────

function Timeline({ rows, isDark, seen, onJump }: {
  rows: FrameAnalysisRow[];
  isDark: boolean;
  /** The capture times of the rows in view, drawn as a window on the bar. */
  seen: { from: number; to: number } | null;
  /** Show the frame at the clicked time. */
  onJump: (path: string) => void;
}) {
  const { t } = useTranslation('observations');
  const [hover, setHover] = useState<number | null>(null);
  const stamped = rows.flatMap(r => { const d = captureTime(r.timestamp); return d ? [{ row: r, at: d.getTime() }] : []; });
  if (stamped.length < 2) return null;
  const first = Math.min(...stamped.map(s => s.at));
  const last = Math.max(...stamped.map(s => s.at));
  if (last <= first) return null;
  const color: Record<FrameGrade, string> = { good: 'bg-emerald-500', fair: 'bg-amber-500', bad: 'bg-red-500' };
  const span = last - first;
  const fractionOf = (e: { clientX: number; currentTarget: HTMLElement }) => {
    const box = e.currentTarget.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
  };
  /** The frame nearest the time under the pointer. */
  const nearest = (fraction: number) => {
    const target = first + fraction * span;
    return stamped.reduce((best, s) => (Math.abs(s.at - target) < Math.abs(best.at - target) ? s : best), stamped[0]);
  };
  const window = seen && seen.to >= first && seen.from <= last && (seen.to - seen.from) / span < 0.98 ? seen : null;
  return (
    <div>
      <div
        data-testid="frame-timeline"
        className={`relative h-[14px] cursor-pointer overflow-hidden rounded-lg ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}
        role="img"
        aria-label={t(`${COLUMN}.timelineLabel`)}
        title={t(`${COLUMN}.timelineHint`)}
        onPointerMove={e => setHover(fractionOf(e))}
        onPointerLeave={() => setHover(null)}
        onClick={e => onJump(nearest(fractionOf(e)).row.path)}
      >
        {stamped.map(({ row, at }) => (
          <span
            key={row.path}
            className={`absolute top-[1px] bottom-[1px] w-[2px] ${row.verdict ? color[row.verdict.grade] : isDark ? 'bg-slate-500' : 'bg-slate-400'}`}
            style={{ left: `calc(${((at - first) / span) * 100}% - 1px)` }}
          />
        ))}
        {/* Where the rows on screen sit in the night. */}
        {window && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 border-x-2 border-white/80 bg-white/15"
            style={{ left: `${((window.from - first) / span) * 100}%`, width: `max(6px, ${((window.to - window.from) / span) * 100}%)` }}
          />
        )}
        {hover !== null && (
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-white/70" style={{ left: `${hover * 100}%` }} />
        )}
      </div>
      {/* Round times along the axis, with a small tick under the bar for each. The first and last frames' times stay at the ends. */}
      <div className={`relative mt-0.5 h-[16px] text-[0.6875rem] tabular-nums ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
        <span className="absolute left-0 top-0">{formatTimeAuto(new Date(first), { hour: '2-digit', minute: '2-digit' })}</span>
        {timelineTicks(first, last).map((tick, i) => (
          // On a phone only every other label fits.
          <span key={tick.at} aria-hidden="true" className={`absolute top-0 -translate-x-1/2 ${i % 2 === 1 ? 'hidden sm:block' : ''}`} style={{ left: `${tick.fraction * 100}%` }}>
            <span className="block">{formatTimeAuto(new Date(tick.at), { hour: '2-digit', minute: '2-digit' })}</span>
          </span>
        ))}
        <span className="absolute right-0 top-0">{formatTimeAuto(new Date(last), { hour: '2-digit', minute: '2-digit' })}</span>
        {/* The time under the pointer, so a click is never a guess. */}
        {hover !== null && (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute -top-0.5 z-10 -translate-x-1/2 whitespace-nowrap rounded-lg px-1.5 text-[0.6875rem] font-medium ${isDark ? 'bg-slate-700 text-slate-100' : 'bg-slate-700 text-white'}`}
            style={{ left: `${Math.min(96, Math.max(4, hover * 100))}%` }}
          >
            {formatTimeAuto(new Date(first + hover * span), { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
          </span>
        )}
      </div>
    </div>
  );
}

// ─── Peek and menu ─────────────────────────────────────────────────────────

const PEEK_WIDTH = 296;

/** What a resting pointer shows over a row: the frame larger, its grade, and every reason in words. */
function FramePeek({ row, rect, pointerX, isDark }: { row: FrameAnalysisRow; rect: DOMRect; pointerX: number; isDark: boolean }) {
  const { t } = useTranslation('observations');
  const v = row.verdict;
  const src = row.file.previewUrl ?? row.thumbUrl;
  // Just right of the pointer, so the time, score and flags to its left stay readable; on its left only when
  // there is no room. Never past the bottom of the window.
  const room = window.innerWidth - pointerX - 24;
  const left = room >= PEEK_WIDTH ? pointerX + 24 : Math.max(8, pointerX - PEEK_WIDTH - 24);
  const top = Math.min(Math.max(8, rect.top - 8), Math.max(8, window.innerHeight - 380));
  return createPortal(
    <div
      role="tooltip"
      className={`pointer-events-none fixed z-[70] rounded-xl border p-3 shadow-xl ${
        isDark ? 'border-slate-700 bg-slate-900 text-slate-200' : 'border-slate-200 bg-white text-slate-700'
      }`}
      style={{ left, top, width: PEEK_WIDTH }}
    >
      {src && <img src={src} alt="" className="mb-2 max-h-64 w-full rounded-lg bg-black object-contain" />}
      <p className="truncate text-xs font-medium" title={row.name}>{row.name}</p>
      {v && (
        <>
          <p className="mt-1 text-xs font-semibold">{t(`${VERDICT_BASE}.grades.${v.grade}`)} · {v.score}</p>
          <ul className={`mt-1 space-y-1 text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            {v.reasons.map(r => <li key={r.flag}>{reasonText(t, r)}</li>)}
          </ul>
        </>
      )}
    </div>,
    document.body,
  );
}

/** The right-click menu of a row. Closes on Escape, on a click anywhere else, and on scroll. */
function FrameMenu({ row, x, y, isDark, onOpen, onClose }: {
  row: FrameAnalysisRow; x: number; y: number; isDark: boolean; onOpen: () => void; onClose: () => void;
}) {
  const { t } = useTranslation('observations');
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const onMenuKeyDown = usePopupKeys({ open: true, containerRef: ref, onClose, focusOnOpen: false });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onClose, true);
    ref.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onClose, true);
    };
  }, [onClose]);

  const item = `flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition focus:outline-none ${
    isDark ? 'text-slate-200 hover:bg-slate-800 focus:bg-slate-800' : 'text-slate-700 hover:bg-slate-100 focus:bg-slate-100'
  }`;
  const copy = () => {
    const url = new URL(row.downloadUrl, window.location.origin).toString();
    void navigator.clipboard.writeText(url).then(() => { setCopied(true); setTimeout(onClose, 700); }, onClose);
  };

  return createPortal(
    <div
      ref={ref}
      onKeyDown={onMenuKeyDown}
      role="menu"
      className={`fixed z-[70] min-w-[11rem] overflow-hidden rounded-lg border py-1 shadow-xl ${
        isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'
      }`}
      style={{ left: Math.min(x, window.innerWidth - 190), top: Math.min(y, window.innerHeight - 130) }}
    >
      <button role="menuitem" type="button" className={item} onClick={() => { onOpen(); onClose(); }}>
        <Maximize2 className="h-3.5 w-3.5" />
        {t(`${COLUMN}.menu.open`)}
      </button>
      <a role="menuitem" className={item} href={row.downloadUrl} download={row.name} onClick={onClose}>
        <Download className="h-3.5 w-3.5" />
        {t(`${COLUMN}.menu.download`)}
      </a>
      <button role="menuitem" type="button" className={item} onClick={copy}>
        <Link2 className="h-3.5 w-3.5" />
        {copied ? t(`${COLUMN}.menu.copied`) : t(`${COLUMN}.menu.copyLink`)}
      </button>
    </div>,
    document.body,
  );
}
