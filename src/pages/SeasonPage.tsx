import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CalendarRange, Loader2, Printer, FileImage, RotateCcw } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { PageHeader } from '../components/ui/PageHeader';
import { buttonClass } from '../components/ui/buttonClass';
import { DateField } from '../components/ui/DateField';
import { segment, segmentGroup } from '../components/filters/selection';
import { scoreTextColor } from '../lib/forecastScore';
import { formatDate, formatNumber } from '../lib/formatLocale';
import { FoldedGrid } from '../components/season/FoldedGrid';
import { Highlights, Moments } from '../components/season/LookBack';
import { NoPicture } from '../components/ui/NoPicture';
import { ReferenceLabel } from '../components/ui/ReferenceLabel';
import { hours, nightLabel } from '../components/season/format';
import { getSeason, type SeasonSummary } from '../lib/api/season';
import { calendarYearOf, newestOfEachObject, openingPreset, presetOf, presetRange, rangeProblem } from '../lib/season';

const monthLabel = (month: string) => formatDate(new Date(`${month}-15T12:00:00`), { month: 'short' });

type Range = { from: string; to: string };

const seasonQuery = ({ from, to }: Range) => ({ queryKey: ['season', from, to], queryFn: () => getSeason(from, to), staleTime: 60_000 });

/**
 * The year shown when the address names no period: last year in January, this year after that, and the other one when
 * that year has no nights. With nothing in either, this year. `deciding` is true until the answer is known.
 */
function useOpeningRange(enabled: boolean, today: Date): { range: Range; deciding: boolean } {
  const preset = openingPreset(today);
  const first = presetRange(preset, today);
  const second = presetRange(preset === 'thisYear' ? 'lastYear' : 'thisYear', today);
  const firstQuery = useQuery({ ...seasonQuery(first), enabled });
  const firstEmpty = firstQuery.data?.totals.nights === 0;
  const secondQuery = useQuery({ ...seasonQuery(second), enabled: enabled && firstEmpty });
  if (!firstEmpty) return { range: first, deciding: false };
  const useSecond = (secondQuery.data?.totals.nights ?? 0) > 0;
  return { range: useSecond ? second : presetRange('thisYear', today), deciding: enabled && secondQuery.isPending };
}

/**
 * A season of imaging looked back on: the hours, the nights against the weather, the objects and the pictures, for
 * a year or any range. Everything comes from the library; nothing here needs typing in.
 */
export function SeasonPage() {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const [params, setParams] = useSearchParams();
  const today = useMemo(() => new Date(), []);
  const { range: fallback, deciding } = useOpeningRange(!params.has('from') && !params.has('to'), today);
  const from = params.get('from') ?? fallback.from;
  const to = params.get('to') ?? fallback.to;
  const preset = presetOf(from, to, today);
  const year = calendarYearOf(from, to);
  const problem = rangeProblem(from, to);
  const setRange = (r: Range) => setParams(r, { replace: true });
  // A link can carry anything, and a line reading "Invalid Date" helps nobody.
  const rangeText = problem === 'invalid' ? null : t('season.printRange', { from: nightLabel(from), to: nightLabel(to) });

  // The period before stays on screen, dimmed, until the next one is here, so choosing a period does not blank the page.
  const query = useQuery({ ...seasonQuery({ from, to }), enabled: problem === null && !deciding, placeholderData: keepPreviousData });
  const season = problem === null && !deciding ? query.data : undefined;
  const empty = !!season && season.totals.nights === 0 && season.images.length === 0;
  // An empty period offers last year, but only when there is something in it.
  const lastYear = presetRange('lastYear', today);
  const lastYearQuery = useQuery({ ...seasonQuery(lastYear), enabled: empty && preset !== 'lastYear' });
  const offerLastYear = preset !== 'lastYear' && (lastYearQuery.data?.totals.nights ?? 0) > 0;
  const card = `rounded-2xl border p-4 ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'} print:border-slate-300 print:bg-white print:break-inside-avoid`;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    // On paper only this page goes out, in ink on white whatever the theme (index.css, `data-season-print`). It is not a
    // `data-print-document`: those are sheets of paper on screen too, and this page wears the theme there.
    <div className="space-y-6" data-season-print>
      <PageHeader
        nested
        title={year !== null ? t('season.pageTitleYear', { year }) : t('season.pageTitle')}
        icon={CalendarRange}
        actions={
          <button type="button" onClick={() => window.print()} className={buttonClass('secondary', 'md', isDark, 'print:hidden')}>
            <Printer className="h-4 w-4" /> {t('season.print')}
          </button>
        }
      />

      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <div role="radiogroup" aria-label={t('season.rangeLabel')} className={segmentGroup(isDark)}>
          {(['thisYear', 'lastYear', 'last12'] as const).map(p => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={preset === p}
              onClick={() => setRange(presetRange(p, today))}
              className={segment(isDark, preset === p)}
            >
              {t(`season.presets.${p}`, { year: p === 'lastYear' ? today.getFullYear() - 1 : today.getFullYear() })}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span className={muted}>{t('season.from')}</span>
          <DateField value={from} onChange={next => { if (next) setRange({ from: next, to }); }} className="!w-44" />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <span className={muted}>{t('season.to')}</span>
          <DateField value={to} onChange={next => { if (next) setRange({ from, to: next }); }} className="!w-44" />
        </label>
      </div>
      {rangeText && <p className={`hidden text-sm print:block ${muted}`}>{rangeText}</p>}

      {problem && <p role="alert" className={`text-sm ${isDark ? 'text-red-400' : 'text-red-700'}`}>{t(`season.rangeProblem.${problem}`)}</p>}
      {(query.isLoading || deciding) && (
        <div className={`flex items-center gap-2 text-sm ${muted}`}>
          <Loader2 className="h-4 w-4 animate-spin" /> {t('season.loading')}
        </div>
      )}
      {query.isError && (
        <div role="alert" className="flex flex-wrap items-center gap-3 print:hidden">
          <p className={`text-sm ${isDark ? 'text-red-400' : 'text-red-700'}`}>{t('season.error')} {query.error.message}</p>
          <button type="button" onClick={() => void query.refetch()} className={buttonClass('secondary', 'md', isDark)}>
            <RotateCcw className="h-4 w-4" /> {t('season.retry')}
          </button>
        </div>
      )}
      {season && (
        <div aria-busy={query.isPlaceholderData} className={`space-y-6 ${query.isPlaceholderData ? 'opacity-50 transition-opacity delay-150' : ''}`}>
          {empty
            ? (
              <div className="flex flex-wrap items-center gap-3">
                <p className={`text-sm ${muted}`}>{preset === 'thisYear' ? t('season.emptyYear', { year }) : t('season.empty')}</p>
                {offerLastYear && (
                  <button type="button" onClick={() => setRange(lastYear)} className={buttonClass('secondary', 'md', isDark, 'print:hidden')}>
                    {t('season.seeYear', { year: today.getFullYear() - 1 })}
                  </button>
                )}
              </div>
            )
            : <SeasonBody key={`${season.from}|${season.to}`} season={season} card={card} muted={muted} />}
        </div>
      )}
    </div>
  );
}

/** An object's picture in the grid; one that will not load shows the shared no-picture tile, not an empty square. */
function ObjectThumb({ src, isReference }: { src: string; isReference: boolean }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <div className="aspect-square w-full bg-slate-900"><NoPicture small /></div>;
  return (
    <div className="relative">
      <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} className="aspect-square w-full bg-slate-900 object-cover" />
      {isReference && <ReferenceLabel className="absolute left-2 top-2 max-w-[calc(100%-1rem)]" />}
    </div>
  );
}

/** How many tiles each list opens with. */
const FIRST_IMAGES = 8;
const FIRST_OBJECTS = 10;

const TILE = '!p-0 overflow-hidden break-inside-avoid hover:ring-2 hover:ring-accent-500/50';

/** The color of a line that says some figures are incomplete. */
const warning = (isDark: boolean) => (isDark ? 'text-amber-400' : 'text-amber-700');

function SeasonBody({ season, card, muted }: { season: SeasonSummary; card: string; muted: string }) {
  const { t } = useTranslation('observations');
  const { isDark, isNight } = useTheme();
  const { totals, previous } = season;
  // How a total compares with the period before: stated either way, with no color to read as praise or blame.
  const compared = (change: number, amount: string) => {
    if (!previous) return null;
    const against = previous.year === null
      ? t('season.lookBack.vsBefore')
      : t(previous.partial ? 'season.lookBack.vsYearToDate' : 'season.lookBack.vsYear', { year: previous.year });
    return t(change > 0 ? 'season.lookBack.up' : change < 0 ? 'season.lookBack.down' : 'season.lookBack.same', { amount, against });
  };
  const counted = (now: number, then: number) => compared(now - then, formatNumber(Math.abs(now - then)));
  const percent = previous && previous.exposureSec > 0 ? Math.round((totals.exposureSec / previous.exposureSec - 1) * 100) : 0;
  // A percent is meaningless against a nearly empty period ("Up 9,587%"), so past 500% the change is said in hours.
  const hoursChange = previous && Math.abs(percent) > 500
    ? t('season.hoursShort', { hours: hours(Math.abs(totals.exposureSec - previous.exposureSec)) })
    : `${formatNumber(Math.abs(percent))}%`;
  const tiles = [
    { key: 'hours', value: hours(totals.exposureSec), label: t('season.tiles.hours'), hint: t('season.tiles.frames', { count: totals.frames, formatted: formatNumber(totals.frames) }), note: compared(percent, hoursChange) },
    { key: 'nights', value: formatNumber(totals.nights), label: t('season.tiles.nights', { count: totals.nights }), hint: totals.nightsWithoutTime > 0 ? t('season.tiles.nightsWithoutTime', { count: totals.nightsWithoutTime }) : null, note: previous && counted(totals.nights, previous.nights) },
    { key: 'objects', value: formatNumber(totals.objects), label: t('season.tiles.objects', { count: totals.objects }), hint: t('season.tiles.newObjects', { count: totals.newObjects }), note: previous && counted(totals.objects, previous.objects) },
    {
      key: 'finished',
      value: formatNumber(totals.finishedObjects),
      label: t('season.tiles.finished', { count: totals.finishedObjects }),
      hint: t('season.tiles.images', { count: totals.images }),
      note: totals.finishedNotImaged > 0 ? t('season.tiles.finishedNotImaged', { count: totals.finishedNotImaged }) : null,
    },
  ];
  const heading = `font-display text-lg font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`;
  const newest = newestOfEachObject(season.images);
  const byDate = [...season.images].sort((a, b) => b.addedAt.localeCompare(a.addedAt));

  return (
    <>
      <Highlights tiles={season.highlights} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map(tile => (
          <div key={tile.key} className={card}>
            <div className={`font-display text-4xl font-bold tabular-nums ${isDark ? 'text-white' : 'text-slate-900'}`}>{tile.value}</div>
            <div className="text-sm font-medium">{tile.label}</div>
            {tile.hint && <div className={`text-xs ${muted}`}>{tile.hint}</div>}
            {tile.note && <div className={`text-xs ${muted}`}>{tile.note}</div>}
          </div>
        ))}
      </div>

      {season.unreadableFrames > 0 && (
        <p className={`text-sm ${warning(isDark)}`}>{t('season.unreadable', { count: season.unreadableFrames, formatted: formatNumber(season.unreadableFrames) })}</p>
      )}

      {totals.nights > 0 && (
      <section className={card} aria-labelledby="season-months">
        <h2 id="season-months" className={`mb-3 ${heading}`}>{t('season.byMonth')}</h2>
        <MonthBars months={season.months} />
      </section>
      )}

      {season.moments.length > 0 && <Moments moments={season.moments} card={card} heading={heading} muted={muted} withYear={season.from.slice(0, 4) !== season.to.slice(0, 4)} />}

      {season.images.length > 0 && (
        <FoldedGrid
          id="season-images"
          title={t('season.images', { count: season.images.length })}
          all={byDate}
          first={newest.slice(0, FIRST_IMAGES)}
          showAll={t('season.showAllImages', { count: season.images.length })}
          gridClass="grid-cols-2 sm:grid-cols-3 lg:grid-cols-4"
        >
          {img => (
            <Link key={img.id} to={`/object/${encodeURIComponent(img.objectId)}`} className={`${card} ${TILE}`}>
              {img.url
                ? <img src={img.url} alt={img.title} loading="lazy" className="aspect-[4/3] w-full bg-slate-900 object-cover" />
                : (
                  <div role="img" aria-label={img.title} className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-1 bg-slate-900 text-slate-400">
                    <FileImage className="h-6 w-6" />
                    <span className="max-w-full truncate px-2 text-xs">{img.title}</span>
                  </div>
                )}
              <div className="p-2.5">
                <div className="truncate text-sm font-medium">{img.objectName}</div>
                <div className={`truncate text-xs ${muted}`}>{formatDate(new Date(img.addedAt), { day: 'numeric', month: 'short', year: 'numeric' })}</div>
              </div>
            </Link>
          )}
        </FoldedGrid>
      )}

      {totals.nights > 0 && (
      <div className="grid gap-4 lg:grid-cols-2">
        <section className={card} aria-labelledby="season-telescopes">
          <h2 id="season-telescopes" className={`mb-3 ${heading}`}>{t('season.byTelescope')}</h2>
          <Bars rows={season.byTelescope.map(r => ({
            key: r.telescopeId ?? '-',
            label: r.name ?? t('season.unknownTelescope'),
            value: r.exposureSec,
            text: `${t('season.hoursShort', { hours: hours(r.exposureSec) })} · ${t('season.nightsCount', { count: r.nights })}`,
          }))} />
        </section>
        <section className={card} aria-labelledby="season-filters">
          <h2 id="season-filters" className={`mb-3 ${heading}`}>{t('season.byFilter')}</h2>
          <Bars rows={season.byFilter.map(r => ({
            key: r.filter ?? '-',
            label: r.filter ?? t('season.noFilter'),
            value: r.exposureSec,
            text: `${t('season.hoursShort', { hours: hours(r.exposureSec) })} · ${t('season.framesCount', { count: r.frames, formatted: formatNumber(r.frames) })}`,
          }))} />
        </section>
      </div>
      )}

      <WeatherSection season={season} card={card} heading={heading} muted={muted} />

      {season.bestNights.length > 0 && (
        <section className={card} aria-labelledby="season-best">
          <h2 id="season-best" className={`mb-1 ${heading}`}>{t('season.bestNights')}</h2>
          <p className={`mb-3 text-xs ${muted}`}>{t('season.bestNightsHint')}</p>
          <ol className="divide-y divide-slate-500/10">
            {season.bestNights.map(n => (
              // On a phone the names go under the date, the score and the hours.
              <li key={n.night} className="grid grid-cols-[1fr_auto_auto] items-center gap-x-4 pb-2 text-sm sm:grid-cols-[11rem_2.5rem_4rem_1fr] sm:pb-0">
                <Link to={`/observations/${encodeURIComponent(n.objects[0].objectId)}/${n.night}`} className="flex h-10 items-center font-medium hover:underline">{nightLabel(n.night)}</Link>
                <span className={`text-right font-display font-semibold tabular-nums ${n.score != null ? scoreTextColor(n.score, isNight) : ''}`} title={t('season.scoreTitle')}>
                  {n.score}
                </span>
                <span className="text-right tabular-nums">{t('season.hoursShort', { hours: hours(n.exposureSec) })}</span>
                <span className={`col-span-full min-w-0 truncate sm:col-span-1 ${muted}`}>{n.objects.map(o => o.name).join(', ')}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {season.objects.length > 0 && (
        <FoldedGrid
          id="season-objects"
          title={t('season.objects', { count: season.objects.length })}
          all={season.objects}
          first={season.objects.slice(0, FIRST_OBJECTS)}
          showAll={t('season.showAllObjects', { count: season.objects.length })}
          gridClass="grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 print:grid-cols-4"
        >
          {o => (
            <Link key={o.objectId} to={`/object/${encodeURIComponent(o.objectId)}`} className={`${card} ${TILE}`}>
              <ObjectThumb src={o.thumbnailUrl} isReference={o.isReference} />
              <div className="space-y-0.5 p-2.5">
                <div className="truncate text-sm font-medium">{o.name}</div>
                <div className={`text-xs ${muted}`}>
                  {o.exposureSec > 0 && <>{t('season.hoursShort', { hours: hours(o.exposureSec) })} · </>}{t('season.nightsCount', { count: o.nights })}
                </div>
                {o.finished && (
                  <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${isDark ? 'bg-emerald-500/15 text-emerald-300' : 'bg-emerald-100 text-emerald-800'}`}>
                    {t('season.finished')}
                  </span>
                )}
              </div>
            </Link>
          )}
        </FoldedGrid>
      )}
    </>
  );
}

function MonthBars({ months }: { months: SeasonSummary['months'] }) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const max = Math.max(1, ...months.map(m => m.exposureSec));
  // A long range shows every month but labels only Januaries and the first, so the axis stays readable.
  const dense = months.length > 18;
  return (
    <div className={`flex h-52 ${dense ? 'gap-px' : 'gap-1'}`} role="list">
      {months.map((m, i) => {
        const label = t('season.monthBar', { month: formatDate(new Date(`${m.month}-15T12:00:00`), { month: 'long', year: 'numeric' }), hours: hours(m.exposureSec), count: m.nights });
        // Every bar is measured against the same height, which leaves room above the tallest for its number.
        const height = `max(3px, calc((100% - 1.25rem) * ${m.exposureSec / max}))`;
        return (
          <div key={m.month} role="listitem" aria-label={label} title={label} className="flex min-w-0 flex-1 flex-col items-center gap-1">
            <div className={`relative w-full flex-1 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
              {m.exposureSec > 0 && <div data-month-bar={m.month} className="chart-bar absolute inset-x-0 bottom-0 mx-auto max-w-18 rounded-t-lg" style={{ height }} />}
              {m.exposureSec > 0 && !dense && <span className="absolute inset-x-0 text-center text-[10px] tabular-nums opacity-70" style={{ bottom: height }}>{hours(m.exposureSec)}</span>}
            </div>
            <span className="h-3 text-[10px] opacity-70">
              {!dense || i === 0 || m.month.endsWith('-01') ? (dense ? m.month.slice(0, 4) : monthLabel(m.month)) : ''}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function Bars({ rows }: { rows: { key: string; label: string; value: number; text: string }[] }) {
  const { isDark } = useTheme();
  const max = Math.max(1, ...rows.map(r => r.value));
  return (
    <ul className="space-y-2">
      {rows.map(r => (
        <li key={r.key} className="text-sm">
          <div className="flex justify-between gap-3">
            <span className="truncate font-medium">{r.label}</span>
            <span className="shrink-0 text-xs tabular-nums opacity-70">{r.text}</span>
          </div>
          <div className={`mt-1 h-2 rounded-full ${isDark ? 'bg-slate-800 print:bg-slate-200!' : 'bg-slate-100'}`}>
            <div className="chart-bar h-2 rounded-full" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function WeatherSection({ season, card, heading, muted }: { season: SeasonSummary; card: string; heading: string; muted: string }) {
  const { t } = useTranslation('observations');
  const { isDark, isNight } = useTheme();
  const w = season.weather;
  if (w.nights === 0) return null;
  const parts = [
    { key: 'clearImaged', value: w.clearImaged, cls: 'bg-emerald-500', print: 'print:bg-emerald-500!' },
    { key: 'clearMissed', value: w.clearMissed, cls: 'bg-emerald-500/35', print: 'print:bg-emerald-500/35!' },
    { key: 'mixedImaged', value: w.mixedImaged, cls: 'bg-sky-500', print: 'print:bg-sky-500!' },
    { key: 'mixedMissed', value: w.mixedMissed, cls: 'bg-sky-500/35', print: 'print:bg-sky-500/35!' },
    { key: 'cloudyImaged', value: w.cloudyImaged, cls: 'bg-slate-500', print: 'print:bg-slate-500!' },
    { key: 'cloudy', value: w.cloudy, cls: 'bg-slate-500/35', print: 'print:bg-slate-500/35!' },
  ];
  // Night is red only, so the hues above all come out alike: tell the six apart by brightness instead.
  // Paper has the hues.
  const nightSteps = ['bg-accent-500', 'bg-accent-500/75', 'bg-accent-500/55', 'bg-accent-500/40', 'bg-accent-500/25', 'bg-accent-500/10'];
  if (isNight) parts.forEach((part, i) => { part.cls = `${nightSteps[i]} ${part.print}`; });
  return (
    <section className={card} aria-labelledby="season-weather">
      <h2 id="season-weather" className={`mb-1 ${heading}`}>{t('season.weather.title')}</h2>
      <p className={`mb-3 text-xs ${muted}`}>{t('season.weather.coverage', { known: w.known, count: w.nights })}</p>
      {season.weatherStatus !== 'ok' && w.known < w.nights && (
        <p className={`mb-3 text-xs ${warning(isDark)}`}>{t(season.weatherStatus === 'no-site' ? 'season.weather.noSite' : 'season.weather.unavailable')}</p>
      )}
      {w.known > 0 && (
        <>
          <div className="flex h-4 gap-px overflow-hidden rounded-full" role="img" aria-label={parts.map(p => `${t(`season.weather.${p.key}`)}: ${p.value}`).join(', ')}>
            {parts.filter(p => p.value > 0).map(p => (
              <div key={p.key} className={p.cls} style={{ width: `${(p.value / w.known) * 100}%` }} title={`${t(`season.weather.${p.key}`)}: ${p.value}`} />
            ))}
          </div>
          <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1.5 text-sm">
            {parts.map(p => (
              <li key={p.key} className="flex items-center gap-2">
                <span className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${p.cls}`} />
                <span>{t(`season.weather.${p.key}`)}</span>
                <span className="font-semibold tabular-nums">{p.value}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {w.imagedUnknown > 0 && <p className={`mt-2 text-xs ${muted}`}>{t('season.weather.imagedUnknown', { count: w.imagedUnknown })}</p>}
    </section>
  );
}
