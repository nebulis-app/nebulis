/**
 * The Planner's week, month and year: the targets followed over time, or what is planned. Everything it shows is in
 * the URL (`?view=week|month|year&show=targets|planned&at=YYYY-MM-DD`), so a view can be bookmarked or shared, and
 * the back button steps through it. A night opens in the night planner (no `view`), on that date.
 */
import { useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, keepPreviousData, skipToken } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { useTheme } from '../../../hooks/useTheme';
import { useActiveSite } from '../../../hooks/useActiveSite';
import { getForecastForSite, getPlannerOutlook } from '../../../lib/api/planner';
import { listPlannedSessions, type PlannedSession } from '../../../lib/api/plannedSessions';
import { dateFromKey, localDateKey, plannerDateKeyForInstant, plannerToday } from '../../../lib/nightWindow';
import { formatDate, weekStartsOn } from '../../../lib/formatLocale';
import { PlannerScaleSwitch } from './PlannerScaleSwitch';
import { OutlookTargets } from './OutlookTargets';
import { OutlookPlanned } from './OutlookPlanned';
import { addDays, isDateKey, parseShow, rangeFor, stepAnchor, type OutlookScale, type OutlookShow } from './outlookRange';

export function PlannerOutlook({ scale }: { scale: OutlookScale }) {
  const { t } = useTranslation('planner');
  const { isDark } = useTheme();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { site, siteId } = useActiveSite();
  const timeZone = site?.timezone || undefined;
  const today = localDateKey(plannerToday(new Date(), timeZone));
  const show = parseShow(params.get('show'));
  const at = isDateKey(params.get('at')) ? params.get('at')! : today;
  const weekStart = weekStartsOn();
  const { from, to } = rangeFor(scale, at, weekStart);
  const hasLocation = site?.latitude != null && site?.longitude != null;

  const outlook = useQuery({
    queryKey: ['planner-outlook', siteId, from, to],
    queryFn: hasLocation ? () => getPlannerOutlook(from, to, siteId) : skipToken,
    staleTime: 10 * 60_000,
    placeholderData: keepPreviousData,
  });
  // A day on each side, so a block that starts after midnight still lands on its night.
  const sessions = useQuery({
    queryKey: ['planned-sessions', 'outlook', from, to],
    queryFn: () => listPlannedSessions({ from: `${addDays(from, -1)}T00:00:00.000Z`, to: `${addDays(to, 2)}T00:00:00.000Z` }),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
  const forecast = useQuery({
    queryKey: ['forecast', siteId],
    queryFn: siteId != null && hasLocation ? () => getForecastForSite(siteId) : skipToken,
    staleTime: 600_000,
  });

  const byNight = useMemo(() => {
    const out = new Map<string, PlannedSession[]>();
    for (const s of sessions.data ?? []) {
      const night = plannerDateKeyForInstant(new Date(s.startTime), timeZone);
      if (night < from || night > to) continue;
      out.set(night, [...(out.get(night) ?? []), s].sort((a, b) => a.startTime.localeCompare(b.startTime)));
    }
    return out;
  }, [sessions.data, timeZone, from, to]);
  const plannedKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const [night, blocks] of byNight) for (const b of blocks) keys.add(`${b.objectId}|${night}`);
    return keys;
  }, [byNight]);
  const ratings = useMemo(() => new Map((forecast.data?.nightRatings ?? []).map(r => [r.date, r])), [forecast.data]);

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) { if (v === null) next.delete(k); else next.set(k, v); }
    setParams(next);
  };
  const openNight = (night: string, objectId?: string) =>
    navigate('/planner', { state: { focusDate: night, ...(objectId ? { searchQuery: objectId } : {}) } });
  const changeScale = (next: OutlookScale | null) => {
    if (next === null) navigate('/planner', { state: { focusDate: at } });
    else set({ view: next });
  };

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const navButton = `inline-flex h-8 w-8 items-center justify-center rounded-lg transition ${isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`;
  const tabs: OutlookShow[] = ['targets', 'planned'];

  return (
    <div className="-mt-3 flex flex-col gap-4" data-testid="planner-outlook">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div role="tablist" aria-label={t('outlook.showLabel')} className="flex gap-1">
            {tabs.map(tab => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={show === tab}
                onClick={() => set({ show: tab === 'targets' ? null : tab })}
                className={`rounded-xl px-3.5 py-1.5 text-sm font-medium transition ${
                  show === tab
                    ? 'bg-action text-action-ink shadow-sm'
                    : isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {t(`outlook.show.${tab}`)}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            <button type="button" className={navButton} aria-label={t(`outlook.previous.${scale}`)} onClick={() => set({ at: stepAnchor(scale, at, -1) })}>
              <ChevronLeft className="h-4 w-4" />
            </button>
            <h2 className={`min-w-40 text-center text-base font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`} data-testid="outlook-range">
              {rangeTitle(scale, from, to)}
            </h2>
            <button type="button" className={navButton} aria-label={t(`outlook.next.${scale}`)} onClick={() => set({ at: stepAnchor(scale, at, 1) })}>
              <ChevronRight className="h-4 w-4" />
            </button>
            {(today < from || today > to) && (
              <button type="button" onClick={() => set({ at: null })} className={`ml-1 rounded-lg px-2.5 py-1 text-xs font-medium ${isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`}>
                {t('outlook.today')}
              </button>
            )}
            {outlook.isFetching && <Loader2 className={`ml-1 h-4 w-4 animate-spin ${muted}`} />}
          </div>
        </div>
        <PlannerScaleSwitch value={scale} onChange={changeScale} />
      </div>

      <p className={`-mt-2 text-xs ${muted}`}>{t(show === 'targets' ? 'outlook.targets.intro' : 'outlook.planned.intro')}</p>

      {!hasLocation && site ? (
        <p className={`rounded-xl border px-4 py-3 text-sm ${isDark ? 'border-slate-800 text-slate-300' : 'border-slate-200 text-slate-600'}`}>{t('outlook.noLocation')}</p>
      ) : outlook.isError ? (
        <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">{t('outlook.error')}</p>
      ) : !outlook.data ? (
        <div className={`flex items-center gap-2 py-10 text-sm ${muted}`}><Loader2 className="h-4 w-4 animate-spin" />{t('outlook.loading')}</div>
      ) : show === 'targets' ? (
        <OutlookTargets outlook={outlook.data} scale={scale} planned={plannedKeys} today={today} onOpen={openNight} />
      ) : (
        <OutlookPlanned outlook={outlook.data} scale={scale} byNight={byNight} ratings={ratings} weekStart={weekStart} today={today} timeZone={timeZone} onOpen={night => openNight(night)} />
      )}
    </div>
  );
}

function rangeTitle(scale: OutlookScale, from: string, to: string): string {
  if (scale === 'year') return from.slice(0, 4);
  if (scale === 'month') return formatDate(dateFromKey(from), { month: 'long', year: 'numeric' });
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return `${formatDate(dateFromKey(from), { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })} – ${formatDate(dateFromKey(to), { day: 'numeric', month: 'short', year: 'numeric' })}`;
}
