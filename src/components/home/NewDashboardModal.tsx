/** Names a new dashboard and picks what it starts from: the board on screen, or nothing. */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import { buttonClass } from '../ui/buttonClass';
import { Modal } from '../ui/Modal';
import { DashboardNameField } from './DashboardNameField';
import { unusedName, usableDashboardName, type DashboardState } from './homeDashboards';

export type NewDashboardStart = 'copy' | 'blank';

export function NewDashboardModal({ state, currentName, onClose, onCreate }: {
  state: DashboardState;
  /** The dashboard on screen, which a copy starts from. */
  currentName: string;
  onClose: () => void;
  onCreate: (name: string, start: NewDashboardStart) => void;
}) {
  const { t } = useTranslation('home');
  const { isDark } = useTheme();
  const [name, setName] = useState(() => unusedName(state, t('board.dashboards.migrated')));
  const [start, setStart] = useState<NewDashboardStart>('copy');
  const usable = usableDashboardName(state, name);
  const choices: [NewDashboardStart, string][] = [
    ['copy', t('board.dashboards.startCopy', { name: currentName })],
    ['blank', t('board.dashboards.startBlank')],
  ];
  return (
    <Modal isOpen onClose={onClose} title={t('board.dashboards.new')} className={`w-full max-w-sm rounded-3xl border p-5 shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`} focusOnOpen="dialog">
      <h2 className={`font-display text-lg font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>{t('board.dashboards.new')}</h2>
      <form className="mt-4" onSubmit={event => { event.preventDefault(); if (usable) onCreate(usable, start); }}>
        <DashboardNameField state={state} value={name} onChange={setName} />
        <fieldset className="mt-4">
          <legend className="text-xs font-medium text-slate-500">{t('board.dashboards.startFrom')}</legend>
          {choices.map(([value, label]) => (
            <label key={value} className={`mt-1 flex min-h-9 cursor-pointer items-center gap-2.5 text-sm ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
              {/* Drawn here: the browser's own radio is white and gray in Night, which must stay red. */}
              <input type="radio" name="dashboard-start" value={value} checked={start === value} onChange={() => setStart(value)} className="h-4 w-4 shrink-0 cursor-pointer appearance-none rounded-full border border-slate-500 checked:border-[5px] checked:border-accent-500" />
              <span className="min-w-0 break-words">{label}</span>
            </label>
          ))}
        </fieldset>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={buttonClass('secondary', 'md', isDark)}>{t('board.cancel')}</button>
          <button type="submit" disabled={!usable} className={buttonClass('primary', 'md', isDark)}>{t('board.dashboards.create')}</button>
        </div>
      </form>
    </Modal>
  );
}
