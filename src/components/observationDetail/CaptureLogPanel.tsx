/**
 * An ASIAIR night as its own logs tell it: what was shot, the autofocus runs with their focuser position and temperature,
 * meridian flips and the rotator, guiding as a curve with its RMS, and every problem. The whole night of that ASIAIR is
 * shown, this object's part in full strength and the other targets' faded.
 */
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { formatClock, formatNumber } from '../../lib/formatLocale';
import { formatDuration } from '../../lib/captureMetrics';
import { CAPTURE_PROBLEMS, type CaptureEvent, type CaptureEventType, type CaptureGuideRun, type CaptureNight } from '../../lib/api/captureLog';

/** The events worth a line on the timeline. Centering steps, guiding starts and stops and settling come by the dozen and
 *  say little on their own; the counts above and the guiding curve carry them. */
const TIMELINE: ReadonlySet<CaptureEventType> = new Set<CaptureEventType>([
  'target', 'shooting', 'center_failed', 'autofocus', 'autofocus_failed', 'autofocus_cancelled', 'flip', 'flip_failed',
  'rotate', 'rotate_failed', 'guide_lost', 'guide_no_star', 'guide_calibrated', 'filter', 'run_end', 'shutdown',
]);

const arcsec = (v: number | null) => (v === null ? '–' : `${formatNumber(v, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}″`);

export function CaptureLogPanel({ nights, objectId }: { nights: CaptureNight[]; objectId: string }) {
  return (
    <div className="space-y-4">
      {nights.map(n => <CaptureNightCard key={n.telescopeId} night={n} objectId={objectId} />)}
    </div>
  );
}

function CaptureNightCard({ night, objectId }: { night: CaptureNight; objectId: string }) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const c = (key: string, options?: Record<string, unknown>) => t(`observationDetail.captureLog.${key}`, options);
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const strong = isDark ? 'text-slate-100' : 'text-slate-900';
  const s = night.summary;
  const exposure = night.targets.reduce((sum, x) => sum + x.exposureSec, 0);
  const autofocus = night.events.filter(e => e.type === 'autofocus');
  const timeline = night.events.filter(e => TIMELINE.has(e.type));

  const facts: [string, string][] = [
    [c('lights'), s.lights ? `${formatNumber(s.lights)} · ${formatDuration(exposure)}` : '–'],
    [c('autofocus'), s.autofocusFailed ? c('autofocusFailed', { count: s.autofocus, failed: s.autofocusFailed }) : formatNumber(s.autofocus)],
    [c('flips'), formatNumber(s.flips)],
    [c('guiding'), s.rmsTotal === null ? '–' : `${arcsec(s.rmsTotal)} (${c('ra')} ${arcsec(s.rmsRa)} · ${c('dec')} ${arcsec(s.rmsDec)})`],
    [c('starLost'), s.guideFrames ? `${formatNumber(s.guideDropped)} / ${formatNumber(s.guideFrames)}` : '–'],
    [c('problems'), formatNumber(s.problems)],
  ];

  return (
    <section className={`space-y-4 rounded-xl border p-4 ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'}`}>
      <header>
        <h3 className={`flex flex-wrap items-baseline gap-x-3 text-sm font-semibold ${strong}`}>
          {night.telescopeName ?? 'ASIAIR'}
          <Link to={`/telescopes/${encodeURIComponent(night.telescopeId)}/trends`} className="text-xs font-medium text-accent-500 hover:underline">{c('trends')}</Link>
        </h3>
        <p className={`text-xs ${muted}`}>
          {night.targets.map((x, i) => (
            <span key={x.target}>
              {i > 0 && ' · '}
              <span className={x.objectId === objectId ? `font-semibold ${strong}` : ''}>{x.target}</span>
              {x.lights > 0 && ` (${formatNumber(x.lights)} × ${formatDuration(x.lights ? x.exposureSec / x.lights : 0)})`}
            </span>
          ))}
        </p>
      </header>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className={`text-xs ${muted}`}>{label}</dt>
            <dd className={`text-sm font-medium tabular-nums ${strong}`}>{value}</dd>
          </div>
        ))}
      </dl>

      {night.guideRuns.some(r => r.samples.length > 0) && <GuidingChart runs={night.guideRuns} isDark={isDark} />}

      {autofocus.length > 0 && (
        <div>
          <h4 className={`mb-1 text-xs font-semibold uppercase tracking-wide ${muted}`}>{c('autofocusRuns')}</h4>
          <ul className="space-y-0.5 text-sm">
            {autofocus.map(e => (
              <li key={e.at} className="flex flex-wrap gap-x-3 tabular-nums">
                <time dateTime={e.at} className={muted}>{formatClock(new Date(e.at))}</time>
                <span className={strong}>{c('focusPosition', { position: e.data.position })}</span>
                {typeof e.data.temperatureC === 'number' && <span>{formatNumber(e.data.temperatureC, { maximumFractionDigits: 1 })} °C</span>}
                {typeof e.data.reason === 'string' && <span className={`truncate ${muted}`} title={e.data.reason}>{e.data.reason}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {timeline.length > 0 && (
        <details open={timeline.length <= 30}>
          <summary className={`cursor-pointer text-xs font-semibold uppercase tracking-wide ${muted}`}>{c('timeline', { count: timeline.length })}</summary>
          <ol className="mt-2 space-y-0.5 text-sm">
            {timeline.map((e, i) => {
              const problem = CAPTURE_PROBLEMS.has(e.type);
              const other = e.objectId !== objectId && e.target !== null && !problem;
              return (
                <li key={`${e.at}-${i}`} className={`flex gap-3 ${other ? 'opacity-50' : ''}`} title={e.message}>
                  <time dateTime={e.at} className={`shrink-0 tabular-nums ${muted}`}>{formatClock(new Date(e.at))}</time>
                  <span className={problem ? 'flex items-center gap-1 text-red-500' : strong}>
                    {problem && <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                    {eventLabel(e, c)}
                  </span>
                </li>
              );
            })}
          </ol>
        </details>
      )}
      <p className={`text-xs ${muted}`}>{c('source')}</p>
    </section>
  );
}

function eventLabel(e: CaptureEvent, c: (key: string, options?: Record<string, unknown>) => string): string {
  const d = e.data;
  const deg = (v: unknown) => (typeof v === 'number' ? formatNumber(v, { maximumFractionDigits: 1 }) : '?');
  switch (e.type) {
    case 'target': return c('event.target', { name: e.target ?? '' });
    case 'shooting': return c(d.frameType === 'flat' ? 'event.shootingFlats' : 'event.shooting', {
      count: d.count, exposure: typeof d.exposureSec === 'number' ? formatDuration(d.exposureSec) : '',
    });
    case 'autofocus': return c('event.autofocus', { position: d.position });
    case 'rotate': return c('event.rotate', { from: deg(d.fromDeg), to: deg(d.toDeg) });
    case 'rotate_failed': return c('event.rotate_failed', { reason: d.reason ?? '' });
    case 'center_failed': return c('event.center_failed', { reason: d.reason ?? '' });
    case 'filter': return c('event.filter', { from: d.from, to: d.to });
    case 'run_end': return c(`event.run_end_${typeof d.how === 'string' ? d.how : 'stopped'}`);
    default: return c(`event.${e.type}`);
  }
}

const W = 800;
const H = 160;

/** RA and Dec error through the night, run after run, with a gap where guiding stopped and a red tick where the star was
 *  lost. Settling frames are left out: they are the guider finding its way back, not how well it tracked. */
function GuidingChart({ runs, isDark }: { runs: CaptureGuideRun[]; isDark: boolean }) {
  const { t } = useTranslation('observations');
  const c = (key: string, options?: Record<string, unknown>) => t(`observationDetail.captureLog.${key}`, options);
  const chart = useMemo(() => {
    const points = runs.flatMap(r => {
      const start = Date.parse(r.startAt);
      return r.samples.map(([s, ra, dec, dropped, settling], i) => ({ x: start + s * 1000, ra, dec, dropped: dropped === 1, settling: settling === 1, first: i === 0 }));
    });
    if (points.length === 0) return null;
    const x0 = points[0].x;
    const x1 = Math.max(points[points.length - 1].x, x0 + 60_000);
    // The scale fits the guided frames, capped so one wild frame does not flatten the rest.
    const values = points.filter(p => !p.settling && !p.dropped).flatMap(p => [Math.abs(p.ra ?? 0), Math.abs(p.dec ?? 0)]).sort((a, b) => a - b);
    const p98 = values.length ? values[Math.floor(values.length * 0.98)] : 2;
    const range = Math.min(Math.max(Math.ceil(p98), 1), 20);
    const sx = (x: number) => ((x - x0) / (x1 - x0)) * W;
    const sy = (v: number) => H / 2 - (Math.max(-range, Math.min(range, v)) / range) * (H / 2 - 4);
    const line = (pick: (p: (typeof points)[number]) => number | null) => {
      let d = '';
      let pen = false;
      let lastX = -Infinity;
      for (const p of points) {
        const v = pick(p);
        // A new run, a lost star or settling lifts the pen; so does a gap of more than ten minutes.
        if (p.first || v === null || p.settling || p.x - lastX > 10 * 60_000) pen = false;
        if (v === null || p.settling) continue;
        d += `${pen ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(v).toFixed(1)}`;
        pen = true;
        lastX = p.x;
      }
      return d;
    };
    return {
      ra: line(p => p.ra),
      dec: line(p => p.dec),
      drops: points.filter(p => p.dropped).map(p => sx(p.x)),
      range,
      from: new Date(x0),
      to: new Date(x1),
    };
  }, [runs]);
  if (!chart) return null;
  const grid = isDark ? 'stroke-slate-700' : 'stroke-slate-200';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  return (
    <figure>
      <div className={`mb-1 flex flex-wrap items-center justify-between gap-2 text-xs ${muted}`}>
        <span className="font-semibold uppercase tracking-wide">{c('guidingChart')}</span>
        <span className="flex items-center gap-3">
          <span className="flex items-center gap-1"><span className="inline-block h-0.5 w-4 bg-sky-500" aria-hidden="true" />{c('ra')}</span>
          <span className="flex items-center gap-1"><span className="inline-block h-0.5 w-4 bg-rose-500" aria-hidden="true" />{c('dec')}</span>
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-0.5 bg-red-600" aria-hidden="true" />{c('starLostShort')}</span>
          <span>±{c('arcsec', { value: chart.range })}</span>
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-40 w-full" role="img" aria-label={c('guidingChart')}>
        <line x1={0} x2={W} y1={H / 2} y2={H / 2} className={grid} strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <line x1={0} x2={W} y1={4} y2={4} className={grid} strokeDasharray="4 4" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <line x1={0} x2={W} y1={H - 4} y2={H - 4} className={grid} strokeDasharray="4 4" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        {chart.drops.map((x, i) => <line key={i} x1={x} x2={x} y1={H - 14} y2={H} className="stroke-red-600" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />)}
        <path d={chart.ra} fill="none" className="stroke-sky-500" strokeWidth={1.25} vectorEffect="non-scaling-stroke" />
        <path d={chart.dec} fill="none" className="stroke-rose-500" strokeWidth={1.25} vectorEffect="non-scaling-stroke" />
      </svg>
      <div className={`flex justify-between text-xs tabular-nums ${muted}`}>
        <span>{formatClock(chart.from)}</span>
        <span>{formatClock(chart.to)}</span>
      </div>
    </figure>
  );
}
