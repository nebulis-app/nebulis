/**
 * The Home widget bodies. Each one renders from `useHomeData` and is responsible for its own empty
 * state, so a failed catalog or sky-event request never takes down the rest of the board.
 */
import { BestTag } from '../best/BestTag';
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Tip } from '../ui/Tip';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight, Check, ChevronLeft, ChevronRight, Database, HardDrive,
  Layers, Loader2, Star, Telescope,
} from 'lucide-react';
import type { TFunction } from 'i18next';
import type { HomeData } from './useHomeData';
import { averageSeeing, imageForObject, moonInWindow, needsLocation } from './homeWidgets';
import { upUntil } from '../../lib/tonightLeft';
import { NextClearNightWidget, NightTimeline, NoForecast, SkyForecast } from './TonightWidgets';
import type { PlacedHomeWidget, WidgetSize } from './homeWidgets';
import { ControlWidget } from './ControlWidget';
import { RigCareWidget } from './RigCareWidget';
import { HourlyWidget } from './HourlyWidget';
import { LightPollutionWidget } from './LightPollutionWidget';
import { TargetActions } from './TargetActions';
import { TargetGridWidget } from './TargetGridWidget';
import { TargetThumb } from './TargetThumb';
import { useRowGrowth } from './useRowGrowth';
import { LoadError } from './LoadError';
import { NightCurve } from './NightCurve';
import { StatGrid, type Stat } from './StatGrid';
import type { ObservingSite } from '../../lib/api/sites';
import type { PlannerTarget } from '../../lib/api/planner';
import { createDatabaseBackup } from '../../lib/api/storage';
import { getSettings } from '../../lib/api/settings';
import { computeAltitudeCurve } from '../../lib/altaz';
import { useTheme } from '../../hooks/useTheme';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { ScoreDial } from '../ui/ScoreDial';
import { MoonDisk } from '../ui/MoonDisk';
import { ImageViewer } from '../gallery/ImageViewer';
import { buttonClass } from '../ui/buttonClass';
import { formatDate, formatDateTime, formatClock, formatNumber } from '../../lib/formatLocale';
import { localDateKey } from '../../lib/forecastNights';
import { forecastHref } from '../../lib/forecastTab';
import { formatHm, formatRelativeShort, formatRelativeTime } from '../../lib/timeFormat';
import { translateMoonPhase } from '../../lib/moonPhaseLabel';
import { formatTemp, formatWind, scoreLabel, scoreTextColor, SEEING_KEYS } from '../../lib/forecastScore';
import { scoreNight } from '../../lib/plannerNight';
import { compassKey } from '../../lib/compass';
import { getLibraryObjectThumbnailUrl as thumbUrl } from '../../lib/api/library';

type BodyProps = { data: HomeData; site: ObservingSite | null; widget: PlacedHomeWidget };

function Empty({ children, href, label }: { children: React.ReactNode; href?: string; label?: string }) {
  return (
    <div className="flex h-full flex-col items-start justify-center gap-2 py-1 text-[0.6875rem] leading-relaxed text-slate-500">
      <span>{children}</span>
      {href && label && <Link to={href} className="font-medium text-accent-500 hover:text-accent-400">{label}</Link>}
    </div>
  );
}

function Loading({ rows = 3, compact = false }: { rows?: number; compact?: boolean }) {
  return (
    <div className={`flex h-full flex-col gap-2 ${compact ? 'justify-center' : ''}`} aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={`flex items-center gap-2 ${compact ? '' : 'flex-1'}`}>
          <div className="h-7 w-7 shrink-0 animate-pulse rounded-lg bg-slate-800" />
          <div className="flex-1 space-y-1.5">
            <div className="h-2 w-2/3 animate-pulse rounded-full bg-slate-800" />
            <div className="h-1.5 w-1/2 animate-pulse rounded-full bg-slate-800/70" />
          </div>
        </div>
      ))}
    </div>
  );
}

function targetHref(target: PlannerTarget): string {
  return target.libraryObjectId ? `/object/${encodeURIComponent(target.libraryObjectId)}` : '/planner';
}

/** What the row says about when: the height and time of its peak, or how long it is still up once that has passed. */
function targetDetail(target: PlannerTarget, now: number, timeZone: string | undefined, t: TFunction<'home'>): string {
  const until = upUntil(target, now);
  if (until) return `${target.type} · ${t('widgets.upUntil', { time: formatHm(until, timeZone) })}`;
  const peak = `${target.type} · ${t('widgets.maxAlt', { alt: Math.round(target.maxAlt) })}`;
  return target.maxAltTime ? `${peak} · ${formatHm(new Date(target.maxAltTime), timeZone)}` : peak;
}

function targetScore(target: PlannerTarget): number | null {
  const raw = target.tonightRank ?? target.bestTonightScore;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  return Math.round((raw <= 1 ? raw * 100 : raw));
}

/** A target's score for tonight. Alone, the number says nothing about what it measures, so it always explains itself. */
function TargetScore({ score, small = false, full = false, focusable = false }: {
  score: number;
  /** A row in a list: the number only. */
  small?: boolean;
  /** Room for "/100" and the words under it. */
  full?: boolean;
  /** Off inside a link, and in a list where every row would be one more stop for the keyboard. */
  focusable?: boolean;
}) {
  const { t } = useTranslation('home');
  const { isNight } = useTheme();
  const number = `font-display font-semibold tabular-nums ${small ? 'text-[length:calc(14*var(--row-unit,0.0625rem))]' : 'text-lg'} ${scoreTextColor(score, isNight)}`;
  return (
    <Tip text={t('widgets.targetScore.hint')} focusable={focusable} describe={focusable} className={`shrink-0 text-right ${small ? 'min-w-6' : ''}`}>
      {!full && <span className="sr-only">{t('widgets.targetScore.label')} </span>}
      <span className={number}>{score}</span>
      {full && <span className="text-[0.6875rem] tabular-nums text-slate-400">/100</span>}
      {full && <span className="block text-[0.625rem] text-slate-400">{t('widgets.targetScore.label')}</span>}
    </Tip>
  );
}

function integrationHours(data: HomeData, target: PlannerTarget): { done: number; goal: number } | null {
  const progress = data.progressFor(target.id);
  if (!progress?.filters.length) return null;
  const goal = progress.filters.reduce((sum, f) => sum + f.goalSec, 0);
  const remaining = progress.filters.reduce((sum, f) => sum + f.remainingSec, 0);
  // No bar until something is done: "0.0h of 20.0h" on a target not started says nothing.
  const done = Math.max(0, (goal - remaining) / 3600);
  if (goal <= 0 || done <= 0) return null;
  return { done, goal: goal / 3600 };
}

const SHOOT_ROWS = 10;

function Shoot({ data, site, widget, fixedHeight }: BodyProps & { fixedHeight: boolean }) {
  const { t } = useTranslation('home');
  const wishlistIds = data.wishlist.idSet;

  const ranked = useMemo(
    () => data.targets
      .filter(t => wishlistIds.has(t.id))
      .sort((a, b) => (targetScore(b) ?? 0) - (targetScore(a) ?? 0)),
    [data.targets, wishlistIds],
  );
  // A new install has an empty wishlist. Showing the best un-imaged targets is more useful than an empty
  // card, and the row's button is exactly how those targets land on the wishlist.
  const fallback = useMemo(
    () => data.targets.filter(t => !t.isAlreadyImaged).sort((a, b) => (targetScore(b) ?? 0) - (targetScore(a) ?? 0)),
    [data.targets],
  );
  const list = (ranked.length ? ranked : fallback).slice(0, SHOOT_ROWS);
  const timeZone = data.planner?.observerTimezone ?? site?.timezone;

  const rows = list.map(target => ({ target, score: targetScore(target), hours: widget.size.w > 4 ? integrationHours(data, target) : null }));
  // A row is 44 units tall, 62 with its progress bar; a unit is 1/16rem before it grows.
  const { setList, setProbe, growth } = useRowGrowth(rows.reduce((sum, row) => sum + (row.hours ? 62 : 44), 0), fixedHeight);

  if (data.plannerLoading) return <Loading rows={4} />;
  if (data.failed.planner) return <LoadError onRetry={data.retryFailed} />;
  if (!list.length) return <Empty href="/planner" label={t('widgets.shoot.open')}>{t(data.planner?.targets.length ? 'widgets.shoot.lateEmpty' : 'widgets.shoot.empty')}</Empty>;

  return (
    <div className="flex h-full flex-col">
      {/* Every size in a row is a multiple of --row-unit, so few targets or a big card draw larger rows. A full card keeps
          them small and scrolls: a taller size shows more of the ten. */}
      <div ref={setList} className="relative min-h-0 flex-1 overflow-y-auto">
        <span ref={setProbe} aria-hidden="true" className="invisible absolute h-[10rem] w-0 max-w-0" />
        <div style={{ '--row-unit': `${0.0625 * growth}rem` } as CSSProperties}>
          {rows.map(({ target, score, hours }, index) => {
            return (
              <div key={target.id} data-shoot-row className="flex items-center gap-[calc(8*var(--row-unit))] rounded-lg px-1 py-[calc(4*var(--row-unit))] transition hover:bg-slate-800/40">
                <span className="w-[calc(12*var(--row-unit))] shrink-0 text-center font-display text-[length:calc(10*var(--row-unit))] tabular-nums text-slate-400">{index + 1}</span>
                <TargetThumb target={target} size={48} drawn="calc(34*var(--row-unit))" />
                <Link to={targetHref(target)} className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-1.5 truncate font-display text-[length:calc(13*var(--row-unit))] font-medium text-slate-100" data-home-object-name>
                    {target.name}
                    {target.aliases?.[0] && <span className="font-sans text-[length:calc(11*var(--row-unit))] font-normal text-slate-500">{target.aliases[0]}</span>}
                  </span>
                  <span className="block truncate text-[length:calc(10*var(--row-unit))] text-slate-400">
                    {targetDetail(target, data.now, timeZone, t)}
                  </span>
                  {hours && (
                    <span className="mt-0.5 flex max-w-[calc(240*var(--row-unit))] items-center gap-1.5 text-[length:calc(11*var(--row-unit))] text-slate-500">
                      <span className="h-1 flex-1 overflow-hidden rounded-full bg-slate-800">
                        <span className="block h-full rounded-full bg-teal-400" style={{ width: `${Math.min(100, (hours.done / hours.goal) * 100)}%` }} />
                      </span>
                      {t('widgets.shoot.progress', { hours: hours.done.toFixed(1), goal: hours.goal.toFixed(1) })}
                    </span>
                  )}
                </Link>
                {score != null && <TargetScore score={score} small />}
                <TargetActions data={data} target={target} />
              </div>
            );
          })}
        </div>
      </div>
      {ranked.length > SHOOT_ROWS && (
        <Link to="/planner" className="mt-1 inline-flex items-center gap-1 text-[0.625rem] font-medium text-accent-500 hover:text-accent-400">
          {t('widgets.shoot.open')} <ArrowUpRight className="h-3 w-3" />
        </Link>
      )}
    </div>
  );
}

/** The night's temperatures, and its average humidity and wind. */
function Conditions({ hours }: { hours: HomeData['hours'] }) {
  const { t } = useTranslation(['home', 'forecast']);
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: getSettings, staleTime: Infinity });
  const mean = (pick: (hour: HomeData['hours'][number]) => number) => hours.reduce((sum, hour) => sum + pick(hour), 0) / hours.length;
  const temps = hours.map(hour => hour.temperature);
  const tempUnit = settings?.temperatureUnit ?? 'fahrenheit';
  const low = formatTemp(Math.min(...temps), tempUnit);
  const high = formatTemp(Math.max(...temps), tempUnit);
  const stats: Stat[] = [
    { label: t('imagingWindow.colTemp', { ns: 'forecast' }), value: low === high ? low : `${low.replace(/°.$/, '')} – ${high}` },
    { label: t('imagingWindow.colHumidity', { ns: 'forecast' }), value: `${Math.round(mean(hour => hour.humidity))}%` },
    { label: t('imagingWindow.colWind', { ns: 'forecast' }), value: formatWind(mean(hour => hour.wind), settings?.windSpeedUnit ?? 'mph') },
  ];
  return <StatGrid stats={stats} columns={3} />;
}

function Weather({ data, site }: { data: HomeData; site: ObservingSite | null }) {
  const { t } = useTranslation(['home', 'forecast']);
  const tonight = data.forecast?.tonight;
  const night = useMemo(
    () => (data.forecast ? scoreNight(data.hours, data.forecast.tonight.moonIllumination, site?.timezone, data.darkWindow, t, data.now) : null),
    [data.forecast, data.hours, data.darkWindow, site?.timezone, t, data.now],
  );
  const best = night?.bestWindow ?? null;
  if (data.forecastLoading) return <Loading rows={3} />;
  if (!tonight || !night) return <NoForecast data={data} site={site} />;

  const seeing = averageSeeing(data.hours);
  const seeingKey = seeing ? SEEING_KEYS[seeing] : null;
  const dew = night.dewRisk ? t('widgets.weather.high') : t('widgets.weather.low');
  const { hours } = data;

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex min-w-0 items-center gap-2.5">
        <ScoreDial score={night.score} size={50} showLabel={false} />
        <div className="min-w-0 flex-1">
          {/* The dew pill sits beside the one-word rating; on a narrow card it drops under it rather than wrapping inside itself. */}
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
            <div className={`font-display text-sm font-semibold ${coolText()}`}>{scoreLabel(night.score, t)}</div>
            <span className="whitespace-nowrap rounded-full border border-slate-700 px-2 py-0.5 text-[0.6875rem] text-slate-400">
              {t('widgets.weather.dew')} {dew}
            </span>
          </div>
          <div className="truncate text-[0.625rem] text-slate-400">
            {t('widgets.weather.cloud')} {Math.round(night.cloudCover)}% · {t('widgets.weather.seeing')} {seeingKey ? t(`hourDetail.seeingName.${seeingKey}`, { ns: 'forecast' }) : '—'}
          </div>
        </div>
      </div>
      <div className="grid grid-cols-[minmax(4.5rem,max-content)_1fr_2rem] items-center gap-x-2 gap-y-1 text-[0.6875rem] text-slate-400">
        {[
          [t('widgets.weather.clearSky'), 100 - night.cloudCover, 'teal'],
          [t('widgets.weather.seeing'), seeing ? (6 - seeing) * 20 : 0, 'emerald'],
        ].map(([label, value, tone]) => (
          <div key={String(label)} className="contents">
            <span>{label}</span>
            <span className="h-1.5 overflow-hidden rounded-full bg-slate-800">
              <span className={`block h-full rounded-full ${tone === 'teal' ? 'bg-teal-400' : 'bg-emerald-400'}`} style={{ width: `${Math.max(0, Math.min(100, Number(value)))}%` }} />
            </span>
            <span className="text-right tabular-nums text-slate-300">{Math.round(Number(value))}%</span>
          </div>
        ))}
      </div>
      {hours.length > 0 && <Conditions hours={hours} />}
      {hours.length > 1 && (
        <NightCurve
          values={hours.map(hour => hour.cloudCover)}
          max={100}
          start={formatHm(new Date(hours[0].time), site?.timezone)}
          end={formatHm(new Date(hours[hours.length - 1].time), site?.timezone)}
          label={t('widgets.weather.cloud')}
        />
      )}
      <div className="mt-auto flex items-center justify-between gap-2 text-[0.6875rem] text-slate-500">
        <span>
          {best
            ? t('widgets.weather.best', { start: formatHm(best.start, site?.timezone), end: formatHm(best.end, site?.timezone) })
            : night.passedWindow ? `${t('hero.best')}: ${t('hero.windowPassed')}` : ''}
        </span>
        <Link to={forecastHref('tonight')} className="inline-flex items-center gap-1 font-medium text-accent-500 hover:text-accent-400">
          {t('widgets.weather.open')} <ArrowUpRight className="h-3 w-3" />
        </Link>
      </div>
    </div>
  );
}

function coolText() {
  return 'text-slate-100';
}

/** The preview is rendered for full screen (2048px). A tile needs far less; only the widest one keeps it. */
function tilePicture(src: string, width: number): string {
  return width >= 6 ? src : src.replace('w=2048&h=2048', 'w=1280&h=1280');
}

function Spotlight({ data, size }: { data: HomeData; size: WidgetSize }) {
  const { t } = useTranslation('home');
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const items = data.processedImages.slice(0, 3);
  const current = items[index % Math.max(1, items.length)];

  useEffect(() => {
    if (paused || reducedMotion || items.length < 2) return;
    const timer = window.setInterval(() => setIndex(i => (i + 1) % items.length), 8000);
    return () => window.clearInterval(timer);
  }, [items.length, paused, reducedMotion]);

  if (data.imagesLoading) return <div className="h-full animate-pulse bg-slate-800" />;
  if (data.failed.images) return <div className="h-full p-3"><LoadError onRetry={data.retryFailed} /></div>;
  if (!current) {
    return (
      <div className="flex h-full items-center justify-center p-4">
        <Empty href="/library/gallery" label={t('widgets.spotlight.upload')}>{t('widgets.spotlight.empty')}</Empty>
      </div>
    );
  }

  const src = tilePicture(current.previewUrl || current.thumbUrl || current.downloadUrl, size.w);
  return (
    <div
      className="group/spotlight relative h-full w-full overflow-hidden bg-slate-950"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <img src={src} alt={current.objectName} loading="lazy" decoding="async" className="h-full w-full object-cover" />
      <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/10 to-slate-950/30" />
      <Link
        to={`/object/${encodeURIComponent(current.objectId)}`}
        className="absolute inset-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-400"
        aria-label={`${t('widgets.spotlight.open')}: ${current.objectName}`}
      />
      <span className="absolute left-3 top-3 rounded-full border border-white/20 bg-slate-950/60 px-2 py-0.5 text-[0.6875rem] font-medium text-white/80 backdrop-blur">
        {t('widgets.spotlight.latest')}
      </span>
      <div className="pointer-events-none absolute inset-x-3 bottom-7 z-10">
        <div className="font-display text-base font-semibold text-white drop-shadow">{current.objectName}</div>
        <div className="truncate text-[0.6875rem] text-white/70">
          {/^\d{4}-\d{2}-\d{2}$/.test(current.date) ? formatDate(new Date(`${current.date}T12:00:00`), { month: 'short', day: 'numeric', year: 'numeric' }) : current.date}
        </div>
      </div>
      <div className="absolute bottom-0.5 left-1.5 z-10 flex">
        {items.map((item, i) => (
          <button
            key={`${item.path}-${i}`}
            type="button"
            onClick={() => setIndex(i)}
            aria-label={item.objectName}
            className="grid h-6 w-6 place-items-center rounded-lg pointer-coarse:h-9 pointer-coarse:w-9"
          >
            <span
              aria-hidden="true"
              className={`block h-1 rounded-full transition-all ${i === index % items.length ? 'w-4 bg-accent-400' : 'w-1 bg-white/40'}`}
            />
          </button>
        ))}
      </div>
      {items.length > 1 && (
        <>
          <button type="button" aria-label={t('widgets.spotlight.previous')} className="absolute left-2 top-1/2 z-10 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-full border border-white/20 bg-slate-950/50 text-white opacity-0 transition group-hover/spotlight:opacity-100 touch:opacity-100 focus-visible:opacity-100 pointer-coarse:h-9 pointer-coarse:w-9 pointer-coarse:opacity-100" onClick={() => setIndex(i => (i - 1 + items.length) % items.length)}>
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button type="button" aria-label={t('widgets.spotlight.next')} className="absolute right-2 top-1/2 z-10 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-full border border-white/20 bg-slate-950/50 text-white opacity-0 transition group-hover/spotlight:opacity-100 touch:opacity-100 focus-visible:opacity-100 pointer-coarse:h-9 pointer-coarse:w-9 pointer-coarse:opacity-100" onClick={() => setIndex(i => (i + 1) % items.length)}>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </>
      )}
    </div>
  );
}

function LastNight({ data, size }: { data: HomeData; size: WidgetSize }) {
  const { t } = useTranslation('home');
  const latest = data.recentObjects[0]?.lastSessionDate;
  const quiet = data.lastNightObjects.length === 0;
  const night = quiet ? data.recentObjects.filter(o => latest && o.lastSessionDate === latest) : data.lastNightObjects;
  const objects = night.slice(0, size.w >= 6 && size.h > 1 ? 5 : 3);
  if (data.objectsLoading) return <Loading rows={size.h === 1 ? 1 : 2} compact={size.h === 1} />;
  if (data.failed.objects) return <LoadError onRetry={data.retryFailed} />;
  if (!objects.length) return <Empty href="/library" label={t('widgets.lastNight.open')}>{t('widgets.lastNight.empty')}</Empty>;
  if (size.h === 1) {
    return (
      <div className="flex h-full items-center justify-between gap-2">
        <span className="min-w-0">
          <span className="block font-display text-sm font-semibold leading-tight text-slate-100 tabular-nums">{night.length}</span>
          <span className="block truncate text-[0.6875rem] uppercase tracking-wide text-slate-500">{t('widgets.lastNight.objects')}</span>
        </span>
        <span className="flex shrink-0 gap-1.5">
          {objects.slice(0, size.w > 2 ? 3 : 2).map(o => (
            <Link key={o.id} to={`/object/${encodeURIComponent(o.id)}`} aria-label={o.catalogId || o.name} title={o.catalogId || o.name} className="rounded-lg">
              <img src={thumbUrl(o.id, 80, 80, o.galleryImageVersion)} alt="" loading="lazy" className="h-9 w-9 rounded-lg border border-slate-800 object-cover" />
            </Link>
          ))}
        </span>
      </div>
    );
  }
  if (size.w <= 3) {
    return (
      <div className="flex h-full flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate text-[0.625rem] text-slate-400">
            <span className="font-display text-sm font-semibold text-slate-100 tabular-nums">{night.length}</span> {t('widgets.lastNight.objects')}
          </span>
          {quiet && latest && <span className="shrink-0 text-[0.6875rem] text-slate-500">{shortDate(latest)}</span>}
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-3 gap-1.5">
          {objects.map(o => (
            <Link key={o.id} to={`/object/${encodeURIComponent(o.id)}`} className="flex min-h-0 min-w-0 flex-col gap-0.5 rounded-lg">
              <img src={thumbUrl(o.id, 160, 160, o.galleryImageVersion)} alt="" loading="lazy" className="min-h-0 w-full flex-1 rounded-lg border border-slate-800 object-cover" />
              <span className="block truncate text-center font-display text-[0.6875rem] font-medium text-slate-200" data-home-object-name>{o.catalogId || o.name}</span>
            </Link>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col gap-1.5">
      <div className="flex items-baseline gap-2">
        <span className="shrink-0 text-[0.6875rem] text-slate-400">
          <span className="font-display text-sm font-semibold text-slate-100 tabular-nums">{night.length}</span> {t('widgets.lastNight.objects')}
        </span>
        {quiet && latest && <span className="ml-auto truncate text-[0.625rem] text-slate-400">{t('widgets.lastNight.latest', { date: shortDate(latest) })}</span>}
      </div>
      {/* Always the full number of columns, so one object is not stretched across the card. */}
      <div className={`grid min-h-0 flex-1 gap-2 ${size.w >= 6 ? 'grid-cols-5' : 'grid-cols-3'}`}>
        {objects.map(o => (
          <Link key={o.id} to={`/object/${encodeURIComponent(o.id)}`} className="group flex min-h-0 min-w-0 flex-col rounded-lg">
            <img src={thumbUrl(o.id, 320, 200, o.galleryImageVersion)} alt="" loading="lazy" className="h-[68px] w-full rounded-lg border border-slate-800 object-cover transition group-hover:border-slate-600 sm:h-0 sm:min-h-0 sm:flex-1" />
            <span className="mt-1 block truncate font-display text-[0.6875rem] font-medium text-slate-200" data-home-object-name>{o.catalogId || o.name}</span>
            <span className="block truncate text-[0.6875rem] text-slate-500">{t('widgets.lastNight.sessionCount', { count: o.sessionCount ?? 0 })}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

function Processing({ data, size }: { data: HomeData; size: WidgetSize }) {
  const { t } = useTranslation('home');
  const objects = data.processingObjects.slice(0, 3);
  if (data.objectsLoading) return <Loading rows={size.h === 1 ? 1 : 3} compact={size.h === 1} />;
  if (data.failed.objects) return <LoadError onRetry={data.retryFailed} />;
  if (!objects.length) return <Empty href="/library" label={t('widgets.processing.open')}>{t('widgets.processing.empty')}</Empty>;
  const narrow = size.w <= 2;
  // One row has space for the first in line and how many wait behind it.
  const rows = size.h === 1 ? objects.slice(0, 1) : objects;
  const waiting = data.processingObjects.length - rows.length;
  return (
    <div className="flex h-full flex-col">
      {rows.map(o => {
        const status = o.processingStatus === 'processing' ? t('widgets.processing.working') : t('widgets.processing.ready');
        const tone = o.processingStatus === 'processing' ? 'border-teal-500/30 bg-teal-500/10 text-teal-300' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
        return (
          <Link key={o.id} to={`/object/${encodeURIComponent(o.id)}`} className="flex min-h-0 flex-1 items-center gap-2 rounded-lg px-1 py-0.5 hover:bg-slate-800/40">
            <img src={thumbUrl(o.id, 80, 80, o.galleryImageVersion)} alt="" width={28} height={28} loading="lazy" className="h-7 w-7 shrink-0 rounded-lg border border-slate-800 object-cover" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-display text-[0.6875rem] font-medium text-slate-200" data-home-object-name>{o.catalogId || o.name}</span>
              <span className="block truncate text-[0.6875rem] text-slate-500">{t('widgets.lastNight.sessionCount', { count: o.sessionCount ?? 0 })}</span>
            </span>
            {narrow ? (
              <span className={`h-2 w-2 shrink-0 rounded-full ${o.processingStatus === 'processing' ? 'bg-teal-400' : 'bg-emerald-400'}`} title={status}><span className="sr-only">{status}</span></span>
            ) : (
              <span className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[0.625rem] font-medium ${tone}`}>{status}</span>
            )}
            {size.h === 1 && waiting > 0 && <span className="shrink-0 text-[0.625rem] tabular-nums text-slate-500">+{waiting}</span>}
          </Link>
        );
      })}
      {size.h > 1 && size.w > 3 && (
        <Link to="/library" className="mt-1 inline-flex items-center gap-1 text-[0.625rem] font-medium text-accent-500 hover:text-accent-400">
          {t('widgets.processing.open')} <ArrowUpRight className="h-3 w-3" />
        </Link>
      )}
    </div>
  );
}

/** "M1", "C31". Catalogs without a letter of their own go by the object's id. */
function catalogNumber(catalog: string, object: { number: number | null; id: string }): string {
  const prefix = ({ messier: 'M', caldwell: 'C' } as Record<string, string>)[catalog];
  return prefix && object.number != null ? `${prefix}${object.number}` : object.id;
}

function CatalogRing({ done, total }: { done: number; total: number }) {
  return (
    <span className="relative grid h-7 w-7 shrink-0 place-items-center rounded-full" style={{ background: `conic-gradient(var(--color-accent-500) ${Math.round((done / total) * 360)}deg, var(--color-slate-800) 0)` }}>
      <span className="absolute inset-[3px] rounded-full bg-slate-900" />
      <span className="relative font-display text-[0.625rem] text-slate-300 tabular-nums">{Math.round((done / total) * 100)}%</span>
    </span>
  );
}

function Catalogs({ data, size }: { data: HomeData; size: WidgetSize }) {
  const { t } = useTranslation(['home', 'catalogs']);
  const loaded = data.catalogs.filter(c => c.progress);
  if (data.failed.catalogs) return <LoadError onRetry={data.retryFailed} />;
  if (!loaded.length) return <Loading rows={size.h === 1 ? 1 : 3} compact={size.h === 1} />;
  if (size.h === 1) {
    return (
      <div className="flex h-full items-center justify-between gap-1">
        {data.catalogs.map(({ meta, progress }) => {
          const done = progress?.imagedCount ?? 0;
          const label = t(meta.labelKey, { ns: 'catalogs' });
          return (
            <Link key={meta.id} to={`/catalogs/${meta.id}`} aria-label={`${label} ${done}/${meta.total}`} className="flex min-w-0 flex-1 flex-col items-center rounded-lg">
              <CatalogRing done={done} total={meta.total} />
              <span className="mt-0.5 block max-w-full truncate text-[0.625rem] leading-tight text-slate-400">{label}</span>
            </Link>
          );
        })}
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col justify-between">
      {data.catalogs.map(({ meta, progress }) => {
        const done = progress?.imagedCount ?? 0;
        const next = progress?.objects.find(o => !o.isImaged);
        return (
          <Link key={meta.id} to={`/catalogs/${meta.id}`} className="flex min-h-0 flex-1 items-center gap-2 rounded-lg px-1 py-0.5 hover:bg-slate-800/40">
            <CatalogRing done={done} total={meta.total} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[0.6875rem] font-medium text-slate-200">{t(meta.labelKey, { ns: 'catalogs' })}</span>
              {size.w > 2 && <span className="block truncate text-[0.6875rem] text-slate-500">{next ? `${t('widgets.catalog.next')} · ${catalogNumber(meta.id, next)} ${next.name}` : '—'}</span>}
            </span>
            <span className="shrink-0 font-display text-[0.6875rem] text-slate-300 tabular-nums">{done}<span className="text-[0.6875rem] text-slate-500">/{meta.total}</span></span>
          </Link>
        );
      })}
    </div>
  );
}

function Health({ data, tall }: { data: HomeData; tall: boolean }) {
  const { t } = useTranslation('home');
  const isAdmin = data.isAdmin;
  const count = data.telescopes.length;
  const offline = data.telescopes.filter(scope => !scope.online);
  const online = count - offline.length;
  const disk = data.systemStorage?.disk ?? data.systemStorage?.libraryDisk ?? null;
  const lastBackup = data.backups?.backups?.reduce<typeof data.backups.backups[number] | null>((latest, b) => (!latest || b.createdAt > latest.createdAt ? b : latest), null) ?? null;
  const failedBackup = data.backups?.lastAttempt?.status === 'failed';

  const { erroring } = data;
  const items = [
    {
      key: 'telescope',
      icon: Telescope,
      label: t('widgets.health.telescope'),
      value: count === 0 ? t('widgets.health.none') : !offline.length ? t('widgets.health.online') : count === 1 ? t('widgets.health.offline') : `${online}/${count}`,
      // With several, name the one that is off (or how many are), never just the first in the list.
      detail: count <= 1 ? data.telescopes[0]?.name ?? ''
        : !offline.length ? `${online}/${count}`
          : t('widgets.health.offlineNamed', { name: offline.length === 1 ? offline[0].name : offline.length }),
      tone: count === 0 ? 'idle' : !offline.length ? 'good' : 'warn',
      href: '/control',
    },
    {
      key: 'import',
      icon: Layers,
      label: t('widgets.health.import'),
      value: data.importStatus?.running ? t('widgets.health.running') : data.importStatus?.lastRun ? formatRelativeShort(data.importStatus.lastRun) : t('widgets.health.never'),
      detail: data.importStatus?.running ? `${data.importStatus.filesDone}/${data.importStatus.filesTotal}` : '',
      tone: data.importStatus?.error ? 'warn' : data.importStatus?.running || data.importStatus?.lastRun ? 'good' : 'idle',
      href: '/backup',
    },
    {
      key: 'storage',
      icon: HardDrive,
      label: t('widgets.health.storage'),
      value: disk ? t('widgets.health.free', { size: disk.freeFormatted }) : t('widgets.health.none'),
      detail: disk ? `${disk.usedPercent}%` : '',
      tone: !disk ? 'idle' : disk.usedPercent >= 90 ? 'warn' : 'good',
      href: '/storage',
    },
  ];
  if (isAdmin) {
    items.push({
      key: 'backup',
      icon: Database,
      label: t('widgets.health.backup'),
      value: lastBackup ? formatRelativeShort(new Date(lastBackup.createdAt).toISOString()) : t('widgets.health.never'),
      detail: failedBackup ? t('widgets.backup.failed') : '',
      tone: failedBackup ? 'warn' : lastBackup ? 'good' : 'idle',
      href: '/settings?tab=storage&section=backups',
    });
  }

  const requestFor: Record<string, keyof HomeData['erroring']> = { telescope: 'telescopes', import: 'importStatus', storage: 'storage', backup: 'backups' };
  for (const item of items) {
    if (erroring[requestFor[item.key]]) Object.assign(item, { value: t('widgets.health.unknown'), detail: '', tone: 'warn' });
  }

  const attention = items.some(i => i.tone === 'warn');
  const checking = !attention && (data.importStatus === undefined || data.systemStorage === undefined || (isAdmin && data.backups === undefined));
  return (
    <div className={`@container flex h-full flex-col gap-1.5 ${tall ? 'justify-center' : 'sm:flex-row sm:items-center sm:gap-3'}`}>
      <div className={`hidden shrink-0 items-center gap-1.5 text-[0.625rem] font-medium sm:flex ${attention ? 'text-accent-600' : checking ? 'text-slate-400' : 'text-emerald-400'}`}>
        <span className={`h-1.5 w-1.5 rounded-full ${attention ? 'bg-accent-400' : checking ? 'bg-slate-400' : 'bg-emerald-400'}`} />
        {attention ? t('widgets.health.attention') : checking ? t('widgets.health.checking') : t('widgets.health.nominal')}
      </div>
      <div className={`grid min-w-0 grid-cols-2 gap-1 ${tall ? '' : 'flex-1 sm:flex sm:items-center sm:gap-0 sm:overflow-hidden'}`}>
        {items.map(item => {
          const Icon = item.icon;
          // In the one-row strip only the telescope's name gives way, so "yesterday" and the free space never split.
          const keepsWidth = !tall && item.key !== 'telescope';
          // In the tiles only the telescope may take a second line: two rows of two-line tiles do not fit.
          const oneLine = tall && item.key !== 'telescope';
          return (
            <Link key={item.key} to={item.href} className={`flex min-w-0 items-center gap-1.5 rounded-lg border border-slate-800/60 bg-slate-800/20 px-1.5 py-1 hover:bg-slate-800/40 ${tall ? '' : `sm:grow sm:rounded-none sm:border-0 sm:bg-transparent sm:border-l sm:border-slate-800 sm:px-2.5 ${keepsWidth ? 'sm:shrink-0' : ''} sm:@max-2xl:gap-1 sm:@max-2xl:px-1.5`}`}>
              <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-lg ${item.tone === 'warn' ? 'bg-accent-500/10 text-accent-400' : item.tone === 'idle' ? 'bg-slate-800 text-slate-400' : 'bg-emerald-500/10 text-emerald-400'}`}>
                <Icon className="h-3 w-3" />
              </span>
              <span className="min-w-0">
                <span className="block text-[0.625rem] uppercase tracking-wide text-slate-400">{item.label}</span>
                <span className={`line-clamp-2 break-words text-[0.625rem] text-slate-200 ${keepsWidth ? 'sm:whitespace-nowrap' : oneLine ? 'sm:block sm:truncate' : ''}`} title={`${item.value} ${item.detail}`.trim()}>{item.value}{' '}{item.detail ? <span className={`text-slate-400 ${item.key !== 'storage' ? '' : tall ? 'sm:@max-sm:hidden' : 'sm:@max-2xl:hidden'}`}>{item.detail}</span> : null}</span>
              </span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function Events({ data, site, size }: { data: HomeData; site: ObservingSite | null; size: WidgetSize }) {
  const { t } = useTranslation('home');
  const events = (data.events?.events ?? [])
    .filter(e => e.local.verdict !== 'poor')
    .sort((a, b) => (a.local.bestTime ?? a.peak).localeCompare(b.local.bestTime ?? b.peak))
    .slice(0, size.h === 1 ? 1 : 3);
  if (data.eventsLoading) return <Loading rows={size.h === 1 ? 1 : 3} compact={size.h === 1} />;
  if (data.failed.events) return <LoadError onRetry={data.retryFailed} />;
  if (!events.length) return <Empty href="/sky" label={t('widgets.events.open')}>{t('widgets.events.empty')}</Empty>;
  return (
    <div className="flex h-full flex-col justify-between gap-1">
      {events.map(e => {
        const when = e.local.bestTime ?? e.peak;
        const date = formatDate(new Date(when), { month: 'short', day: 'numeric', ...(site?.timezone ? { timeZone: site.timezone } : {}) });
        const time = formatClock(new Date(when), site?.timezone);
        // A Moon phase, a season or an event nobody can judge from here has no verdict, so the row gives none.
        const judged = e.local.verdict !== 'unknown';
        const tone = e.local.verdict === 'good' ? 'text-emerald-400' : judged ? 'text-amber-400' : 'text-slate-300';
        const verdict = judged ? t(`widgets.events.${e.local.verdict === 'good' ? 'good' : 'marginal'}`) : '';
        if (size.w <= 2) {
          // The date's color carries the verdict; the word is still read out.
          return (
            <Link key={e.id} to="/sky" title={e.title} className="flex min-h-0 flex-1 flex-col justify-center rounded-lg px-1 hover:bg-slate-800/40">
              <span className={`block text-[0.6875rem] leading-tight ${tone}`}>{date} · {time}<span className="sr-only"> {verdict}</span></span>
              <span className="line-clamp-2 break-words text-[0.6875rem] font-medium leading-tight text-slate-200">{e.title}</span>
            </Link>
          );
        }
        return (
          <Link key={e.id} to="/sky" className="flex min-h-0 flex-1 items-center gap-2 rounded-lg px-1 py-1 hover:bg-slate-800/40">
            <span className={`shrink-0 rounded-lg border border-slate-700 bg-slate-800/50 px-1.5 py-0.5 text-[0.625rem] ${tone}`}>{date}<span className="block text-center text-[0.625rem] text-slate-400">{time}</span></span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[0.6875rem] font-medium text-slate-200">{e.title}</span>
              <span className="line-clamp-2 break-words text-[0.6875rem] text-slate-500">{e.local.reason}</span>
            </span>
            {size.w > 3 ? <span className={`shrink-0 text-[0.625rem] font-medium ${tone}`}>{verdict}</span> : <span className="sr-only">{verdict}</span>}
          </Link>
        );
      })}
    </div>
  );
}

/** "Nov 23" for a night key. Noon keeps the day the same in every zone. */
function shortDate(night: string): string {
  return formatDate(new Date(`${night}T12:00:00`), { month: 'short', day: 'numeric' });
}

function Recent({ data }: { data: HomeData }) {
  const { t } = useTranslation('home');
  const [openAt, setOpenAt] = useState<number | null>(null);
  const close = useCallback(() => setOpenAt(null), []);
  const cards = data.recentObjects.slice(0, 4).map(object => ({ object, image: imageForObject(data.images, object) }));
  const pictures = cards.flatMap(c => (c.image ? [c.image] : []));
  if (data.objectsLoading || data.imagesLoading) return <Loading rows={2} />;
  if (data.failed.objects) return <LoadError onRetry={data.retryFailed} />;
  if (!cards.length) return <Empty href="/library" label={t('widgets.recent.open')}>{t('widgets.recent.empty')}</Empty>;
  const frame = 'group flex min-h-0 min-w-0 flex-col text-left rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60';
  return (
    <>
      <div className="grid h-full grid-cols-2 gap-3 sm:grid-cols-4">
        {cards.map(({ object, image }) => {
          const name = object.catalogId || object.name;
          const inside = (
            <>
              <img src={image?.thumbUrl ?? thumbUrl(object.id, 320, 200, object.galleryImageVersion)} alt="" loading="lazy" className="h-[68px] w-full rounded-lg border border-slate-800 object-cover transition group-hover:border-slate-600 sm:h-0 sm:min-h-0 sm:flex-1" />
              <span className="mt-1 block truncate font-display text-[0.625rem] font-medium text-slate-200" data-home-object-name>{name}</span>
              <span className="block truncate text-[0.6875rem] text-slate-500">{object.lastSessionDate ? shortDate(object.lastSessionDate) : ''}</span>
            </>
          );
          // An object with no picture yet has nothing to show full screen, so it opens its page.
          return image ? (
            <button key={object.id} type="button" onClick={() => setOpenAt(pictures.indexOf(image))} aria-label={t('widgets.recent.view', { name })} className={frame}>{inside}</button>
          ) : (
            <Link key={object.id} to={`/object/${encodeURIComponent(object.id)}`} className={frame}>{inside}</Link>
          );
        })}
      </div>
      {openAt !== null && <ImageViewer images={pictures} initialIndex={openAt} isAdmin={data.isAdmin} onClose={close} />}
    </>
  );
}

function MoonWidget({ data, site, tall, narrow }: { data: HomeData; site: ObservingSite | null; tall: boolean; narrow: boolean }) {
  const { t } = useTranslation('home');
  const tonight = data.forecast?.tonight;
  const dark = data.darkWindow;
  const tz = site?.timezone;
  const moonTonight = tonight && dark && moonInWindow(tonight, dark.start, dark.end, data.hours[0]?.moonUp);
  if (!tonight) return <NoForecast data={data} site={site} empty={t('widgets.moon.empty')} />;

  const time = (ms: number) => formatHm(new Date(ms), tz);
  const doing = !moonTonight ? '—'
    : 'at' in moonTonight ? t(`widgets.moon.${moonTonight.kind}`, { time: time(moonTonight.at) })
    : t(`widgets.moon.${moonTonight.kind}`);
  // From the sky events the server worked out; their 30 days always hold one full Moon.
  const full = data.events?.events.find(e => e.kind === 'moonPhase' && e.details.phase === 2 && Date.parse(e.peak) > data.now);
  const rows = [
    { label: t('widgets.moon.darkSky'), value: dark ? `${time(dark.start)}–${time(dark.end)}` : '—' },
    { label: t('widgets.moon.tonight'), value: doing },
    { label: t('widgets.moon.nextFull'), value: full ? formatDate(new Date(full.peak), { month: 'short', day: 'numeric', ...(tz ? { timeZone: tz } : {}) }) : data.eventsLoading ? '…' : '—' },
  ];
  const percent = (
    <span className="font-display text-xl font-semibold leading-none text-slate-100 tabular-nums">{Math.round(tonight.moonIllumination)}% <span className="font-sans text-[0.6875rem] font-normal text-slate-400">{t('widgets.moon.lit')}</span></span>
  );

  if (!tall && narrow) {
    return (
      <Link to={forecastHref('tonight')} className="flex h-full flex-col items-center justify-center gap-1.5 text-center">
        <MoonDisk illumination={tonight.moonIllumination} phase={tonight.moonPhase} size={56} />
        <span className="block">{percent}</span>
        <span className="block max-w-full truncate text-[0.625rem] text-slate-400">{translateMoonPhase(t, tonight.moonPhase)}</span>
      </Link>
    );
  }
  if (!tall) {
    return (
      <Link to={forecastHref('tonight')} className="flex h-full items-center gap-2.5">
        <MoonDisk illumination={tonight.moonIllumination} phase={tonight.moonPhase} size={66} />
        <span className="min-w-0">
          <span className="block">{percent}</span>
          <span className="mt-1 block truncate text-[0.625rem] text-slate-400">{translateMoonPhase(t, tonight.moonPhase)}</span>
          <span className="mt-0.5 block truncate text-[0.625rem] text-slate-300">{doing}</span>
        </span>
      </Link>
    );
  }
  return (
    <Link to={forecastHref('tonight')} className="flex h-full flex-col">
      <span className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 text-center">
        <MoonDisk illumination={tonight.moonIllumination} phase={tonight.moonPhase} size={96} />
        <span className="block">
          {percent}
          <span className="mt-1 block text-[0.625rem] text-slate-400">{translateMoonPhase(t, tonight.moonPhase)}</span>
        </span>
      </span>
      <span className="block shrink-0 border-t border-slate-800 pt-2">
        {rows.map(row => (
          <span key={row.label} className="flex items-baseline justify-between gap-2 py-0.5">
            <span className="text-[0.6875rem] uppercase tracking-wide text-slate-500">{row.label}</span>
            <span className="text-right text-[0.6875rem] tabular-nums text-slate-200">{row.value}</span>
          </span>
        ))}
      </span>
    </Link>
  );
}

function Suggested({ data, site, size }: { data: HomeData; site: ObservingSite | null; size: WidgetSize }) {
  const { t } = useTranslation('home');
  const { isDark } = useTheme();
  const target = useMemo(
    () => data.targets
      .filter(t => !t.isInWishlist && !t.isAlreadyImaged)
      .sort((a, b) => (targetScore(b) ?? 0) - (targetScore(a) ?? 0))[0]
      ?? data.targets.filter(t => !t.isAlreadyImaged).sort((a, b) => (targetScore(b) ?? 0) - (targetScore(a) ?? 0))[0],
    [data.targets],
  );
  // How high it stands through tonight's imaging window.
  const { observerLat, observerLon, nightStart, nightEnd } = data.planner ?? {};
  const curve = useMemo(
    () => (target && observerLat != null && observerLon != null && nightStart && nightEnd
      ? computeAltitudeCurve(target.ra, target.dec, observerLat, observerLon, new Date(nightStart), new Date(nightEnd))
      : []),
    [target, observerLat, observerLon, nightStart, nightEnd],
  );
  if (data.plannerLoading) return <Loading rows={size.h === 1 ? 1 : 2} compact={size.h === 1} />;
  if (data.failed.planner) return <LoadError onRetry={data.retryFailed} />;
  if (!target) return <Empty href="/planner" label={t('widgets.shoot.open')}>{t('widgets.suggested.empty')}</Empty>;
  const score = targetScore(target);
  const inWishlist = data.wishlist.idSet.has(target.id);
  const addToWishlist = () => data.wishlist.add({
    objectId: target.id,
    name: target.name,
    type: target.type,
    constellation: target.constellation,
    magnitude: target.magnitude,
    majorAxisArcmin: target.majorAxisArcmin,
  });
  const wishlistLabel = inWishlist ? t('widgets.suggested.added') : t('widgets.suggested.add');
  const scoreText = score != null && <TargetScore score={score} full={size.w > 3 && size.h > 1} focusable={size.h > 1} />;
  // The Planner opens on this target, not on its whole list.
  const planState = { searchQuery: target.id };
  const star = (
    <Tip text={wishlistLabel} describe={false} className="inline-flex">
      <button type="button" onClick={addToWishlist} disabled={inWishlist} aria-label={wishlistLabel} className={`${buttonClass(inWishlist ? 'ghost' : 'secondary', 'sm', isDark)} pointer-coarse:min-h-9 pointer-coarse:min-w-9`}>
        {inWishlist ? <Check className="h-3 w-3" /> : <Star className="h-3 w-3" />}
      </button>
    </Tip>
  );
  const timeZone = data.planner?.observerTimezone ?? site?.timezone;
  const detail = targetDetail(target, data.now, timeZone, t);

  if (size.h === 1) {
    return (
      <Link to="/planner" state={planState} className="flex h-full items-center gap-2">
        <TargetThumb target={target} size={36} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-display text-[0.8125rem] font-semibold text-slate-100">{target.name}</span>
          <span className="block truncate text-[0.6875rem] text-slate-400">{size.w > 2 ? detail : t('widgets.maxAlt', { alt: Math.round(target.maxAlt) })}</span>
        </span>
        {scoreText}
      </Link>
    );
  }
  if (size.w <= 2) {
    return (
      <div className="flex h-full flex-col justify-center gap-2">
        <div className="flex items-center gap-2">
          <TargetThumb target={target} size={48} />
          <div className="min-w-0 flex-1">
            <div className="line-clamp-2 font-display text-[0.8125rem] font-semibold leading-tight text-slate-100">{target.name}</div>
            <div className="truncate text-[0.6875rem] text-slate-400">{t('widgets.maxAlt', { alt: Math.round(target.maxAlt) })}</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {scoreText}
          <Link to="/planner" state={planState} className="min-w-0 flex-1 truncate text-[0.625rem] font-medium text-accent-500 hover:text-accent-400">{t('widgets.suggested.plan')}</Link>
          {star}
        </div>
      </div>
    );
  }
  const facts: Stat[] = [
    ...(target.magnitude != null ? [{ label: t('widgets.targetGrid.magnitude'), value: formatNumber(target.magnitude, { maximumFractionDigits: 1 }) }] : []),
    ...(target.majorAxisArcmin ? [{ label: t('board.size'), value: `${formatNumber(target.majorAxisArcmin, { maximumFractionDigits: target.majorAxisArcmin < 10 ? 1 : 0 })}′` }] : []),
  ];
  const wide = size.w >= 6;
  return (
    <div className="flex h-full items-center gap-3">
      {/* As tall as the card, and square. */}
      <div className={`aspect-square shrink-0 ${wide ? 'h-16 sm:h-full' : 'h-16 sm:h-20'}`}><TargetThumb target={target} size={160} drawn="100%" /></div>
      <div className={`flex min-w-0 flex-1 flex-col ${wide ? 'h-full justify-center' : ''}`}>
        <div className="truncate font-display text-sm font-semibold text-slate-100">{target.name}</div>
        <div className="truncate text-[0.6875rem] text-slate-400">{detail}</div>
        {wide && curve.length > 1
          ? <div className="mt-1.5 flex max-h-20 min-h-0 flex-1 flex-col"><NightCurve values={curve.map(c => c.alt)} max={90} start={formatHm(curve[0].time, timeZone)} end={formatHm(curve[curve.length - 1].time, timeZone)} /></div>
          : facts.length > 0 && <div className="truncate text-[0.6875rem] tabular-nums text-slate-500">{facts.map(f => `${f.label} ${f.value}`).join(' · ')}</div>}
        <div className="mt-1 flex items-center gap-2">
          <BestTag best={target.best} />
          <Link to="/planner" state={planState} className="text-[0.6875rem] font-medium text-accent-500 hover:text-accent-400">{t('widgets.suggested.plan')}</Link>
        </div>
      </div>
      <div className={`flex shrink-0 flex-col items-end ${wide ? 'h-full justify-between gap-1.5' : 'gap-1'}`}>
        {scoreText}
        {wide && <div className="w-full"><StatGrid stats={facts} columns={2} /></div>}
        {size.w <= 3 ? star : (
          <button type="button" onClick={addToWishlist} disabled={inWishlist} className={`${buttonClass(inWishlist ? 'ghost' : 'secondary', 'sm', isDark)} pointer-coarse:min-h-9 pointer-coarse:min-w-9`}>
            {inWishlist ? <Check className="h-3 w-3" /> : <Star className="h-3 w-3" />}
            {wishlistLabel}
          </button>
        )}
      </div>
    </div>
  );
}

function Iss({ data, size }: { data: HomeData; size: WidgetSize }) {
  const { t } = useTranslation(['home', 'forecast']);
  const pass = data.iss?.passes.find(p => p.visible)?.visible ?? null;
  if (data.issLoading) return <div className="h-full animate-pulse rounded-lg bg-slate-800" />;
  if (data.failed.iss) return <LoadError onRetry={data.retryFailed} />;
  if (!pass) return <Empty href={forecastHref('events')} label={t('widgets.iss.open')}>{t('widgets.iss.none')}</Empty>;
  const start = new Date(pass.start.t);
  const zone = data.iss?.site.timezone;
  // At 2 AM a pass at 6:29 AM may be tomorrow's: name the day unless it is today at the site.
  const day = localDateKey(start.getTime(), zone) === localDateKey(data.now, zone) ? '' : `${formatDateTime(start, { weekday: 'short' }, zone)} `;
  const duration = Math.max(1, Math.round((new Date(pass.end.t).getTime() - new Date(pass.start.t).getTime()) / 60_000));
  return (
    <Link to={forecastHref('events')} className="flex h-full items-center gap-2">
      <span className="min-w-0">
        <span className="block text-[0.625rem] uppercase tracking-wide text-slate-400">{t('widgets.iss.next')}</span>
        <span className="font-display text-sm font-semibold text-slate-100">{day}{formatHm(start, zone)}</span>
      </span>
      {size.w > 2 ? (
        <span className="ml-auto truncate text-right text-[0.6875rem] text-slate-400">
          {t('widgets.iss.duration', { minutes: duration })} · {t('widgets.iss.peak', { alt: Math.round(pass.peak.alt) })}
          <span className="block">{t(`issPasses.compass.${compassKey(pass.start.az)}`, { ns: 'forecast' })} → {t(`issPasses.compass.${compassKey(pass.end.az)}`, { ns: 'forecast' })}</span>
        </span>
      ) : (
        <span className="ml-auto shrink-0 text-right text-[0.6875rem] text-slate-400">
          {t('widgets.iss.peak', { alt: Math.round(pass.peak.alt) })}
          <span className="block">{t('widgets.iss.duration', { minutes: duration })}</span>
        </span>
      )}
    </Link>
  );
}

function Storage({ data }: { data: HomeData }) {
  const { t } = useTranslation('home');
  const disk = data.systemStorage?.disk ?? data.systemStorage?.libraryDisk ?? null;
  if (data.failed.storage) return <LoadError onRetry={data.retryFailed} />;
  if (!disk) return <Empty href="/storage" label={t('widgets.storage.open')}>{t('widgets.health.none')}</Empty>;
  return (
    <Link to="/storage" className="flex h-full flex-col justify-center gap-1">
      <span className="font-display text-sm font-semibold text-slate-100">{t('widgets.storage.free', { size: disk.freeFormatted })}</span>
      <span className="h-1.5 overflow-hidden rounded-full bg-slate-800"><span className={`block h-full rounded-full ${disk.usedPercent >= 90 ? 'bg-accent-400' : 'bg-teal-400'}`} style={{ width: `${disk.usedPercent}%` }} /></span>
      <span className="text-[0.6875rem] text-slate-500">{t('widgets.storage.used', { percent: disk.usedPercent })}</span>
    </Link>
  );
}

function Backup({ data, size }: { data: HomeData; size: WidgetSize }) {
  const { t } = useTranslation('home');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: createDatabaseBackup,
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['db-backups'] }); },
  });
  const last = data.backups?.backups?.reduce<typeof data.backups.backups[number] | null>((latest, b) => (!latest || b.createdAt > latest.createdAt ? b : latest), null) ?? null;
  if (data.backupsLoading) return <div className="h-full animate-pulse rounded-lg bg-slate-800" />;
  if (data.failed.backups) return <LoadError onRetry={data.retryFailed} />;
  if (!data.backups) return <Empty>{t('board.adminOnly')}</Empty>;
  return (
    <div className="flex h-full items-center gap-2">
      <span className="min-w-0 flex-1">
        {mutation.isError ? (
          <span role="alert" className="block text-[0.625rem] text-red-400">{t('widgets.backup.runFailed')}</span>
        ) : (
          <span className="block text-[0.625rem] uppercase tracking-wide text-slate-400">{t('widgets.backup.last')}</span>
        )}
        <span className="block truncate font-display text-sm font-semibold text-slate-100">{last ? formatRelativeTime(new Date(last.createdAt).toISOString()) : t('widgets.backup.never')}</span>
      </span>
      <Tip
        text={size.w > 2 ? undefined : (mutation.isPending ? t('widgets.backup.running') : t('widgets.backup.run'))}
        describe={false}
        className="inline-flex"
      >
        <button type="button" onClick={() => mutation.mutate()} disabled={mutation.isPending} aria-label={mutation.isPending ? t('widgets.backup.running') : t('widgets.backup.run')} className={`${buttonClass('secondary', 'sm', isDark)} pointer-coarse:min-h-9 pointer-coarse:min-w-9`}>
          {mutation.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Database className="h-3 w-3" />}
          {size.w > 2 && (mutation.isPending ? t('widgets.backup.running') : t('widgets.backup.run'))}
        </button>
      </Tip>
    </div>
  );
}

/** `fixedHeight`: the board sets the card's height. False in one column, where a card is as tall as what it holds. */
export function HomeWidgetBody({ data, site, widget, fixedHeight = true }: BodyProps & { fixedHeight?: boolean }) {
  // Seen while arranging the board, when the widgets that need a location are still on it.
  if (data.siteFailed && needsLocation(widget.type)) return <LoadError onRetry={data.retryFailed} />;
  switch (widget.type) {
    case 'forecast': return <SkyForecast data={data} site={site} />;
    case 'bestWindow': return <NextClearNightWidget data={data} site={site} size={widget.size} />;
    case 'timeline': return <NightTimeline data={data} site={site} />;
    case 'shoot': return <Shoot data={data} site={site} widget={widget} fixedHeight={fixedHeight} />;
    case 'weather': return <Weather data={data} site={site} />;
    case 'spotlight': return <Spotlight data={data} size={widget.size} />;
    case 'lastNight': return <LastNight data={data} size={widget.size} />;
    case 'processing': return <Processing data={data} size={widget.size} />;
    case 'catalog': return <Catalogs data={data} size={widget.size} />;
    case 'health': return <Health data={data} tall={widget.size.h > 1} />;
    case 'events': return <Events data={data} site={site} size={widget.size} />;
    case 'recent': return <Recent data={data} />;
    case 'moon': return <MoonWidget data={data} site={site} tall={widget.size.h > 2} narrow={widget.size.w < 3} />;
    case 'suggested': return <Suggested data={data} site={site} size={widget.size} />;
    case 'iss': return <Iss data={data} size={widget.size} />;
    case 'storage': return <Storage data={data} />;
    case 'backup': return <Backup data={data} size={widget.size} />;
    case 'lightPollution': return <LightPollutionWidget site={site} tall={widget.size.h > 1} />;
    case 'hourly': return <HourlyWidget data={data} site={site} />;
    case 'targetGrid': return <TargetGridWidget data={data} timeZone={data.planner?.observerTimezone ?? site?.timezone} />;
    case 'control': return <ControlWidget data={data} size={widget.size} />;
    case 'rigCare': return <RigCareWidget data={data} size={widget.size} />;
    default: return null;
  }
}

