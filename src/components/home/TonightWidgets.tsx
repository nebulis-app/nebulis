/** Tonight's headline widgets: is it worth going out, when next, and how the night runs. */
import { useMemo, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import SunCalc from 'suncalc';
import { RefreshCw } from 'lucide-react';
import type { ObservingSite } from '../../lib/api/sites';
import type { HomeData } from './useHomeData';
import { LoadError } from './LoadError';
import { averageSeeing, nextClearNight, type WidgetSize } from './homeWidgets';
import { localDateKey } from '../../lib/forecastNights';
import { forecastHref } from '../../lib/forecastTab';
import { formatDate } from '../../lib/formatLocale';
import { SEEING_KEYS, scoreLabel, verdictText } from '../../lib/forecastScore';
import { hoursInWindow, scoreNight } from '../../lib/plannerNight';
import { nightWindowFor } from '../../lib/nightWindow';
import { windowPrefsOf } from '../../lib/imagingWindow';
import { formatHm } from '../../lib/timeFormat';
import { ScoreDial } from '../ui/ScoreDial';
import { Tip } from '../ui/Tip';
import { buttonClass } from '../ui/buttonClass';
import { useOutlook } from '../../hooks/useOutlook';
import { useTheme } from '../../hooks/useTheme';

interface Props {
  data: HomeData;
  site: ObservingSite | null;
}

function useNight(data: HomeData, site: ObservingSite | null) {
  const { t } = useTranslation(['home', 'forecast']);
  const tz = site?.timezone;
  const night = useMemo(
    // A night too bright for deep sky has no score, as one with the Sun up has none.
    () => (data.forecast && data.forecast.tonight.night?.level !== 'too_bright' && data.forecast.tonight.night?.level !== 'sun_up'
      ? scoreNight(data.hours, data.forecast.tonight.moonIllumination, tz, data.darkWindow, t, data.now)
      : null),
    [data.forecast, data.hours, data.darkWindow, tz, t, data.now],
  );
  return { t, tz, night, best: night?.bestWindow ?? null };
}

/** Why there is nothing to show: no site, still loading, or the request failed. `empty` is for a loaded forecast
 *  that lacks what the widget needs. */
export function NoForecast({ data, site, empty }: Props & { empty?: string }) {
  const { t } = useTranslation('home');
  const { isDark } = useTheme();
  const sunUp = data.forecast?.tonight.night?.reason === 'sun_up';
  const tooBright = data.forecast?.tonight.night?.level === 'too_bright';
  return (
    <div className="flex h-full flex-col items-start justify-center gap-2 text-[0.6875rem] text-slate-500">
      <span>{!site ? t('hero.noSiteBody') : data.forecastLoading ? t('hero.loading') : data.forecastError ? t('hero.error') : sunUp ? t('common:nightVerdict.sunUp') : tooBright ? t('common:nightVerdict.noDarkness') : empty ?? t('widgets.weather.empty')}</span>
      {!site && <Link to="/settings?tab=sky&section=sites" className="font-medium text-accent-500 hover:text-accent-400">{t('hero.noSite')}</Link>}
      {site && data.forecastError && (
        <button type="button" onClick={data.refetchForecast} className={buttonClass('secondary', 'sm', isDark)}>
          <RefreshCw className="h-3.5 w-3.5" /> {t('hero.retry')}
        </button>
      )}
    </div>
  );
}

function plannedSummary(blocks: HomeData['blocks']): { count: number; hours: number } {
  let ms = 0;
  for (const b of blocks ?? []) {
    const start = new Date(b.startTime).getTime();
    const end = new Date(b.endTime).getTime();
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) ms += end - start;
  }
  return { count: blocks?.length ?? 0, hours: Math.round((ms / 3_600_000) * 10) / 10 };
}

/** Keeps "6:25 PM" on one line, so a headline that wraps never leaves its PM behind. */
const wholeTimes = (text: string) => text.replace(/(\d)\s([AP]M)/g, '$1\u00a0$2');

export function SkyForecast({ data, site }: Props) {
  const { t, tz, night, best } = useNight(data, site);
  const outlook = useOutlook(site?.id ?? null);
  if (!night || !site) return <NoForecast data={data} site={site} />;
  const planned = plannedSummary(data.blocks);
  const next = data.nextNightOnBoard ? null : nextNight(data, site, night, best, outlook, t);
  // Tonight's own hours are in the facts already, so only a later night is worth a mention here.
  const later = next && next.kind !== 'tonight' ? next : null;
  const laterDetail = later && (later.window ? `${formatHm(later.window.start, tz)}–${formatHm(later.window.end, tz)}` : later.kind === 'none' ? later.bestDate : null);
  const laterScore = later?.kind === 'later' && later.score != null ? `${later.score} ${scoreLabel(later.score, t)}` : null;
  const seeing = averageSeeing(data.hours);
  const bestHour = night.bestHour;
  const bestFactLabel = bestHour ? t('tonightHero.bestHour', { ns: 'forecast' }) : t(best && night.passedWindow ? 'hero.nextWindow' : 'hero.best');
  const bestFactValue = best
    ? `${formatHm(best.start, tz)}–${formatHm(best.end, tz)}`
    : bestHour
      ? `${formatHm(bestHour.start, tz)}–${formatHm(bestHour.end, tz)}`
      : night.passedWindow
        ? t('hero.windowPassed')
        : night.leastBadHour
          ? t('tonightHero.leastBad', { ns: 'forecast' })
          : t('widgets.forecast.noWindow');
  const facts = [
    { label: bestFactLabel, value: bestFactValue },
    { label: t('widgets.weather.cloud'), value: `${Math.round(night.cloudCover)}%` },
    { label: t('widgets.weather.seeing'), value: seeing ? t(`hourDetail.seeingName.${SEEING_KEYS[seeing]}`, { ns: 'forecast' }) : '—' },
    { label: t('widgets.weather.dew'), value: night.dewRisk ? t('widgets.weather.high') : t('widgets.weather.low') },
  ];
  return (
    <div className="@container flex h-full flex-col">
    <Link to={forecastHref('tonight')} className="flex min-h-0 flex-1 flex-wrap content-center items-center gap-x-6 gap-y-3">
      <span className="flex min-w-[15rem] flex-1 items-center gap-4">
        {/* With no verdict the headline is the band name, so the dial does not say it again. */}
        <ScoreDial score={night.score} size={64} showLabel={false} caption={night.verdict ? scoreLabel(night.score, t) : undefined} />
        <span className="min-w-0">
          <span className="block text-balance font-display text-xl font-semibold text-slate-100">{night.verdict ? wholeTimes(verdictText(night.verdict, tz, t, data.forecast?.tonight.night?.reason, data.forecast?.tonight.night?.level === 'bright')) : scoreLabel(night.score, t)}</span>
          {data.forecast?.tonight.night?.level === 'bright'
            ? <span className="mt-1 block text-sm leading-snug text-slate-400">{t('common:nightLevel.bright')} · {t('forecast:tonightHero.narrowband', { score: night.narrowbandScore })}</span>
            : night.tip && <span className="mt-1 line-clamp-3 text-sm leading-snug text-slate-400 sm:line-clamp-2" title={night.tip}>{night.tip}</span>}
          {later && (
            // The wide card has room for a column of its own (below); a narrow one says it in a line.
            <span className="mt-1 block text-xs text-slate-300 @[42rem]:hidden">
              {later.kind === 'later' ? `${t('widgets.bestWindow.title')}: ${later.headline}` : later.headline}
              {laterDetail && <> · <span className="whitespace-nowrap">{laterDetail}</span></>}
            </span>
          )}
          {!data.failed.blocks && (
            <span className="mt-1 block text-[0.6875rem] text-slate-500">
              {planned.count ? t('hero.planned', { count: planned.count, hours: planned.hours.toFixed(1) }) : t('hero.nothingPlanned')}
            </span>
          )}
        </span>
      </span>
      <span className="grid shrink-0 grid-cols-[auto_auto] gap-x-6 gap-y-2">
        {facts.map(fact => (
          <span key={fact.label} className="block">
            <span className="block text-[0.625rem] uppercase tracking-wide text-slate-400">{fact.label}</span>
            <span className="block whitespace-nowrap font-display text-[0.8125rem] font-medium tabular-nums text-slate-200">{fact.value}</span>
          </span>
        ))}
      </span>
      {later && (
        <span className="hidden max-w-[15rem] shrink-0 self-center border-l border-slate-700 pl-6 @[42rem]:block">
          <span className="block text-[0.625rem] uppercase tracking-wide text-slate-400">{t('widgets.bestWindow.title')}</span>
          <span className={`block font-display font-semibold text-slate-100 ${later.kind === 'none' ? 'text-sm leading-snug' : 'text-lg'}`}>{later.headline}</span>
          {laterDetail && <span className="block text-sm tabular-nums text-slate-300">{laterDetail}</span>}
          {laterScore && <span className="block text-[0.6875rem] text-slate-500">{laterScore}</span>}
        </span>
      )}
    </Link>
    {/* Outside the link: the card has its own Try again. */}
    {data.failed.blocks && <div className="shrink-0"><LoadError onRetry={data.retryFailed} /></div>}
    </div>
  );
}

/** The best hours of a night after tonight, or null when the hourly forecast does not reach it. */
function laterWindow(data: HomeData, site: ObservingSite, date: string, t: Parameters<typeof scoreNight>[4]) {
  const forecast = data.forecast;
  if (!forecast) return null;
  const { lat, lon } = forecast.location;
  // The window, hours and Moon the Planner's strip rates that night by.
  const [year, month, day] = date.split('-').map(Number);
  const win = nightWindowFor(new Date(year, month - 1, day, 12), lat, lon, windowPrefsOf(site));
  if (!win) return null;
  const start = win.start.getTime(), end = win.end.getTime();
  const hours = hoursInWindow(forecast.hourly, win.start, win.end);
  const moon = Math.round(SunCalc.getMoonIllumination(new Date((start + end) / 2)).fraction * 100);
  return scoreNight(hours, moon, site.timezone, { start, end }, t)?.bestWindow ?? null;
}

type Night = NonNullable<ReturnType<typeof useNight>['night']>;

/** The next night worth setting up for, as both the card of that name and the Sky forecast say it. */
function nextNight(data: HomeData, site: ObservingSite, night: Night, best: Night['bestWindow'], outlook: ReturnType<typeof useOutlook>, t: Parameters<typeof scoreNight>[4] & ReturnType<typeof useNight>['t']) {
  if (!data.forecast) return null;
  const tonightKey = localDateKey(Date.parse(data.forecast.tonight.sunset), site.timezone);
  // With tonight's clear hours over, the next night worth setting up for is a later one.
  const isOver = !best && !!night.passedWindow;
  const next = nextClearNight(isOver ? 0 : night.score, tonightKey, data.forecast.nightRatings, outlook.data?.nights);
  // A later night is not named until the outlook has had its say. One that fails to load has none, as on Forecast.
  if (next.kind !== 'tonight' && outlook.isLoading) return null;
  const rating = next.kind === 'later' ? next.night : next.kind === 'none' ? next.best : null;
  const dayName = (date: string) => formatDate(new Date(`${date}T12:00:00Z`), { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
  return {
    kind: next.kind,
    score: next.kind === 'tonight' ? night.score : rating?.score,
    window: next.kind === 'tonight' ? best : next.kind === 'later' ? laterWindow(data, site, next.night.date, t) : null,
    headline: next.kind === 'tonight' ? t('widgets.bestWindow.tonight') : next.kind === 'later' ? dayName(next.night.date)
      // With no later night rated there is no number of nights to speak of.
      : next.count === 0 ? t('tonightHero.noGoodNight', { ns: 'forecast' }) : t('widgets.bestWindow.none', { count: next.count }),
    /** With no clear night in reach, the least bad one. */
    bestDate: next.kind === 'none' && rating ? t('widgets.bestWindow.best', { date: dayName(rating.date) }) : null,
    cloud: Math.round(rating ? rating.avgCloudCover : night.cloudCover),
  };
}

/** When to set up next: tonight's hours, else the first later night worth it. */
export function NextClearNightWidget({ data, site, size }: Props & { size: WidgetSize }) {
  const { t, tz, night, best } = useNight(data, site);
  const outlook = useOutlook(site?.id ?? null);
  const next = night && site ? nextNight(data, site, night, best, outlook, t) : null;
  // With a night in hand, the only thing still awaited is the outlook.
  if (!next) return <NoForecast data={night && site ? { ...data, forecastLoading: true } : data} site={site} />;
  const { headline, window, score, bestDate } = next;
  if (size.h === 1) {
    const second = window ? `${formatHm(window.start, tz)}–${formatHm(window.end, tz)}`
      : bestDate ? bestDate
      : score != null ? `${score} ${scoreLabel(score, t)}` : '';
    return (
      <Link to={forecastHref('tonight')} title={headline} className="flex h-full flex-col justify-center">
        <span className="block truncate font-display text-sm font-semibold leading-tight text-slate-100">{headline}</span>
        {second && <span className="block truncate text-[0.6875rem] tabular-nums text-slate-400">{second}</span>}
      </Link>
    );
  }
  return (
    <Link to={forecastHref('tonight')} className="flex h-full flex-col justify-center gap-1">
      <span className={`block font-display font-semibold text-slate-100 ${next.kind === 'none' ? 'text-sm leading-snug' : 'text-lg'}`}>{headline}</span>
      {bestDate && <span className="block text-xs text-slate-400">{bestDate}</span>}
      {window && <span className="block text-sm tabular-nums text-slate-300">{formatHm(window.start, tz)}–{formatHm(window.end, tz)}</span>}
      {score != null && (
        <span className="block text-[0.6875rem] text-slate-500">
          {score} {scoreLabel(score, t)} · {t('widgets.bestWindow.cloud', { percent: next.cloud })}
        </span>
      )}
    </Link>
  );
}

export function NightTimeline({ data, site }: Props) {
  const { t, tz, best } = useNight(data, site);
  const tonight = data.forecast?.tonight;
  if (!tonight || !site || !tonight.sunset) return <NoForecast data={data} site={site} />;

  const startMs = new Date(tonight.sunset).getTime() - 30 * 60_000;
  const endMs = new Date(tonight.sunrise).getTime() + 30 * 60_000;
  const darkStart = data.darkWindow ? new Date(data.darkWindow.start).toISOString() : null;
  const darkEnd = data.darkWindow ? new Date(data.darkWindow.end).toISOString() : null;
  const pct = (iso: string) => {
    const ms = new Date(iso).getTime();
    return endMs <= startMs || !Number.isFinite(ms) ? 0 : Math.min(99.5, Math.max(0.5, ((ms - startMs) / (endMs - startMs)) * 100));
  };
  const bestLeft = best ? pct(best.start.toISOString()) : 0;
  const bestWidth = best ? Math.max(3, pct(best.end.toISOString()) - bestLeft) : 0;
  const marks = [
    { at: tonight.sunset, label: t('tonightHero.sunset', { ns: 'forecast' }), tone: 'bg-slate-500' },
    { at: darkStart, label: t('hero.darkShort'), tone: 'bg-emerald-400' },
    { at: darkEnd, label: t('hero.dawn'), tone: 'bg-emerald-400' },
    { at: tonight.sunrise, label: t('tonightHero.sunrise', { ns: 'forecast' }), tone: 'bg-slate-500' },
  // A night that never gets dark has no Dark or Dawn to mark.
  ].filter((m): m is typeof m & { at: string } => !!m.at);

  return (
    // A wide card hangs each label under its mark. A narrow one has no room for that, so the labels line up in four columns.
    // The side padding keeps the first and last labels inside the card.
    <div className="@container flex h-full items-center px-1 @lg:px-3">
      <div className="relative w-full @lg:h-10">
        <div className="relative h-2 rounded-full bg-slate-800">
          {best && (
            // Taller than the bar it holds, so a pointer or a finger can hit it.
            <Tip
              text={`${t('tonightHero.bestWindow', { ns: 'forecast' })}: ${formatHm(best.start, tz)}–${formatHm(best.end, tz)}`}
              focusable
              className="absolute -inset-y-2 rounded-full"
              style={{ left: `${bestLeft}%`, width: `${bestWidth}%` }}
            >
              <span className="absolute inset-x-0 inset-y-2 rounded-full bg-accent-400/80" />
            </Tip>
          )}
        </div>
        {marks.map((m, i) => (
          <span key={`${m.label}-${i}`} aria-hidden="true" className={`absolute top-0 block h-1.5 w-1.5 -translate-x-1/2 rounded-full ring-2 ring-slate-900 ${m.tone}`} style={{ left: `${pct(m.at)}%` }} />
        ))}
        <div className={`mt-2 grid gap-1 @lg:mt-0 @lg:block ${marks.length === 4 ? 'grid-cols-4' : 'grid-cols-2'}`}>
          {marks.map((m, i) => (
            <span
              key={`${m.label}-${i}`}
              data-timeline-label
              className="min-w-0 text-center text-[0.625rem] leading-tight text-slate-400 @lg:absolute @lg:left-[var(--at)] @lg:top-3 @lg:-translate-x-1/2 @lg:whitespace-nowrap @lg:text-[0.6875rem]"
              style={{ '--at': `${pct(m.at)}%` } as CSSProperties}
            >
              <span className="block break-words font-medium uppercase @lg:tracking-[0.08em]">{m.label}</span>
              <span className="block tabular-nums">{formatHm(new Date(m.at), tz)}</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
