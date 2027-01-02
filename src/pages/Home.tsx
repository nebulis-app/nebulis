/**
 * Home. A title row, then one board of widgets the user arranges: is tonight worth it, what should I
 * shoot, what needs my attention. Layout is a per-user UI preference (PATCH /preferences/ui), so it
 * follows the account across browsers without a new endpoint.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Plus, Search, Undo2, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useActiveSite } from '../hooks/useActiveSite';
import { QueryFailure } from '../components/ui/QueryFailure';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useTheme } from '../hooks/useTheme';
import { HomeHeader } from '../components/home/HomeHeader';
import { BoardControls, HomeBoard } from '../components/home/HomeBoard';
import {
  BUILT_IN_DASHBOARD_LAYOUTS, HOME_MAX_WIDGETS, HOME_WIDGETS, HOME_WIDGET_LIST,
  cloneHomeLayout, sameLayout, widgetsWithoutLocation, type BuiltInDashboardId, type HomeWidgetType, type PlacedHomeWidget,
} from '../components/home/homeWidgets';
import {
  HOME_DASHBOARDS_MAX, addDashboard, availableBuiltInDashboards, dashboardLayout, deleteDashboard, doneAction, duplicateDashboard, isBuiltInDashboard, isModified, loadHomeBoard, saveHomeBoard,
  overwriteDashboard, renameDashboard, saveDashboardState, unusedName, type DashboardState,
} from '../components/home/homeDashboards';
import { DashboardMenu, DashboardNameModal } from '../components/home/DashboardMenu';
import type { NewDashboardStart } from '../components/home/NewDashboardModal';
import { HOME_BASE_ZOOM, HOME_SCALE_MAX, HOME_SCALE_MIN, HOME_SCALE_STEP, useHomeScale } from '../components/home/useHomeScale';
import { useHomeData } from '../components/home/useHomeData';
import { useSetupProgress } from '../components/home/useSetupProgress';
import { NoLocationPanel, SetupCard } from '../components/home/SetupCard';
import { hasLocation } from '../lib/api/sites';
import { useControlScope } from '../components/home/useControlScope';
import { HomeNotifyContext } from '../components/home/homeNotify';
import { Modal } from '../components/ui/Modal';
import { getInputClass } from '../components/ui/formClasses';

interface ToastState {
  id: number;
  message: string;
  undo?: () => void;
}

/** The board and dashboards from before editing began, for Cancel to put back. */
interface EditSession {
  layout: PlacedHomeWidget[];
  dashboards: DashboardState;
}

const TOAST_MS = 5000;

function HomeToast({ toast, onClose }: { toast: ToastState | null; onClose: () => void }) {
  const { t } = useTranslation('home');
  const { isDark } = useTheme();
  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-[90] w-[min(24rem,calc(100vw-2rem))]" role="status" aria-live="polite">
      {toast && (
        <div className={`pointer-events-auto flex items-start gap-3 rounded-3xl border p-3 shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900 text-slate-200' : 'border-slate-200 bg-white text-slate-800'}`}>
          <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-accent-500/15 text-accent-400"><Check className="h-4 w-4" /></span>
          <p className="min-w-0 flex-1 text-xs leading-relaxed">{toast.message}</p>
          {toast.undo && (
            <button type="button" onClick={() => { toast.undo?.(); onClose(); }} className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-accent-500/30 bg-accent-500/10 px-2 py-1 text-[0.625rem] font-medium text-accent-400 hover:bg-accent-500/20">
              <Undo2 className="h-3 w-3" /> {t('board.undo')}
            </button>
          )}
          <button type="button" aria-label={t('board.close')} onClick={onClose} className="shrink-0 rounded-lg p-1 text-slate-500 hover:text-slate-300"><X className="h-3.5 w-3.5" /></button>
        </div>
      )}
    </div>
  );
}

function AddWidgetModal({
  open, onClose, layout, onAdd,
}: {
  open: boolean;
  onClose: () => void;
  layout: PlacedHomeWidget[];
  onAdd: (type: HomeWidgetType) => void;
}) {
  const { t } = useTranslation('home');
  const { isDark } = useTheme();
  const [query, setQuery] = useState('');
  const placed = useMemo(() => new Set(layout.map(w => w.type)), [layout]);
  const full = layout.length >= HOME_MAX_WIDGETS;
  const q = query.trim().toLowerCase();
  const items = HOME_WIDGET_LIST.filter(def => !q || t(def.titleKey).toLowerCase().includes(q));

  return (
    <Modal isOpen={open} onClose={onClose} title={t('board.addTitle')} className={`w-full max-w-lg rounded-3xl border p-0 shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`} focusOnOpen="dialog">
      <div className={`flex items-start justify-between gap-4 border-b px-5 pb-4 pt-5 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
        <div>
          <div className="text-[0.6875rem] font-semibold uppercase tracking-[0.16em] text-accent-500">{t('board.addSubtitle', { count: layout.length, max: HOME_MAX_WIDGETS })}</div>
          <h2 className={`mt-1 font-display text-xl font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>{t('board.addTitle')}</h2>
        </div>
        <button type="button" aria-label={t('board.close')} onClick={onClose} className={`rounded-lg p-1.5 ${isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'}`}><X className="h-4 w-4" /></button>
      </div>
      <div className="p-5">
        <label className="relative block">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={t('board.search')}
            aria-label={t('board.search')}
            className={`${getInputClass(isDark)} pl-9`}
            autoFocus
          />
        </label>
        {full && <p className={`mt-3 rounded-lg border px-3 py-2 text-xs ${isDark ? 'border-accent-500/30 bg-accent-500/5 text-accent-300' : 'border-accent-500/30 bg-accent-500/10 text-accent-700'}`}>{t('board.full')}</p>}
        <ul className="mt-3 max-h-[22rem] space-y-1 overflow-y-auto pr-1">
          {items.map(def => {
            const Icon = def.icon;
            const added = placed.has(def.type);
            return (
              <li key={def.type} className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-slate-800/40">
                <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'}`}><Icon className="h-4 w-4" /></span>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-sm font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{t(def.titleKey)}</span>
                  <span className="block text-[0.625rem] text-slate-500">{def.defaultSize.w} × {def.defaultSize.h}</span>
                </span>
                <button type="button" onClick={() => onAdd(def.type)} disabled={added || full} className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[0.6875rem] font-medium disabled:opacity-40 ${added ? (isDark ? 'text-slate-500' : 'text-slate-400') : 'bg-action text-action-ink hover:bg-action-hover'}`}>
                  {added ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                  {added ? t('board.added') : t('board.addShort')}
                </button>
              </li>
            );
          })}
          {!items.length && <li className={`px-2 py-8 text-center text-sm ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{t('board.emptySearch', { query })}</li>}
        </ul>
      </div>
      <div className={`flex justify-end border-t px-5 py-3 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
        <button type="button" onClick={onClose} className="inline-flex h-9 items-center rounded-xl bg-action px-4 text-sm font-semibold text-action-ink hover:bg-action-hover">{t('board.done')}</button>
      </div>
    </Modal>
  );
}

export function Home() {
  const { t } = useTranslation('home');
  const { isAdmin } = useAuth();
  const { isDark } = useTheme();
  const { site: activeSite, ready: siteKnown, failed: siteReadFailed, queries: siteQueries } = useActiveSite({ staleTime: 0, refetchInterval: 60_000 });
  // What the page is drawn for: null until a location is set.
  const site = hasLocation(activeSite) ? activeSite : null;
  // Only once the answer is in, so Home never says a location is missing while it is still being read.
  const noLocation = siteKnown && site === null;
  // The location could not be read, which is not the same as none being set.
  const siteFailed = siteReadFailed && site === null;
  const setup = useSetupProgress(isAdmin, siteKnown ? site !== null : null);
  const [size, setSize] = useHomeScale();
  // A phone is one column already, so it is never scaled.
  const roomToScale = useMediaQuery('(min-width: 900px)');
  const zoom = roomToScale ? size * HOME_BASE_ZOOM : 1;
  // Larger panels leave room for fewer columns, so the breakpoints move with the size.
  const lg = useMediaQuery(`(min-width: ${Math.round(1200 * zoom)}px)`);
  const md = useMediaQuery(`(min-width: ${Math.round(900 * zoom)}px)`);
  const breakpoint: 'lg' | 'md' | 'sm' = lg ? 'lg' : md ? 'md' : 'sm';

  const [initial] = useState(() => loadHomeBoard(
    t('board.dashboards.migrated'),
    id => (id ? t('board.dashboards.copyName', { name: t(`board.dashboards.${id}`) }) : t('board.dashboards.migrated')),
  ));
  const [layout, setLayout] = useState<PlacedHomeWidget[]>(initial.layout);
  const data = useHomeData(activeSite, isAdmin, layout, siteFailed);
  const [dashboards, setDashboards] = useState<DashboardState>(initial.dashboards);
  const [session, setSession] = useState<EditSession | null>(null);
  const editMode = session !== null;
  // Arranging always shows the whole board, so what is saved never loses the widgets left out here.
  const shownLayout = (noLocation || siteFailed) && !editMode ? widgetsWithoutLocation(layout) : layout;
  // On a new install there is nothing to arrange yet. With pictures, another dashboard still has something to show.
  const nothingToArrange = shownLayout.length < layout.length && shownLayout.length === 0 && setup.visible && !setup.sourceDone;
  const [addOpen, setAddOpen] = useState(false);
  const [askName, setAskName] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  const controlScope = useControlScope();
  const builtIns = availableBuiltInDashboards(controlScope);

  // Telescope is built around Control. Without a configured Seestar, a board that is still the shipped Telescope moves to Tonight;
  // one the person changed stays theirs.
  // Adjusted during render (not in an effect) so the board never draws once with the wrong dashboard.
  if (controlScope === false && !editMode && dashboards.active === 'imaging' && !isModified(dashboards, layout)) {
    const tonight = dashboardLayout(dashboards, 'tonight');
    if (tonight) {
      setLayout(tonight);
      setDashboards(d => ({ ...d, active: 'tonight' }));
    }
  }

  // Always together: at page load the stored board is taken to belong to the active dashboard.
  useEffect(() => { saveHomeBoard(layout, dashboards); saveDashboardState(dashboards); }, [layout, dashboards]);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const showToast = (message: string, undo?: () => void) => {
    window.clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), message, undo });
    toastTimer.current = window.setTimeout(() => setToast(null), TOAST_MS);
  };

  /** An Undo is only right for the moment it was offered: pressed later, it would put back a board nothing saves, or an old name. */
  const clearToast = () => {
    window.clearTimeout(toastTimer.current);
    setToast(null);
  };

  const add = (type: HomeWidgetType) => {
    if (layout.some(w => w.type === type)) return;
    if (layout.length >= HOME_MAX_WIDGETS) { showToast(t('board.full')); return; }
    const def = HOME_WIDGETS[type];
    setLayout(prev => [...prev, { type, size: { ...def.defaultSize } }]);
    showToast(t('board.addToast', { name: t(def.titleKey) }));
  };

  const remove = (type: HomeWidgetType) => {
    const previous = cloneHomeLayout(layout);
    setLayout(prev => prev.filter(w => w.type !== type));
    showToast(t('board.removedToast', { name: t(HOME_WIDGETS[type].titleKey) }), () => setLayout(previous));
  };

  const dashboardName = (id: string | null) => {
    const saved = dashboards.saved.find(d => d.id === id);
    return saved ? saved.name : isBuiltInDashboard(id) ? t(`board.dashboards.${id}`) : t('board.dashboards.custom');
  };

  const openDashboard = (id: string) => {
    const next = dashboardLayout(dashboards, id);
    if (!next) return;
    const previousLayout = cloneHomeLayout(layout);
    const previousDashboards = dashboards;
    setLayout(next);
    setDashboards(d => ({ ...d, active: id }));
    showToast(t('board.dashboards.openedToast', { name: dashboardName(id) }), () => { setLayout(previousLayout); setDashboards(previousDashboards); });
  };

  const startEditing = () => {
    clearToast();
    setSession({ layout: cloneHomeLayout(layout), dashboards });
  };

  /** Cancel leaves the dashboard open as it was saved; it does not go back to the one before. */
  const editDashboard = (id?: string) => {
    const next = id && id !== dashboards.active ? dashboardLayout(dashboards, id) : null;
    if (!id || !next) { startEditing(); return; }
    const opened = { ...dashboards, active: id };
    clearToast();
    setLayout(next);
    setDashboards(opened);
    setSession({ layout: cloneHomeLayout(next), dashboards: opened });
  };

  const finishEditing = () => {
    if (!session) return;
    const action = doneAction(dashboards, layout, session.layout);
    if (action === 'name') { setAskName(true); return; }
    if (action === 'full') { showToast(t('board.dashboards.fullWhileEditing', { max: HOME_DASHBOARDS_MAX })); return; }
    clearToast();
    setSession(null);
    if (action === 'save' && dashboards.active) {
      setDashboards(overwriteDashboard(dashboards, dashboards.active, layout));
      showToast(t('board.dashboards.savedToast', { name: dashboardName(dashboards.active) }));
    }
  };

  const cancelEditing = () => {
    if (!session) return;
    const edited = { layout: cloneHomeLayout(layout), dashboards };
    const changed = dashboards !== session.dashboards || !sameLayout(layout, session.layout);
    setLayout(session.layout);
    setDashboards(session.dashboards);
    setSession(null);
    if (!changed) { clearToast(); return; }
    showToast(t('board.dashboards.discardedToast'), () => {
      setLayout(edited.layout);
      setDashboards(edited.dashboards);
      setSession(session);
    });
  };

  const saveCopy = (name: string) => {
    setAskName(false);
    setDashboards(addDashboard(dashboards, name, layout));
    setSession(null);
    showToast(t('board.dashboards.savedToast', { name }));
  };

  // The session is from before the new dashboard, so Cancel takes the dashboard away again.
  const createDashboard = (name: string, start: NewDashboardStart) => {
    if (dashboards.saved.length >= HOME_DASHBOARDS_MAX) return;
    const first = start === 'copy' ? cloneHomeLayout(layout) : [];
    startEditing();
    setLayout(first);
    setDashboards(addDashboard(dashboards, name, first));
  };

  const openAddWidget = () => {
    if (!editMode) startEditing();
    setAddOpen(true);
  };

  const fillFromPreset = (id: BuiltInDashboardId) => {
    if (!editMode) { openDashboard(id); return; }
    clearToast();
    setLayout(cloneHomeLayout(BUILT_IN_DASHBOARD_LAYOUTS[id]));
  };

  const rename = (id: string, name: string) => {
    clearToast();
    setDashboards(renameDashboard(dashboards, id, name));
  };

  const duplicate = (id: string) => {
    const name = unusedName(dashboards, t('board.dashboards.copyName', { name: dashboardName(id) }));
    const next = duplicateDashboard(dashboards, id, name);
    const copy = dashboardLayout(next, next.active);
    if (next === dashboards || !copy) return;
    setLayout(copy);
    setDashboards(next);
    showToast(t('board.dashboards.savedToast', { name }));
  };

  const deleteOne = (id: string) => {
    const previous = dashboards;
    const previousLayout = cloneHomeLayout(layout);
    const next = deleteDashboard(dashboards, id);
    if (dashboards.active === id) {
      setDashboards({ ...next, active: 'tonight' });
      setLayout(cloneHomeLayout(BUILT_IN_DASHBOARD_LAYOUTS.tonight));
    } else {
      setDashboards(next);
    }
    showToast(t('board.dashboards.deletedToast', { name: dashboardName(id) }), () => { setDashboards(previous); setLayout(previousLayout); });
  };

  return (
    <div className={`space-y-3 ${isDark ? '' : 'text-slate-900'}`}>
      <HomeHeader
        data={data}
        site={site}
        editing={editMode}
        sizeControl={editMode && roomToScale ? (
          <label className="flex items-center justify-end gap-3 text-xs text-slate-500">
            {t('board.tileSize')}
            <input
              type="range"
              min={HOME_SCALE_MIN}
              max={HOME_SCALE_MAX}
              step={HOME_SCALE_STEP}
              value={size}
              onChange={event => setSize(Number(event.target.value))}
              className="w-48 accent-accent-500"
            />
            <span className="w-10 tabular-nums">{Math.round(size * 100)}%</span>
          </label>
        ) : null}
        boardControls={nothingToArrange ? null : (
          <BoardControls
            editMode={editMode}
            name={dashboardName(dashboards.active)}
            onAdd={openAddWidget}
            onCancel={cancelEditing}
            onDone={finishEditing}
            dashboards={(
              <DashboardMenu
                state={dashboards}
                builtIns={builtIns}
                onOpen={openDashboard}
                onNew={createDashboard}
                onRename={rename}
                onDuplicate={duplicate}
                onDelete={deleteOne}
                onEdit={editDashboard}
              />
            )}
          />
        )}
      />

      {setup.visible && <SetupCard progress={setup} />}
      {siteFailed && <QueryFailure queries={siteQueries} />}
      {noLocation && !editMode && shownLayout.length < layout.length && <NoLocationPanel showButton={isAdmin && !setup.visible} />}

      {(shownLayout.length > 0 || layout.length === 0) && (
      <div style={{ zoom }}>
      <HomeNotifyContext.Provider value={showToast}>
      <HomeBoard
        scale={zoom}
        layout={shownLayout}
        data={data}
        site={site}
        breakpoint={breakpoint}
        editMode={editMode}
        onLayoutChange={setLayout}
        onToggleEdit={editMode ? finishEditing : startEditing}
        onAdd={openAddWidget}
        onUsePreset={fillFromPreset}
        onRemove={remove}
      />
      </HomeNotifyContext.Provider>
      </div>
      )}

      <AddWidgetModal open={addOpen} onClose={() => setAddOpen(false)} layout={layout} onAdd={add} />
      {askName && (
        <DashboardNameModal
          mode="saveAs"
          state={dashboards}
          initial={unusedName(dashboards, t('board.dashboards.copyName', { name: dashboardName(dashboards.active) }))}
          hint={t('board.dashboards.builtInHint', { name: dashboardName(dashboards.active) })}
          cancelLabel={t('board.dashboards.keepEditing')}
          onClose={() => setAskName(false)}
          onSubmit={saveCopy}
        />
      )}
      <HomeToast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}
