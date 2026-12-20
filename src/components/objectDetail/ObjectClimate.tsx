/**
 * An object's year with the weather in it: from ten years of the site's archive (GET /forecast/climate with ra/dec),
 * the clear hours a night it spent above the site's minimum altitude, week by week. Geometry alone says when an object
 * is up; this says when it was up under a clear sky, which is what fills a season.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SiteClimate } from '../../lib/api/planner';
import { monthTicks, periodLabel, weekLabel } from '../../lib/climate';
import { CloudSun } from 'lucide-react';
import { Fact, FactGrid, SessionPanel } from '../ui/Panel';
import { useTheme } from '../../hooks/useTheme';
import { useObjectClimate } from '../../hooks/useObjectClimate';

const ready = (c: SiteClimate | undefined): c is SiteClimate & { object: NonNullable<SiteClimate['object']> } =>
  !!c && Array.isArray(c.weeks) && c.weeks.length > 0 && !!c.object && c.yearsWithData > 0;

/** The two facts for the panel's fact grid: the best weeks and the clear hours in a mean year. */
export function ObjectClimateFacts({ climate, loading, forceDark }: { climate: SiteClimate | undefined; loading: boolean; forceDark: boolean }) {
  const { t } = useTranslation('library');
  const fetching = climate?.loading ? t('objectDetail.climate.fetching', { done: climate.loading.done, total: climate.loading.total }) : null;
  if (!ready(climate)) {
    const value = loading || fetching ? t('objectDetail.climate.loading') : t('objectDetail.tonightPanel.unknown');
    return (
      <>
        <Fact forceDark={forceDark} label={t('objectDetail.climate.bestWeeks')} value={value} hint={fetching ?? t('objectDetail.climate.bestWeeksHint')} />
        <Fact forceDark={forceDark} label={t('objectDetail.climate.hoursPerYear')} value={value} hint={fetching ?? t('objectDetail.climate.hoursHint')} />
      </>
    );
  }
  const o = climate.object;
  const period = o.bestStartWeek !== null && o.bestEndWeek !== null
    ? periodLabel(climate.weeks, o.bestStartWeek, o.bestEndWeek)
    : t('objectDetail.climate.never');
  const basis = t('objectDetail.climate.basis', {
    years: climate.yearsWithData,
    cloud: climate.thresholds.maxCloudCover,
    minAlt: climate.minAlt,
  });
  return (
    <>
      <Fact
        forceDark={forceDark}
        label={t('objectDetail.climate.bestWeeks')}
        value={period}
        hint={o.bestStartWeek !== null ? `${t('objectDetail.climate.bestHours', { hours: o.bestHours })} ${basis}` : basis}
      />
      <Fact
        forceDark={forceDark}
        label={t('objectDetail.climate.hoursPerYear')}
        value={t('objectDetail.climate.hoursValue', { hours: o.hoursPerYear })}
        hint={`${t('objectDetail.climate.hoursHint')} ${basis}`}
      />
    </>
  );
}

/** 52 thin bars: clear hours a night with the object up, the best weeks in the accent. */
export function ObjectClimateBars({ climate, isDark }: { climate: SiteClimate | undefined; isDark: boolean }) {
  const { t } = useTranslation('library');
  const [focus, setFocus] = useState<number | null>(null);
  if (!ready(climate) || climate.object.hoursPerYear === 0) return null;
  const weeks = climate.weeks;
  const max = Math.max(...weeks.map(w => w.objectHoursMean ?? 0), 0.1);
  const { bestStartWeek: s, bestEndWeek: e } = climate.object;
  const inBest = (w: number) => s !== null && e !== null && (s <= e ? w >= s && w <= e : w >= s || w <= e);
  const ticks = monthTicks(weeks);
  const muted = isDark ? 'text-slate-500' : 'text-slate-400';
  const describe = (week: number) => {
    const w = weeks[week];
    return t('objectDetail.climate.barLabel', { date: weekLabel(w.start), hours: w.objectHoursMean ?? 0 });
  };

  return (
    <div className="mt-4">
      <p className={`text-[0.6875rem] font-medium ${muted}`}>{t('objectDetail.climate.barsTitle')}</p>
      <div className="mt-1.5 flex h-12 items-end gap-[2px]" onMouseLeave={() => setFocus(null)} role="list" aria-label={t('objectDetail.climate.barsTitle')}>
        {weeks.map(w => {
          const h = w.objectHoursMean ?? 0;
          return (
            <button
              key={w.week}
              type="button"
              role="listitem"
              aria-label={describe(w.week)}
              onMouseEnter={() => setFocus(w.week)}
              onFocus={() => setFocus(w.week)}
              onBlur={() => setFocus(null)}
              className="flex h-full min-w-0 flex-1 items-end outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60"
            >
              <span
                className={`w-full rounded-t-[2px] ${inBest(w.week) ? 'bg-accent-500' : isDark ? 'bg-slate-600' : 'bg-slate-300'} ${focus === w.week ? 'opacity-100' : inBest(w.week) ? 'opacity-90' : 'opacity-80'}`}
                style={{ height: `${h > 0 ? Math.max(4, (h / max) * 100) : 0}%` }}
              />
            </button>
          );
        })}
      </div>
      <div className={`relative mt-1 h-3.5 text-[0.625rem] ${muted}`} aria-hidden="true">
        {ticks.map(tk => (
          <span key={tk.week} className="absolute" style={{ left: `${(tk.week / weeks.length) * 100}%` }}>{tk.label}</span>
        ))}
      </div>
      <p className={`mt-1 min-h-[1rem] text-[0.6875rem] ${isDark ? 'text-slate-300' : 'text-slate-600'}`} aria-live="polite">
        {focus !== null ? describe(focus) : ''}
      </p>
    </div>
  );
}

/** The object page's panel: the facts and the bars, for the site the page uses. */
export function ObjectClimatePanel({ siteId, raHours, decDegrees }: { siteId: string; raHours: number; decDegrees: number }) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const climate = useObjectClimate(siteId, raHours, decDegrees);
  return (
    <SessionPanel title={t('objectDetail.climate.title')} icon={CloudSun}>
      <FactGrid>
        <ObjectClimateFacts climate={climate.data} loading={climate.isLoading} forceDark={false} />
      </FactGrid>
      <ObjectClimateBars climate={climate.data} isDark={isDark} />
    </SessionPanel>
  );
}
