import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { MapPin, CheckCircle2, AlertCircle } from 'lucide-react';
import { useDetectLocation } from '../hooks/useDetectLocation';

/** Empty-state prompt shown on Planner / Forecast when the observer location
 *  isn't set. Detects via the browser geolocation API and persists to app
 *  settings — so any page reading `settings.latitude/longitude` updates. */
export function LocationPrompt({
  isDark,
  isNight,
  isSpace,
  subText,
  description,
  invalidateKeys = [],
}: {
  isDark: boolean;
  isNight: boolean;
  isSpace: boolean;
  subText: string;
  description?: string;
  /** Extra query keys to invalidate after saving (page-specific data). */
  invalidateKeys?: readonly (readonly unknown[])[];
}) {
  const { t } = useTranslation('common');
  const { status, errorMsg, detect, detecting } = useDetectLocation(invalidateKeys);

  const effectiveDescription = description ?? t('locationPrompt.defaultDescription');

  return (
    <div className="flex flex-col items-center justify-center py-24 gap-4 text-center">
      <MapPin className={`w-12 h-12 ${subText}`} />
      <h2 className={`text-xl font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>{t('locationPrompt.title')}</h2>
      <p className={`max-w-md ${subText}`}>
        {effectiveDescription}
      </p>
      <button
        type="button"
        onClick={detect}
        disabled={detecting}
        className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium transition disabled:opacity-50 ${
          isNight ? 'bg-red-950/40 text-red-400 hover:bg-red-950/60'
            : isSpace ? 'bg-violet-900/30 text-violet-300 hover:bg-violet-900/50'
              : 'bg-action text-action-ink hover:bg-action-hover'
        }`}
      >
        <MapPin className="w-4 h-4" />
        {status === 'detecting' ? t('locationPrompt.detecting')
          : status === 'saving' ? t('locationPrompt.saving')
            : t('locationPrompt.useCurrentLocation')}
      </button>
      {status === 'success' && (
        <span className="text-sm text-emerald-500 flex items-center gap-1.5">
          <CheckCircle2 className="w-4 h-4" /> {t('locationPrompt.locationSaved')}
        </span>
      )}
      {status === 'error' && (
        <span className="text-sm text-red-400 flex items-center gap-1.5 max-w-md">
          <AlertCircle className="w-4 h-4 shrink-0" /> {errorMsg}
        </span>
      )}
      <Link to="/settings" className={`text-xs ${subText} hover:underline`}>
        {t('locationPrompt.setManuallyLink')}
      </Link>
    </div>
  );
}
