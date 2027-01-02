/**
 * The Wishlist tab on Explore (/explore?tab=wishlist): managing what you have
 * already saved, beside the Discover tab where you find it. It used to be its
 * own page at /wishlist, which now redirects here. Finding more targets needs
 * no button: the catalog search sits in the banner above both tabs.
 *
 * Self-contained rather than fed by ExplorePage: scheduling needs tonight's
 * targets, dark window and busy sessions, and `getPlannerTargets()` already
 * returns the resolved site's nightStart/nightEnd/observerLat/Lon in one
 * response, which is all `bestSlotFor` needs. There is no timeline here to
 * justify PlannerPage's extra twilight-buffer padding, so it schedules
 * straight into the dark window.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Tip } from '../ui/Tip';
import { useQuery, useQueryClient, skipToken } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, Check, Download, Ellipsis, Upload } from 'lucide-react';
import { toolbarIdle } from '../filters/selection';
import { setUiSetting } from '../../lib/uiSettings';
import type { ListLayout as WishlistLayout } from '../filters/ViewMenu';
import { localDateKey } from '../../lib/nightWindow';
import { formatNumber } from '../../lib/formatLocale';
import { useClickOutside } from '../../hooks/useClickOutside';
import { useTheme } from '../../hooks/useTheme';
import { useWishlist } from '../../hooks/useWishlist';
import { getPlannerTargets, searchDsoCatalog, type PlannerTarget } from '../../lib/api/planner';
import { listPlannedSessions, createPlannedSession } from '../../lib/api/plannedSessions';
import { getSettings } from '../../lib/api/settings';
import { formatHm } from '../../lib/timeFormat';
import { blockMinutesFor, findDefaultBlock, remainingGoalSec } from '../planner/planSlot';
import { useIntegrationProgress } from '../../hooks/useIntegrationProgress';
import { PlanNightModal } from './PlanNightModal';
import { usePlanObject, type PlanResult } from './usePlanObject';
import { WishlistList } from '../planner/WishlistList';
import { WISHLIST_PRIORITIES, type WishlistItem, type WishlistPriority } from '../../lib/api/wishlist';
import { isOneOf, isRecord } from '../../lib/typeGuards';
import { usePopupKeys } from '../../hooks/usePopupKeys';
import { QueryFailure } from '../ui/QueryFailure';
import { failedQueries, heldFailure } from '../../lib/failedQuery';

/** Portable shape for export/import: the server-assigned id and addedAt are
 *  left out on export (a re-import mints its own) and ignored on import if
 *  present, so a file exported from one install still imports cleanly into
 *  another. */
interface WishlistExportEntry {
  objectId: string;
  name: string;
  type?: string;
  constellation?: string | null;
  magnitude?: number | null;
  majorAxisArcmin?: number | null;
  priority?: WishlistPriority;
  notes?: string;
}

function isValidPriority(v: unknown): v is WishlistPriority {
  return typeof v === 'string' && isOneOf(WISHLIST_PRIORITIES, v);
}

function isExportEntry(v: unknown): v is WishlistExportEntry {
  return isRecord(v) && typeof v.objectId === 'string' && typeof v.name === 'string';
}

function downloadWishlist(items: WishlistItem[]) {
  const payload: WishlistExportEntry[] = items.map(i => ({
    objectId: i.objectId,
    name: i.name,
    type: i.type,
    constellation: i.constellation,
    magnitude: i.magnitude,
    majorAxisArcmin: i.majorAxisArcmin,
    priority: i.priority,
    notes: i.notes,
  }));
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `nebulis-wishlist-${localDateKey(new Date())}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const LAYOUT_KEY = 'nebulis-wishlist-layout';

function readLayout(): WishlistLayout {
  try { return localStorage.getItem(LAYOUT_KEY) === 'list' ? 'list' : 'grid'; } catch { return 'grid'; }
}

export function ExploreWishlist() {
  const { t } = useTranslation(['planner', 'catalogs']);
  const { isDark, isNight, isSpace } = useTheme();
  const queryClient = useQueryClient();
  const wishlist = useWishlist();
  const [addingAll, setAddingAll] = useState(false);
  const [layout, setLayout] = useState<WishlistLayout>(readLayout);
  const changeLayout = useCallback((next: WishlistLayout) => {
    setLayout(next);
    setUiSetting(LAYOUT_KEY, next);
  }, []);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [scheduleWarning, setScheduleWarning] = useState<string | null>(null);
  const [scheduleNotice, setScheduleNotice] = useState<string | null>(null);
  const [planNightFor, setPlanNightFor] = useState<WishlistItem | null>(null);
  const navigate = useNavigate();
  const planObject = usePlanObject(null);
  const progressFor = useIntegrationProgress();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuPanelRef = useRef<HTMLDivElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  useClickOutside(menuRef, () => setMenuOpen(false), { enabled: menuOpen, closeOnEscape: true });
  const onMenuKeyDown = usePopupKeys({ open: menuOpen, containerRef: menuPanelRef, triggerRef: menuTriggerRef, onClose: () => setMenuOpen(false) });

  const plannerQuery = useQuery({
    queryKey: ['planner-targets', 'wishlist-page'],
    queryFn: () => getPlannerTargets(),
    staleTime: 60_000,
  });
  const settingsQuery = useQuery({ queryKey: ['settings'], queryFn: getSettings, staleTime: 5 * 60_000 });

  const planner = plannerQuery.data;
  const nightStart = planner?.nightStart ?? null;
  const nightEnd = planner?.nightEnd ?? null;
  const observerLat = planner?.observerLat ?? null;
  const observerLon = planner?.observerLon ?? null;
  const observerTimezone = planner?.observerTimezone ?? undefined;
  const minAlt = settingsQuery.data?.minAlt ?? 20;

  const sessionsQuery = useQuery({
    queryKey: ['planned-sessions', nightStart, nightEnd],
    queryFn: nightStart != null && nightEnd != null
      ? () => listPlannedSessions({ from: nightStart, to: nightEnd })
      : skipToken,
  });
  const sessions = useMemo(() => sessionsQuery.data ?? [], [sessionsQuery.data]);
  // How long a quick Plan tonight books for an object: what its goal still needs, else the default.
  const nightMinutes = nightStart && nightEnd ? (new Date(nightEnd).getTime() - new Date(nightStart).getTime()) / 60_000 : 600;
  const planMinutesFor = useCallback(
    (objectId: string) => blockMinutesFor(remainingGoalSec(progressFor(objectId)), nightMinutes),
    [progressFor, nightMinutes],
  );
  const scheduledIds = useMemo(() => new Set(sessions.map(s => s.objectId)), [sessions]);
  // When each scheduled object is on the night ("22:30–00:00", plus "+1" for a second block), so a card says where
  // its block landed instead of only that one exists.
  const scheduledTimes = useMemo(() => {
    const byId = new Map<string, { start: number; end: number }[]>();
    for (const s of sessions) {
      const list = byId.get(s.objectId) ?? [];
      list.push({ start: new Date(s.startTime).getTime(), end: new Date(s.endTime).getTime() });
      byId.set(s.objectId, list);
    }
    const labels = new Map<string, string>();
    for (const [id, list] of byId) {
      list.sort((a, b) => a.start - b.start);
      const range = `${formatHm(new Date(list[0].start), observerTimezone)}–${formatHm(new Date(list[0].end), observerTimezone)}`;
      labels.set(id, list.length > 1 ? `${range} +${list.length - 1}` : range);
    }
    return labels;
  }, [sessions, observerTimezone]);

  const targetsById = useMemo(() => {
    const map = new Map<string, PlannerTarget>();
    for (const target of planner?.targets ?? []) map.set(target.id, target);
    return map;
  }, [planner]);

  const stats = useMemo(() => ({
    total: wishlist.items.length,
    visibleTonight: wishlist.items.filter(i => targetsById.has(i.objectId)).length,
    highPriority: wishlist.items.filter(i => i.priority === 'high').length,
  }), [wishlist.items, targetsById]);

  /** Places one or more targets at their highest free point in tonight's dark
   *  window, sequentially, so a bulk call sees the slots it just placed
   *  rather than racing a stale busy list — same shape as PlannerPage's
   *  handleAddAllWishlistToPlan, just reading its window from this tab's
   *  own query instead of PlannerPage's buffered timeline state.
   *
   *  A target with nowhere left to fit (most commonly: it's late enough that
   *  less than a 90-minute default block remains before the window closes)
   *  is reported in `scheduleWarning` with what got skipped and why, cleared
   *  automatically after a few seconds like the import-status line. */
  const scheduleTargets = useCallback(async (targets: PlannerTarget[]) => {
    setScheduleWarning(null);
    setScheduleNotice(null);
    if (targets.length === 0) return;
    if (!nightStart || !nightEnd || observerLat == null || observerLon == null) {
      setScheduleWarning(t('wishlistPanel.scheduleFailedNoWindow'));
      return;
    }

    const skipped: string[] = [];
    const placed: { name: string; start: Date; end: Date }[] = [];
    const busy = sessions.map(s => ({ start: new Date(s.startTime).getTime(), end: new Date(s.endTime).getTime() }));
    for (const target of targets) {
      const label = target.commonNames[0] ?? target.name;
      const block = findDefaultBlock({
        ra: target.ra,
        dec: target.dec,
        lat: observerLat,
        lon: observerLon,
        nightStart,
        nightEnd,
        busy,
        moonIllumination: planner?.moonIllumination,
        durationMinutes: planMinutesFor(target.id),
      });
      if (!block) { skipped.push(label); continue; }
      await createPlannedSession({
        objectId: target.id,
        objectName: target.name,
        ra: target.ra,
        dec: target.dec,
        startTime: block.start.toISOString(),
        endTime: block.end.toISOString(),
      });
      busy.push({ start: block.start.getTime(), end: block.end.getTime() });
      placed.push({ name: label, ...block });
    }
    await queryClient.invalidateQueries({ queryKey: ['planned-sessions'] });

    if (skipped.length === targets.length && targets.length === 1) {
      setScheduleWarning(t('wishlistPanel.scheduleFailedNoRoom', { name: skipped[0] }));
    } else if (skipped.length > 0) {
      setScheduleWarning(t('wishlistPanel.scheduleFailedSomeNoRoom', { scheduled: targets.length - skipped.length, total: targets.length }));
    }
    // Say where it went: the time of a single block, or how many for a bulk add.
    if (placed.length === 1) {
      setScheduleNotice(t('wishlistPanel.scheduledToast', {
        name: placed[0].name,
        start: formatHm(placed[0].start, observerTimezone),
        end: formatHm(placed[0].end, observerTimezone),
      }));
    } else if (placed.length > 1) {
      setScheduleNotice(t('wishlistPanel.scheduledToastMany', { count: placed.length }));
    }
  }, [nightStart, nightEnd, observerLat, observerLon, observerTimezone, sessions, planner?.moonIllumination, planMinutesFor, queryClient, t]);

  // Auto-clear the warning after a few seconds, same convention as importStatus.
  useEffect(() => {
    if (!scheduleWarning) return;
    const timer = setTimeout(() => setScheduleWarning(null), 8000);
    return () => clearTimeout(timer);
  }, [scheduleWarning]);

  useEffect(() => {
    if (!scheduleNotice) return;
    const timer = setTimeout(() => setScheduleNotice(null), 8000);
    return () => clearTimeout(timer);
  }, [scheduleNotice]);

  // Plan another night: coordinates come from tonight's target when it is up, otherwise a catalog lookup by id, since a
  // wishlist row stores neither.
  const planOnNight = useCallback(async (item: WishlistItem, date: string, minutes?: number): Promise<PlanResult> => {
    const target = targetsById.get(item.objectId);
    let ra = target?.ra;
    let dec = target?.dec;
    if (ra == null || dec == null) {
      try {
        const found = await searchDsoCatalog(item.objectId, 5);
        const entry = found.results.find(r => r.id === item.objectId);
        ra = entry?.ra;
        dec = entry?.dec;
      } catch {
        return { ok: false, reason: 'failed' };
      }
    }
    if (ra == null || dec == null) return { ok: false, reason: 'failed' };
    return planObject({
      objectId: item.objectId, name: item.name, ra, dec,
      durationMinutes: minutes,
      goalRemainingSec: remainingGoalSec(progressFor(item.objectId)),
    }, date);
  }, [targetsById, planObject, progressFor]);

  const handleQuickAdd = useCallback((target: PlannerTarget) => { void scheduleTargets([target]); }, [scheduleTargets]);

  const handleAddAllVisibleToPlan = useCallback((items: WishlistItem[]) => {
    const targets = items.map(i => targetsById.get(i.objectId)).filter((t): t is PlannerTarget => !!t);
    setAddingAll(true);
    scheduleTargets(targets).finally(() => setAddingAll(false));
  }, [targetsById, scheduleTargets]);

  async function handleImportFile(file: File) {
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!Array.isArray(parsed)) throw new Error('not an array');
      const entries = parsed.filter(isExportEntry);
      for (const entry of entries) {
        wishlist.add({
          objectId: entry.objectId,
          name: entry.name,
          type: entry.type,
          constellation: entry.constellation,
          magnitude: entry.magnitude,
          majorAxisArcmin: entry.majorAxisArcmin,
          priority: isValidPriority(entry.priority) ? entry.priority : undefined,
          notes: typeof entry.notes === 'string' ? entry.notes : undefined,
        });
      }
      setImportStatus(t('wishlistPage.importedCount', { count: entries.length }));
    } catch {
      setImportStatus(t('wishlistPage.importFailed'));
    } finally {
      setTimeout(() => setImportStatus(null), 5000);
    }
  }

  const subtle = isDark ? 'text-slate-400' : 'text-slate-500';
  const planQueries = [heldFailure(plannerQuery), heldFailure(sessionsQuery)];
  // Without tonight's targets and blocks, nothing may be shown as unscheduled and free to add.
  const planUnknown = failedQueries(planQueries).length > 0;

  // Until tonight's targets arrive "0 visible" would be a guess, so the summary gives only the total.
  const targetsPending = planner === undefined && (plannerQuery.isLoading || planUnknown);
  const summary = [
    targetsPending
      ? t('catalogs:explore.wishlist.summaryPending', { count: stats.total, total: formatNumber(stats.total) })
      : t('catalogs:explore.wishlist.summary', { count: stats.total, total: formatNumber(stats.total), visible: formatNumber(stats.visibleTonight) }),
    stats.highPriority > 0 ? t('catalogs:explore.wishlist.highPriority', { count: stats.highPriority, formatted: formatNumber(stats.highPriority) }) : null,
  ].filter(Boolean).join(' \u00b7 ');

  const menuItem = `flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition disabled:cursor-not-allowed disabled:opacity-40 ${
    isDark ? 'text-slate-100 hover:bg-slate-800' : 'text-slate-900 hover:bg-slate-100'
  }`;

  /** Import and Export are occasional, so they live behind one button at the
   *  end of the list's own toolbar instead of taking a row of their own. */
  const moreMenu = (
    <div ref={menuRef} className="relative shrink-0">
      <input
        ref={fileInputRef}
        type="file"
        accept="application/json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleImportFile(file);
          e.target.value = '';
        }}
      />
      <Tip text={t('wishlistPage.moreActions')} describe={false} className="inline-flex">
        <button
          ref={menuTriggerRef}
          type="button"
          onClick={() => setMenuOpen(o => !o)}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label={t('wishlistPage.moreActions')}
          className={`inline-flex h-10 w-10 items-center justify-center rounded-xl ring-1 ring-inset transition-colors ${
            menuOpen
              ? 'bg-accent-500/15 text-accent-400 ring-accent-500/30'
              : toolbarIdle(isDark)
          }`}
        >
          <Ellipsis className="h-4 w-4" />
        </button>
      </Tip>
      {menuOpen && (
        <div
          ref={menuPanelRef}
          onKeyDown={onMenuKeyDown}
          role="menu"
          aria-label={t('wishlistPage.moreActions')}
          className={`absolute right-0 top-full z-30 mt-1.5 w-40 rounded-xl border p-1.5 shadow-xl ${
            isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'
          }`}
        >
          <button type="button" role="menuitem" className={menuItem} onClick={() => { setMenuOpen(false); fileInputRef.current?.click(); }}>
            <Upload className="h-3.5 w-3.5" />
            {t('wishlistPage.import')}
          </button>
          <button
            type="button"
            role="menuitem"
            className={menuItem}
            disabled={wishlist.items.length === 0}
            onClick={() => { setMenuOpen(false); downloadWishlist(wishlist.items); }}
          >
            <Download className="h-3.5 w-3.5" />
            {t('wishlistPage.export')}
          </button>
        </div>
      )}
    </div>
  );

  // An empty list here would read as "nothing on your wishlist".
  if (wishlist.failed) return <QueryFailure queries={[wishlist.query]} />;

  return (
    <div>
      {planUnknown && <div className="mb-3"><QueryFailure compact queries={planQueries} /></div>}

      {(stats.total > 0 || importStatus) && (
        <p className={`mb-2 text-xs ${subtle}`} aria-live="polite">
          {importStatus ?? summary}
        </p>
      )}

      {scheduleWarning && (
        <div className={`mb-3 flex items-center gap-2 rounded-xl px-3 py-2 text-sm ${
          isDark ? 'bg-amber-950/30 text-amber-400 border border-amber-800/40' : 'bg-amber-50 text-amber-700 border border-amber-200'
        }`}>
          <AlertCircle className="h-4 w-4 shrink-0" />
          {scheduleWarning}
        </div>
      )}

      {scheduleNotice && (
        <div
          role="status"
          className={`mb-3 flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-sm ${
            isDark ? 'border-slate-700 bg-slate-900 text-slate-200' : 'border-slate-200 bg-white text-slate-700'
          }`}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Check className="h-4 w-4 shrink-0 text-emerald-500" />
            <span className="truncate">{scheduleNotice}</span>
          </span>
          <button
            type="button"
            onClick={() => navigate('/planner')}
            className={`shrink-0 text-xs font-medium underline-offset-2 hover:underline ${isDark ? 'text-slate-300' : 'text-slate-600'}`}
          >
            {t('wishlistPanel.openPlanner')}
          </button>
        </div>
      )}

      <WishlistList
        items={wishlist.items}
        layout={layout}
        onLayoutChange={changeLayout}
        targets={planner?.targets ?? []}
        itemsPending={wishlist.isLoading}
        targetsPending={targetsPending}
        scheduledIds={scheduledIds}
        scheduledTimes={scheduledTimes}
        onPlanAnotherNight={setPlanNightFor}
        planMinutesFor={planMinutesFor}
        observerLat={observerLat}
        observerLon={observerLon}
        minAlt={minAlt}
        moonIllumination={planner?.moonIllumination}
        observerTimezone={observerTimezone}
        isDark={isDark}
        isNight={isNight}
        isSpace={isSpace}
        onSetPriority={wishlist.setPriority}
        onSetNotes={wishlist.setNotes}
        onRemove={wishlist.remove}
        onQuickAdd={nightStart && nightEnd && !planUnknown ? handleQuickAdd : undefined}
        onAddAllVisibleToPlan={handleAddAllVisibleToPlan}
        planUnknown={planUnknown}
        addingAll={addingAll}
        toolbarEnd={moreMenu}
      />

      {planNightFor && (
        <PlanNightModal
          row={{ id: planNightFor.objectId, name: planNightFor.name }}
          siteId={null}
          isDark={isDark}
          plan={(date, minutes) => planOnNight(planNightFor, date, minutes)}
          onClose={() => setPlanNightFor(null)}
        />
      )}
    </div>
  );
}
