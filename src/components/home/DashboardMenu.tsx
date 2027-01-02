/**
 * The Home dashboard switcher: a button that names the dashboard on screen and opens a menu to open another, make a new one,
 * or start arranging this one. The user's own dashboards can be edited, renamed, duplicated and deleted from their row, open or not.
 * Built-in dashboards are read-only, so changing one makes a copy. While the board is being arranged the page shows only the name (`BoardControls`).
 */
import { useRef, useState, type ReactNode } from 'react';
import { Tip } from '../ui/Tip';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Copy, LayoutGrid, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { useClickOutside } from '../../hooks/useClickOutside';
import { buttonClass } from '../ui/buttonClass';
import { Modal } from '../ui/Modal';
import { ConfirmModal } from '../ConfirmModal';
import { DashboardNameField } from './DashboardNameField';
import { NewDashboardModal, type NewDashboardStart } from './NewDashboardModal';
import { BUILT_IN_DASHBOARD_LAYOUTS, type BuiltInDashboardId } from './homeWidgets';
import {
  DASHBOARD_NAME_MAX, HOME_DASHBOARDS_MAX, isBuiltInDashboard, usableDashboardName, type DashboardState, type SavedDashboard,
} from './homeDashboards';
import { usePopupKeys } from '../../hooks/usePopupKeys';

interface Props {
  state: DashboardState;
  /** The built-in dashboards to list; Telescope is left out without a configured Seestar. */
  builtIns: BuiltInDashboardId[];
  onOpen: (id: string) => void;
  onNew: (name: string, start: NewDashboardStart) => void;
  onRename: (id: string, name: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  /** Starts arranging a dashboard, opening it first when it is not the one on screen. Without an id, the one on screen. */
  onEdit: (id?: string) => void;
}

type Asking = { kind: 'new' } | { kind: 'rename' | 'delete'; dashboard: SavedDashboard };

export function DashboardMenu({ state, builtIns, onOpen, onNew, onRename, onDuplicate, onDelete, onEdit }: Props) {
  const { t } = useTranslation('home');
  const { isDark } = useTheme();
  const [open, setOpen] = useState(false);
  /** The dashboard whose Edit, Rename, Duplicate and Delete are showing. */
  const [optionsFor, setOptionsFor] = useState<string | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const close = () => { setOpen(false); setOptionsFor(null); };
  useClickOutside([ref], close, { closeOnEscape: true });
  const onMenuKeyDown = usePopupKeys({ open, containerRef: menuRef, triggerRef, onClose: close });

  const builtInName = (id: string) => t(`board.dashboards.${id}`);
  const activeSaved = state.saved.find(d => d.id === state.active) ?? null;
  const activeName = activeSaved ? activeSaved.name : isBuiltInDashboard(state.active) ? builtInName(state.active) : t('board.dashboards.custom');
  const full = state.saved.length >= HOME_DASHBOARDS_MAX;
  const fullReason = full ? t('board.dashboards.full', { max: HOME_DASHBOARDS_MAX }) : undefined;

  const itemHover = isDark ? 'enabled:hover:bg-slate-800' : 'enabled:hover:bg-slate-100';
  const item = `flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs disabled:cursor-not-allowed disabled:text-action-off! ${isDark ? 'text-slate-300' : 'text-slate-600'} ${itemHover}`;
  const rule = <div className={`my-1 h-px ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />;
  const heading = (text: string) => <div className="px-2 pb-1 pt-1.5 text-[0.625rem] font-semibold uppercase tracking-wider text-slate-500">{text}</div>;
  // The menu item goes away with the menu, so a dialog it opens has the button to give the focus back to.
  const act = (fn: () => void) => () => { close(); triggerRef.current?.focus(); fn(); };

  const choose = (id: string, name: string, count: number, options?: ReactNode) => (
    <div key={id} className="flex items-center gap-1">
      <button type="button" role="menuitemradio" aria-checked={state.active === id} onClick={() => { close(); if (state.active !== id) onOpen(id); }} className={`${item} min-w-0 flex-1 ${state.active === id ? (isDark ? 'bg-slate-800' : 'bg-slate-100') : ''}`}>
        <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
        <span className="shrink-0 text-[0.625rem] tabular-nums text-slate-500">{t('board.widgetCount', { count })}</span>
        {state.active === id && <Check className="h-3.5 w-3.5 shrink-0 text-accent-500" />}
      </button>
      {options}
    </div>
  );

  /** The options open under the row, not beside it, so nothing is cut off on a phone and the arrow keys reach them in order. */
  const mine = (d: SavedDashboard) => {
    const shown = optionsFor === d.id;
    const label = t('board.dashboards.rowOptions', { name: d.name });
    return (
      <div key={d.id}>
        {choose(d.id, d.name, d.layout.length, (
          <Tip text={label} describe={false} className="inline-flex shrink-0">
            <button
              type="button"
              role="menuitem"
              aria-label={label}
              aria-expanded={shown}
              onClick={() => setOptionsFor(shown ? null : d.id)}
              className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${shown ? (isDark ? 'bg-slate-800 text-slate-200' : 'bg-slate-100 text-slate-700') : 'text-slate-500'} ${itemHover}`}
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </Tip>
        ))}
        {shown && (
          <div role="group" aria-label={label} className={`mb-1 ml-3 border-l pl-1 ${isDark ? 'border-slate-700' : 'border-slate-200'}`}>
            <button type="button" role="menuitem" onClick={act(() => onEdit(d.id))} className={item}><LayoutGrid className="h-3.5 w-3.5" /> {t('board.customizeBoard')}</button>
            <button type="button" role="menuitem" onClick={act(() => setAsking({ kind: 'rename', dashboard: d }))} className={item}><Pencil className="h-3.5 w-3.5" /> {t('board.dashboards.rename')}</button>
            <Tip text={fullReason} describe={false} className="block w-full">
              <button type="button" role="menuitem" disabled={full} onClick={act(() => onDuplicate(d.id))} className={item}><Copy className="h-3.5 w-3.5" /> {t('board.dashboards.duplicate')}</button>
            </Tip>
            <button type="button" role="menuitem" onClick={act(() => setAsking({ kind: 'delete', dashboard: d }))} className={`${item} ${isDark ? '!text-red-400' : '!text-red-700'} hover:!bg-red-500/10`}><Trash2 className="h-3.5 w-3.5" /> {t('board.dashboards.delete')}</button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="relative" ref={ref}>
      <button ref={triggerRef} type="button" onClick={() => { setOptionsFor(null); setOpen(v => !v); }} aria-haspopup="menu" aria-expanded={open} className={buttonClass('secondary', 'md', isDark)}>
        <span className="max-w-[10rem] truncate">{activeName}</span>
        <ChevronDown className="h-3.5 w-3.5" />
      </button>
      {open && (
        <div ref={menuRef} onKeyDown={onMenuKeyDown} className={`absolute left-0 top-full z-40 mt-1 w-64 rounded-2xl border p-1.5 shadow-2xl sm:left-auto sm:right-0 ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`} role="menu" aria-label={t('board.dashboards.menu')}>
          {heading(t('board.dashboards.builtIn'))}
          {builtIns.map(id => choose(id, builtInName(id), BUILT_IN_DASHBOARD_LAYOUTS[id].length))}
          {rule}
          {heading(t('board.dashboards.mine'))}
          {state.saved.map(mine)}
          <Tip text={fullReason} describe={false} className="block w-full">
            <button type="button" role="menuitem" disabled={full} onClick={act(() => setAsking({ kind: 'new' }))} className={item}><Plus className="h-3.5 w-3.5" /> {t('board.dashboards.new')}</button>
          </Tip>
          {fullReason && <p className="px-2 pb-1 pt-0.5 text-[0.625rem] text-slate-500">{fullReason}</p>}
          {/* The quick way to edit what is on screen. Away while a row's own options show, so there is never more than one Edit. */}
          {!optionsFor && (
            <>
              {rule}
              <button type="button" role="menuitem" onClick={act(() => onEdit())} className={item}><LayoutGrid className="h-3.5 w-3.5" /> {t(isBuiltInDashboard(state.active) ? 'board.dashboards.customizeCopy' : 'board.customizeBoard')}</button>
            </>
          )}
        </div>
      )}
      {asking?.kind === 'new' && (
        <NewDashboardModal
          state={state}
          currentName={activeName}
          onClose={() => setAsking(null)}
          onCreate={(name, start) => { setAsking(null); onNew(name, start); }}
        />
      )}
      {asking?.kind === 'rename' && (
        <DashboardNameModal
          mode="rename"
          state={state}
          initial={asking.dashboard.name}
          exceptId={asking.dashboard.id}
          onClose={() => setAsking(null)}
          onSubmit={name => { setAsking(null); onRename(asking.dashboard.id, name); }}
        />
      )}
      {asking?.kind === 'delete' && (
        <ConfirmModal
          title={t('board.dashboards.deleteTitle', { name: asking.dashboard.name })}
          message={t(asking.dashboard.id === state.active ? 'board.dashboards.deleteBody' : 'board.dashboards.deleteBodyOther')}
          confirmLabel={t('board.dashboards.deleteConfirm')}
          onConfirm={() => { setAsking(null); onDelete(asking.dashboard.id); }}
          onCancel={() => setAsking(null)}
        />
      )}
    </div>
  );
}

export function DashboardNameModal({ mode, state, initial, exceptId, hint, cancelLabel, onClose, onSubmit }: {
  mode: 'saveAs' | 'rename';
  state: DashboardState;
  initial: string;
  exceptId?: string;
  /** A line under the title saying why the name is being asked for. */
  hint?: string;
  cancelLabel?: string;
  onClose: () => void;
  onSubmit: (name: string) => void;
}) {
  const { t } = useTranslation('home');
  const { isDark } = useTheme();
  const [name, setName] = useState(initial.slice(0, DASHBOARD_NAME_MAX));
  const usable = usableDashboardName(state, name, exceptId);
  return (
    <Modal isOpen onClose={onClose} title={t(mode === 'rename' ? 'board.dashboards.renameTitle' : 'board.dashboards.saveAsTitle')} className={`w-full max-w-sm rounded-3xl border p-5 shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`} focusOnOpen="dialog">
      <h2 className={`font-display text-lg font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>{t(mode === 'rename' ? 'board.dashboards.renameTitle' : 'board.dashboards.saveAsTitle')}</h2>
      {hint && <p className="mt-2 text-xs text-slate-500">{hint}</p>}
      <form className="mt-4" onSubmit={event => { event.preventDefault(); if (usable) onSubmit(usable); }}>
        <DashboardNameField state={state} value={name} exceptId={exceptId} onChange={setName} />
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={buttonClass('secondary', 'md', isDark)}>{cancelLabel ?? t('board.cancel')}</button>
          <button type="submit" disabled={!usable} className={buttonClass('primary', 'md', isDark)}>{t(mode === 'rename' ? 'board.dashboards.rename' : 'board.dashboards.saveShort')}</button>
        </div>
      </form>
    </Modal>
  );
}
