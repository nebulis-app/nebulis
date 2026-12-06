import { useQuery } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, Clock, HardDrive, Info, MapPin, Telescope, User } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { TELESCOPE_PRESETS, type TelescopeKind } from '../../lib/telescopePresets';
import { getLibraryLocation } from '../../lib/api/storage';
import { INTERVAL_OPTIONS } from './OnboardingStep3';
import { OptionList, StepHeading } from './OnboardingParts';
import type { TestStatus } from './OnboardingStep2';
import { STEP, type StepNumber } from './stepReducer';

interface OnboardingStep4Props {
  username: string;
  /** Name of the observing site saved in the location step; '' when it was skipped. */
  placeLabel: string;
  kind: TelescopeKind | '';
  isLocalKind: boolean;
  telescopeName: string;
  hostname: string;
  localPath: string;
  autoImportInterval: number;
  importJpg: boolean;
  importFits: boolean;
  importSubFrames: boolean;
  prefetchCatalogAssets: boolean;
  testStatus: TestStatus;
  finishError: Error | null;
  isDark: boolean;
  /** Jump back to the step that holds a row's setting. Never offered for the account: it exists already. */
  onEdit: (step: StepNumber) => void;
}

interface SummaryRowProps {
  icon: LucideIcon;
  label: string;
  value: string;
  extra?: string;
  status?: 'connected' | 'untested';
  editStep?: StepNumber;
  onEdit: (step: StepNumber) => void;
  isDark: boolean;
}

function SummaryRow({ icon: Icon, label, value, extra, status, editStep, onEdit, isDark }: SummaryRowProps) {
  const { t } = useTranslation('onboarding');
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  return (
    <div className="flex items-center gap-3 px-3.5 py-3">
      <Icon className={`h-4 w-4 shrink-0 ${muted}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className={`text-[0.6875rem] font-semibold uppercase tracking-[0.12em] ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>{label}</p>
        <p className={`truncate text-sm ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>{value}</p>
        {extra && <p className={`truncate text-xs ${muted}`}>{extra}</p>}
      </div>
      {status === 'connected' && (
        <span className="flex items-center gap-1 text-xs text-emerald-500">
          <CheckCircle2 className="h-3 w-3" aria-hidden="true" /> {t('step4.connected')}
        </span>
      )}
      {status === 'untested' && (
        <span
          className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-[0.08em] ${
            isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-500'
          }`}
        >
          {t('step4.notTested')}
        </span>
      )}
      {editStep !== undefined && (
        <button
          type="button"
          onClick={() => onEdit(editStep)}
          aria-label={`${t('step4.edit')}: ${label}`}
          className={`flex min-h-9 items-center rounded-lg px-2.5 text-[0.8125rem] underline underline-offset-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 ${
            isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          {t('step4.edit')}
        </button>
      )}
    </div>
  );
}

/** Everything the steps add up to, one row per decision, each with a way back to change it. */
export function OnboardingStep4({
  username,
  placeLabel,
  kind,
  isLocalKind,
  telescopeName,
  hostname,
  localPath,
  autoImportInterval,
  importJpg,
  importFits,
  importSubFrames,
  prefetchCatalogAssets,
  testStatus,
  finishError,
  isDark,
  onEdit,
}: OnboardingStep4Props) {
  const { t } = useTranslation('onboarding');
  const { data: locationData } = useQuery({ queryKey: ['library-location'], queryFn: getLibraryLocation });
  const preset = kind ? TELESCOPE_PRESETS[kind] : null;
  const intervalOption = INTERVAL_OPTIONS.find(o => o.value === autoImportInterval);
  const intervalLabel = intervalOption ? t(intervalOption.labelKey) : t('step4.minutesFallback', { count: autoImportInterval });
  const importItems = [
    importJpg && t('step3.stackedImagesLabel'),
    importFits && t('step3.fitsFilesLabel'),
    importSubFrames && t('step3.subframesLabel'),
  ].filter((item): item is string => typeof item === 'string' && item.length > 0);
  const address = isLocalKind ? localPath : hostname;
  const telescopeValue = address && preset ? `${telescopeName.trim() || preset.label} (${address})` : t('step4.notConfigured');
  const unverified = !isLocalKind && testStatus !== 'success' && hostname !== '';

  return (
    <>
      <StepHeading icon={CheckCircle2} title={t('step4.heading')} subtitle={t('step4.subheading')} isDark={isDark} />

      <OptionList isDark={isDark}>
        <SummaryRow icon={User} label={t('step4.adminAccountLabel')} value={username} onEdit={onEdit} isDark={isDark} />
        <SummaryRow
          icon={HardDrive}
          label={t('step4.libraryLabel')}
          value={locationData?.location?.path ?? t('storageChoice.defaultLocation')}
          extra={prefetchCatalogAssets ? t('step4.referenceImages') : undefined}
          editStep={STEP.storage}
          onEdit={onEdit}
          isDark={isDark}
        />
        <SummaryRow
          icon={MapPin}
          label={t('step4.locationLabel')}
          value={placeLabel || t('step4.notConfigured')}
          extra={placeLabel ? undefined : t('step4.locationSkipped')}
          editStep={STEP.location}
          onEdit={onEdit}
          isDark={isDark}
        />
        <SummaryRow
          icon={Telescope}
          label={t('step4.telescopeLabel')}
          value={telescopeValue}
          status={!isLocalKind && testStatus === 'success' ? 'connected' : !isLocalKind && hostname ? 'untested' : undefined}
          editStep={STEP.telescope}
          onEdit={onEdit}
          isDark={isDark}
        />
        <SummaryRow
          icon={Clock}
          label={t('step4.importLabel')}
          value={intervalLabel}
          extra={importItems.length > 0 ? importItems.join(', ') : t('step4.noneSelected')}
          editStep={STEP.import}
          onEdit={onEdit}
          isDark={isDark}
        />
      </OptionList>

      {unverified && (
        <div
          className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-[0.8125rem] leading-relaxed ${
            isDark ? 'border-slate-800 bg-slate-800/40 text-slate-400' : 'border-slate-200 bg-slate-50 text-slate-500'
          }`}
        >
          <Info className={`mt-0.5 h-4 w-4 shrink-0 ${isDark ? 'text-accent-400' : 'text-accent-600'}`} aria-hidden="true" />
          <span>{t('step4.connectionNotVerified')}</span>
        </div>
      )}

      {finishError && (
        <div role="alert" className="flex items-start gap-2 text-sm text-danger-500">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-medium">{t('step4.saveFailed')}</p>
            <p className="text-[0.8125rem]">{t('step4.saveFailedHelp')}</p>
            <details className="mt-1">
              <summary className="cursor-pointer text-xs underline underline-offset-4">{t('step4.showDetails')}</summary>
              <p className="mt-1 break-words text-xs opacity-90">{finishError.message}</p>
            </details>
          </div>
        </div>
      )}
    </>
  );
}
