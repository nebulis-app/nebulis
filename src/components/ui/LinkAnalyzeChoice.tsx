import { useTranslation } from 'react-i18next';
import { Checkbox } from './Checkbox';

/**
 * "Measure this folder's sub-frames at night". Shared by the link wizard's last screen and the Linked folders edit
 * dialog, like LinkRefreshChoice. Controlled: the caller owns `checked`.
 */
export function LinkAnalyzeChoice({ checked, onChange, isDark, disabled = false }: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  isDark: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation('library');
  const border = isDark ? 'border-slate-800' : 'border-slate-200';
  return (
    <Checkbox
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      className={`!min-h-0 !items-start !gap-3 rounded-xl border p-3.5 !text-sm ${border} ${
        isDark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-50'
      }`}
    >
      <span className="min-w-0">
        <span className={`block text-sm font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{t('linkFolderWizard.analyzeFrames')}</span>
        <span className={`block text-xs mt-0.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('linkFolderWizard.analyzeFramesHint')}</span>
      </span>
    </Checkbox>
  );
}
