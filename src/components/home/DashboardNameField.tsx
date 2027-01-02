/** The name box shared by the dialogs that name a dashboard. It says so when the name is taken; `usableDashboardName` decides. */
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import { getInputClass } from '../ui/formClasses';
import { DASHBOARD_NAME_MAX, nameTaken, type DashboardState } from './homeDashboards';

export function DashboardNameField({ state, value, exceptId, onChange }: {
  state: DashboardState;
  value: string;
  /** The dashboard being renamed, which may keep its own name. */
  exceptId?: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation('home');
  const { isDark } = useTheme();
  const taken = nameTaken(state, value, exceptId);
  return (
    <>
      <label className="block text-xs font-medium text-slate-500">
        {t('board.dashboards.nameLabel')}
        <input
          type="text"
          value={value}
          maxLength={DASHBOARD_NAME_MAX}
          onChange={event => onChange(event.target.value)}
          aria-invalid={taken}
          className={`${getInputClass(isDark)} mt-1`}
          autoFocus
          onFocus={event => event.currentTarget.select()}
        />
      </label>
      {taken && <p role="alert" className="mt-2 text-xs text-red-400">{t('board.dashboards.taken')}</p>}
    </>
  );
}
