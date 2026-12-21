/**
 * Targets over time: one row per followed target (wishlist, goals), one cell per night, coloured by its usable hours
 * that night (server/lib/plannerOutlook.ts). The best stretch is underlined, a night it is already planned carries a
 * dot, and a click opens that night in the night planner with the target looked up.
 */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Star, Target } from 'lucide-react';
import { useTheme } from '../../../hooks/useTheme';
import { formatDate, monthLabels, weekdayLabels } from '../../../lib/formatLocale';
import type { PlannerOutlook, PlannerOutlookTarget } from '../../../lib/api/planner';
import { dateFromKey } from '../../../lib/nightWindow';
import { HOUR_BINS, hoursBin, weekday, type OutlookScale } from './outlookRange';
import { outlookPalette, type OutlookPalette } from './outlookColors';

interface Props {
  outlook: PlannerOutlook;
  scale: OutlookScale;
  /** `${objectId}|${night}` for every night a target already has a block. */
  planned: Set<string>;
  today: string;
  onOpen: (night: string, objectId: string) => void;
}

interface Hover {
  x: number;
  y: number;
  target: PlannerOutlookTarget;
  index: number;
}

export function OutlookTargets({ outlook, scale, planned, today, onOpen }: Props) {
  const { t } = useTranslation('planner');
  const theme = useTheme();
  const palette = outlookPalette(theme);
  const { isDark } = theme;
  const [hover, setHover] = useState<Hover | null>(null);
  const dates = useMemo(() => outlook.nights.map(n => n.date), [outlook.nights]);
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';

  if (outlook.targets.length === 0) {
    return (
      <div className={`rounded-2xl border-2 border-dashed px-6 py-12 text-center text-sm ${isDark ? 'border-slate-800 text-slate-400' : 'border-slate-200 text-slate-500'}`}>
        <Target className="mx-auto mb-2 h-8 w-8 opacity-40" />
        <p className="font-medium">{t('outlook.targets.none')}</p>
        <p className="mt-1 text-xs">{t('outlook.targets.noneHint')}</p>
      </div>
    );
  }

  const cellProps = (target: PlannerOutlookTarget, i: number) => {
    const night = dates[i];
    return {
      onMouseEnter: (e: React.MouseEvent) => setHover({ x: e.clientX, y: e.clientY, target, index: i }),
      onMouseMove: (e: React.MouseEvent) => setHover({ x: e.clientX, y: e.clientY, target, index: i }),
      onMouseLeave: () => setHover(null),
      onClick: () => onOpen(night, target.id),
      'aria-label': cellLabel(t, target, i, dates, planned),
    };
  };

  return (
    <div className="relative" data-testid="outlook-targets">
      <div className={`overflow-x-auto rounded-2xl border ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'}`}>
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th scope="col" className={`sticky left-0 z-10 w-64 min-w-56 px-4 py-2 text-left text-xs font-medium ${muted} ${isDark ? 'bg-slate-900' : 'bg-white'}`}>
                {t('outlook.targets.target')}
              </th>
              <th scope="col" className="px-2 py-2">
                <NightAxis scale={scale} outlook={outlook} today={today} />
              </th>
            </tr>
          </thead>
          <tbody>
            {outlook.targets.map(target => (
              <tr key={target.id} className={`border-t ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                <th scope="row" className={`sticky left-0 z-10 px-4 py-2 text-left align-middle font-normal ${isDark ? 'bg-slate-900' : 'bg-white'}`}>
                  <div className="flex items-center gap-1.5">
                    <span className={`truncate font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{target.name !== target.id ? `${target.id} · ${target.name}` : target.id}</span>
                    {target.sources.includes('wishlist') && <Star aria-label={t('outlook.targets.fromWishlist')} className="h-3 w-3 shrink-0 text-amber-400" />}
                    {target.sources.includes('goal') && <Target aria-label={t('outlook.targets.fromGoal')} className={`h-3 w-3 shrink-0 ${muted}`} />}
                  </div>
                  <p className={`mt-0.5 truncate text-xs ${muted}`}>
                    {target.best
                      ? t('outlook.targets.best', { range: rangeLabel(target.best.from, target.best.to) })
                      : t('outlook.targets.notUsable')}
                  </p>
                </th>
                <td className="px-2 py-1.5 align-middle">
                  {scale === 'year'
                    ? <YearStrip target={target} dates={dates} planned={planned} palette={palette} cellProps={cellProps} />
                    : <CellRow target={target} dates={dates} planned={planned} palette={palette} scale={scale} cellProps={cellProps} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Legend palette={palette} />

      {hover && <Tooltip hover={hover} night={outlook.nights[hover.index]} planned={planned.has(`${hover.target.id}|${dates[hover.index]}`)} />}
    </div>
  );
}

type CellProps = (target: PlannerOutlookTarget, i: number) => Record<string, unknown>;

function inBest(target: PlannerOutlookTarget, night: string): boolean {
  return !!target.best && night >= target.best.from && night <= target.best.to;
}

/** Week and month: one rounded cell per night, the hours written in it on a week. */
function CellRow({ target, dates, planned, palette, scale, cellProps }: {
  target: PlannerOutlookTarget; dates: string[]; planned: Set<string>; palette: OutlookPalette; scale: OutlookScale; cellProps: CellProps;
}) {
  return (
    <div className="grid gap-0.5" style={{ gridTemplateColumns: `repeat(${dates.length}, minmax(0, 1fr))` }}>
      {dates.map((night, i) => {
        const h = target.hours[i] ?? 0;
        const bin = hoursBin(h);
        return (
          <button
            key={night}
            type="button"
            data-night={night}
            className={`relative flex items-center justify-center rounded-lg text-[0.6875rem] font-medium tabular-nums transition hover:ring-2 hover:ring-inset hover:ring-white/60 ${scale === 'week' ? 'h-10' : 'h-7'}`}
            style={{ background: palette.bins[bin], color: palette.ink[bin] }}
            {...cellProps(target, i)}
          >
            {scale === 'week' && (h > 0 ? `${h} h` : '–')}
            {planned.has(`${target.id}|${night}`) && (
              <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full" style={{ background: palette.planned }} />
            )}
            {inBest(target, night) && (
              <span className="absolute inset-x-0.5 -bottom-1 h-0.5 rounded-full" style={{ background: palette.best }} />
            )}
          </button>
        );
      })}
    </div>
  );
}

/** A year: 365 thin stripes in one SVG, the best stretch underlined and planned nights marked above. */
function YearStrip({ target, dates, planned, palette, cellProps }: {
  target: PlannerOutlookTarget; dates: string[]; planned: Set<string>; palette: OutlookPalette; cellProps: CellProps;
}) {
  const n = dates.length;
  return (
    <svg viewBox={`0 0 ${n} 14`} preserveAspectRatio="none" className="block h-5 w-full" role="img" aria-label={target.id}>
      {dates.map((night, i) => (
        <rect
          key={night}
          x={i}
          y={2}
          width={1}
          height={9}
          fill={palette.bins[hoursBin(target.hours[i] ?? 0)]}
          className="cursor-pointer"
          {...cellProps(target, i)}
        />
      ))}
      {dates.map((night, i) => planned.has(`${target.id}|${night}`)
        ? <rect key={`p${night}`} x={i} y={0} width={1} height={1.5} fill={palette.planned} pointerEvents="none" />
        : null)}
      {target.best && (() => {
        const a = dates.indexOf(target.best.from);
        const b = dates.indexOf(target.best.to);
        return a >= 0 && b >= 0 ? <rect x={a} y={12} width={b - a + 1} height={1.5} fill={palette.best} pointerEvents="none" /> : null;
      })()}
    </svg>
  );
}

/** The nights along the top: weekday and date on a week, day numbers on a month, month names on a year. */
function NightAxis({ scale, outlook, today }: { scale: OutlookScale; outlook: PlannerOutlook; today: string }) {
  const { isDark } = useTheme();
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const dates = outlook.nights.map(n => n.date);
  if (scale === 'year') {
    const months = monthLabels('short');
    return (
      <div className="grid text-left text-[0.6875rem] font-medium" style={{ gridTemplateColumns: `repeat(${dates.length}, minmax(0, 1fr))` }}>
        {dates.map((d, i) => d.endsWith('-01')
          ? <span key={d} className={`whitespace-nowrap ${muted}`} style={{ gridColumn: `${i + 1} / span 28` }}>{months[Number(d.slice(5, 7)) - 1]}</span>
          : null)}
      </div>
    );
  }
  const days = weekdayLabels(scale === 'week' ? 'short' : 'narrow');
  return (
    <div className="grid gap-0.5" style={{ gridTemplateColumns: `repeat(${dates.length}, minmax(0, 1fr))` }}>
      {outlook.nights.map(n => {
        const isToday = n.date === today;
        return (
          <div key={n.date} className={`flex flex-col items-center text-[0.6875rem] leading-tight ${isToday ? (isDark ? 'text-amber-300' : 'text-amber-700') : muted}`}>
            <span>{days[weekday(n.date)]}</span>
            <span className="font-semibold tabular-nums">{Number(n.date.slice(8))}</span>
            <MoonDot illumination={n.moonIllumination} />
          </div>
        );
      })}
    </div>
  );
}

/** The Moon's illumination as a disc filled to it, so dark weeks read at a glance. */
export function MoonDot({ illumination, size = 8 }: { illumination: number; size?: number }) {
  const { isDark } = useTheme();
  const r = size / 2;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="mt-0.5" aria-hidden>
      <circle cx={r} cy={r} r={r - 0.5} fill="none" stroke={isDark ? '#64748b' : '#94a3b8'} strokeWidth={1} />
      <circle cx={r} cy={r} r={Math.max(0, (r - 0.5) * Math.sqrt(illumination / 100))} fill={isDark ? '#e2e8f0' : '#475569'} />
    </svg>
  );
}

function Legend({ palette }: { palette: OutlookPalette }) {
  const { t } = useTranslation('planner');
  const { isDark } = useTheme();
  const labels = [t('outlook.legend.none'), t('outlook.legend.under', { h: HOUR_BINS[0] }),
    ...HOUR_BINS.slice(0, -1).map((edge, i) => t('outlook.legend.between', { from: edge, to: HOUR_BINS[i + 1] })),
    t('outlook.legend.over', { h: HOUR_BINS[HOUR_BINS.length - 1] })];
  return (
    <div className={`mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`} data-testid="outlook-legend">
      <span className="font-medium">{t('outlook.legend.title')}</span>
      {labels.map((label, bin) => (
        <span key={label} className="inline-flex items-center gap-1.5">
          <span className="h-3 w-4 rounded-full" style={{ background: palette.bins[bin] }} />
          {label}
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <span className="h-0.5 w-4 rounded-full" style={{ background: palette.best }} />
        {t('outlook.legend.best')}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className={`h-1.5 w-1.5 rounded-full ${isDark ? 'bg-white' : 'bg-slate-900'}`} />
        {t('outlook.legend.planned')}
      </span>
    </div>
  );
}

function Tooltip({ hover, night, planned }: { hover: Hover; night: PlannerOutlook['nights'][number]; planned: boolean }) {
  const { t } = useTranslation('planner');
  const { isDark } = useTheme();
  const h = hover.target.hours[hover.index] ?? 0;
  return (
    <div
      role="tooltip"
      className={`pointer-events-none fixed z-50 w-60 rounded-xl border px-3 py-2 text-xs shadow-lg ${isDark ? 'border-slate-700 bg-slate-900 text-slate-200' : 'border-slate-200 bg-white text-slate-700'}`}
      style={{ left: Math.min(hover.x + 14, window.innerWidth - 250), top: hover.y + 14 }}
    >
      <p className="font-semibold">{hover.target.id} · {formatDate(dateFromKey(night.date), { weekday: 'short', day: 'numeric', month: 'short' })}</p>
      <p className="mt-0.5">{h > 0 ? t('outlook.tooltip.usable', { h }) : t('outlook.tooltip.notUsable')}</p>
      <p className={isDark ? 'text-slate-400' : 'text-slate-500'}>
        {t('outlook.tooltip.night', { dark: night.darkHours, moon: night.moonIllumination })}
      </p>
      {planned && <p className="mt-0.5 font-medium">{t('outlook.tooltip.planned')}</p>}
      <p className={`mt-1 ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{t('outlook.tooltip.open')}</p>
    </div>
  );
}

function rangeLabel(from: string, to: string): string {
  const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };
  return from === to ? formatDate(dateFromKey(from), opts) : `${formatDate(dateFromKey(from), opts)} – ${formatDate(dateFromKey(to), opts)}`;
}

function cellLabel(t: (k: string, o?: Record<string, unknown>) => string, target: PlannerOutlookTarget, i: number, dates: string[], planned: Set<string>): string {
  const night = formatDate(dateFromKey(dates[i]), { weekday: 'short', day: 'numeric', month: 'short' });
  const h = target.hours[i] ?? 0;
  const parts = [`${target.id}, ${night}`, h > 0 ? t('outlook.tooltip.usable', { h }) : t('outlook.tooltip.notUsable')];
  if (planned.has(`${target.id}|${dates[i]}`)) parts.push(t('outlook.tooltip.planned'));
  return parts.join(', ');
}
