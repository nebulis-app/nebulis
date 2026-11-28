import { useTranslation } from 'react-i18next';
import { QrCode, Tv } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { StoreLinks } from './StoreIcons';

/**
 * The "Mobile & TV apps" part of the profile menu: quick actions for the two
 * device-pairing flows (QR for phones/tablets, short code for Apple TV) that
 * otherwise live buried in Settings > Devices. The QR row carries App Store and
 * Google Play icon links for people who still need the app. It used to be a "Mobile" button of its own in the nav bar.
 *
 * The two pairing modals are opened through the callbacks and rendered by the
 * caller, not here: this section lives inside a dropdown that unmounts when it
 * closes, which would take an open modal with it.
 */
export function MobileAppsSection({ onConnect, onEnterCode }: { onConnect: () => void; onEnterCode: () => void }) {
  const { isDark, isNight, isSpace } = useTheme();
  const { t } = useTranslation('common');

  const border = isNight ? 'border-[#2a0808]' : isSpace ? 'border-[#1e1a40]' : isDark ? 'border-slate-800' : 'border-slate-100';
  const heading = `px-4 pt-2.5 pb-1 text-[0.625rem] font-semibold ${isNight ? 'text-red-900' : isDark ? 'text-slate-600' : 'text-slate-400'}`;
  const row = `w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left text-sm transition ${
    isNight
      ? 'text-red-600 hover:bg-red-950/30 hover:text-red-400'
      : isDark
        ? 'text-slate-300 hover:bg-slate-800'
        : 'text-slate-600 hover:bg-slate-50'
  }`;
  const accentIcon = `w-4 h-4 shrink-0 ${isNight ? 'text-red-500' : isDark ? 'text-accent-400' : 'text-accent-600'}`;
  const storeBtn = `w-8 h-8 shrink-0 flex items-center justify-center rounded-lg transition ${
    isNight
      ? 'text-red-700 hover:bg-red-950/30 hover:text-red-400'
      : isDark
        ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
        : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700'
  }`;
  // The pairing rows carry a second line saying what each is for.
  const hint = `block text-xs font-normal ${isNight ? 'text-red-900' : isDark ? 'text-slate-500' : 'text-slate-400'}`;

  return (
    <div className={`border-t ${border}`} title={t('mobileMenu.title')}>
      <p className={heading}>{t('mobileMenu.connectYourDevice')}</p>
      <div className="px-3 pb-2">
        <div className="flex items-center gap-1">
          <button type="button" onClick={onConnect} className={`${row} flex-1 min-w-0`}>
            <QrCode className={accentIcon} />
            <span className="min-w-0">
              {t('mobileMenu.scanQrCode')}
              <span className={hint}>{t('mobileMenu.connectPhoneOrTablet')}</span>
            </span>
          </button>
          <StoreLinks iconOnly buttonClass={storeBtn} />
        </div>
        <button type="button" onClick={onEnterCode} className={row}>
          <Tv className={accentIcon} />
          <span className="min-w-0">
            {t('mobileMenu.enterCode')}
            <span className={hint}>{t('mobileMenu.addAppleTv')}</span>
          </span>
        </button>
      </div>
    </div>
  );
}
