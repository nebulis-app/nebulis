import { useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, LocateFixed, MapPin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { fetchLocationInfo } from '../../lib/api/catalog';
import { SiteLocationSearch } from '../settings/SiteEditorModal';
import { Button } from '../ui/Button';
import { InfoNote, StepHeading } from './OnboardingParts';

/** The place picked for the first observing site. */
export interface OnboardingPlace {
  label: string;
  latitude: number;
  longitude: number;
  timezone: string | null;
}

interface OnboardingStepLocationProps {
  isDark: boolean;
  inputClass: string;
  labelClass: string;
  helperClass: string;
  place: OnboardingPlace | null;
  siteName: string;
  /** Saving the site failed; shown so "Continue" can be tried again. */
  saveError: string;
  onPlaceChange: (place: OnboardingPlace | null) => void;
  onSiteNameChange: (name: string) => void;
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;

/**
 * Where the person observes from. It becomes their first (default) observing site, which the forecast,
 * Tonight and the planner read. The step can be skipped: a site can be added later in Settings → Sky.
 *
 * Searching by place name is the main path. "Use my location" is the extra, because browsers only
 * allow it on HTTPS or localhost, so it fails on a Docker or NAS install reached over plain http.
 */
export function OnboardingStepLocation({
  isDark,
  inputClass,
  labelClass,
  helperClass,
  place,
  siteName,
  saveError,
  onPlaceChange,
  onSiteNameChange,
}: OnboardingStepLocationProps) {
  const { t } = useTranslation('onboarding');
  const [query, setQuery] = useState<string | null>(null);
  const [detect, setDetect] = useState<'idle' | 'detecting' | 'error'>('idle');
  const [detectError, setDetectError] = useState('');

  function clearPlace() {
    onPlaceChange(null);
    setQuery(null);
    setDetect('idle');
    setDetectError('');
  }

  function useMyLocation() {
    if (!navigator.geolocation) {
      setDetect('error');
      setDetectError(t('location.geolocationUnsupported'));
      return;
    }
    setDetect('detecting');
    navigator.geolocation.getCurrentPosition(
      async pos => {
        const latitude = round4(pos.coords.latitude);
        const longitude = round4(pos.coords.longitude);
        const info = await fetchLocationInfo(latitude, longitude);
        const label = info.city ?? `${latitude}, ${longitude}`;
        onPlaceChange({ label, latitude, longitude, timezone: info.timezone });
        setQuery(label);
        setDetect('idle');
      },
      err => {
        setDetect('error');
        setDetectError(
          err.code === 1
            ? t('location.geolocationDenied')
            : err.code === 2
              ? t('location.geolocationUnavailable')
              : t('location.geolocationTimedOut'),
        );
      },
      { timeout: 10000, maximumAge: 300000 },
    );
  }

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <>
      <StepHeading icon={MapPin} title={t('location.heading')} subtitle={t('location.subheading')} isDark={isDark} />

      <SiteLocationSearch
        isDark={isDark}
        savedName={place?.label ?? ''}
        query={query}
        setQuery={setQuery}
        onClear={clearPlace}
        onSelect={r =>
          onPlaceChange({
            label: r.label,
            latitude: round4(r.latitude),
            longitude: round4(r.longitude),
            timezone: r.timezone,
          })
        }
      />

      <div>
        <Button variant="secondary" size="sm" onClick={useMyLocation} disabled={detect === 'detecting'}>
          {detect === 'detecting' ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <LocateFixed className="h-4 w-4" aria-hidden="true" />
          )}
          {t('location.useMyLocation')}
        </Button>
        {detect === 'error' && (
          <p className="mt-2 flex items-start gap-1.5 text-xs text-red-400" role="alert">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {detectError}
          </p>
        )}
      </div>

      {place && (
        <div
          className={`flex items-center gap-3 rounded-xl border px-3.5 py-3 ${
            isDark ? 'border-slate-800 bg-slate-800/40' : 'border-slate-200 bg-slate-50'
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" aria-hidden="true" />
          <div className="min-w-0">
            <p className={`truncate text-sm ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>{place.label}</p>
            <p className={`text-xs tabular-nums ${muted}`}>
              {place.latitude.toFixed(4)}, {place.longitude.toFixed(4)}
              {place.timezone ? ` · ${place.timezone}` : ''}
            </p>
          </div>
        </div>
      )}

      <div>
        <label htmlFor="onboarding-site-name" className={labelClass}>
          {t('location.nameLabel')} <span className={`font-normal ${muted}`}>{t('step2.optional')}</span>
        </label>
        <input
          id="onboarding-site-name"
          type="text"
          className={inputClass}
          placeholder={t('location.namePlaceholder')}
          value={siteName}
          onChange={e => onSiteNameChange(e.target.value)}
        />
        <p className={helperClass}>{t('location.nameHelp')}</p>
      </div>

      {saveError && (
        <p className="flex items-start gap-1.5 text-sm text-red-400" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {saveError}
        </p>
      )}

      <InfoNote isDark={isDark}>{t('location.skipNote')}</InfoNote>
    </>
  );
}
