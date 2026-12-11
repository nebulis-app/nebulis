import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { getActiveSite } from '../../lib/api/sites';
import { altAz } from '../../lib/altaz';
import { compassKey } from '../../lib/compass';

/** How high a picked position is right now and which way to look. Left out without a site location. */
export function PickedPosition({ ra, dec }: { ra: number; dec: number }) {
  const { t } = useTranslation('settings');
  // The eight compass points in words already exist for the ISS passes, in every language.
  const { t: tForecast } = useTranslation('forecast');
  const site = useQuery({ queryKey: ['active-site'], queryFn: getActiveSite, staleTime: 5 * 60_000 });
  // The sky turns while the card sits there, so it is worked out again every half minute.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const lat = site.data?.latitude;
  const lon = site.data?.longitude;
  if (lat == null || lon == null) return null;
  const { alt, az } = altAz(ra, dec, lat, lon, new Date(now));
  return (
    <span className="block truncate text-xs font-medium" data-testid="goto-picked-position">
      {alt > 0 ? t('telescopeControl.goto.solar.up', { altitude: Math.round(alt) }) : t('telescopeControl.goto.solar.down')}
      {' \u00b7 '}{tForecast(`issPasses.compass.${compassKey(az)}`)}
    </span>
  );
}
