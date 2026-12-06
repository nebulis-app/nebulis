import { Clock, Image, FileText, Film } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Select } from '../ui/Select';
import { CheckOption, OptionList, StepHeading } from './OnboardingParts';

const INTERVAL_OPTIONS = [
  { value: 0, labelKey: 'step3.interval.manual' },
  { value: 5, labelKey: 'step3.interval.every5' },
  { value: 15, labelKey: 'step3.interval.every15' },
  { value: 60, labelKey: 'step3.interval.everyHour' },
  { value: 360, labelKey: 'step3.interval.every6Hours' },
] as const;

export { INTERVAL_OPTIONS };

/** A new install checks the telescope every hour. Manual only is still one choice away, and it is what
 *  a person gets by turning this off later in Settings. */
export const DEFAULT_IMPORT_INTERVAL_MINUTES = 60;

interface OnboardingStep3Props {
  autoImportInterval: number;
  importJpg: boolean;
  importFits: boolean;
  importSubFrames: boolean;
  isDark: boolean;
  labelClass: string;
  helperClass: string;
  onAutoImportIntervalChange: (value: number) => void;
  onImportJpgChange: (value: boolean) => void;
  onImportFitsChange: (value: boolean) => void;
  onImportSubFramesChange: (value: boolean) => void;
}

/** How often to check, and what to bring in. The storage choice and the catalog download moved to their
 *  own step; the sub-frame size warning is a line under the option, always visible, so ticking it never
 *  makes the form jump. */
export function OnboardingStep3({
  autoImportInterval,
  importJpg,
  importFits,
  importSubFrames,
  isDark,
  labelClass,
  helperClass,
  onAutoImportIntervalChange,
  onImportJpgChange,
  onImportFitsChange,
  onImportSubFramesChange,
}: OnboardingStep3Props) {
  const { t } = useTranslation('onboarding');
  return (
    <>
      <StepHeading icon={Clock} title={t('step3.heading')} subtitle={t('step3.subheading')} isDark={isDark} />

      <div>
        <label htmlFor="onboarding-interval" className={labelClass}>{t('step3.importFrequencyLabel')}</label>
        <Select
          id="onboarding-interval"
          value={autoImportInterval}
          onChange={e => onAutoImportIntervalChange(Number(e.target.value))}
          isDark={isDark}
        >
          {INTERVAL_OPTIONS.map(opt => (
            <option key={opt.value} value={opt.value}>{t(opt.labelKey)}</option>
          ))}
        </Select>
        <p className={helperClass}>{t('step3.importFrequencyHelp')}</p>
      </div>

      <div>
        <span className={labelClass}>{t('step3.backupOptionsLabel')}</span>
        <OptionList isDark={isDark}>
          <CheckOption
            checked={importJpg}
            onChange={onImportJpgChange}
            icon={Image}
            label={t('step3.stackedImagesLabel')}
            description={t('step3.stackedImagesDescription')}
            isDark={isDark}
          />
          <CheckOption
            checked={importFits}
            onChange={onImportFitsChange}
            icon={FileText}
            label={t('step3.fitsFilesLabel')}
            description={t('step3.fitsFilesDescription')}
            isDark={isDark}
          />
          <CheckOption
            checked={importSubFrames}
            onChange={onImportSubFramesChange}
            icon={Film}
            label={t('step3.subframesLabel')}
            description={t('step3.subframesDescription')}
            isDark={isDark}
          />
        </OptionList>
      </div>
    </>
  );
}
