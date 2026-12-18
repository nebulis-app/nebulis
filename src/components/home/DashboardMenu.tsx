/**
 * The Home dashboard switcher: a button that names the dashboard on screen and opens a menu to open another, save the board as
 * a dashboard of the user's own, rename or delete one, or drop unsaved changes. Built-in dashboards are read-only.
 */
import { useRef, useState } from 'react';
import { Tip } from '../ui/Tip';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Copy, Pencil, RotateCcw, Save, Trash2 } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { useClickOutside } from '../../hooks/useClickOutside';
import { buttonClass } from '../ui/buttonClass';
import { Modal } from '../ui/Modal';
import { ConfirmModal } from '../ConfirmModal';
import { getInputClass } from '../ui/formClasses';
import { BUILT_IN_DASHBOARD_LAYOUTS, HOME_MAX_WIDGETS, type BuiltInDashboardId, type PlacedHomeWidget } from './homeWidgets';
import {
  DASHBOARD_NAME_MAX, HOME_DASHBOARDS_MAX, cleanDashboardName, isBuiltInDashboard, isModified, nameTaken, unusedName,
  type DashboardState,
} from './homeDashboards';
import { usePopupKeys } from '../../hooks/usePopupKeys';

interface Props {
  state: DashboardState;
  layout: PlacedHomeWidget[];
  /** The built-in dashboards to list; Telescope is left out without a configured Seestar. */
  builtIns: BuiltInDashboardId[];
  /** Saving, renaming and deleting are only offered while the board is being edited. */
  editMode: boolean;
  onOpen: (id: string) => void;
  onSave: () => void;
  onSaveAs: (name: string) => void;
  onRename: (name: string) => void;
  onDelete: () => void;
  onRevert: () => void;
  /** Starts arranging the board. */
  onEdit: () => void;
}

type NameMode = 'saveAs' | 'rename';

export function DashboardMenu({ state, layout, builtIns, editMode, onOpen, onSave, onSaveAs, onRename, onDelete, onRevert, onEdit }: Props) {
  const { t } = useTranslation('home');
  const { isDark } = useTheme();
  const [open, setOpen] = useState(false);
  const [nameMode, setNameMode] = useState<NameMode | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  useClickOutside([ref], () => setOpen(false), { closeOnEscape: true });
  const onMenuKeyDown = usePopupKeys({ open, containerRef: menuRef, triggerRef, onClose: () => setOpen(false) });

  const builtInName = (id: string) => t(`board.dashboards.${id}`);
  const activeSaved = state.saved.find(d => d.id === state.active) ?? null;
  const activeName = activeSaved ? activeSaved.name : isBuiltInDashboard(state.active) ? builtInName(state.active) : t('board.dashboards.custom');
  const modified = isModified(state, layout);
  const full = state.saved.length >= HOME_DASHBOARDS_MAX;

  const item = `flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs disabled:opacity-40 ${isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`;
  const rule = <div className={`my-1 h-px ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />;
  const heading = (text: string) => <div className="px-2 pb-1 pt-1.5 text-[0.625rem] font-semibold uppercase tracking-wider text-slate-500">{text}</div>;
  const choose = (id: string, name: string, count: number) => (
    <button key={id} type="button" role="menuitemradio" aria-checked={state.active === id} onClick={() => { setOpen(false); if (state.active !== id) onOpen(id); }} className={item}>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{name}</span>
        <span className="block text-[0.625rem] text-slate-500">{t('board.count', { count, max: HOME_MAX_WIDGETS })}</span>
      </span>
      {state.active === id && <Check className="h-3.5 w-3.5 shrink-0 text-accent-500" />}
    </button>
  );
  const act = (fn: () => void) => () => { setOpen(false); fn(); };

  return (
    <div className="relative" ref={ref}>
      <button ref={triggerRef} type="button" onClick={() => setOpen(v => !v)} aria-haspopup="menu" aria-expanded={open} className={buttonClass('secondary', 'md', isDark)}>
        <span className="max-w-[10rem] truncate">{activeName}</span>
        {modified && <span className="rounded-full bg-accent-500/15 px-1.5 text-[0.6875rem] font-semibold uppercase tracking-wide text-accent-500">{t('board.dashboards.modified')}</span>}
        <ChevronDown className="h-3.5 w-3.5" />
      </button>
      {open && (
        <div ref={menuRef} onKeyDown={onMenuKeyDown} className={`absolute left-0 top-full z-40 mt-1 w-64 rounded-xl border p-1 shadow-2xl sm:left-auto sm:right-0 ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`} role="menu" aria-label={t('board.dashboards.menu')}>
          {heading(t('board.dashboards.builtIn'))}
          {builtIns.map(id => choose(id, builtInName(id), BUILT_IN_DASHBOARD_LAYOUTS[id].length))}
          {state.saved.length > 0 && (
            <>
              {rule}
              {heading(t('board.dashboards.mine'))}
              {state.saved.map(d => choose(d.id, d.name, d.layout.length))}
            </>
          )}
          {!editMode && (
            <>
              {rule}
              <button type="button" role="menuitem" onClick={act(onEdit)} className={item}><Pencil className="h-3.5 w-3.5" /> {t('board.customize')}</button>
            </>
          )}
          {editMode && (
            <>
              {rule}
              {activeSaved && modified && <button type="button" role="menuitem" onClick={act(onSave)} className={item}><Save className="h-3.5 w-3.5" /> {t('board.dashboards.save')}</button>}
              <Tip text={full ? t('board.dashboards.full', { max: HOME_DASHBOARDS_MAX }) : undefined} describe={false} className="block w-full">
                <button type="button" role="menuitem" disabled={full} onClick={act(() => setNameMode('saveAs'))} className={item}><Copy className="h-3.5 w-3.5" /> {t('board.dashboards.saveAs')}</button>
              </Tip>
              {modified && <button type="button" role="menuitem" onClick={act(onRevert)} className={item}><RotateCcw className="h-3.5 w-3.5" /> {t('board.dashboards.revert')}</button>}
              {activeSaved && (
                <>
                  <button type="button" role="menuitem" onClick={act(() => setNameMode('rename'))} className={item}><Pencil className="h-3.5 w-3.5" /> {t('board.dashboards.rename')}</button>
                  <button type="button" role="menuitem" onClick={act(() => setConfirmDelete(true))} className={`${item} !text-red-400 hover:!bg-red-500/10`}><Trash2 className="h-3.5 w-3.5" /> {t('board.dashboards.delete')}</button>
                </>
              )}
            </>
          )}
          {editMode && full && <p className="px-2 pb-1 pt-0.5 text-[0.625rem] text-slate-500">{t('board.dashboards.full', { max: HOME_DASHBOARDS_MAX })}</p>}
        </div>
      )}
      {nameMode && (
        <DashboardNameModal
          mode={nameMode}
          state={state}
          initial={nameMode === 'rename' ? activeSaved?.name ?? '' : unusedName(state, t('board.dashboards.copyName', { name: activeName }))}
          exceptId={nameMode === 'rename' ? activeSaved?.id : undefined}
          onClose={() => setNameMode(null)}
          onSubmit={name => { setNameMode(null); if (nameMode === 'rename') onRename(name); else onSaveAs(name); }}
        />
      )}
      {confirmDelete && activeSaved && (
        <ConfirmModal
          title={t('board.dashboards.deleteTitle', { name: activeSaved.name })}
          message={t('board.dashboards.deleteBody')}
          confirmLabel={t('board.dashboards.deleteConfirm')}
          onConfirm={() => { setConfirmDelete(false); onDelete(); }}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </div>
  );
}

export function DashboardNameModal({ mode, state, initial, exceptId, hint, cancelLabel, onClose, onSubmit }: {
  mode: NameMode;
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
  const clean = cleanDashboardName(name);
  const taken = clean !== '' && nameTaken(state, clean, exceptId);
  const submit = () => { if (clean && !taken) onSubmit(clean); };
  return (
    <Modal isOpen onClose={onClose} title={t(mode === 'rename' ? 'board.dashboards.renameTitle' : 'board.dashboards.saveAsTitle')} className={`w-full max-w-sm rounded-3xl border p-5 shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`} focusOnOpen="dialog">
      <h2 className={`font-display text-lg font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>{t(mode === 'rename' ? 'board.dashboards.renameTitle' : 'board.dashboards.saveAsTitle')}</h2>
      {hint && <p className="mt-2 text-xs text-slate-500">{hint}</p>}
      <form className="mt-4" onSubmit={event => { event.preventDefault(); submit(); }}>
        <label className="block text-xs font-medium text-slate-500">
          {t('board.dashboards.nameLabel')}
          <input
            type="text"
            value={name}
            maxLength={DASHBOARD_NAME_MAX}
            onChange={event => setName(event.target.value)}
            aria-invalid={taken}
            className={`${getInputClass(isDark)} mt-1`}
            autoFocus
            onFocus={event => event.currentTarget.select()}
          />
        </label>
        {taken && <p role="alert" className="mt-2 text-xs text-red-400">{t('board.dashboards.taken')}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={buttonClass('secondary', 'md', isDark)}>{cancelLabel ?? t('board.cancel')}</button>
          <button type="submit" disabled={!clean || taken} className={`${buttonClass('primary', 'md', isDark)} disabled:opacity-40`}>{t(mode === 'rename' ? 'board.dashboards.rename' : 'board.dashboards.saveShort')}</button>
        </div>
      </form>
    </Modal>
  );
}
