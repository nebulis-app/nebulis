/**
 * Ten years of clear nights at the site (GET /forecast/climate), month by month.
 *
 * First what the coming four weeks usually bring, then the best and weakest months, then one bar per month with the
 * clear nights of a mean month written in it and a line from the worst to the best year, so a month that varies a lot
 * shows it. The best three months wear the accent and the current month is ringed. Hover or focus a month for its
 * figures; the same numbers are in a table for screen readers. The first visit to a site fetches the archive in the
 * background, so the card says how far that got and fills in as years arrive.
 */
import { useState } from 'react';
import { useQuery, skipToken } from '@tanstack/react-query';
import { Trans, useTranslation } from 'react-i18next';
import { getSiteClimate, type ClimateMonth, type SiteClimate as Climate } from '../../lib/api/planner';
import {
  CLIMATE_CLOUD_CHOICES,
  bestMonths,
  bestStretch,
  comingNights,
  type ComingNight,
  monthName,
  nextWeeks,
  storeClimateCloud,
  storedClimateCloud,
  weakestMonth,
} from '../../lib/climate';
import { Select } from '../ui/Select';
import { MoonDisk } from '../ui/MoonDisk';
import { translateMoonPhase } from '../../lib/moonPhaseLabel';
import { formatDate } from '../../lib/formatLocale';

interface Props {
  siteId: string | null;
  isDark: boolean;
}

/** Height of the tallest whisker, px. */
const CHART_PX = 200;
/** Height of a coming night's bar at a 100 % chance, px. */
const NIGHT_PX = 96;
/** Nights in the coming view, and in its best stretch. */
const COMING_NIGHTS = 30;
const STRETCH_NIGHTS = 5;

const round = (v: number | null) => (v === null ? 0 : Math.round(v));

export function SiteClimate({ siteId, isDark }: Props) {
  const { t } = useTranslation('forecast');
  const [cloud, setCloud] = useState(() => storedClimateCloud(siteId));
  const [cloudSite, setCloudSite] = useState(siteId);
  // Another site keeps its own limit: reset during render so the old one never shows for a frame.
  if (cloudSite !== siteId) {
    setCloudSite(siteId);
    setCloud(storedClimateCloud(siteId));
  }
  const [focus, setFocus] = useState<number | null>(null);
  const [nightFocus, setNightFocus] = useState<number | null>(null);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['forecast-climate', siteId, cloud],
    queryFn: siteId ? () => getSiteClimate(siteId, { maxCloudCover: cloud }) : skipToken,
    staleTime: 6 * 60 * 60_000,
    retry: 1,
    // While the archive is being fetched, look again every few seconds; then not at all.
    refetchInterval: q => ((q.state.data as Climate | undefined)?.loading ? 4000 : false),
  });

  const surface = isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200';
  const inset = isDark ? 'bg-slate-800/50 border-slate-800' : 'bg-slate-50 border-slate-200';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const body = isDark ? 'text-slate-300' : 'text-slate-600';
  const primary = isDark ? 'text-slate-100' : 'text-slate-800';
  const track = isDark ? 'bg-slate-800/60' : 'bg-slate-100';

  if (!siteId) return null;

  const usable = !!data && Array.isArray(data.weeks) && Array.isArray(data.months);
  const months: ClimateMonth[] = usable ? data.months! : [];
  const hasData = usable && data.yearsWithData > 0 && months.some(m => m.clearNightsMean !== null);
  const best = hasData ? bestMonths(months) : null;
  const weakest = hasData ? weakestMonth(months) : null;
  const next = hasData ? nextWeeks(data.weeks, data.clearNightsPerYear, new Date()) : null;
  const thisMonth = new Date().getMonth() + 1;
  const inBest = (i: number) => best !== null && (best.start <= best.end ? i >= best.start && i <= best.end : i >= best.start || i <= best.end);
  const top = Math.max(1, ...months.map(m => m.clearNightsMax ?? m.clearNightsMean ?? 0));
  const px = (v: number | null) => Math.round(((v ?? 0) / top) * CHART_PX);
  const peak = months.reduce<ClimateMonth | null>((a, m) => (m.clearNightsMean !== null && (!a || m.clearNightsMean > a.clearNightsMean!) ? m : a), null);
  const shown = months.find(m => m.month === (focus ?? peak?.month)) ?? null;
  const coming = hasData ? comingNights(data.days, new Date(), COMING_NIGHTS) : [];
  const stretch = coming.length > 0 ? bestStretch(coming, STRETCH_NIGHTS) : null;
  const inStretch = (i: number) => stretch !== null && i >= stretch.start && i <= stretch.end;
  const dayLabel = (d: Date) => formatDate(d, { weekday: 'short', day: 'numeric', month: 'short' });
  const describeNight = (n: ComingNight): string =>
    t(n.probability === null ? 'climate.comingNoData' : 'climate.comingLine', {
      date: dayLabel(n.date),
      percent: Math.round((n.probability ?? 0) * 100),
      moon: Math.round(n.moon * 100),
      phase: translateMoonPhase(t, n.phase),
    });
  const nightShown = nightFocus !== null ? coming[nightFocus] : stretch ? coming[stretch.start] : null;

  const describe = (m: ClimateMonth): string => {
    const month = monthName(m.month, 'long');
    if (m.clearNightsMean === null) return t('climate.monthNoData', { month });
    return t('climate.monthLine', {
      month,
      mean: round(m.clearNightsMean),
      min: round(m.clearNightsMin),
      minYear: m.minYear,
      max: round(m.clearNightsMax),
      maxYear: m.maxYear,
    });
  };

  return (
    <section className={`rounded-2xl border p-5 ${surface}`} aria-labelledby="site-climate-title">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <h2 id="site-climate-title" className={`font-display text-lg font-semibold ${primary}`}>
          {t('climate.title')}
        </h2>
        <label className={`flex items-center gap-2 text-xs ${muted}`}>
          {t('climate.cloudLimit')}
          <Select
            size="sm"
            className="w-auto"
            isDark={isDark}
            value={cloud}
            onChange={e => {
              const v = Number(e.target.value);
              setCloud(v);
              storeClimateCloud(siteId, v);
            }}
          >
            {CLIMATE_CLOUD_CHOICES.map(c => (
              <option key={c} value={c}>{`≤ ${c}%`}</option>
            ))}
          </Select>
        </label>
      </div>

      {isLoading ? (
        <div className={`mt-4 h-64 animate-pulse rounded-xl ${track}`} />
      ) : isError || !usable ? (
        <p className={`mt-4 text-sm ${muted}`}>{t('climate.unavailable')}</p>
      ) : !hasData ? (
        <p className={`mt-4 text-sm ${muted}`} aria-live="polite">
          {data.loading ? t('climate.fetching', { done: data.loading.done, total: data.loading.total }) : t('climate.unavailable')}
        </p>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap items-stretch gap-x-8 gap-y-3">
            {next && (
              <div className={`flex min-w-[16rem] flex-col gap-0.5 rounded-xl border px-4 py-3 ${inset}`}>
                <span className={`text-xs ${muted}`}>{t('climate.nextTitle')}</span>
                <span className={`font-display text-3xl font-semibold tabular-nums ${primary}`}>
                  {next.nights} <span className="text-2xl">{t('climate.nextUnit')}</span>
                </span>
                <span className={`text-xs ${body}`}>
                  {t(next.compared === 'better' ? 'climate.nextBetter' : next.compared === 'worse' ? 'climate.nextWorse' : 'climate.nextAverage', { days: next.days })}
                </span>
              </div>
            )}
            <div className="flex flex-col justify-center gap-1.5">
              {best && (
                <p className={`text-sm sm:text-base ${primary}`}>
                  <Trans
                    t={t}
                    i18nKey="climate.best"
                    values={{
                      from: monthName(months[best.start].month, 'long'),
                      to: monthName(months[best.end].month, 'long'),
                      nights: Math.round(best.mean),
                    }}
                    components={{ 1: <strong className="font-semibold text-accent-500" /> }}
                  />
                </p>
              )}
              {weakest && (
                <p className={`text-sm sm:text-base ${primary}`}>
                  {t('climate.weakest', { month: monthName(weakest.month, 'long'), nights: round(weakest.clearNightsMean) })}
                </p>
              )}
              <p className={`text-xs ${muted}`}>
                {t('climate.perYear', { nights: data.clearNightsPerYear ?? 0 })}
              </p>
            </div>
          </div>
          {data.loading && (
            <p className={`mt-2 text-xs ${muted}`} aria-live="polite">
              {t('climate.fetching', { done: data.loading.done, total: data.loading.total })}
            </p>
          )}

          {coming.length > 0 && (
            <div className="mt-5">
              <h3 className={`text-sm font-semibold ${primary}`}>{t('climate.comingTitle')}</h3>
              <p className={`mt-1 text-sm ${body}`}>
                {stretch
                  ? t('climate.comingBest', {
                    from: dayLabel(coming[stretch.start].date),
                    to: dayLabel(coming[stretch.end].date),
                    percent: Math.round(stretch.probability * 100),
                    moon: Math.round(stretch.moonMax * 100),
                  })
                  : t('climate.comingNone')}
              </p>
              <ul className="mt-3 flex gap-0.5" aria-label={t('climate.comingLabel')} onMouseLeave={() => setNightFocus(null)}>
                {coming.map((n, i) => {
                  const h = Math.round((n.probability ?? 0) * NIGHT_PX);
                  const newMonth = i === 0 || n.date.getDate() === 1;
                  return (
                    <li key={n.date.getTime()} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                      <span aria-hidden="true" className={`h-4 whitespace-nowrap text-[0.6875rem] ${muted}`}>
                        {newMonth ? monthName(n.date.getMonth() + 1) : ''}
                      </span>
                      <button
                        type="button"
                        aria-label={describeNight(n)}
                        onMouseEnter={() => setNightFocus(i)}
                        onFocus={() => setNightFocus(i)}
                        onBlur={() => setNightFocus(null)}
                        className={`relative block w-full rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 ${track}`}
                        style={{ height: NIGHT_PX }}
                      >
                        <span
                          aria-hidden="true"
                          className={`absolute inset-x-0 bottom-0 rounded-lg ${
                            inStretch(i) ? 'bg-accent-500' : isDark ? 'bg-slate-500' : 'bg-slate-400'
                          } ${nightFocus === i ? 'brightness-110' : ''}`}
                          style={{ height: Math.max(h, n.probability === null ? 0 : 2), opacity: 0.35 + 0.65 * (1 - n.moon) }}
                        />
                      </button>
                      <MoonDisk illumination={n.moon * 100} phase={n.phase} size={12} />
                      <span aria-hidden="true" className={`text-[0.6875rem] tabular-nums ${i === 0 ? `font-semibold ${primary}` : muted}`}>
                        {n.date.getDate()}
                      </span>
                    </li>
                  );
                })}
              </ul>
              <div className={`mt-2 flex flex-wrap items-center justify-between gap-3 text-xs ${muted}`}>
                <p className={`min-h-[1.25rem] text-sm ${body}`} aria-live="polite">
                  {nightShown && describeNight(nightShown)}
                </p>
                <div className="flex items-center gap-4" aria-hidden="true">
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-accent-500" />
                    {t('climate.comingLegendBest')}
                  </span>
                  <span>{t('climate.comingLegendBar')}</span>
                </div>
              </div>
            </div>
          )}

          <h3 className={`mt-6 text-sm font-semibold ${primary}`}>{t('climate.monthsTitle')}</h3>
          <ul
            className="mt-3 flex gap-1.5"
            aria-label={t('climate.barsLabel')}
            onMouseLeave={() => setFocus(null)}
          >
            {months.map((m, i) => {
              const now = m.month === thisMonth;
              const h = px(m.clearNightsMean);
              const lo = px(m.clearNightsMin);
              const hi = px(m.clearNightsMax);
              const whisker = isDark ? 'bg-slate-400/60' : 'bg-slate-500/60';
              return (
                <li key={m.month} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
                  <button
                    type="button"
                    aria-label={describe(m)}
                    onMouseEnter={() => setFocus(m.month)}
                    onFocus={() => setFocus(m.month)}
                    onBlur={() => setFocus(null)}
                    className="relative block w-full outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60"
                    style={{ height: CHART_PX }}
                  >
                    {m.clearNightsMin !== null && m.clearNightsMax !== null && (
                      <>
                        <span aria-hidden="true" className={`absolute left-1/2 w-0.5 -translate-x-1/2 ${whisker}`} style={{ bottom: lo, height: Math.max(hi - lo, 1) }} />
                        <span aria-hidden="true" className={`absolute left-1/2 h-0.5 w-2.5 -translate-x-1/2 ${whisker}`} style={{ bottom: hi }} />
                        <span aria-hidden="true" className={`absolute left-1/2 h-0.5 w-2.5 -translate-x-1/2 ${whisker}`} style={{ bottom: lo }} />
                      </>
                    )}
                    <span
                      aria-hidden="true"
                      className={`absolute inset-x-[18%] bottom-0 rounded-t-md ${
                        inBest(i) ? 'bg-accent-500' : isDark ? 'bg-slate-600' : 'bg-slate-300'
                      } ${now ? `ring-2 ring-offset-2 ${isDark ? 'ring-slate-100 ring-offset-slate-900' : 'ring-slate-800 ring-offset-white'}` : ''} ${
                        focus === m.month ? 'brightness-110' : ''
                      }`}
                      style={{ height: Math.max(h, 2) }}
                    />
                    {m.clearNightsMean !== null && (
                      <span
                        aria-hidden="true"
                        className={`absolute inset-x-0 text-center text-xs font-semibold tabular-nums ${
                          h >= 26 ? (inBest(i) ? 'text-slate-950' : isDark ? 'text-white' : 'text-slate-800') : primary
                        }`}
                        style={{ bottom: h >= 26 ? h - 22 : h + 4 }}
                      >
                        {round(m.clearNightsMean)}
                      </span>
                    )}
                  </button>
                  <span aria-hidden="true" className={`whitespace-nowrap text-[0.6875rem] ${now ? `font-semibold ${primary}` : muted}`}>
                    {monthName(m.month)}
                    {now && ` · ${t('climate.now')}`}
                  </span>
                </li>
              );
            })}
          </ul>

          <div className={`mt-3 flex flex-wrap items-center justify-between gap-3 text-xs ${muted}`}>
            <p className={`min-h-[1.25rem] text-sm ${body}`} aria-live="polite">
              {shown && describe(shown)}
            </p>
            <div className="flex items-center gap-4" aria-hidden="true">
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-accent-500" />
                {t('climate.legendBest')}
              </span>
              <span className="flex items-center gap-1.5">
                <span className={`h-3 w-0.5 ${isDark ? 'bg-slate-400' : 'bg-slate-500'}`} />
                {t('climate.legendRange')}
              </span>
            </div>
          </div>
          <p className={`mt-2 text-xs ${muted}`}>
            {t('climate.rule', { hours: data.thresholds?.minClearHours ?? 3, cloud })} {t('climate.source')}
          </p>

          <div className="sr-only">
            <table>
              <caption>{t('climate.title')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('climate.colMonth')}</th>
                  <th scope="col">{t('climate.colMean')}</th>
                  <th scope="col">{t('climate.colRange')}</th>
                </tr>
              </thead>
              <tbody>
                {months.map(m => (
                  <tr key={m.month}>
                    <th scope="row">{monthName(m.month, 'long')}</th>
                    <td>{m.clearNightsMean === null ? t('climate.noData') : String(round(m.clearNightsMean))}</td>
                    <td>
                      {m.clearNightsMin === null || m.clearNightsMax === null
                        ? t('climate.noData')
                        : `${round(m.clearNightsMin)} (${m.minYear}) – ${round(m.clearNightsMax)} (${m.maxYear})`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
