/**
 * A rig across nights, to catch what goes wrong slowly: star size and shape (dirty optics, collimation), frames graded
 * bad or flagged (and the soft and spotted ones against the humidity, for dew), guiding (balance, wind), and focus
 * against temperature. The maintenance log is drawn on every chart, so the effect of a cleaning or a collimation shows.
 */
import { useMemo, useState } from 'react';
import { Tip } from '../components/ui/Tip';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { LineChart, Loader2, Trash2 } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { useAuth } from '../contexts/AuthContext';
import { PageHeader } from '../components/ui/PageHeader';
import { Select } from '../components/ui/Select';
import { formatDate, formatNumber } from '../lib/formatLocale';
import { localDateKey } from '../lib/nightWindow';
import { listTelescopes } from '../lib/api/telescopes';
import { deleteMaintenance, getRigTrends, rigTrendsKey, type TrendNight } from '../lib/api/rigTrends';
import { MaintenanceForm } from '../components/rigTrends/MaintenanceForm';
import { ScatterChart, TimeChart, type ChartHelp, type TimeSeries } from '../components/rigTrends/TrendCharts';
import { RigInsights } from '../components/rigTrends/RigInsights';
import { rigInsights } from '../lib/rigInsights';

const RANGES = ['90', '365', 'all'] as const;
type Range = typeof RANGES[number];

const dayLabel = (day: string) => formatDate(new Date(`${day}T12:00:00`), { day: 'numeric', month: 'short', year: 'numeric' });
const daysBefore = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() - n);
  return localDateKey(d);
};
const pct = (part: number, whole: number) => (whole > 0 ? (100 * part) / whole : 0);

export function RigTrends() {
  const { id = '' } = useParams();
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const { isAdmin } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const telescopes = useQuery({ queryKey: ['telescopes'], queryFn: listTelescopes });
  const trends = useQuery({ queryKey: rigTrendsKey(id), queryFn: () => getRigTrends(id), enabled: !!id, staleTime: 60_000 });
  const [configId, setConfigId] = useState<string>('all');
  const [range, setRange] = useState<Range>('365');
  const remove = useMutation({
    mutationFn: (entryId: string) => deleteMaintenance(id, entryId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: rigTrendsKey(id) }),
  });

  const name = telescopes.data?.find(s => s.id === id)?.name ?? '';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const strong = isDark ? 'text-slate-100' : 'text-slate-900';
  const card = `rounded-xl border p-4 ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'}`;
  const data = trends.data;
  const kindLabel = (kind: string) => t(`rigTrends.maintenance.kinds.${kind}`);
  const help = (chart: string): ChartHelp => ({ about: t(`rigTrends.help.${chart}.about`), check: t(`rigTrends.help.${chart}.check`) });

  const view = useMemo(() => {
    if (!data) return null;
    // The axis runs to the last night, or to a later maintenance entry, so a fresh cleaning already shows.
    const last = [data.nights.at(-1)?.night ?? localDateKey(new Date()), ...data.maintenance.map(m => m.date)].sort().at(-1)!;
    const first = data.nights[0]?.night ?? last;
    const from = range === 'all' ? first : [first, daysBefore(last, Number(range))].sort().at(-1)!;
    const inRange = (n: { night: string }) => n.night >= from && n.night <= last;
    const nights = data.nights.filter(n => inRange(n) && (configId === 'all' || n.configId === configId || (n.frames === null && n.configId === null)));
    const framed = nights.filter((n): n is TrendNight & { frames: NonNullable<TrendNight['frames']> } => n.frames !== null);
    // One series per optical train when showing them all, so a reducer night does not read as a jump.
    const trains = configId === 'all' ? [...new Set(framed.map(n => n.configId))] : [configId];
    const trainName = (c: string | null) => data.configs.find(x => x.id === c)?.name ?? t('rigTrends.unknownTrain');
    const perTrain = (pick: (n: (typeof framed)[number]) => { value: number; tip: string } | null): TimeSeries[] => trains.map(c => ({
      key: c ?? 'none',
      label: trainName(c),
      points: framed.filter(n => n.configId === c).flatMap(n => { const p = pick(n); return p ? [{ night: n.night, ...p }] : []; }),
    })).filter(s => s.points.length > 0);
    // Guiding and weather are the night's: once per night.
    const byNight = new Map<string, TrendNight>();
    for (const n of nights) if (!byNight.has(n.night)) byNight.set(n.night, n);
    const guided = [...byNight.values()].filter(n => n.guiding);
    const flags = (k: 'soft' | 'spots' | 'clouds' | 'trails' | 'bad') => (n: (typeof framed)[number]) => {
      const count = k === 'bad' ? n.frames.bad : n.frames.flags[k];
      return { value: pct(count, n.frames.count), tip: t('rigTrends.tip.frames', { count, total: n.frames.count, percent: formatNumber(pct(count, n.frames.count), { maximumFractionDigits: 0 }) }) };
    };
    const one = (key: string, label: string, pick: Parameters<typeof perTrain>[0]): TimeSeries => ({
      key, label, points: framed.flatMap(n => { const p = pick(n); return p ? [{ night: n.night, ...p }] : []; }),
    });
    const markers = data.maintenance.map(m => ({ date: m.date, label: m.note ? `${kindLabel(m.kind)}: ${m.note}` : kindLabel(m.kind) }));
    const focusPoints = data.focus.points.filter(p => p.temperatureC !== null && p.night >= from && p.night <= last
      && (configId === 'all' || p.configId === configId));
    return {
      from, to: last, markers, nightCount: byNight.size,
      insights: rigInsights(nights, data, data.maintenance.filter(m => m.date >= from && m.date <= last), trainName),
      fwhm: perTrain(n => n.frames.fwhmArcsec === null ? null : { value: n.frames.fwhmArcsec, tip: t('rigTrends.tip.fwhm', { value: formatNumber(n.frames.fwhmArcsec, { maximumFractionDigits: 2 }), count: n.frames.count }) }),
      elongation: perTrain(n => n.frames.elongation === null ? null : { value: n.frames.elongation, tip: formatNumber(n.frames.elongation, { maximumFractionDigits: 2 }) }),
      flagged: [
        one('bad', t('rigTrends.series.bad'), flags('bad')),
        one('soft', t('rigTrends.series.soft'), flags('soft')),
        one('spots', t('rigTrends.series.spots'), flags('spots')),
        one('clouds', t('rigTrends.series.clouds'), flags('clouds')),
      ],
      guiding: [{
        key: 'rms', label: t('rigTrends.series.rms'),
        points: guided.map(n => ({ night: n.night, value: n.guiding!.rmsArcsec, tip: t('rigTrends.tip.guiding', { value: formatNumber(n.guiding!.rmsArcsec, { maximumFractionDigits: 2 }), losses: n.guiding!.losses, dropped: n.guiding!.dropped }) })),
      }],
      dew: framed.filter(n => n.weather?.humidity != null).map(n => ({
        x: n.weather!.humidity!,
        y: pct(n.frames.flags.soft + n.frames.flags.spots, n.frames.count),
        tip: t('rigTrends.tip.dew', {
          night: dayLabel(n.night),
          humidity: formatNumber(n.weather!.humidity!),
          gap: n.weather!.temperature != null && n.weather!.dewPoint != null ? formatNumber(n.weather!.temperature - n.weather!.dewPoint, { maximumFractionDigits: 1 }) : '–',
          percent: formatNumber(pct(n.frames.flags.soft + n.frames.flags.spots, n.frames.count), { maximumFractionDigits: 0 }),
        }),
      })),
      // One group per train: a reducer moves focus by thousands of steps, so each has its own line.
      focus: [...new Set(focusPoints.map(p => p.configId))].map(c => {
        const fit = data.focus.fits.find(f => f.configId === c) ?? null;
        return {
          key: c ?? 'none',
          label: trainName(c),
          fit,
          points: focusPoints.filter(p => p.configId === c).map(p => ({
            x: p.temperatureC!, y: p.position,
            tip: t(p.source === 'seestar' ? 'rigTrends.tip.focusForecast' : 'rigTrends.tip.focus', { when: dayLabel(p.night), position: p.position, temperature: formatNumber(p.temperatureC!, { maximumFractionDigits: 1 }) }),
          })),
        };
      }),
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- t and kindLabel follow the language, which re-renders anyway
  }, [data, configId, range]);

  return (
    <div className="space-y-6">
      <PageHeader
        title={name ? t('rigTrends.pageTitle', { name }) : t('rigTrends.pageTitleBare')}
        subtitle={t('rigTrends.pageSubtitle')}
        icon={LineChart}
        back={{ to: '/settings', label: t('rigTrends.back') }}
      />

      <div className="flex flex-wrap items-center gap-2">
        {(telescopes.data?.length ?? 0) > 1 && (
          <Select size="sm" className="w-auto" value={id} aria-label={t('rigTrends.telescope')} onChange={e => { setConfigId('all'); navigate(`/telescopes/${encodeURIComponent(e.target.value)}/trends`); }}>
            {telescopes.data!.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        )}
        {(data?.configs.length ?? 0) > 1 && (
          <Select size="sm" className="w-auto" value={configId} aria-label={t('rigTrends.train')} onChange={e => setConfigId(e.target.value)}>
            <option value="all">{t('rigTrends.allTrains')}</option>
            {data!.configs.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        )}
        <div role="radiogroup" aria-label={t('rigTrends.range')} className="flex gap-1">
          {RANGES.map(r => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={range === r}
              onClick={() => setRange(r)}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                range === r
                  ? isDark ? 'chip-selected bg-slate-700 text-slate-100' : 'bg-slate-800 text-white'
                  : isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'
              }`}
            >
              {t(`rigTrends.ranges.${r}`)}
            </button>
          ))}
        </div>
        {view && <span className={`text-xs ${muted}`}>{t('rigTrends.nights', { count: view.nightCount })}</span>}
      </div>

      {trends.isLoading && <Loader2 className={`h-5 w-5 animate-spin ${muted}`} aria-label={t('rigTrends.loading')} />}
      {trends.isError && <p role="alert" className="text-sm text-red-500">{t('rigTrends.loadFailed')}</p>}

      {view && data && <RigInsights insights={view.insights} />}

      {view && data && (
        <div className="grid gap-4 lg:grid-cols-2">
          <TimeChart help={help('fwhm')} title={t('rigTrends.charts.fwhm')} series={view.fwhm} markers={view.markers} from={view.from} to={view.to} unit="″" digits={1} robust />
          <TimeChart help={help('elongation')} title={t('rigTrends.charts.elongation')} series={view.elongation} markers={view.markers} from={view.from} to={view.to} digits={2} />
          <TimeChart help={help('flagged')} title={t('rigTrends.charts.flagged')} series={view.flagged.filter(s => s.points.some(p => p.value > 0))} markers={view.markers} from={view.from} to={view.to} unit="%" zero digits={0} />
          <TimeChart help={help('guiding')} title={t('rigTrends.charts.guiding')} series={view.guiding.filter(s => s.points.length > 0)} markers={view.markers} from={view.from} to={view.to} unit="″" zero digits={2} robust />
          <ScatterChart
            title={t('rigTrends.charts.dew')}
            help={help('dew')}
            xLabel={t('rigTrends.axis.humidity')}
            yLabel={t('rigTrends.axis.softSpots')}
            groups={[{ key: 'dew', label: '', points: view.dew }]}
          />
          <ScatterChart
            title={t('rigTrends.charts.focus')}
            help={help('focus')}
            xLabel={t('rigTrends.axis.temperature')}
            yLabel={t('rigTrends.axis.position')}
            groups={view.focus}
            xDigits={1}
            note={view.focus.some(g => g.fit) ? (
              <span className="flex flex-col items-end">
                {view.focus.flatMap(g => g.fit ? [(
                  <span key={g.key}>
                    {view.focus.length > 1 && `${g.label}: `}
                    {t('rigTrends.focusFit', { slope: formatNumber(g.fit.slope, { maximumFractionDigits: 1, signDisplay: 'always' }), r2: formatNumber(g.fit.r2, { maximumFractionDigits: 2 }), count: g.fit.points })}
                  </span>
                )] : [])}
              </span>
            ) : null}
          />
        </div>
      )}

      {data && (
        <section className={`${card} space-y-4`} aria-labelledby="maintenance-title">
          <div>
            <h2 id="maintenance-title" className={`text-sm font-semibold ${strong}`}>{t('rigTrends.maintenance.title')}</h2>
            <p className={`text-xs ${muted}`}>{t('rigTrends.maintenance.intro')}</p>
          </div>
          {isAdmin && <MaintenanceForm telescopeId={id} />}
          {data.maintenance.length === 0
            ? <p className={`text-sm ${muted}`}>{t('rigTrends.maintenance.none')}</p>
            : (
              <ul className={`divide-y ${isDark ? 'divide-slate-800' : 'divide-slate-100'}`}>
                {data.maintenance.map(m => (
                  <li key={m.id} className="flex items-start gap-3 py-2 text-sm">
                    <time dateTime={m.date} className={`w-28 shrink-0 tabular-nums ${muted}`}>{dayLabel(m.date)}</time>
                    <div className="min-w-0 flex-1">
                      <span className={`font-medium ${strong}`}>{kindLabel(m.kind)}</span>
                      {m.note && <p className={`whitespace-pre-line ${muted}`}>{m.note}</p>}
                      {m.night && (
                        <p className={`text-xs ${muted}`}>{t('rigTrends.maintenance.fromNight', { night: dayLabel(m.night) })}</p>
                      )}
                    </div>
                    {isAdmin && (
                      <Tip text={t('rigTrends.maintenance.delete')} describe={false} className="inline-flex">
                        <button
                          type="button"
                          onClick={() => remove.mutate(m.id)}
                          disabled={remove.isPending}
                          aria-label={t('rigTrends.maintenance.delete')}
                          className={`rounded-lg p-1.5 transition ${isDark ? 'text-slate-500 hover:bg-slate-800 hover:text-red-400' : 'text-slate-400 hover:bg-slate-100 hover:text-red-500'}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </Tip>
                    )}
                  </li>
                ))}
              </ul>
            )}
        </section>
      )}

      <p className={`text-xs ${muted}`}>{t('rigTrends.source')}</p>
    </div>
  );
}
