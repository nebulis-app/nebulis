import { useId } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { listTelescopes } from '../../lib/api/telescopes';
import { formatFocal } from '../../lib/rigLabel';
import { Select } from './Select';

/** "Captured with": which telescope took these pictures, and with which optics. Used when importing,
 *  when linking, and on a folder already linked. '' is "not sure" and "detect". */
export function CapturedWithChoice({ telescopeId, opticalConfigId, onChange, linking, isDark, disabled }: {
  telescopeId: string;
  opticalConfigId: string;
  onChange: (telescopeId: string, opticalConfigId: string) => void;
  linking: boolean;
  isDark: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation('library');
  const id = useId();
  const { data: telescopes } = useQuery({ queryKey: ['telescopes'], queryFn: listTelescopes, staleTime: 30_000 });
  // A telescope archived since it was picked stays listed, so the field does not read as "not sure".
  const choices = (telescopes ?? []).filter(scope => !scope.archivedAt || scope.id === telescopeId);
  const configs = choices.find(scope => scope.id === telescopeId)?.opticalConfigs ?? [];
  const labelCls = `text-sm font-medium ${isDark ? 'text-slate-200' : 'text-slate-700'}`;
  const hintCls = `text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`;

  return (
    <>
      <div className="space-y-1.5">
        <label htmlFor={`${id}-scope`} className={labelCls}>{t('importModal.capturedWith')}</label>
        <Select id={`${id}-scope`} value={telescopeId} onChange={e => onChange(e.target.value, '')} isDark={isDark} disabled={disabled}>
          <option value="">{t('importModal.notSureMixedSources')}</option>
          {choices.map(scope => <option key={scope.id} value={scope.id}>{scope.name}</option>)}
        </Select>
        <p className={hintCls}>
          {linking && telescopeId
            ? t('importModal.capturedWithNoticeLink', { option: t('importModal.notSureMixedSources') })
            : t(linking ? 'importModal.capturedWithHintLink' : 'importModal.capturedWithHint')}
        </p>
      </div>
      {configs.length > 0 && (
        <div className="space-y-1.5">
          <label htmlFor={`${id}-optics`} className={labelCls}>{t('importModal.opticalTrain')}</label>
          <Select id={`${id}-optics`} value={opticalConfigId} onChange={e => onChange(telescopeId, e.target.value)} isDark={isDark} disabled={disabled}>
            <option value="">{t('importModal.opticalTrainAuto')}</option>
            {configs.map(c => <option key={c.id} value={c.id}>{`${c.name} · ${formatFocal(c.focalLengthMm)}`}</option>)}
          </Select>
          <p className={hintCls}>{t('importModal.opticalTrainHint')}</p>
        </div>
      )}
    </>
  );
}
