/**
 * An object's year with the weather in it: from ten years of the site's archive (GET /forecast/climate with ra and dec),
 * the clear hours a night it spent above the site's minimum altitude, week by week. Geometry alone says when an object
 * is up; this says when it was up under a clear sky.
 *
 * The 52 bars are one chart to point at or step through with the arrow keys, like the sky card: a week is a few pixels
 * wide on a phone, too narrow to be a button.
 */
import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { CloudSun } from 'lucide-react';
import { monthName, onRing, periodLabel, storedClimateCloud, weekLabel, weekOf } from '../../lib/climate';
import { formatNumber } from '../../lib/formatLocale';
import { useSiteClimate } from '../../hooks/useSiteClimate';
import { useTheme } from '../../hooks/useTheme';
import { Fact, FactGrid, SessionPanel } from '../ui/Panel';
import { QueryFailure } from '../ui/QueryFailure';

export function ObjectClimate({ siteId, raHours, decDegrees }: { siteId: string; raHours: number; decDegrees: number }) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const query = useSiteClimate(siteId, storedClimateCloud(siteId), { ra: raHours, dec: decDegrees });
  const [focus, setFocus] = useState<number | null>(null);
  const climate = query.data && Array.isArray(query.data.weeks) ? query.data : undefined;
  const object = climate?.object;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const secondary = isDark ? 'text-slate-300' : 'text-slate-600';

  const weeks = climate?.weeks ?? [];
  const max = Math.max(0.1, ...weeks.map(w => w.objectHoursMean ?? 0));
  const start = object?.bestStartWeek ?? null;
  const end = object?.bestEndWeek ?? null;
  // It opens on now, the week a person can act on; the figures above already name the best weeks.
  const thisWeek = weekOf(weeks, new Date());
  const shown = focus ?? thisWeek;
  const describe = (i: number) => t(i === thisWeek ? 'objectDetail.climate.thisWeek' : 'objectDetail.climate.week', {
    from: weekLabel(weeks[i]), hours: formatNumber(weeks[i].objectHoursMean ?? 0, { maximumFractionDigits: 1 }),
  });
  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setFocus(Math.max(0, Math.min(weeks.length - 1, Math.floor(((e.clientX - box.left) / box.width) * weeks.length))));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const next = e.key === 'ArrowRight' ? shown + 1 : e.key === 'ArrowLeft' ? shown - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? weeks.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    setFocus((next + weeks.length) % weeks.length);
  };

  return (
    <SessionPanel title={t('objectDetail.climate.title')} icon={CloudSun}>
      {query.isLoading && <p className={`text-sm ${muted}`}>{t('objectDetail.climate.loading')}</p>}
      <QueryFailure queries={[query]} compact />
      {climate?.loading && (
        <p className={`mb-3 text-sm ${muted}`} role="status">{t('objectDetail.climate.fetching', { done: climate.loading.done, total: climate.loading.total })}</p>
      )}
      {climate && !climate.loading && climate.yearsWithData === 0 && <p className={`text-sm ${muted}`}>{t('objectDetail.climate.unavailable')}</p>}
      {climate && climate.yearsWithData > 0 && (start === null || end === null || !object) && (
        <p className={`text-sm ${muted}`}>{t('objectDetail.climate.never', { minAlt: climate.minAlt })}</p>
      )}
      {climate && object && start !== null && end !== null && (
        <>
          <FactGrid className="sm:grid-cols-3">
            <Fact label={t('objectDetail.climate.bestWeeks')} value={periodLabel(weeks, start, end)} />
            <Fact label={t('objectDetail.climate.bestHours')} value={t('objectDetail.climate.hours', { hours: formatNumber(object.bestHours) })} />
            <Fact label={t('objectDetail.climate.hoursPerYear')} value={t('objectDetail.climate.hours', { hours: formatNumber(object.hoursPerYear) })} />
          </FactGrid>
          <div
            role="slider"
            tabIndex={0}
            aria-label={t('objectDetail.climate.chartLabel')}
            aria-valuemin={1}
            aria-valuemax={weeks.length}
            aria-valuenow={shown + 1}
            aria-valuetext={describe(shown)}
            onKeyDown={onKeyDown}
            onPointerDown={pick}
            onPointerMove={e => { if (e.pointerType === 'mouse') pick(e); }}
            onPointerLeave={e => { if (e.pointerType === 'mouse') setFocus(null); }}
            className="mt-5 touch-pan-y select-none rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
          >
            <div className="flex h-24 items-end" aria-hidden="true">
              {weeks.map((w, i) => (
                <span key={w.week} className={`flex h-full min-w-0 flex-1 items-end px-px ${shown === i ? (isDark ? 'bg-slate-800' : 'bg-slate-100') : ''}`}>
                  <span className={`chart-bar w-full ${onRing(i, start, end) ? 'chart-bar-best' : ''}`} style={{ height: `${((w.objectHoursMean ?? 0) / max) * 100}%`, opacity: onRing(i, start, end) ? 1 : 0.5 }} />
                </span>
              ))}
            </div>
            <div className={`mt-1.5 grid grid-cols-12 text-[0.6875rem] ${muted}`} aria-hidden="true">
              {Array.from({ length: 12 }, (_, m) => (
                <span key={m}>
                  <span className="sm:hidden">{monthName(m + 1, 'narrow')}</span>
                  <span className="hidden sm:inline">{monthName(m + 1, 'short')}</span>
                </span>
              ))}
            </div>
          </div>
          <p className={`mt-2 text-sm ${secondary}`} aria-live="polite">{describe(shown)}</p>
          <p className={`mt-2 text-xs ${muted}`}>
            {t('objectDetail.climate.basis', { years: climate.yearsWithData, cloud: climate.thresholds.maxCloudCover, minAlt: climate.minAlt })}
          </p>
        </>
      )}
    </SessionPanel>
  );
}
