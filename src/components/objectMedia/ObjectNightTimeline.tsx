import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Hourglass, Target } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { nightSafeColor } from '../../lib/nightSafeColor';
import { formatDuration } from '../../lib/captureMetrics';
import { formatDate } from '../../lib/formatLocale';
import { getIntegrationByFilter, type MediaGroup } from '../../lib/api/library';
import type { MediaAside } from './mediaAside';

/** Nights shown before the list hands over to the Nights tab. */
const MAX_NIGHTS = 10;

/**
 * The column beside an object's pictures: the nights this object was shot, newest first, each with a bar for how
 * much light it added, and under them the integration goals and how far along they are. The pictures used to sit
 * in the left half of a full-width card with nothing on the right; this is what belongs there, the campaign the
 * pictures came out of.
 */
export function ObjectNightTimeline({ objectId, nights, isAdmin, fallbackIntegrationSec, onShowNights, onSetGoal, integration: integrationCard = null, solar = false, nightList = 'always', showIntegration = true }: {
  objectId: string;
  /** The All tab's night groups (`group=night`), in display order. */
  nights: MediaGroup[];
  isAdmin: boolean;
  /** Integration known from the stacked files or the device sidecar when no sub-frames are synced, so the goals card
   *  can still say how far along the object is. */
  fallbackIntegrationSec: number | null;
  onShowNights: () => void;
  onSetGoal: (() => void) | null;
  /** The integration-per-filter card with its goals. When given it takes the Goals card's place under the nights, so
   *  the totals, the filters and the goal are one card instead of two that repeat each other. */
  integration?: ReactNode;
  /** False for the Sun, Moon and planets: no integration figures and no goal card. */
  showIntegration?: boolean;
  solar?: boolean;
  nightList?: MediaAside['nightList'];
}) {
  const { t } = useTranslation('library');
  const { isDark, isNight } = useTheme();
  const muted = isDark ? 'text-slate-500' : 'text-slate-400';
  const strong = isDark ? 'text-slate-200' : 'text-slate-800';
  const card = `rounded-xl border p-3.5 ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'}`;

  const dated = nights.filter(g => g.date).map(g => (showIntegration ? g : { ...g, integrationSec: null }));
  const shown = dated.slice(0, MAX_NIGHTS);
  const maxSec = Math.max(0, ...dated.map(g => g.integrationSec ?? 0));

  const { data: integration } = useQuery({
    queryKey: ['integration-by-filter', objectId],
    queryFn: () => getIntegrationByFilter(objectId),
    enabled: !!objectId,
  });
  const goals = (integration?.filters ?? []).filter(f => f.goalSec);
  const measuredSec = integration?.totalExposureSec ?? 0;
  const doneSec = measuredSec > 0 ? measuredSec : (fallbackIntegrationSec ?? 0);

  if (dated.length === 0) return null;

  return (
    <aside className="space-y-3" aria-label={nightList === 'never' ? undefined : t('objectMedia.timeline.title', { count: dated.length })}>
      {nightList !== 'never' && (
      <section className={`${card} ${nightList === 'wide' ? 'hidden xl:block' : ''}`}>
        <h3 className={`mb-2.5 text-xs font-medium ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          {t(solar ? 'objectMedia.timeline.titleDays' : 'objectMedia.timeline.title', { count: dated.length })}
        </h3>
        <ol className="relative space-y-2.5 border-l border-slate-700/40 pl-3.5">
          {shown.map(g => {
            const date = g.date!;
            const pct = maxSec > 0 && g.integrationSec ? Math.max(6, Math.round((g.integrationSec / maxSec) * 100)) : 0;
            const pictures = g.count - g.subCount;
            const line = [
              pictures > 0 ? t('objectMedia.nights.pictures', { count: pictures }) : null,
              g.integrationSec ? formatDuration(g.integrationSec) : g.frames > 0 ? t('objectMedia.group.frames', { count: g.frames }) : null,
            ].filter(Boolean).join(' · ');
            return (
              <li key={g.key} className="relative">
                <span
                  className="absolute -left-[1.1875rem] top-1.5 h-2 w-2 rounded-full ring-2 ring-slate-900"
                  style={{ backgroundColor: nightSafeColor(g.telescope?.color ?? (isDark ? '#6f87a8' : '#94a3b8'), isNight) }}
                  aria-hidden="true"
                />
                <Link
                  to={`/observations/${encodeURIComponent(objectId)}/${encodeURIComponent(date)}`}
                  className={`block rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${isDark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-50'}`}
                >
                  <span className={`block text-xs font-medium ${strong}`}>
                    {formatDate(new Date(`${date}T12:00:00`), { month: 'short', day: 'numeric', year: 'numeric' })}
                  </span>
                  <span className={`block truncate text-[0.6875rem] ${muted}`}>{[g.telescope?.name, line].filter(Boolean).join(' · ')}</span>
                  {pct > 0 && (
                    <span className={`mt-1 block h-1 w-full overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`} aria-hidden="true">
                      <span className="block h-full rounded-full bg-accent-500/70" style={{ width: `${pct}%` }} />
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ol>
        {dated.length > shown.length && (
          <button
            type="button"
            onClick={onShowNights}
            className={`mt-2.5 rounded-lg text-xs font-medium hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${isDark ? 'text-accent-400' : 'text-accent-600'}`}
          >
            {t(solar ? 'objectMedia.timeline.allDays' : 'objectMedia.timeline.allNights', { count: dated.length })}
          </button>
        )}
      </section>
      )}

      {showIntegration && (integrationCard ?? (
      <section className={card}>
        <h3 className={`mb-2.5 flex items-center gap-1.5 text-xs font-medium ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          <Target className="h-3.5 w-3.5" aria-hidden="true" />
          {t('objectMedia.timeline.goals')}
        </h3>
        {goals.length > 0 ? (
          <ul className="space-y-2.5">
            {goals.map(f => {
              const goalSec = f.goalSec ?? 0;
              // Without sub-frames the per-filter split is unknown; a single goal then measures against the
              // object's whole integration, which is the only figure there is.
              const done = measuredSec > 0 || goals.length > 1 ? f.exposureSec : doneSec;
              const pct = goalSec > 0 ? Math.min(100, Math.round((done / goalSec) * 100)) : 0;
              const reached = pct >= 100;
              return (
                <li key={f.filter ?? ''}>
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className={`truncate font-medium ${strong}`}>{f.filter ?? t('objectDetail.integrationSection.noFilter')}</span>
                    <span className={`shrink-0 tabular-nums ${muted}`}>{t('objectMedia.timeline.done', { done: formatDuration(done), goal: formatDuration(goalSec) })}</span>
                  </div>
                  <div
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={pct}
                    aria-label={f.filter ?? t('objectDetail.integrationSection.noFilter')}
                    className={`mt-1 h-1.5 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}
                  >
                    <div className={`h-full rounded-full ${reached ? 'bg-emerald-500' : 'bg-accent-500'}`} style={{ width: `${pct}%` }} />
                  </div>
                </li>
              );
            })}
            {measuredSec === 0 && doneSec > 0 && (
              <li className={`flex items-start gap-1.5 text-[0.6875rem] ${muted}`}>
                <Hourglass className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                {t('objectMedia.timeline.fromStacks')}
              </li>
            )}
          </ul>
        ) : (
          <div className="space-y-2">
            <p className={`text-xs ${muted}`}>
              {doneSec > 0
                ? t('objectMedia.timeline.noGoalWithTotal', { total: formatDuration(doneSec) })
                : t('objectMedia.timeline.noGoal')}
            </p>
            {isAdmin && onSetGoal && (
              <button
                type="button"
                onClick={onSetGoal}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium ring-1 ring-inset transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                  isDark ? 'bg-slate-800 text-slate-200 ring-slate-700 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 ring-slate-200 hover:bg-slate-200'
                }`}
              >
                <Target className="h-3.5 w-3.5" aria-hidden="true" />
                {t('objectMedia.timeline.setGoal')}
              </button>
            )}
          </div>
        )}
      </section>
      ))}
    </aside>
  );
}
