 
/**
 * One wide chart for a logged session: battery, temperature, Wi-Fi, free space, frames stacked and altitude together, each scaled to its
 * own range so the shapes can be compared, with the real figures in a tooltip. A strip above the plot names what the telescope was doing
 * (and the session's object while it imaged). The legend underneath switches each line on and off.
 *
 * The readings come every fifteen seconds, so hovering snaps to the nearest reading in time rather than interpolating one that was
 * never taken.
 */
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toTempUnit, type TempUnit } from './helpers';
import { useWindUnit } from '../../../hooks/useWindUnit';
import { formatNumber } from '../../../lib/formatLocale';
import type { ScopeLogEvent, ScopeLogSample, ScopeLogSession, ScopeLogTarget } from '../../../lib/api/seestarScope';
import { useControlClock } from '../../../hooks/useControlClock';

interface Series {
  id: string;
  label: string;
  color: string;
  unit: string;
  digits: number;
  values: Array<number | null>;
}

interface Run { from: number; to: number; label: string; imaging: boolean }

const HEIGHT = 220;
const TICKS = 5;
/** Lines that start hidden: they are there to be switched on when something needs explaining, not to crowd the first look. */
const START_HIDDEN = ['focuser', 'tilt', 'cloud', 'dewpoint', 'wind'];
const FAILED_STATES = new Set(['fail', 'error']);
/** Readings drawn at most this many times across: a night is thousands of readings, and a line through all of them is a smear. */
const MAX_POINTS = 240;

/**
 * The blocks along the strip. Where the pointing says which object the mount was on, those are the blocks, named for the object. A
 * session with no pointing falls back to the jobs the scope reported, and to the session's own target name for its imaging.
 */
function activityRuns(samples: ScopeLogSample[], session: ScopeLogSession, targets: ScopeLogTarget[], times: number[]): Run[] {
  const named = targets.filter(t => t.label !== null);
  if (named.length > 0) {
    return named.map(t => ({ from: new Date(t.from).getTime(), to: new Date(t.to).getTime(), label: t.label as string, imaging: true }));
  }
  const runs: Run[] = [];
  samples.forEach((s, i) => {
    const working = s.working ?? '';
    if (!working) return;
    const last = runs[runs.length - 1];
    const imaging = /imaging/i.test(working);
    const label = imaging && session.target ? session.target : working.replace(/,/g, ' · ');
    if (last && last.label === label && i > 0 && samples[i - 1].working === s.working) last.to = times[i];
    else runs.push({ from: times[i], to: times[i], label, imaging });
  });
  return runs;
}

export function SessionChart({ isDark, session, samples, targets, events, tempUnit }: { isDark: boolean; session: ScopeLogSession; samples: ScopeLogSample[]; targets: ScopeLogTarget[]; events: ScopeLogEvent[]; tempUnit: TempUnit }) {
  const { clock } = useControlClock();
  const { t } = useTranslation('settings');
  const l = (key: string, options?: Record<string, unknown>) => t(`telescopeControl.ops.log.${key}`, options);
  const windUnit = useWindUnit();
  const [off, setOff] = useState<ReadonlySet<string>>(new Set(START_HIDDEN));
  const [hover, setHover] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement>(null);

  const times = useMemo(() => samples.map(s => new Date(s.at).getTime()), [samples]);
  const rawSeries: Series[] = useMemo(() => [
    { id: 'battery', label: l('trends.battery'), color: '#f59e0b', unit: '%', digits: 0, values: samples.map(s => s.batteryPercent) },
    { id: 'temperature', label: l('trends.temperature'), color: '#fb7185', unit: tempUnit === 'fahrenheit' ? '°F' : '°C', digits: 1, values: samples.map(s => (s.cpuTempC === null ? null : toTempUnit(s.cpuTempC, tempUnit))) },
    { id: 'signal', label: l('trends.signal'), color: '#38bdf8', unit: ' dBm', digits: 0, values: samples.map(s => s.signalDbm) },
    { id: 'free', label: l('trends.free'), color: '#34d399', unit: ' GB', digits: 1, values: samples.map(s => (s.freeMb === null ? null : s.freeMb / 1024)) },
    { id: 'stacked', label: l('trends.stacked'), color: '#a78bfa', unit: '', digits: 0, values: samples.map(s => s.framesStacked) },
    { id: 'altitude', label: l('trends.altitude'), color: '#94a3b8', unit: '°', digits: 1, values: samples.map(s => s.altDeg) },
    { id: 'focuser', label: l('trends.focuser'), color: '#e879f9', unit: '', digits: 0, values: samples.map(s => s.focuserPos) },
    { id: 'tilt', label: l('trends.tilt'), color: '#a3e635', unit: '°', digits: 1, values: samples.map(s => s.tiltDeg) },
    { id: 'cloud', label: l('trends.cloud'), color: '#f9a8d4', unit: '%', digits: 0, values: samples.map(s => s.cloudPercent) },
    { id: 'dewpoint', label: l('trends.dewpoint'), color: '#22d3ee', unit: tempUnit === 'fahrenheit' ? '°F' : '°C', digits: 1, values: samples.map(s => (s.dewPointC === null ? null : toTempUnit(s.dewPointC, tempUnit))) },
    { id: 'wind', label: l('trends.wind'), color: '#fde047', unit: windUnit === 'mph' ? ' mph' : ' km/h', digits: 0, values: samples.map(s => (s.windKmh === null ? null : windUnit === 'mph' ? s.windKmh * 0.621371 : s.windKmh)) },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ].filter(s => s.values.some(v => v !== null)), [samples, tempUnit, windUnit, t]);

  // Long sessions are averaged into buckets. Hover then snaps to a bucket, and its figures are the average over those readings.
  const { drawTimes, series } = useMemo(() => {
    const size = Math.max(1, Math.ceil(samples.length / MAX_POINTS));
    if (size === 1) return { drawTimes: times, series: rawSeries };
    const buckets: number[][] = [];
    for (let i = 0; i < samples.length; i += size) buckets.push(Array.from({ length: Math.min(size, samples.length - i) }, (_, k) => i + k));
    const mean = (xs: number[]) => (xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length);
    return {
      drawTimes: buckets.map(b => mean(b.map(i => times[i])) as number),
      series: rawSeries.map(s => ({ ...s, values: buckets.map(b => mean(b.map(i => s.values[i]).filter((v): v is number => v !== null))) })),
    };
  }, [samples, times, rawSeries]);

  if (samples.length < 2) return <p className="text-sm opacity-70">{l('chart.tooFew')}</p>;

  const start = times[0];
  const span = Math.max(1, times[times.length - 1] - start);
  const x = (time: number) => ((time - start) / span) * 100;
  const runs = activityRuns(samples, session, targets, times);
  const hasHeater = samples.some(s => s.heaterOn !== null);
  const heaterRuns: Array<{ from: number; to: number }> = [];
  samples.forEach((s, i) => {
    if (s.heaterOn !== true) return;
    const last = heaterRuns[heaterRuns.length - 1];
    if (last && samples[i - 1]?.heaterOn === true) last.to = times[i];
    else heaterRuns.push({ from: times[i], to: times[i] });
  });
  /** The heater switch at the reading nearest a moment, which is what the tooltip says. */
  const heaterAt = (at: number): boolean | null => {
    let best = 0;
    for (let i = 1; i < times.length; i++) if (Math.abs(times[i] - at) < Math.abs(times[best] - at)) best = i;
    return samples[best].heaterOn;
  };
  const visible = series.filter(s => !off.has(s.id));
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';

  const range = (s: Series) => {
    const known = s.values.filter((v): v is number => v !== null);
    const lo = Math.min(...known);
    const hi = Math.max(...known);
    return { lo, hi: hi === lo ? lo + 1 : hi };
  };
  /** Percent from the top of the plot: the highest reading sits near the top, the lowest near the bottom, with room at both ends. */
  const y = (s: Series, v: number) => {
    const { lo, hi } = range(s);
    return 8 + (1 - (v - lo) / (hi - lo)) * 84;
  };

  function move(event: React.PointerEvent) {
    const box = plot.current?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    const at = start + Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * span;
    let best = 0;
    for (let i = 1; i < drawTimes.length; i++) if (Math.abs(drawTimes[i] - at) < Math.abs(drawTimes[best] - at)) best = i;
    setHover(best);
  }

  const hoverAt = hover === null ? null : drawTimes[hover];
  const hoverX = hoverAt === null ? 0 : x(hoverAt);
  const tickTimes = Array.from({ length: TICKS }, (_, i) => start + (span * i) / (TICKS - 1));
  const fmt = (s: Series, v: number | null) => (v === null ? '-' : `${formatNumber(v, { minimumFractionDigits: s.digits, maximumFractionDigits: s.digits })}${s.unit}`);
  const hoverRun = hoverAt === null ? null : runs.find(r => hoverAt >= r.from && hoverAt <= r.to) ?? null;

  return (
    <div className="space-y-2">
      {/* What the telescope was doing, block by block. The imaging blocks carry the session's object. */}
      <div className={`relative h-6 overflow-hidden rounded-lg ${isDark ? 'bg-slate-950/60' : 'bg-slate-100'}`} aria-hidden="true">
        {runs.map(run => (
          <div
            key={`${run.from}-${run.label}`}
            title={run.label}
            className={`absolute inset-y-0 flex items-center overflow-hidden whitespace-nowrap rounded-lg px-1.5 text-[0.6875rem] ${run.imaging ? 'bg-accent-500/20 text-accent-500' : isDark ? 'bg-slate-700/40 text-slate-300' : 'bg-slate-300/50 text-slate-600'}`}
            style={{ left: `${x(run.from)}%`, width: `${Math.max(0.6, x(run.to) - x(run.from) + (15_000 / span) * 100)}%` }}
          >
            {run.label}
          </div>
        ))}
      </div>

      {hasHeater && (
        <div className={`relative h-4 overflow-hidden rounded-lg ${isDark ? 'bg-slate-950/60' : 'bg-slate-100'}`} aria-hidden="true">
          {heaterRuns.map(run => (
            <div
              key={run.from}
              className="absolute inset-y-0 flex items-center overflow-hidden whitespace-nowrap rounded-lg bg-orange-500/25 px-1.5 text-[0.625rem] text-orange-400"
              style={{ left: `${x(run.from)}%`, width: `${Math.max(0.6, x(run.to) - x(run.from) + (15_000 / span) * 100)}%` }}
            >
              {t('telescopeControl.scope.heater.label')}
            </div>
          ))}
        </div>
      )}

      {events.length > 0 && (
        <div className={`relative h-3 overflow-hidden rounded-lg ${isDark ? 'bg-slate-950/60' : 'bg-slate-100'}`} role="img" aria-label={l('events', { count: events.length })}>
          {events.map((e, i) => {
            const failed = e.state !== null && FAILED_STATES.has(e.state);
            const left = Math.min(99.6, Math.max(0, x(new Date(e.at).getTime())));
            return (
              <span
                key={`${e.at}-${e.event}-${i}`}
                title={`${clock(new Date(e.at))} ${[e.event, e.state, e.detail].filter(Boolean).join(' · ')}`}
                className={`absolute inset-y-0 w-0.5 ${failed ? 'bg-red-500' : isDark ? 'bg-slate-400' : 'bg-slate-500'}`}
                style={{ left: `${left}%` }}
              />
            );
          })}
        </div>
      )}

      <div
        ref={plot}
        role="img"
        aria-label={l('chart.label')}
        className={`relative touch-none overflow-hidden rounded-xl border ${isDark ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-50'}`}
        style={{ height: HEIGHT }}
        onPointerMove={move}
        onPointerLeave={() => setHover(null)}
      >
        {/* Faint bands behind the plot where the telescope was imaging. */}
        {runs.filter(r => r.imaging).map(run => (
          <div key={`band-${run.from}`} className="absolute inset-y-0 bg-accent-500/[0.06]" style={{ left: `${x(run.from)}%`, width: `${Math.max(0.6, x(run.to) - x(run.from))}%` }} aria-hidden="true" />
        ))}
        {[25, 50, 75].map(g => <div key={g} className={`absolute inset-x-0 border-t ${isDark ? 'border-slate-800' : 'border-slate-200'}`} style={{ top: `${g}%` }} aria-hidden="true" />)}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden="true">
          {visible.map(s => {
            // A gap in the readings breaks the line instead of drawing across it.
            const segments: string[][] = [[]];
            s.values.forEach((v, i) => {
              if (v === null) { if (segments[segments.length - 1].length) segments.push([]); return; }
              segments[segments.length - 1].push(`${x(drawTimes[i]).toFixed(2)},${y(s, v).toFixed(2)}`);
            });
            return segments.filter(seg => seg.length > 1).map((seg, i) => (
              <polyline key={`${s.id}-${i}`} points={seg.join(' ')} fill="none" stroke={s.color} strokeWidth="1.6" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            ));
          })}
        </svg>
        {hoverAt !== null && (
          <>
            <div className={`pointer-events-none absolute inset-y-0 w-px ${isDark ? 'bg-slate-500' : 'bg-slate-400'}`} style={{ left: `${hoverX}%` }} aria-hidden="true" />
            {visible.map(s => {
              const v = s.values[hover as number];
              return v === null ? null : (
                <span key={s.id} className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-slate-900" style={{ left: `${hoverX}%`, top: `${y(s, v)}%`, background: s.color }} aria-hidden="true" />
              );
            })}
            <div
              className={`pointer-events-none absolute top-2 z-10 min-w-[11rem] rounded-lg border px-3 py-2 text-xs shadow-lg ${isDark ? 'border-slate-700 bg-slate-900/95 text-slate-100' : 'border-slate-200 bg-white/95 text-slate-800'}`}
              style={hoverX > 60 ? { right: `${100 - hoverX + 1.5}%` } : { left: `${hoverX + 1.5}%` }}
              aria-hidden="true"
            >
              <p className="font-display tabular-nums font-semibold">{clock(new Date(hoverAt as number))}</p>
              {hoverRun && <p className={muted}>{hoverRun.label}</p>}
              {hasHeater && hoverAt !== null && (
                <p className={muted}>{`${t('telescopeControl.scope.heater.label')}: ${heaterAt(hoverAt) === null ? '-' : t(`telescopeControl.ops.${heaterAt(hoverAt) ? 'on' : 'off'}`)}`}</p>
              )}
              <dl className="mt-1 space-y-0.5">
                {visible.map(s => (
                  <div key={s.id} className="flex items-center justify-between gap-4">
                    <dt className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: s.color }} />{s.label}</dt>
                    <dd className="font-display tabular-nums">{fmt(s, s.values[hover as number])}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </>
        )}
      </div>

      <div className={`relative h-4 text-[0.6875rem] ${muted}`} aria-hidden="true">
        {tickTimes.map((time, i) => (
          <span key={time} className="absolute font-display tabular-nums" style={i === 0 ? { left: 0 } : i === TICKS - 1 ? { right: 0 } : { left: `${(i / (TICKS - 1)) * 100}%`, transform: 'translateX(-50%)' }}>
            {clock(new Date(time))}
          </span>
        ))}
      </div>

      <div role="group" aria-label={l('chart.legend')} className="flex flex-wrap items-center gap-2">
        {series.map(s => {
          const on = !off.has(s.id);
          return (
            <button
              key={s.id}
              type="button"
              aria-pressed={on}
              onClick={() => setOff(prev => { const next = new Set(prev); if (on) next.add(s.id); else next.delete(s.id); return next; })}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition ${on ? (isDark ? 'border-slate-600 text-slate-100' : 'border-slate-300 text-slate-800') : `border-transparent opacity-50 line-through ${muted}`}`}
            >
              <span className="h-2 w-2 rounded-full" style={{ background: on ? s.color : 'transparent', boxShadow: `inset 0 0 0 1.5px ${s.color}` }} aria-hidden="true" />
              {s.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
