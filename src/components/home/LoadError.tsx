import { useTranslation } from 'react-i18next';
import { RefreshCw } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { buttonClass } from '../ui/buttonClass';

/** What a widget shows when its request failed. An empty state would claim there is nothing, which is a different fact. */
export function LoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation('home');
  const { isDark } = useTheme();
  return (
    <div className="flex h-full flex-wrap content-center items-center gap-2 text-[0.6875rem] text-slate-500">
      <span>{t('widgets.loadError')}</span>
      <button type="button" onClick={onRetry} className={`${buttonClass('secondary', 'sm', isDark)} pointer-coarse:min-h-9 pointer-coarse:min-w-9`}>
        <RefreshCw className="h-3 w-3" /> {t('hero.retry')}
      </button>
    </div>
  );
}
