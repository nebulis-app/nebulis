import { Coffee, Compass, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../hooks/useTheme';

/** The profile menu's rows for things that used to open by themselves. Same row style as MobileAppsSection above them. */
export function ProfileMenuLinks({ onSupport, onWhatsNew, onTour }: { onSupport: () => void; onWhatsNew?: () => void; onTour: () => void }) {
  const { isDark, isNight, isSpace } = useTheme();
  const { t } = useTranslation('common');

  const border = isNight ? 'border-[#2a0808]' : isSpace ? 'border-[#1e1a40]' : isDark ? 'border-slate-800' : 'border-slate-100';
  const row = `w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left text-sm transition ${
    isNight
      ? 'text-red-600 hover:bg-red-950/30 hover:text-red-400'
      : isDark
        ? 'text-slate-300 hover:bg-slate-800'
        : 'text-slate-600 hover:bg-slate-50'
  }`;
  const icon = `w-4 h-4 shrink-0 ${isNight ? 'text-red-500' : isDark ? 'text-accent-400' : 'text-accent-600'}`;

  return (
    <div className={`border-t px-3 py-2 ${border}`}>
      <button type="button" onClick={onSupport} className={row}><Coffee className={icon} />{t('layout.supportNebulis')}</button>
      {onWhatsNew && <button type="button" onClick={onWhatsNew} className={row}><Sparkles className={icon} />{t('layout.whatsNew')}</button>}
      <button type="button" onClick={onTour} className={row}><Compass className={icon} />{t('layout.takeTour')}</button>
    </div>
  );
}
