/**
 * What the forecast said the day before for the hours a night was imaged, beside what the frames saw
 * (GET /forecast/verification). Nothing shows for a night without measured frames, or before the past forecast is in.
 */
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { getForecastVerification } from '../../lib/api/planner';
import { modelName, nightVerdict } from '../../lib/forecastVerification';
import { Fact, FactGrid } from '../ui/Panel';

export function ForecastVsFrames({ night, siteId, className }: { night: string; siteId: string | null; className: string }) {
  const { t } = useTranslation(['observations', 'forecast']);
  const { data } = useQuery({
    queryKey: ['forecast-verification', siteId, night],
    queryFn: () => getForecastVerification(siteId, night),
    staleTime: 30 * 60_000,
    retry: false,
  });
  const v = nightVerdict(data);
  if (!v) return null;
  const cloud = (percent: number) => t('observationDetail.conditionsPanel.vsFramesCloud', { percent });
  return (
    <FactGrid className={className}>
      {v.used !== null && <Fact label={t('observationDetail.conditionsPanel.vsFramesDayBefore')} value={cloud(v.used)} />}
      {v.best && <Fact label={t('observationDetail.conditionsPanel.vsFramesBest')} value={`${modelName(v.best.model, t)}, ${cloud(v.best.cloud)}`} />}
      <Fact
        label={t('observationDetail.conditionsPanel.vsFramesYours')}
        value={t('observationDetail.conditionsPanel.vsFramesCloudy', { cloudy: v.cloudyHours, count: v.hours })}
      />
    </FactGrid>
  );
}
