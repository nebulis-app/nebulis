import { useTranslation } from 'react-i18next';
import type { Settings as SettingsType } from '../../types';
import { Row, WholeNumberInput, getInputClass } from './SettingsUI';

/** Dark/bias validity, shown inside the Calibrations card in the Telescopes pane. */
export function CalibrationValidityRow({
  isDark,
  form,
  setForm,
}: {
  isDark: boolean;
  form: Partial<SettingsType>;
  setForm: React.Dispatch<React.SetStateAction<Partial<SettingsType>>>;
}) {
  const { t } = useTranslation('settings');

  return (
    <Row
        label={t('librarySection.calibration.expiryDays.label')}
        description={t('librarySection.calibration.expiryDays.description')}
        isDark={isDark}
      >
        <div className="flex items-center gap-2">
          <WholeNumberInput
            label={t('librarySection.calibration.expiryDays.label')}
            min={1}
            max={1800}
            fallback={180}
            value={form.calibrationExpiryDays ?? 180}
            onChange={n => setForm(f => ({ ...f, calibrationExpiryDays: n }))}
            className={`${getInputClass(isDark)} !w-20`}
          />
          <span className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            {t('librarySection.calibration.expiryDays.unit')}
          </span>
        </div>
    </Row>
  );
}
