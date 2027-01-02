import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ControlZoneContext, useControlClock } from '../../hooks/useControlClock';
import { useTonightsBlocks } from '../../hooks/useTonightsBlocks';
import { getActiveSite } from '../../lib/api/sites';
import { formatDateTime } from '../../lib/formatLocale';

export function ControlClockProvider({ children }: { children: ReactNode }) {
  const { data: site } = useQuery({ queryKey: ['active-site'], queryFn: getActiveSite, staleTime: 60_000 });
  // The server's zone first: it works one out from the coordinates when the site names none.
  const zone = useTonightsBlocks(true).timeZone ?? (site?.timezone || undefined);
  return <ControlZoneContext.Provider value={zone}>{children}</ControlZoneContext.Provider>;
}

/** Says whose time the page shows, and only when it is not the viewer's own. */
export function ControlZoneNote({ className = '' }: { className?: string }) {
  const { t, i18n } = useTranslation('settings');
  const { zone } = useControlClock();
  if (!zone) return null;
  const now = new Date();
  if (formatDateTime(now, undefined, zone) === formatDateTime(now)) return null;
  let name: string | undefined;
  try {
    name = new Intl.DateTimeFormat(i18n.language, { timeZone: zone, timeZoneName: 'short' }).formatToParts(now).find(p => p.type === 'timeZoneName')?.value;
  } catch {
    return null;
  }
  return name ? <span className={`whitespace-nowrap text-xs ${className}`}>{t('telescopeControl.bar.siteTime', { zone: name })}</span> : null;
}
