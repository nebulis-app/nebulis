/**
 * What is worth knowing before a run starts, for the column that is otherwise empty while the telescope is idle: tonight's plan in a line,
 * and the three best targets right now, each one a tap away from the target form. It sends nothing and moves nothing.
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { MoonStar } from 'lucide-react';
import { getPlannerTargets } from '../../lib/api/planner';
import { selectBestNow } from '../../lib/bestNow';
import { getCatalogThumbnailUrl } from '../../lib/catalogImage';
import { formatHm } from '../../lib/timeFormat';
import { useTonightsBlocks } from '../../hooks/useTonightsBlocks';
import { Tip } from '../ui/Tip';
import type { GoToTarget } from './MountPanel';

export function TonightCard({ isDark, timeZone, onPick }: { isDark: boolean; timeZone?: string; onPick: (target: GoToTarget) => void }) {
  const { t } = useTranslation('settings');
  const c = (key: string, values?: Record<string, unknown>) => t(`telescopeControl.tonight.${key}`, values);
  const tonight = useTonightsBlocks(true);
  // The same question, and the same cache, as the "other good targets" card that shows while a run goes.
  const best = useQuery({
    queryKey: ['control-best-now'],
    queryFn: () => getPlannerTargets({ minAlt: 25, limit: 60 }),
    refetchInterval: 60_000,
    staleTime: 30_000,
    retry: false,
  });
  const picks = useMemo(() => selectBestNow(best.data?.targets ?? [], best.dataUpdatedAt, { limit: 3, darkEnd: best.data?.nightEnd ?? best.data?.timelineEnd }), [best.data, best.dataUpdatedAt]);
  const upcoming = tonight.blocks.filter(b => Date.parse(b.endTime) > tonight.readAt);
  const first = upcoming[0];
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  if (tonight.isPending && best.isPending) return null;

  return (
    <section aria-label={c('title')} className={`rounded-2xl border p-3 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
      <div className="mb-1.5 flex items-center gap-2">
        <MoonStar className="h-3.5 w-3.5 shrink-0 text-accent-500" aria-hidden="true" />
        <h2 className="font-display text-[0.8125rem] font-semibold">{c('title')}</h2>
      </div>
      <p className="text-xs">
        {first
          ? c('plan', { count: upcoming.length, name: first.objectName, time: formatHm(new Date(first.startTime), timeZone) })
          : <>{c('noPlan')} <Link to="/planner" className="text-accent-500 underline-offset-2 hover:underline">{t('telescopeControl.mission.plan.openPlanner')}</Link></>}
      </p>
      {picks.length > 0 && (
        <>
          <p className={`mb-1 mt-2.5 text-[0.6875rem] font-semibold ${muted}`}>{c('best')}</p>
          <ul className="space-y-1">
            {picks.map(({ target }) => (
              <li key={target.id}>
                <Tip text={t('telescopeControl.insights.next.pickHint')} className="block">
                  <button
                    type="button"
                    onClick={() => onPick({ ra: target.ra, dec: target.dec, name: target.id })}
                    className={`flex w-full items-center gap-2 rounded-lg px-1 py-0.5 text-left text-xs transition ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}
                  >
                    <img src={getCatalogThumbnailUrl(target.id, target.majorAxisArcmin)} alt="" loading="lazy" className="h-6 w-6 shrink-0 rounded-lg bg-slate-950 object-cover" />
                    <span className="min-w-0 flex-1 truncate font-display font-medium">{target.name || target.id}</span>
                    <span className="shrink-0 font-display tabular-nums opacity-70">{Math.round(target.altNow)}°</span>
                  </button>
                </Tip>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
