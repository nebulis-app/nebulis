/** Ten of tonight's targets as photo tiles, mixed across object types. */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Shuffle } from 'lucide-react';
import type { PlannerTarget } from '../../lib/api/planner';
import { getCatalogThumbnailUrl } from '../../lib/catalogImage';
import { formatHm } from '../../lib/timeFormat';
import { formatNumber } from '../../lib/formatLocale';
import { useTheme } from '../../hooks/useTheme';
import { buttonClass } from '../ui/buttonClass';
import { mixTargets, seededRandom, targetFamily, type TargetFamily } from './targetMix';
import { TargetActions } from './TargetActions';
import { LoadError } from './LoadError';
import type { HomeData } from './useHomeData';
import { CatalogPicture } from '../ui/CatalogPicture';

const COUNT = 10;

const FAMILY_DOT: Record<TargetFamily, string> = {
  nebula: 'bg-red-400',
  galaxy: 'bg-blue-400',
  cluster: 'bg-amber-400',
  supernova: 'bg-orange-500',
  doubleStar: 'bg-emerald-400',
  other: 'bg-slate-400',
};

function Tile({ data, target, timeZone }: { data: HomeData; target: PlannerTarget; timeZone?: string }) {
  const { t } = useTranslation('home');
  const from = target.risesAt ? new Date(target.risesAt) : null;
  const to = target.setsAt ? new Date(target.setsAt) : null;
  const hours = from && to && to > from ? (to.getTime() - from.getTime()) / 3_600_000 : null;
  const stats = [
    { label: t('widgets.targetGrid.maxAlt'), value: `${Math.round(target.maxAlt)}°` },
    { label: t('widgets.targetGrid.window'), value: from && to ? `${formatHm(from, timeZone)}–${formatHm(to, timeZone)}` : '—' },
    { label: t('widgets.targetGrid.duration'), value: hours != null ? t('widgets.targetGrid.hours', { hours: formatNumber(hours, { maximumFractionDigits: 1 }) }) : '—' },
    { label: t('widgets.targetGrid.magnitude'), value: target.magnitude != null ? formatNumber(target.magnitude, { maximumFractionDigits: 1 }) : '—' },
  ];
  return (
    <li className="relative min-h-0 min-w-0 overflow-hidden rounded-xl border border-slate-800 bg-slate-950" data-home-target={target.id}>
      <CatalogPicture src={getCatalogThumbnailUrl(target.id, target.majorAxisArcmin)} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
      <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/40 to-transparent" />
      <Link
        to={target.libraryObjectId ? `/object/${encodeURIComponent(target.libraryObjectId)}` : '/planner'}
        aria-label={target.name}
        className="absolute inset-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-400"
      />
      <div className="absolute inset-x-1.5 top-1.5 flex items-start justify-between gap-1">
        <span className="pointer-events-none flex min-w-0 items-center gap-1 rounded-full bg-slate-950/70 px-1.5 py-0.5 text-[0.6875rem] text-white/85">
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${FAMILY_DOT[targetFamily(target.type)]}`} aria-hidden="true" />
          <span className="truncate">{target.type}</span>
        </span>
        <span className="relative z-10"><TargetActions data={data} target={target} onPhoto /></span>
      </div>
      <div className="pointer-events-none absolute inset-x-2 bottom-1.5">
        <div className="truncate font-display text-[0.8125rem] font-semibold text-white">{target.name}</div>
        <div className="truncate text-[0.6875rem] text-white/60">
          {[target.id !== target.name ? target.id : target.aliases?.[0], target.constellation].filter(Boolean).join(' · ')}
        </div>
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-1.5">
          {stats.map(stat => (
            <div key={stat.label} className="min-w-0">
              <dt className="truncate text-[0.625rem] uppercase tracking-wide text-white/50">{stat.label}</dt>
              <dd className="truncate text-[0.625rem] tabular-nums text-white/90">{stat.value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </li>
  );
}

export function TargetGridWidget({ data, timeZone }: { data: HomeData; timeZone?: string }) {
  const { t } = useTranslation('home');
  const { isDark } = useTheme();
  const [shuffles, setShuffles] = useState(0);
  const targets = useMemo(
    () => mixTargets(data.targets, COUNT, shuffles ? seededRandom(shuffles) : undefined),
    [data.targets, shuffles],
  );

  if (data.plannerLoading) return <div className="h-full animate-pulse rounded-lg bg-slate-800" />;
  if (data.failed.planner) return <LoadError onRetry={data.retryFailed} />;
  if (!targets.length) {
    return (
      <div className="flex h-full flex-col items-start justify-center gap-2 text-[0.6875rem] text-slate-500">
        <span>{t(data.planner?.targets.length ? 'widgets.shoot.lateEmpty' : 'widgets.shoot.empty')}</span>
        <Link to="/planner" className="font-medium text-accent-500 hover:text-accent-400">{t('widgets.shoot.open')}</Link>
      </div>
    );
  }

  return (
    <div className="@container flex h-full flex-col gap-2">
      <div className="flex shrink-0 justify-end">
        <button type="button" onClick={() => setShuffles(n => n + 1)} className={`${buttonClass('secondary', 'sm', isDark)} pointer-coarse:min-h-9`}>
          <Shuffle className="h-3.5 w-3.5" /> {t('widgets.targetGrid.shuffle')}
        </button>
      </div>
      {/* Two rows fill the widget; with fewer columns the rest scroll. */}
      <ul className="grid min-h-0 flex-1 auto-rows-[minmax(10.5em,calc(50%-0.25rem))] grid-cols-2 gap-2 overflow-y-auto @lg:grid-cols-3 @2xl:grid-cols-4 @3xl:grid-cols-5">
        {targets.map(target => <Tile key={target.id} data={data} target={target} timeZone={timeZone} />)}
      </ul>
    </div>
  );
}
