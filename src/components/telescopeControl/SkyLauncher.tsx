import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink, Globe2 } from 'lucide-react';
import { buttonClasses } from './styles';
import { setUiSetting } from '../../lib/uiSettings';

const ACK_KEY = 'nebulis_sky_view_ack';
const STELLARIUM_WEB = 'https://stellarium-web.org';

/** Whether this browser has read the notice. It is per browser: the sky data loads through the page opened here. */
function acknowledged(): boolean {
  try {
    return localStorage.getItem(ACK_KEY) === '1';
  } catch {
    return false;
  }
}

interface Props {
  isDark: boolean;
  onLaunch: () => void;
}

/**
 * The Sky tab of the mission card. The first time, it says what the sky view is, that its data loads from Stellarium as you browse, and who
 * makes it, and asks for a click to carry on. After that the tab is one button, with the credit line still under it and the notice a click
 * away. The sky view itself is `SkyViewModal`.
 */
export function SkyLauncher({ isDark, onLaunch }: Props) {
  const { t } = useTranslation('settings');
  const [ack, setAck] = useState(acknowledged);
  const [reading, setReading] = useState(false);
  const showNotice = !ack || reading;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';

  const acknowledge = () => {
    try { setUiSetting(ACK_KEY, '1'); } catch { /* it asks again next visit, which is harmless */ }
    setAck(true);
    setReading(false);
  };

  return (
    <div className="space-y-3 p-3">
      <div className="flex items-center gap-2">
        <Globe2 className="h-4 w-4 shrink-0 text-accent-500" aria-hidden="true" />
        <h3 className="font-display text-sm font-semibold">{t('telescopeControl.skyLauncher.title')}</h3>
      </div>

      {showNotice && (
        <div className="space-y-2 text-sm">
          <p>{t('telescopeControl.skyLauncher.intro')}</p>
          <ul className={`list-disc space-y-1.5 pl-5 text-xs ${muted}`}>
            <li>{t('telescopeControl.skyLauncher.use')}</li>
            <li>{t('telescopeControl.skyLauncher.data')}</li>
            <li>{t('telescopeControl.skyLauncher.credit')}</li>
          </ul>
        </div>
      )}

      {ack ? (
        <button type="button" className={`${buttonClasses(isDark, 'accent')} w-full`} onClick={onLaunch}>
          <Globe2 className="h-4 w-4" aria-hidden="true" />
          {t('telescopeControl.skyLauncher.launch')}
        </button>
      ) : (
        <button type="button" className={`${buttonClasses(isDark, 'accent')} w-full`} onClick={acknowledge}>
          {t('telescopeControl.skyLauncher.ack')}
        </button>
      )}

      <div className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs ${muted}`}>
        <a href={STELLARIUM_WEB} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline decoration-dotted underline-offset-2 transition hover:text-accent-500">
          {t('telescopeControl.skyLauncher.powered')}
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
        {ack && (
          <button type="button" aria-expanded={reading} onClick={() => setReading(open => !open)} className="underline decoration-dotted underline-offset-2 transition hover:text-accent-500">
            {t('telescopeControl.skyLauncher.howItWorks')}
          </button>
        )}
      </div>
    </div>
  );
}
