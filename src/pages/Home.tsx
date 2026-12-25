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
  HOME_MAX_WIDGETS, HOME_WIDGETS, HOME_WIDGET_LIST,
  cloneHomeLayout, widgetsWithoutLocation, type HomeWidgetType, type PlacedHomeWidget,
} from '../components/home/homeWidgets';
import {
  HOME_DASHBOARDS_MAX, addDashboard, availableBuiltInDashboards, dashboardLayout, deleteDashboard, isBuiltInDashboard, isModified, loadHomeBoard, needsNameOnDone, saveHomeBoard,
  overwriteDashboard, renameDashboard, saveDashboardState, unusedName, type DashboardState,
} from '../components/home/homeDashboards';
import { DashboardMenu, DashboardNameModal } from '../components/home/DashboardMenu';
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
                <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${isDark ? 'bg-accent-500/10 text-accent-400' : 'bg-accent-500/10 text-accent-600'}`}><Icon className="h-4 w-4" /></span>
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

  const [initial] = useState(() => loadHomeBoard(t('board.dashboards.migrated')));
  const [layout, setLayout] = useState<PlacedHomeWidget[]>(initial.layout);
  const data = useHomeData(activeSite, isAdmin, layout, siteFailed);
  const [dashboards, setDashboards] = useState<DashboardState>(initial.dashboards);
  const [editMode, setEditMode] = useState(false);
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
  if (controlScope === false && dashboards.active === 'imaging' && !isModified(dashboards, layout)) {
    const tonight = dashboardLayout(dashboards, 'tonight');
    if (tonight) {
      setLayout(tonight);
      setDashboards(d => ({ ...d, active: 'tonight' }));
    }
  }

  useEffect(() => { saveHomeBoard(layout, dashboards); }, [layout, dashboards]);
  useEffect(() => { saveDashboardState(dashboards); }, [dashboards]);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const showToast = (message: string, undo?: () => void) => {
    window.clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), message, undo });
    toastTimer.current = window.setTimeout(() => setToast(null), TOAST_MS);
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

  const saveDashboard = () => {
    const id = dashboards.active;
    if (!id || !dashboards.saved.some(d => d.id === id)) return;
    setDashboards(d => overwriteDashboard(d, id, layout));
    showToast(t('board.dashboards.savedToast', { name: dashboardName(id) }));
  };

  const saveDashboardAs = (name: string) => {
    if (dashboards.saved.length >= HOME_DASHBOARDS_MAX) return;
    setDashboards(d => addDashboard(d, name, layout));
    showToast(t('board.dashboards.savedToast', { name }));
  };

  const toggleEdit = () => {
    if (editMode && needsNameOnDone(dashboards, layout)) setAskName(true);
    setEditMode(v => !v);
  };

  const renameActive = (name: string) => {
    const id = dashboards.active;
    if (id) setDashboards(d => renameDashboard(d, id, name));
  };

  const deleteActive = () => {
    const id = dashboards.active;
    if (!id) return;
    const previous = dashboards;
    const previousLayout = cloneHomeLayout(layout);
    const name = dashboardName(id);
    const tonight = dashboardLayout(dashboards, 'tonight');
    setDashboards(d => ({ ...deleteDashboard(d, id), active: 'tonight' }));
    if (tonight) setLayout(tonight);
    showToast(t('board.dashboards.deletedToast', { name }), () => { setDashboards(previous); setLayout(previousLayout); });
  };

  const revertDashboard = () => {
    const base = dashboardLayout(dashboards, dashboards.active);
    if (!base) return;
    const previous = cloneHomeLayout(layout);
    setLayout(base);
    showToast(t('board.dashboards.revertedToast'), () => setLayout(previous));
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
            onToggleEdit={toggleEdit}
            onAdd={() => setAddOpen(true)}
            dashboards={(
              <DashboardMenu
                state={dashboards}
                layout={layout}
                builtIns={builtIns}
                editMode={editMode}
                onOpen={openDashboard}
                onSave={saveDashboard}
                onSaveAs={saveDashboardAs}
                onRename={renameActive}
                onDelete={deleteActive}
                onRevert={revertDashboard}
                onEdit={() => setEditMode(true)}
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
        onToggleEdit={toggleEdit}
        onAdd={() => setAddOpen(true)}
        onOpenDashboard={openDashboard}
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
          cancelLabel={t('board.dashboards.notNow')}
          onClose={() => setAskName(false)}
          onSubmit={name => { setAskName(false); saveDashboardAs(name); }}
        />
      )}
      <HomeToast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}
