import { Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/**
 * What an object tile shows when it has no picture to load: the one fallback for Library cards, the Retrospective grid
 * and the catalog boards. The tile's own background stays behind it, so it reads as "not imaged yet", not as an error.
 */
export function NoPicture({ small = false, className = '' }: { small?: boolean; className?: string }) {
  const { t } = useTranslation('common');
  return (
    <div className={`flex h-full w-full flex-col items-center justify-center gap-1.5 px-2 text-center text-slate-500 ${className}`}>
      <Sparkles className={`${small ? 'h-5 w-5' : 'h-6 w-6 sm:h-8 sm:w-8'} text-accent-500/40`} aria-hidden="true" />
      <span className={`font-medium ${small ? 'text-[0.6875rem]' : 'text-xs sm:text-sm'}`}>{t('noPicture')}</span>
    </div>
  );
}
