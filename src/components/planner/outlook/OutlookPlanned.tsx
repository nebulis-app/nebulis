/**
 * What is planned: the planned blocks of a week, a month or a year, each night with its dark hours and Moon, and the
 * weather only where a forecast exists. Empty nights stay visible; a click opens the night in the night planner.
 */
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../hooks/useTheme';
import { formatClock, formatDate, monthLabels, weekdayLabels } from '../../../lib/formatLocale';
import { formatObjectName } from '../../../lib/utils';
import { dateFromKey } from '../../../lib/nightWindow';
import type { NightRating, PlannerOutlook, PlannerOutlookNight } from '../../../lib/api/planner';
import type { PlannedSession } from '../../../lib/api/plannedSessions';
import { addDays, daysInMonth, weekday, type OutlookScale } from './outlookRange';
import { MoonDot } from './OutlookTargets';

/** A night counts as moon-dark under this illumination (the year view shades those nights). */
const MOON_DARK = 25;

interface Props {
  outlook: PlannerOutlook;
  scale: OutlookScale;
  /** Planned blocks by the night they belong to. */
  byNight: Map<string, PlannedSession[]>;
  ratings: Map<string, NightRating>;
  weekStart: number;
  today: string;
  timeZone?: string;
  onOpen: (night: string) => void;
}

export function OutlookPlanned(props: Props) {
  if (props.scale === 'week') return <WeekView {...props} />;
  if (props.scale === 'month') return <MonthView {...props} />;
  return <YearView {...props} />;
}

function useSurface() {
  const { isDark } = useTheme();
  return {
    isDark,
    card: isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white',
    muted: isDark ? 'text-slate-400' : 'text-slate-500',
    strong: isDark ? 'text-slate-100' : 'text-slate-900',
    hover: isDark ? 'hover:border-slate-600' : 'hover:border-slate-400',
  };
}

const blockName = (s: PlannedSession) => formatObjectName(s.objectId, s.objectName);

function Weather({ rating }: { rating?: NightRating }) {
  const { t } = useTranslation('planner');
  if (!rating) return null;
  const tone = rating.score >= 70 ? 'text-emerald-500' : rating.score >= 45 ? 'text-amber-500' : 'text-rose-500';
  return <span className={`font-medium ${tone}`} title={t('outlook.planned.weatherTitle', { cloud: Math.round(rating.avgCloudCover) })}>{t('outlook.planned.weather', { score: rating.score })}</span>;
}

function NightFacts({ night, rating }: { night: PlannerOutlookNight; rating?: NightRating }) {
  const { t } = useTranslation('planner');
  const { muted } = useSurface();
  return (
    <div className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.6875rem] ${muted}`}>
      <span className="inline-flex items-center gap-1"><MoonDot illumination={night.moonIllumination} size={9} />{night.moonIllumination}%</span>
      <span>{night.darkHours > 0 ? t('outlook.planned.dark', { h: night.darkHours }) : t('outlook.planned.noDark')}</span>
      <Weather rating={rating} />
    </div>
  );
}

function WeekView({ outlook, byNight, ratings, today, timeZone, onOpen }: Props) {
  const { t } = useTranslation('planner');
  const s = useSurface();
  return (
    <div className="grid gap-2 md:grid-cols-7" data-testid="outlook-planned-week">
      {outlook.nights.map(night => {
        const blocks = byNight.get(night.date) ?? [];
        return (
          <button
            key={night.date}
            type="button"
            onClick={() => onOpen(night.date)}
            className={`flex min-h-40 flex-col gap-2 rounded-2xl border p-3 text-left transition ${s.card} ${s.hover} ${night.date === today ? 'ring-2 ring-amber-400/60' : ''}`}
          >
            <div>
              <p className={`text-xs ${s.muted}`}>{formatDate(dateFromKey(night.date), { weekday: 'long' })}</p>
              <p className={`text-lg font-semibold tabular-nums ${s.strong}`}>{formatDate(dateFromKey(night.date), { day: 'numeric', month: 'short' })}</p>
              <NightFacts night={night} rating={ratings.get(night.date)} />
            </div>
            {blocks.length === 0
              ? <p className={`text-xs ${s.muted}`}>{t('outlook.planned.nothing')}</p>
              : (
                <ul className="space-y-1.5">
                  {blocks.map(b => (
                    <li key={b.id} className={`rounded-lg px-2 py-1 text-xs ${s.isDark ? 'bg-slate-800/80' : 'bg-slate-100'}`}>
                      <p className={`truncate font-semibold ${s.strong}`}>{blockName(b)}</p>
                      <p className={`tabular-nums ${s.muted}`}>{formatClock(new Date(b.startTime), timeZone)}–{formatClock(new Date(b.endTime), timeZone)}</p>
                    </li>
                  ))}
                </ul>
              )}
          </button>
        );
      })}
    </div>
  );
}

function MonthView({ outlook, byNight, ratings, weekStart, today, onOpen }: Props) {
  const { t } = useTranslation('planner');
  const s = useSurface();
  const days = weekdayLabels('short');
  const headers = [...days.slice(weekStart), ...days.slice(0, weekStart)];
  const lead = (weekday(outlook.from) - weekStart + 7) % 7;
  return (
    <div data-testid="outlook-planned-month">
      <div className={`mb-1 grid grid-cols-7 gap-1.5 text-center text-xs font-medium ${s.muted}`}>
        {headers.map(h => <span key={h}>{h}</span>)}
      </div>
      <div className="grid grid-cols-7 gap-1.5">
        {Array.from({ length: lead }, (_, i) => <div key={`lead${i}`} />)}
        {outlook.nights.map(night => {
          const blocks = byNight.get(night.date) ?? [];
          return (
            <button
              key={night.date}
              type="button"
              onClick={() => onOpen(night.date)}
              className={`flex min-h-28 flex-col gap-1 rounded-xl border p-2 text-left transition ${s.card} ${s.hover} ${night.date === today ? 'ring-2 ring-amber-400/60' : ''}`}
            >
              <span className={`text-sm font-semibold tabular-nums ${blocks.length ? s.strong : s.muted}`}>{Number(night.date.slice(8))}</span>
              <NightFacts night={night} rating={ratings.get(night.date)} />
              <ul className="mt-auto space-y-0.5">
                {blocks.slice(0, 3).map(b => (
                  <li key={b.id} className={`truncate rounded-lg px-1.5 py-0.5 text-[0.6875rem] font-medium ${s.isDark ? 'bg-sky-500/15 text-sky-200' : 'bg-sky-50 text-sky-800'}`}>{blockName(b)}</li>
                ))}
                {blocks.length > 3 && <li className={`text-[0.6875rem] ${s.muted}`}>{t('outlook.planned.more', { count: blocks.length - 3 })}</li>}
              </ul>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function YearView({ outlook, byNight, weekStart, today, onOpen }: Props) {
  const { t } = useTranslation('planner');
  const s = useSurface();
  const months = monthLabels('long');
  const days = weekdayLabels('narrow');
  const headers = [...days.slice(weekStart), ...days.slice(0, weekStart)];
  const moonByDate = new Map(outlook.nights.map(n => [n.date, n.moonIllumination]));
  const year = Number(outlook.from.slice(0, 4));
  return (
    <div data-testid="outlook-planned-year">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {months.map((label, m) => {
          const first = `${year}-${String(m + 1).padStart(2, '0')}-01`;
          const lead = (weekday(first) - weekStart + 7) % 7;
          const count = daysInMonth(year, m + 1);
          const planned = Array.from({ length: count }, (_, i) => addDays(first, i)).filter(d => byNight.has(d)).length;
          return (
            <section key={label} className={`rounded-2xl border p-3 ${s.card}`}>
              <h3 className={`mb-2 flex items-baseline justify-between text-sm font-semibold ${s.strong}`}>
                {label}
                <span className={`text-xs font-normal ${s.muted}`}>{planned ? t('outlook.planned.nights', { count: planned }) : ''}</span>
              </h3>
              <div className={`grid grid-cols-7 gap-0.5 text-center text-[0.625rem] ${s.muted}`}>
                {headers.map((h, i) => <span key={`${h}${i}`}>{h}</span>)}
                {Array.from({ length: lead }, (_, i) => <span key={`lead${i}`} />)}
                {Array.from({ length: count }, (_, i) => {
                  const d = addDays(first, i);
                  const blocks = byNight.get(d) ?? [];
                  const moonDark = (moonByDate.get(d) ?? 100) < MOON_DARK;
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => onOpen(d)}
                      title={blocks.length ? `${formatDate(dateFromKey(d), { day: 'numeric', month: 'short' })}: ${blocks.map(blockName).join(', ')}` : formatDate(dateFromKey(d), { day: 'numeric', month: 'short' })}
                      aria-label={[formatDate(dateFromKey(d), { day: 'numeric', month: 'long' }), ...blocks.map(blockName), moonDark ? t('outlook.planned.moonDark') : ''].filter(Boolean).join(', ')}
                      className={`aspect-square rounded-lg tabular-nums leading-none transition ${
                        blocks.length
                          ? 'bg-sky-500 font-semibold text-white hover:bg-sky-400'
                          : moonDark
                            ? s.isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                            : s.isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'
                      } ${d === today ? 'ring-2 ring-amber-400' : ''}`}
                    >
                      {i + 1}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
      <div className={`mt-3 flex flex-wrap gap-4 text-xs ${s.muted}`}>
        <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-sky-500" />{t('outlook.planned.legendPlanned')}</span>
        <span className="inline-flex items-center gap-1.5"><span className={`h-3 w-3 rounded-full ${s.isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />{t('outlook.planned.legendMoonDark', { pct: MOON_DARK })}</span>
      </div>
    </div>
  );
}
