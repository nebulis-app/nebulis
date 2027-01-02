import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useTheme } from '../../hooks/useTheme';
import { getObjectBest } from '../../lib/api/explore';
import { getBestSettings } from '../../lib/api/planner';
import { Fact, FactGrid } from '../ui/Panel';
import { BestReasons } from './BestReasons';

/**
 * Why this object ranks as it does tonight, and the hours already on it, sub-frames apart from time known only from
 * stacks. Nothing when the night gives it nothing, or on a server that does not rank.
 */
export function ObjectBest({ objectId, siteId, forceDark = false, className = '' }: {
  objectId: string; siteId: string | null; forceDark?: boolean; className?: string;
}) {
  const { t, i18n } = useTranslation('planner');
  const { isDark: themeDark } = useTheme();
  const isDark = forceDark || themeDark;
  const answer = useQuery({ queryKey: ['object-best', objectId, siteId], queryFn: () => getObjectBest(objectId, siteId), staleTime: 60_000 });
  const settings = useQuery({ queryKey: ['best-settings'], queryFn: getBestSettings, staleTime: 60_000 });
  const best = answer.data?.best;
  if (!best) return null;

  const { measured, estimated } = best.haveHours;
  const hours = (n: number) => t('best.hours', { hours: new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }).format(n) });
  return (
    <div className={`space-y-3 ${className}`}>
      <BestReasons best={best} className={`text-xs ${isDark ? 'text-slate-300' : 'text-slate-600'}`} />
      {measured + estimated >= 0.1 && (
        <div>
        <h3 className={`mb-2 text-xs font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{t('best.goodSoFar')}</h3>
        <FactGrid>
          <Fact forceDark={forceDark} label={t('best.subFrames')} value={hours(measured)} />
          {estimated >= 0.1 && <Fact forceDark={forceDark} label={t('best.stackedOnly')} value={hours(estimated)} />}
          {!best.finished && <Fact forceDark={forceDark} label={t('best.stillToGo')} value={hours(best.leftHours)} />}
        </FactGrid>
        <p className={`mt-2 text-[0.6875rem] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('best.goodNote')}</p>
        </div>
      )}
      {estimated >= 0.1 && !best.finished && settings.data?.settings.countStacked === false && (
        <Link to="/settings?tab=planner" className={`inline-block text-xs underline hover:text-accent-500 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          {t('best.countStackedLink')}
        </Link>
      )}
    </div>
  );
}
