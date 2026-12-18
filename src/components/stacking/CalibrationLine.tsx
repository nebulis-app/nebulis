import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import type { StackCalibration } from '../../lib/api/stacks';

/** `Darks: matched  Flats: none found  Bias: not needed`. What is missing stands out; nothing stops because of it. */
export function CalibrationLine({ calibration }: { calibration: StackCalibration }) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const warn = isDark ? 'text-amber-400' : 'text-amber-700';
  return (
    <span className={`flex flex-wrap gap-x-4 gap-y-0.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
      {(['dark', 'flat', 'bias'] as const).map(kind => {
        const match = calibration[kind];
        return (
          <span key={kind} className={match === 'missing' || match === 'partial' ? warn : ''}>
            {t('stacking.calibration', { kind: t(`stackingExport.row.${kind}`), state: t(`stacking.match.${match}`) })}
          </span>
        );
      })}
    </span>
  );
}
