/**
 * Ten years of clear nights at the site (GET /forecast/climate).
 *
 * A heatmap: one row per year, one column per week, and a last row for all years together. The share of clear nights
 * is a magnitude, so it is one hue from pale to deep; a week with no data is left empty rather than shaded as cloudy.
 * Hover or focus a cell for its figures, and the same numbers are in a table for screen readers. The first visit to a
 * site fetches the archive in the background, so the card says how far that got and fills in as years arrive.
 */
import { useState } from 'react';
import { useQuery, skipToken } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { getSiteClimate, type ClimateWeek, type SiteClimate as Climate } from '../../lib/api/planner';
import {
  CLIMATE_CLOUD_CHOICES,
  clearestStretch,
  monthTicks,
  periodLabel,
  storeClimateCloud,
  storedClimateCloud,
  weekLabel,
} from '../../lib/climate';
import { Select } from '../ui/Select';

interface Props {
  siteId: string | null;
  isDark: boolean;
}

/** Sequential ramp, one hue: the share of clear nights sets how far a cell goes from the track to the deep end. */
function cellColor(p: number, isDark: boolean): string {
  // Light: slate-100 to blue-800. Dark: slate-800 to blue-300, so "more clear nights" is always "more contrast".
  const from = isDark ? [30, 41, 59] : [241, 245, 249];
  const to = isDark ? [147, 197, 253] : [30, 64, 175];
  const c = from.map((f, i) => Math.round(f + (to[i] - f) * Math.min(1, Math.max(0, p))));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

const pct = (p: number) => `${Math.round(p * 100)}%`;

type Focus = { week: number; year: number | null };

export function SiteClimate({ siteId, isDark }: Props) {
  const { t } = useTranslation('forecast');
  const [cloud, setCloud] = useState(() => storedClimateCloud(siteId));
  const [cloudSite, setCloudSite] = useState(siteId);
  // Another site keeps its own limit: reset during render so the old one never shows for a frame.
  if (cloudSite !== siteId) {
    setCloudSite(siteId);
    setCloud(storedClimateCloud(siteId));
  }
  const [focus, setFocus] = useState<Focus | null>(null);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['forecast-climate', siteId, cloud],
    queryFn: siteId ? () => getSiteClimate(siteId, { maxCloudCover: cloud }) : skipToken,
    staleTime: 6 * 60 * 60_000,
    retry: 1,
    // While the archive is being fetched, look again every few seconds; then not at all.
    refetchInterval: q => ((q.state.data as Climate | undefined)?.loading ? 4000 : false),
  });

  const surface = isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const primary = isDark ? 'text-slate-100' : 'text-slate-800';
  const track = isDark ? 'bg-slate-800/60' : 'bg-slate-100';

  if (!siteId) return null;

  const usable = !!data && Array.isArray(data.weeks) && Array.isArray(data.years);
  const weeks = usable ? data.weeks : [];
  const years = usable ? data.years : [];
  const hasData = usable && data.yearsWithData > 0 && weeks.some(w => w.clearProbability !== null);
  const stretch = hasData ? clearestStretch(weeks) : null;

  const describeWeek = (w: ClimateWeek, yearIndex: number | null): string => {
    const when = t('climate.weekOf', { date: weekLabel(w.start) });
    if (yearIndex !== null) {
      const p = w.byYear[yearIndex];
      return `${when} ${years[yearIndex]} · ${p === null ? t('climate.noData') : t('climate.yearShare', { pct: pct(p) })}`;
    }
    if (w.clearProbability === null) return `${when} · ${t('climate.noData')}`;
    const parts = [
      `${when} · ${t('climate.meanShare', { pct: pct(w.clearProbability), years: data?.yearsWithData ?? 0 })}`,
    ];
    if (w.clearHoursMean !== null && w.darkHoursMean !== null) {
      parts.push(t('climate.hours', { clear: w.clearHoursMean, dark: w.darkHoursMean }));
    }
    if (w.humidityMean !== null) parts.push(t('climate.humidity', { pct: Math.round(w.humidityMean) }));
    return parts.join(' · ');
  };

  const shown = focus ? weeks[focus.week] : stretch ? weeks[stretch.start] : null;
  const shownText = focus && shown
    ? describeWeek(shown, focus.year === null ? null : years.indexOf(focus.year))
    : null;

  const grid = { gridTemplateColumns: `3.25rem repeat(${weeks.length || 52}, minmax(0, 1fr))` };
  const ticks = monthTicks(weeks);

  const cell = (w: ClimateWeek, p: number | null, year: number | null) => {
    const active = focus?.week === w.week && focus.year === year;
    return (
      <button
        key={`${year ?? 'all'}-${w.week}`}
        type="button"
        onMouseEnter={() => setFocus({ week: w.week, year })}
        onFocus={() => setFocus({ week: w.week, year })}
        onBlur={() => setFocus(null)}
        aria-label={describeWeek(w, year === null ? null : years.indexOf(year))}
        className={`block h-4 w-full outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 ${
          active ? (isDark ? 'ring-1 ring-slate-100' : 'ring-1 ring-slate-900') : ''
        } ${p === null ? `border border-dashed ${isDark ? 'border-slate-700' : 'border-slate-300'}` : ''}`}
        style={p === null ? undefined : { backgroundColor: cellColor(p, isDark) }}
      />
    );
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
      <p className={`mt-1 text-sm ${muted}`}>
        {t('climate.explain', { hours: data?.thresholds?.minClearHours ?? 3, cloud })}
      </p>

      {isLoading ? (
        <div className={`mt-4 h-48 animate-pulse rounded-xl ${track}`} />
      ) : isError || !usable ? (
        <p className={`mt-4 text-sm ${muted}`}>{t('climate.unavailable')}</p>
      ) : !hasData ? (
        <p className={`mt-4 text-sm ${muted}`} aria-live="polite">
          {data.loading ? t('climate.fetching', { done: data.loading.done, total: data.loading.total }) : t('climate.unavailable')}
        </p>
      ) : (
        <>
          <p className={`mt-3 text-sm ${primary}`}>
            {t('climate.summary', { nights: data.clearNightsPerYear ?? 0 })}
            {stretch && (
              <>
                {' '}
                {t('climate.clearest', { period: periodLabel(weeks, stretch.start, stretch.end), pct: pct(stretch.probability) })}
              </>
            )}
          </p>
          {data.loading && (
            <p className={`mt-1 text-xs ${muted}`} aria-live="polite">
              {t('climate.fetching', { done: data.loading.done, total: data.loading.total })}
            </p>
          )}

          <div className="mt-4 overflow-x-auto" onMouseLeave={() => setFocus(null)}>
            <div className="grid min-w-[44rem] gap-[2px]" style={grid}>
              <span />
              {weeks.map(w => {
                const tick = ticks.find(x => x.week === w.week);
                return (
                  <span key={w.week} className={`h-4 overflow-visible whitespace-nowrap text-[0.6875rem] ${muted}`} aria-hidden="true">
                    {tick?.label ?? ''}
                  </span>
                );
              })}
              {years.map((y, yi) => (
                <div key={y} className="contents">
                  <span className={`pr-2 text-right text-[0.6875rem] leading-4 tabular-nums ${muted}`}>{y}</span>
                  {weeks.map(w => cell(w, w.byYear[yi], y))}
                </div>
              ))}
              <span className={`mt-1 pr-2 text-right text-[0.6875rem] font-semibold leading-4 ${primary}`}>{t('climate.allYears')}</span>
              {weeks.map(w => <div key={`all-${w.week}`} className="mt-1">{cell(w, w.clearProbability, null)}</div>)}
            </div>
          </div>

          <div className={`mt-3 flex flex-wrap items-center justify-between gap-3 text-xs ${muted}`}>
            <p className="min-h-[1.25rem] text-sm" aria-live="polite">
              {shownText && <span className={primary}>{shownText}</span>}
            </p>
            <div className="flex items-center gap-2" aria-hidden="true">
              <span>{t('climate.legendLow')}</span>
              <span
                className="h-2.5 w-24 rounded-full"
                style={{ background: `linear-gradient(to right, ${cellColor(0, isDark)}, ${cellColor(1, isDark)})` }}
              />
              <span>{t('climate.legendHigh')}</span>
            </div>
          </div>
          <p className={`mt-2 text-xs ${muted}`}>{t('climate.source')}</p>

          <div className="sr-only">
            <table>
              <caption>{t('climate.title')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('climate.colWeek')}</th>
                  <th scope="col">{t('climate.colClear')}</th>
                  <th scope="col">{t('climate.colHours')}</th>
                </tr>
              </thead>
              <tbody>
                {weeks.map(w => (
                  <tr key={w.week}>
                    <th scope="row">{weekLabel(w.start)}</th>
                    <td>{w.clearProbability === null ? t('climate.noData') : pct(w.clearProbability)}</td>
                    <td>{w.clearHoursMean === null ? t('climate.noData') : String(w.clearHoursMean)}</td>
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
