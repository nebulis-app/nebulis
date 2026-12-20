/**
 * Forecast against reality on a night's page (jjmartres/nebulis#104): what the day-ahead forecast said for the hours
 * this night was imaged, beside what the frames saw. The forecast the Forecast page uses and the model that does best
 * at the site, from the same GET /forecast/verification the Forecast page's reliability card reads. Nothing shows for
 * a night without frames in the archive's years, or on a server without the route.
 */
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import { getForecastVerification } from '../../lib/api/planner';
import { nightVerdict } from '../../lib/forecastVerification';

export function ForecastVsFrames({ night, siteId }: { night: string; siteId: string | null }) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const { data } = useQuery({
    queryKey: ['forecast-verification', siteId],
    queryFn: () => getForecastVerification(siteId),
    staleTime: 30 * 60_000,
    retry: false,
  });
  const v = nightVerdict(data, night);
  if (!v || v.forecasts.length === 0) return null;
  const tag = (f: { used: boolean; best: boolean }) =>
    [f.used ? t('observationDetail.conditionsPanel.vsFramesUsed') : null, f.best ? t('observationDetail.conditionsPanel.vsFramesBest') : null].filter(Boolean).join(', ');
  return (
    <div className={`mt-4 border-t pt-4 text-[0.8125rem] ${isDark ? 'border-slate-800 text-slate-300' : 'border-slate-100 text-slate-600'}`}>
      <div className={`text-[0.6875rem] font-medium ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
        {t('observationDetail.conditionsPanel.vsFramesTitle')}
      </div>
      <p className="mt-1">
        {t('observationDetail.conditionsPanel.vsFramesForecast', {
          list: v.forecasts.map(f => `${f.label} ${f.cloud}%${tag(f) ? ` (${tag(f)})` : ''}`).join(' · '),
        })}
      </p>
      <p>{t('observationDetail.conditionsPanel.vsFramesGot', { cloudy: v.cloudy, count: v.hours })}</p>
    </div>
  );
}
