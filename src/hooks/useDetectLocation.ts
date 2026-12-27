import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { updateSettings } from '../lib/api/settings';

export type DetectLocationStatus = 'idle' | 'detecting' | 'saving' | 'success' | 'error';

/** Whether this browser will answer at all: geolocation only works on https:// or http://localhost. */
export function canDetectLocation(): boolean {
  return window.isSecureContext && Boolean(navigator.geolocation);
}

/**
 * Reads the position from the browser and saves it as the observing location. Writes through to the default observing
 * site server-side (see routes/settings.ts), so both legacy settings readers and the sites-aware pages are refreshed.
 */
export function useDetectLocation(invalidateKeys: readonly (readonly unknown[])[] = []) {
  const { t } = useTranslation('common');
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<DetectLocationStatus>('idle');
  const [errorMsg, setErrorMsg] = useState('');

  function detect() {
    if (!navigator.geolocation) {
      setStatus('error');
      setErrorMsg(t('locationPrompt.geolocationUnsupported'));
      return;
    }
    // If the page was opened over a LAN IP or .local hostname, the browser silently rejects the request with
    // POSITION_UNAVAILABLE, which is opaque without context.
    if (!window.isSecureContext) {
      setStatus('error');
      setErrorMsg(t('locationPrompt.insecureContext', { host: window.location.host }));
      return;
    }
    setStatus('detecting');
    setErrorMsg('');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Math.round(pos.coords.latitude * 10000) / 10000;
        const lon = Math.round(pos.coords.longitude * 10000) / 10000;
        setStatus('saving');
        try {
          await updateSettings({ latitude: lat, longitude: lon });
          // Forecast and planner always, so both pages update when the location changes.
          for (const queryKey of [['settings'], ['sites'], ['active-site'], ['forecast'], ['planner-tonight'], ...invalidateKeys]) {
            await queryClient.invalidateQueries({ queryKey });
          }
          setStatus('success');
        } catch (e) {
          setStatus('error');
          setErrorMsg(e instanceof Error ? e.message : t('locationPrompt.saveFailed'));
        }
      },
      (err) => {
        setStatus('error');
        const isMac = /Mac/i.test(navigator.platform);
        setErrorMsg(
          err.code === 1
            ? t('locationPrompt.accessDenied')
            : err.code === 2
              ? isMac
                ? t('locationPrompt.unavailableMac')
                : t('locationPrompt.unavailableOther')
              : t('locationPrompt.timedOut'),
        );
      },
      { timeout: 15000, maximumAge: 300000, enableHighAccuracy: false },
    );
  }

  return { status, errorMsg, detect, detecting: status === 'detecting' || status === 'saving' };
}
