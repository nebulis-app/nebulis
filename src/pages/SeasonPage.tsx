import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { CalendarRange, Loader2, Printer, Sparkles, CheckCircle2, FileImage, RotateCcw } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { PageHeader } from '../components/ui/PageHeader';
import { buttonClass } from '../components/ui/buttonClass';
import { DateField } from '../components/ui/DateField';
import { segment, segmentGroup } from '../components/filters/selection';
import { scoreTextColor } from '../lib/forecastScore';
import { formatDate, formatNumber } from '../lib/formatLocale';
import { Highlights, Moments } from '../components/season/LookBack';
import { NoPicture } from '../components/ui/NoPicture';
import { hours, nightLabel } from '../components/season/format';
import { getSeason, type SeasonSummary } from '../lib/api/season';
import { calendarYearOf, presetOf, presetRange, rangeProblem } from '../lib/season';

const monthLabel = (month: string) => formatDate(new Date(`${month}-15T12:00:00`), { month: 'short' });

/**
 * A season of imaging looked back on: the hours, the nights against the weather, the objects and the pictures, for
 * a year or any range. Everything comes from the library; nothing here needs typing in.
 */
export function SeasonPage() {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const [params, setParams] = useSearchParams();
  const today = useMemo(() => new Date(), []);
  const fallback = presetRange('thisYear', today);
  const from = params.get('from') ?? fallback.from;
  const to = params.get('to') ?? fallback.to;
  const preset = presetOf(from, to, today);
  const year = calendarYearOf(from, to);
  const problem = rangeProblem(from, to);
  const setRange = (r: { from: string; to: string }) => setParams(r, { replace: true });
  // A link can carry anything, and a line reading "Invalid Date" helps nobody.
  const rangeText = problem === 'invalid' ? null : t('season.printRange', { from: nightLabel(from), to: nightLabel(to) });

  const query = useQuery({ queryKey: ['season', from, to], queryFn: () => getSeason(from, to), staleTime: 60_000, enabled: problem === null });
  const card = `rounded-2xl border p-4 ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'} print:border-slate-300 print:bg-white print:break-inside-avoid`;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    // On paper only this page goes out, in ink on white whatever the theme (index.css, `data-season-print`). It is also
    // a `data-print-document`, so the printed reports' rule keeps it rather than hiding it with the rest of the app.
    <div className="space-y-6" data-season-print data-print-document>
      <PageHeader
        nested
        title={year !== null ? t('season.pageTitleYear', { year }) : t('season.pageTitle')}
        subtitle={t('season.pageSubtitle')}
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
      {query.isLoading && (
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
      {query.data && (query.data.totals.nights === 0 && query.data.images.length === 0
        ? <p className={`text-sm ${muted}`}>{t('season.empty')}</p>
        : <SeasonBody season={query.data} card={card} muted={muted} />)}
    </div>
  );
}

/** An object's picture in the grid; one that will not load shows the shared no-picture tile, not an empty square. */
function ObjectThumb({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <div className="aspect-square w-full bg-slate-900"><NoPicture small /></div>;
  return <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} className="aspect-square w-full bg-slate-900 object-cover" />;
}

function SeasonBody({ season, card, muted }: { season: SeasonSummary; card: string; muted: string }) {
  const { t } = useTranslation('observations');
  const { isNight } = useTheme();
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
    { key: 'nights', value: formatNumber(totals.nights), label: t('season.tiles.nights', { count: totals.nights }), note: previous && counted(totals.nights, previous.nights) },
    { key: 'objects', value: formatNumber(totals.objects), label: t('season.tiles.objects', { count: totals.objects }), hint: t('season.tiles.newObjects', { count: totals.newObjects }), note: previous && counted(totals.objects, previous.objects) },
    {
      key: 'finished',
      value: formatNumber(totals.finishedObjects),
      label: t('season.tiles.finished', { count: totals.finishedObjects }),
      hint: t('season.tiles.images', { count: totals.images }),
      note: totals.finishedNotImaged > 0 ? t('season.tiles.finishedNotImaged', { count: totals.finishedNotImaged }) : null,
    },
  ];
  const busiest = season.months.reduce((a, b) => (b.exposureSec > a.exposureSec ? b : a), season.months[0]);
  const top = season.objects[0];

  return (
    <>
      <Highlights tiles={season.highlights} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map(tile => (
          <div key={tile.key} className={card}>
            <div className="text-3xl font-semibold tabular-nums">{tile.value}</div>
            <div className="text-sm font-medium">{tile.label}</div>
            {tile.hint && <div className={`text-xs ${muted}`}>{tile.hint}</div>}
            {tile.note && <div className={`text-xs ${muted}`}>{tile.note}</div>}
          </div>
        ))}
      </div>

      {season.unreadableFrames > 0 && (
        <p className="text-sm text-amber-500">{t('season.unreadable', { count: season.unreadableFrames, formatted: formatNumber(season.unreadableFrames) })}</p>
      )}

      {(busiest?.exposureSec > 0 || top) && (
        <ul className={`flex flex-wrap gap-x-6 gap-y-1 text-sm ${muted}`}>
          {busiest?.exposureSec > 0 && (
            <li>{t('season.highlights.busiestMonth', { month: formatDate(new Date(`${busiest.month}-15T12:00:00`), { month: 'long', year: 'numeric' }), hours: hours(busiest.exposureSec) })}</li>
          )}
          {top && <li>{t('season.highlights.topObject', { name: top.name, hours: hours(top.exposureSec), count: top.nights })}</li>}
        </ul>
      )}

      {season.moments.length > 0 && <Moments moments={season.moments} card={card} muted={muted} />}

      {totals.nights > 0 && (<>
      <section className={card} aria-labelledby="season-months">
        <h2 id="season-months" className="mb-3 text-sm font-semibold">{t('season.byMonth')}</h2>
        <MonthBars months={season.months} />
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className={card} aria-labelledby="season-telescopes">
          <h2 id="season-telescopes" className="mb-3 text-sm font-semibold">{t('season.byTelescope')}</h2>
          <Bars rows={season.byTelescope.map(r => ({
            key: r.telescopeId ?? '-',
            label: r.name ?? t('season.unknownTelescope'),
            value: r.exposureSec,
            text: `${t('season.hoursShort', { hours: hours(r.exposureSec) })} · ${t('season.nightsCount', { count: r.nights })}`,
          }))} />
        </section>
        <section className={card} aria-labelledby="season-filters">
          <h2 id="season-filters" className="mb-3 text-sm font-semibold">{t('season.byFilter')}</h2>
          <Bars rows={season.byFilter.map(r => ({
            key: r.filter ?? '-',
            label: r.filter ?? t('season.noFilter'),
            value: r.exposureSec,
            text: `${t('season.hoursShort', { hours: hours(r.exposureSec) })} · ${t('season.framesCount', { count: r.frames, formatted: formatNumber(r.frames) })}`,
          }))} />
        </section>
      </div>

      </>)}

      <WeatherSection season={season} card={card} muted={muted} />

      {season.bestNights.length > 0 && (
        <section className={card} aria-labelledby="season-best">
          <h2 id="season-best" className="mb-1 text-sm font-semibold">{t('season.bestNights')}</h2>
          <p className={`mb-3 text-xs ${muted}`}>{t('season.bestNightsHint')}</p>
          <ol className="divide-y divide-slate-500/10">
            {season.bestNights.map(n => (
              <li key={n.night} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm">
                <span className="w-44 shrink-0 font-medium">
                  <Link to={`/observations/${encodeURIComponent(n.objects[0].objectId)}/${n.night}`} className="hover:underline">{nightLabel(n.night)}</Link>
                </span>
                {n.score != null && (
                  <span className={`font-display text-sm font-semibold tabular-nums ${scoreTextColor(n.score, isNight)}`} title={t('season.scoreTitle')}>
                    {n.score}
                  </span>
                )}
                <span className="tabular-nums">{t('season.hoursShort', { hours: hours(n.exposureSec) })}</span>
                <span className={`min-w-0 flex-1 truncate ${muted}`}>{n.objects.map(o => o.name).join(', ')}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {season.objects.length > 0 && (
      <section aria-labelledby="season-objects" className="space-y-3">
        <h2 id="season-objects" className="text-sm font-semibold">{t('season.objects', { count: season.objects.length })}</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 print:grid-cols-4">
          {season.objects.map(o => (
            <Link key={o.objectId} to={`/object/${encodeURIComponent(o.objectId)}`} className={`${card} !p-0 overflow-hidden break-inside-avoid hover:ring-2 hover:ring-accent-500/50`}>
              <ObjectThumb src={o.thumbnailUrl} />
              <div className="space-y-0.5 p-2.5">
                <div className="truncate text-sm font-medium">{o.name}</div>
                <div className={`text-xs ${muted}`}>
                  {t('season.hoursShort', { hours: hours(o.exposureSec) })} · {t('season.nightsCount', { count: o.nights })}
                </div>
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {o.isNew && <Badge icon={Sparkles} label={t('season.new')} tone="sky" />}
                  {o.finished && <Badge icon={CheckCircle2} label={t('season.finished')} tone="emerald" />}
                </div>
              </div>
            </Link>
          ))}
        </div>
      </section>
      )}

      {season.images.length > 0 && (
        <section aria-labelledby="season-images" className="space-y-3">
          <h2 id="season-images" className="text-sm font-semibold">{t('season.images', { count: season.images.length })}</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {season.images.map(img => (
              <Link key={img.id} to={`/object/${encodeURIComponent(img.objectId)}`} className={`${card} !p-0 overflow-hidden break-inside-avoid`}>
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
            ))}
          </div>
        </section>
      )}
    </>
  );
}

function Badge({ icon: Icon, label, tone }: { icon: typeof Sparkles; label: string; tone: 'sky' | 'emerald' }) {
  const { isDark } = useTheme();
  const cls = tone === 'sky'
    ? isDark ? 'bg-sky-500/15 text-sky-300' : 'bg-sky-100 text-sky-800'
    : isDark ? 'bg-emerald-500/15 text-emerald-300' : 'bg-emerald-100 text-emerald-800';
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${cls}`}>
      <Icon className="h-3 w-3" /> {label}
    </span>
  );
}

function MonthBars({ months }: { months: SeasonSummary['months'] }) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const max = Math.max(1, ...months.map(m => m.exposureSec));
  // A long range shows every month but labels only Januaries and the first, so the axis stays readable.
  const dense = months.length > 18;
  return (
    <div className="flex h-44 items-end gap-1" role="list">
      {months.map((m, i) => {
        const label = t('season.monthBar', { month: formatDate(new Date(`${m.month}-15T12:00:00`), { month: 'long', year: 'numeric' }), hours: hours(m.exposureSec), count: m.nights });
        return (
          <div key={m.month} role="listitem" aria-label={label} title={label} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
            {m.exposureSec > 0 && !dense && <span className="text-[10px] tabular-nums opacity-70">{hours(m.exposureSec)}</span>}
            <div
              className={`w-full rounded-t-lg ${m.exposureSec > 0 ? 'bg-accent-500' : isDark ? 'bg-slate-800 print:bg-slate-200' : 'bg-slate-100'}`}
              style={{ height: m.exposureSec > 0 ? `${Math.max(3, (m.exposureSec / max) * 100)}%` : '2px' }}
            />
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
          <div className={`mt-1 h-2 rounded-full ${isDark ? 'bg-slate-800 print:bg-slate-200' : 'bg-slate-100'}`}>
            <div className="h-2 rounded-full bg-accent-500" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function WeatherSection({ season, card, muted }: { season: SeasonSummary; card: string; muted: string }) {
  const { t } = useTranslation('observations');
  const { isNight } = useTheme();
  const w = season.weather;
  if (w.nights === 0) return null;
  const parts = [
    { key: 'clearImaged', value: w.clearImaged, cls: 'bg-emerald-500' },
    { key: 'clearMissed', value: w.clearMissed, cls: 'bg-emerald-500/35' },
    { key: 'mixedImaged', value: w.mixedImaged, cls: 'bg-sky-500' },
    { key: 'mixedMissed', value: w.mixedMissed, cls: 'bg-sky-500/35' },
    { key: 'cloudyImaged', value: w.cloudyImaged, cls: 'bg-slate-500' },
    { key: 'cloudy', value: w.cloudy, cls: 'bg-slate-500/35' },
  ];
  // Night is red only, so the hues above all come out alike: tell the six apart by brightness instead.
  const nightSteps = ['bg-accent-500', 'bg-accent-500/75', 'bg-accent-500/55', 'bg-accent-500/40', 'bg-accent-500/25', 'bg-accent-500/10'];
  if (isNight) parts.forEach((part, i) => { part.cls = nightSteps[i]; });
  return (
    <section className={card} aria-labelledby="season-weather">
      <h2 id="season-weather" className="mb-1 text-sm font-semibold">{t('season.weather.title')}</h2>
      <p className={`mb-3 text-xs ${muted}`}>{t('season.weather.coverage', { known: w.known, count: w.nights })}</p>
      {season.weatherStatus !== 'ok' && w.known < w.nights && (
        <p className="mb-3 text-xs text-amber-500">{t(season.weatherStatus === 'no-site' ? 'season.weather.noSite' : 'season.weather.unavailable')}</p>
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
