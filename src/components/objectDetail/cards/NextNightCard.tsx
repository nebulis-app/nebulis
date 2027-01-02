import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useOutlook } from '../../../hooks/useOutlook';
import { useTheme } from '../../../hooks/useTheme';
import { getNextGoodNights } from '../../../lib/api/explore';
import { getForecastForSite } from '../../../lib/api/planner';
import type { ObservingSite } from '../../../lib/api/sites';
import { formatDuration } from '../../../lib/captureMetrics';
import { formatDate } from '../../../lib/formatLocale';
import { nightRows } from '../../../lib/nightRows';
import { dateFromKey } from '../../../lib/nightWindow';
import { localDateKey } from '../../../lib/forecastNights';
import { moonOverNight, nextObjectNight } from '../../../lib/objectNights';
import { formatHm } from '../../../lib/timeFormat';
import { Button } from '../../ui/Button';
import { QueryFailure } from '../../ui/QueryFailure';
import { SideCard } from './SideCard';

/** The next night the Forecast page calls good that also has this object up. Tonight has its own card in the banner. */
export function NextNightCard({ catalogId, site }: { catalogId: string; site: ObservingSite & { latitude: number; longitude: number } }) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const navigate = useNavigate();
  const forecast = useQuery({ queryKey: ['forecast', site.id], queryFn: () => getForecastForSite(site.id), staleTime: 600_000 });
  const nights = useQuery({
    queryKey: ['next-good-nights', catalogId, site.id],
    queryFn: () => getNextGoodNights(catalogId, { siteId: site.id, days: 7 }),
    staleTime: 600_000,
  });
  const outlook = useOutlook(site.id);

  const quiet = `text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`;
  const title = t('objectDetail.cards.nextNight');
  const ratings = Array.isArray(forecast.data?.nightRatings) ? forecast.data.nightRatings : null;
  const ahead = Array.isArray(nights.data?.nights) ? nights.data.nights : null;
  if (forecast.isError || nights.isError) {
    return <SideCard title={title}><QueryFailure queries={[forecast, nights]} compact /></SideCard>;
  }
  if (forecast.isLoading || nights.isLoading || outlook.isLoading) {
    return <SideCard title={title} summary={t('objectDetail.cards.checking')}><p className={quiet} role="status">{t('objectDetail.cards.checking')}</p></SideCard>;
  }
  if (!forecast.data || !ratings || !ahead) return null;

  const timeZone = forecast.data.timezone || site.timezone || undefined;
  const sunset = Date.parse(forecast.data.tonight?.sunset ?? '');
  const tonight = Number.isNaN(sunset) ? ratings[0]?.date : localDateKey(sunset, timeZone);
  if (!tonight) return null;
  // Only the nights with an hourly forecast have a score, so that is as far as "none" can speak for.
  const rated = ratings.filter(r => r.date > tonight).length;
  if (rated === 0) return null;
  const next = nextObjectNight(nightRows(ratings, outlook.data?.nights ?? [], tonight), ahead, tonight);

  if (!next) {
    const none = t('objectDetail.cards.noNight', { count: rated });
    return (
      <SideCard
        title={title}
        summary={none}
        action={<Button variant="secondary" size="sm" onClick={() => navigate('/forecast')}>{t('objectDetail.cards.forecast')}</Button>}
      >
        <p className={quiet}>{none}</p>
      </SideCard>
    );
  }

  const { row, night } = next;
  const day = formatDate(dateFromKey(row.date), { weekday: 'short', month: 'short', day: 'numeric' });
  const { clearStart, clearEnd } = row.rating ?? {};
  const moon = moonOverNight(new Date(night.nightStart), new Date(night.nightEnd), site.latitude, site.longitude);
  const moonLine = moon.kind === 'rises' ? t('objectDetail.cards.moonRises', { time: formatHm(moon.at, timeZone) })
    : moon.kind === 'sets' ? t('objectDetail.cards.moonSets', { time: formatHm(moon.at, timeZone) })
      : moon.kind === 'up' ? t('objectDetail.cards.moonUp', { percent: night.moonIllumination })
        : t('objectDetail.cards.moonDown');

  return (
    <SideCard
      title={title}
      summary={day}
      action={(
        <Button variant="secondary" size="sm" onClick={() => navigate('/planner', { state: { searchQuery: catalogId, focusDate: row.date } })}>
          {t('objectDetail.cards.planIt')}
        </Button>
      )}
    >
      <p className={`text-base font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{day}</p>
      <p className={`${quiet} mt-0.5`}>
        {[
          clearStart && clearEnd ? t('objectDetail.cards.clear', { from: formatHm(new Date(clearStart), timeZone), to: formatHm(new Date(clearEnd), timeZone) }) : null,
          t('objectDetail.cards.above', { time: formatDuration(Math.round(night.visibleHours * 60) * 60), alt: site.minAlt }),
        ].filter(Boolean).join(' · ')}
      </p>
      <p className={quiet}>{moonLine}</p>
    </SideCard>
  );
}
