import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import { segment, segmentGroup } from '../filters/selection';
import { Tip } from '../ui/Tip';
import type { AutoLook } from './autoPlan';

/** Which look Auto process gives the picture. */
export function LookSwitch({ look, onLook, disabled }: { look: AutoLook; onLook: (look: AutoLook) => void; disabled: boolean }) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  return (
    <Tip text={t('edit.lookTip')} className="inline-flex">
      <div role="group" aria-label={t('edit.look')} className={segmentGroup(isDark)}>
        {(['natural', 'vivid'] as const).map(id => (
          <button key={id} type="button" aria-pressed={look === id} disabled={disabled} onClick={() => onLook(id)} className={segment(isDark, look === id)}>
            {t(`edit.look_${id}`)}
          </button>
        ))}
      </div>
    </Tip>
  );
}
