/**
 * The Home "Rig care" widget: how each configured Seestar's rig is holding up. The top thing its trends say (the same words the Rig
 * Trends page uses, from rigInsights) and when it was last serviced. Everything is read from the database, so it works with the
 * telescope off; the log and charts stay on the Rig Trends page.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import type { HomeData } from './useHomeData';
import type { WidgetSize } from './homeWidgets';
import { LoadError } from './LoadError';
import { StatGrid, type Stat } from './StatGrid';
import { getRigTrends, rigTrendsKey } from '../../lib/api/rigTrends';
import { rigInsights, type Insight } from '../../lib/rigInsights';
import { isSeestarKind } from '../../lib/telescopePresets';
import { formatNumber, formatRelativeDuration } from '../../lib/formatLocale';
import { localDateKey } from '../../lib/nightWindow';
import { insightVars } from '../rigTrends/insightVars';

const WINDOW_DAYS = 90;
const DAY_MS = 86_400_000;
const LEVEL_ORDER: Insight['level'][] = ['warn', 'info', 'good'];
const ICONS = { warn: AlertTriangle, good: CheckCircle2, info: Info } as const;
const TONE = { warn: 'text-amber-400', good: 'text-emerald-400', info: 'text-sky-400' } as const;

function ScopeCare({ id, name, color, tall }: { id: string; name: string; color: string; tall: boolean }) {
  const { t } = useTranslation('home');
  const { t: tObs } = useTranslation('observations');
  const trends = useQuery({ queryKey: rigTrendsKey(id), queryFn: () => getRigTrends(id), staleTime: 5 * 60_000, retry: false });

  // Read once per mount so the memo stays pure.
  const [now] = useState(() => Date.now());
  const view = useMemo(() => {
    const data = trends.data;
    if (!data?.nights) return null;
    const from = localDateKey(new Date(now - WINDOW_DAYS * DAY_MS));
    const nights = data.nights.filter(n => n.night >= from);
    const trainName = (c: string | null) => data.configs?.find(x => x.id === c)?.name ?? '';
    const insights = rigInsights(nights, data, (data.maintenance ?? []).filter(m => m.date >= from), trainName);
    const top = LEVEL_ORDER.flatMap(level => insights.filter(i => i.level === level))[0] ?? null;
    const last = [...(data.maintenance ?? [])].sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
    const daysSince = last ? Math.max(0, Math.round((Date.parse(`${localDateKey(new Date(now))}T12:00:00`) - Date.parse(`${last.date}T12:00:00`)) / DAY_MS)) : null;
    const measured = nights.filter(n => n.frames !== null).sort((a, b) => b.night.localeCompare(a.night));
    return { top, last, daysSince, measured: measured.length, latest: measured[0]?.frames ?? null };
  }, [trends.data, now]);

  // With nothing to warn about, the newest measured night's numbers stand in for the advice.
  const numbers: Stat[] = view && !view.top && view.latest ? [
    ...(view.latest.fwhmArcsec != null ? [{ label: tObs('rigTrends.charts.fwhm'), value: `${formatNumber(view.latest.fwhmArcsec, { maximumFractionDigits: 1 })}″` }] : []),
    ...(view.latest.elongation != null ? [{ label: tObs('rigTrends.charts.elongation'), value: formatNumber(view.latest.elongation, { maximumFractionDigits: 2 }) }] : []),
  ] : [];

  const Icon = view?.top ? ICONS[view.top.level] : Info;
  return (
    <Link to={`/telescopes/${encodeURIComponent(id)}/trends`} className="flex h-full min-w-0 flex-col justify-center gap-1.5">
      <span className="truncate text-[0.6875rem] font-semibold text-slate-200" style={{ borderLeft: `2px solid ${color}`, paddingLeft: 8 }}>{name}</span>
      {trends.isError ? (
        <span className="text-[0.6875rem] text-slate-500">{t('widgets.rigCare.unavailable')}</span>
      ) : !view ? (
        <span className="h-4 w-2/3 animate-pulse rounded-full bg-slate-800" aria-hidden="true" />
      ) : (
        <>
          <span className="flex min-w-0 items-start gap-2">
            <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${view.top ? TONE[view.top.level] : 'text-slate-500'}`} aria-hidden="true" />
            <span className="min-w-0">
              <span className="block truncate text-[0.8125rem] font-semibold leading-tight text-slate-100">
                {view.top ? tObs(`rigTrends.insights.${view.top.key}.title`, insightVars(tObs, view.top)) : t(view.measured ? 'widgets.rigCare.steady' : 'widgets.rigCare.notEnough')}
              </span>
              {view.top && <span className={`mt-0.5 text-[0.6875rem] leading-snug text-slate-400 ${tall ? 'line-clamp-3' : 'line-clamp-2'}`}>{tObs(`rigTrends.insights.${view.top.key}.advice`, insightVars(tObs, view.top))}</span>}
            </span>
          </span>
          <StatGrid stats={numbers} columns={2} />
          <span className="truncate text-[0.6875rem] text-slate-400">
            {view.last && view.daysSince !== null
              ? t('widgets.rigCare.lastService', { kind: tObs(`rigTrends.maintenance.kinds.${view.last.kind}`), when: formatRelativeDuration(view.daysSince, 'day') })
              : t('widgets.rigCare.noService')}
          </span>
        </>
      )}
    </Link>
  );
}

export function RigCareWidget({ data, size }: { data: HomeData; size: WidgetSize }) {
  const { t } = useTranslation('home');
  if (data.failed.telescopes) return <LoadError onRetry={data.retryFailed} />;
  const scopes = data.telescopes.filter(s => isSeestarKind(s.kind) && s.configured);
  if (scopes.length === 0) {
    return <div className="flex h-full flex-col items-start justify-center gap-2 text-[0.6875rem] leading-relaxed text-slate-500">
      <span>{t('widgets.control.none')}</span>
      <Link to="/settings?tab=hardware" className="font-medium text-accent-500 hover:text-accent-400">{t('widgets.control.add')}</Link>
    </div>;
  }
  // Two telescopes side by side on a wide tile; otherwise the first.
  const shown = size.w >= 6 ? scopes.slice(0, 2) : scopes.slice(0, 1);
  return (
    <div className={`grid h-full gap-4 ${shown.length > 1 ? 'grid-cols-2' : ''}`}>
      {shown.map(s => <ScopeCare key={s.id} id={s.id} name={s.name} color={s.color} tall={size.h >= 3} />)}
    </div>
  );
}
