/**
 * Ten years of clear nights at the site (GET /forecast/climate).
 *
 * First the next 30 nights: a bar for how often each date was clear, the Moon it will have, and a bracket over the best
 * five nights in a row, clear and dark. Then one bar per month with the clear nights of a mean year and a line from the
 * worst to the best year. The tinted bars are the best stretch and the best three months; the others stand back, as in
 * the two-week outlook. Hover, tap or focus a bar for its figures. The first visit to a site fetches the archive in the
 * background, and the card fills in as years arrive.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ClimateMonth } from '../../lib/api/planner';
import {
  bestMonths, bestStretch, CLIMATE_CLOUD_CHOICES, comingNights, dayText, monthName, onRing, storeClimateCloud, storedClimateCloud,
  usualClearNights, weakestMonth, type ComingNight,
} from '../../lib/climate';
import { translateMoonPhase } from '../../lib/moonPhaseLabel';
import { plannerDateKeyForInstant } from '../../lib/nightWindow';
import { useSiteClimate } from '../../hooks/useSiteClimate';
import { MoonDisk } from '../ui/MoonDisk';
import { QueryFailure } from '../ui/QueryFailure';
import { Select } from '../ui/Select';

interface Props {
  siteId: string;
  timeZone: string;
  isDark: boolean;
}

const COMING_NIGHTS = 30;
const FOUR_WEEKS = 28;
const STRETCH_NIGHTS = 5;
const NIGHT_COLUMNS = { gridTemplateColumns: `repeat(${COMING_NIGHTS}, minmax(0, 1fr))` };
const pct = (share: number) => Math.round(share * 100);
const dayLabel = (day: string) => dayText(day, { weekday: 'short', day: 'numeric', month: 'short' });

export function SiteClimate({ siteId, timeZone, isDark }: Props) {
  const { t } = useTranslation('forecast');
  const [cloud, setCloud] = useState(() => storedClimateCloud(siteId));
  const [nightFocus, setNightFocus] = useState<number | null>(null);
  const [monthFocus, setMonthFocus] = useState<number | null>(null);
  const query = useSiteClimate(siteId, cloud);
  const data = query.data && Array.isArray(query.data.months) && Array.isArray(query.data.days) ? query.data : undefined;

  const surface = isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const secondary = isDark ? 'text-slate-300' : 'text-slate-600';
  const primary = isDark ? 'text-slate-100' : 'text-slate-800';
  const track = isDark ? 'bg-slate-800/60' : 'bg-slate-100';
  const picked = isDark ? 'bg-slate-800/50' : 'bg-slate-50';
  const column = 'flex flex-col items-stretch rounded-lg text-center outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent-500/50';

  const months = data?.months ?? [];
  const hasData = months.some(m => m.clearNightsMean !== null);
  const best = bestMonths(months);
  const weakest = weakestMonth(months);
  const today = plannerDateKeyForInstant(new Date(), timeZone);
  const coming = data && hasData ? comingNights(data.days, today, timeZone, COMING_NIGHTS) : [];
  const stretch = bestStretch(coming, STRETCH_NIGHTS);
  const usual = usualClearNights(coming.slice(0, FOUR_WEEKS), data?.clearNightsPerYear ?? null);
  const top = Math.max(1, ...months.map(m => m.clearNightsMax ?? 0));
  const height = (nights: number | null) => `${((nights ?? 0) / top) * 100}%`;

  const nightShown = nightFocus ?? stretch?.start ?? 0;
  const monthShown = monthFocus ?? Number(today.slice(5, 7)) - 1;
  const describeNight = (n: ComingNight): string => t(n.probability === null ? 'climate.nightNoData' : 'climate.night', {
    date: dayLabel(n.day), percent: pct(n.probability ?? 0), moon: pct(n.moon), phase: translateMoonPhase(t, n.phase),
  });
  const describeMonth = (m: ClimateMonth): string => (m.clearNightsMean === null
    ? t('climate.monthNoData', { month: monthName(m.month, 'long') })
    : t('climate.month', {
      month: monthName(m.month, 'long'), mean: Math.round(m.clearNightsMean),
      min: Math.round(m.clearNightsMin ?? 0), minYear: m.minYear, max: Math.round(m.clearNightsMax ?? 0), maxYear: m.maxYear,
    }));

  const summary = [
    data?.clearNightsPerYear != null && hasData ? t('climate.perYear', { nights: data.clearNightsPerYear }) : null,
    best ? t('climate.best', { from: monthName(months[best.start].month, 'long'), to: monthName(months[best.end].month, 'long'), nights: Math.round(best.mean) }) : null,
    weakest ? t('climate.weakest', { month: monthName(weakest.month, 'long'), nights: Math.round(weakest.nights) }) : null,
  ].filter(Boolean).join(' ');

  return (
    <section className={`rounded-2xl border p-5 ${surface}`} aria-labelledby="site-climate-title">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="site-climate-title" className={`font-display text-lg font-semibold ${primary}`}>{t('climate.title')}</h2>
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
            {CLIMATE_CLOUD_CHOICES.map(c => <option key={c} value={c}>{t('climate.cloudChoice', { cloud: c })}</option>)}
          </Select>
        </label>
      </div>

      {query.isLoading && <div className={`mt-4 h-64 animate-pulse rounded-xl ${track}`} />}
      <QueryFailure queries={[query]} compact />
      {summary && <p className={`mt-2 text-sm ${secondary}`}>{summary}</p>}
      {data?.loading && (
        <p className={`mt-2 text-sm ${muted}`} role="status">{t('climate.fetching', { done: data.loading.done, total: data.loading.total })}</p>
      )}
      {data && !data.loading && data.yearsWithData < data.years.length && (
        <p className={`mt-2 text-sm ${muted}`}>{t('climate.incomplete', { done: data.yearsWithData, total: data.years.length })}</p>
      )}

      {data && hasData && (
        <>
          <h3 className={`mt-6 font-display text-sm font-semibold ${primary}`}>{t('climate.nightsTitle')}</h3>
          <p className={`mt-1 text-sm ${secondary}`}>
            {[
              stretch && t('climate.stretch', {
                from: dayLabel(coming[stretch.start].day), to: dayLabel(coming[stretch.end].day), percent: pct(stretch.probability), moon: pct(stretch.moonMax),
              }),
              usual && t(usual.compared === 'better' ? 'climate.usualBetter' : usual.compared === 'worse' ? 'climate.usualWorse' : 'climate.usualAverage', { nights: usual.nights, days: FOUR_WEEKS }),
            ].filter(Boolean).join(' ')}
          </p>
          <div className="mt-3 overflow-x-auto">
            <div className="min-w-[44rem]">
              <div className="grid h-6 gap-[2px]" style={NIGHT_COLUMNS} aria-hidden="true">
                {stretch && (
                  <span
                    className={`whitespace-nowrap border-b-2 text-center text-[0.6875rem] font-semibold ${primary} ${isDark ? 'border-slate-300' : 'border-slate-600'}`}
                    style={{ gridColumn: `${stretch.start + 1} / span ${STRETCH_NIGHTS}` }}
                  >
                    {t('climate.stretchLabel')}
                  </span>
                )}
              </div>
              <ul className="mt-1 grid gap-[2px]" style={NIGHT_COLUMNS} aria-label={t('climate.nightsLabel')} onMouseLeave={() => setNightFocus(null)}>
                {coming.map((n, i) => (
                  <li key={n.day}>
                    <button
                      type="button"
                      aria-label={describeNight(n)}
                      onClick={() => setNightFocus(i)}
                      onMouseEnter={() => setNightFocus(i)}
                      onFocus={() => setNightFocus(i)}
                      onBlur={() => setNightFocus(null)}
                      className={`${column} w-full pb-1 ${nightShown === i ? picked : ''}`}
                    >
                      <span className={`flex h-24 items-end overflow-hidden rounded-t-lg ${track}`}>
                        {n.probability !== null && (
                          <span
                            className={`chart-bar w-full rounded-t-lg ${stretch && i >= stretch.start && i <= stretch.end ? 'chart-bar-best' : ''}`}
                            style={{ height: `${Math.max(pct(n.probability), 2)}%`, opacity: stretch && i >= stretch.start && i <= stretch.end ? 1 : 0.5 }}
                          />
                        )}
                      </span>
                      <span aria-hidden="true" className="mx-auto mt-1.5"><MoonDisk illumination={n.moon * 100} phase={n.phase} size={12} /></span>
                      <span className={`mt-1 text-[0.6875rem] tabular-nums ${nightShown === i ? primary : muted}`}>{Number(n.day.slice(8))}</span>
                      <span className={`h-4 whitespace-nowrap text-[0.6875rem] ${muted}`}>
                        {i === 0 || n.day.endsWith('-01') ? monthName(Number(n.day.slice(5, 7)), 'short') : ''}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <p className={`mt-2 text-sm ${secondary}`} aria-live="polite">{describeNight(coming[nightShown])}</p>

          <h3 className={`mt-6 font-display text-sm font-semibold ${primary}`}>{t('climate.monthsTitle')}</h3>
          <ul className="mt-3 grid grid-cols-12 gap-0.5 sm:gap-1.5" aria-label={t('climate.monthsLabel')} onMouseLeave={() => setMonthFocus(null)}>
            {months.map((m, i) => {
              const now = m.month === Number(today.slice(5, 7));
              return (
                <li key={m.month}>
                  <button
                    type="button"
                    aria-label={describeMonth(m)}
                    onClick={() => setMonthFocus(i)}
                    onMouseEnter={() => setMonthFocus(i)}
                    onFocus={() => setMonthFocus(i)}
                    onBlur={() => setMonthFocus(null)}
                    className={`${column} w-full py-1 ${monthShown === i ? picked : ''}`}
                  >
                    <span className={`h-5 font-display text-xs font-semibold tabular-nums ${primary}`}>
                      {m.clearNightsMean === null ? '' : Math.round(m.clearNightsMean)}
                    </span>
                    <span className="relative mt-1 block h-40">
                      <span
                        className={`chart-bar absolute inset-x-[15%] bottom-0 sm:rounded-t-lg ${best && onRing(i, best.start, best.end) ? 'chart-bar-best' : ''}`}
                        style={{ height: height(m.clearNightsMean), opacity: best && onRing(i, best.start, best.end) ? 1 : 0.5 }}
                      />
                      {/* Over the bar, so the worst year shows too. */}
                      {m.clearNightsMin !== null && m.clearNightsMax !== null && (
                        <span className={`absolute left-1/2 w-2 -translate-x-1/2 ${primary}`} style={{ bottom: height(m.clearNightsMin), height: height(m.clearNightsMax - m.clearNightsMin) }}>
                          <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-current" />
                          <span className="absolute inset-x-0 top-0 h-px bg-current" />
                          <span className="absolute inset-x-0 bottom-0 h-px bg-current" />
                        </span>
                      )}
                    </span>
                    <span className={`mt-1.5 text-[0.6875rem] ${now ? `font-semibold ${primary}` : muted}`}>
                      <span className="sm:hidden">{monthName(m.month, 'narrow')}</span>
                      <span className="hidden sm:inline">{monthName(m.month, 'short')}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className={`mt-2 text-sm ${secondary}`} aria-live="polite">{describeMonth(months[monthShown])}</p>

          <p className={`mt-4 text-xs ${muted}`}>
            {t('climate.rule', { hours: data.thresholds.minClearHours, cloud })} {t('climate.source')}
          </p>
        </>
      )}
    </section>
  );
}
