/**
 * The Control page for an ASIAIR: its night as it happens, read-only. The ASIAIR app keeps the controls; Nebulis listens to
 * the imager and guider events and reads the plan's log (server/lib/asiair/live.ts). Asked every five seconds while open.
 */
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Crosshair, Eye, Focus, ListChecks, Thermometer } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { getAsiairLive, type AsiairLive } from '../../lib/api/asiairLive';
import { CAPTURE_PROBLEMS } from '../../lib/api/captureLog';
import { eventLabel } from '../../lib/captureEvents';
import { formatDuration } from '../../lib/captureMetrics';
import { formatClock, formatNumber } from '../../lib/formatLocale';
import { GuidingChart } from '../observationDetail/CaptureLogPanel';
import { MICRO_LABEL, panelClasses } from './styles';

const POLL_MS = 5_000;

export function AsiairControl({ id, name, leading }: { id: string; name: string; leading?: ReactNode }) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const a = (key: string, options?: Record<string, unknown>) => t(`asiairControl.${key}`, options);
  const c = (key: string, options?: Record<string, unknown>) => t(`observationDetail.captureLog.${key}`, options);
  const query = useQuery({ queryKey: ['asiair-live', id], queryFn: () => getAsiairLive(id), refetchInterval: POLL_MS, retry: false });
  const live = query.data;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const strong = isDark ? 'text-slate-100' : 'text-slate-900';

  return (
    <div className="-mt-3 space-y-3">
      <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-slate-950 px-3 py-2 text-slate-100">
        {leading}
        <span className="ml-auto flex flex-wrap items-center gap-2 text-xs">
          <LinkPill label={a('imager')} on={live?.imager.connected ?? null} />
          <LinkPill label={a('guider')} on={live?.guider.connected ?? null} />
          <span className="flex items-center gap-1 text-slate-400"><Eye className="h-3.5 w-3.5" aria-hidden="true" />{a('readOnly')}</span>
        </span>
      </div>

      {query.isError && <p role="alert" className="text-sm text-red-500">{query.error.message}</p>}
      {live && !live.host && <p className={`text-sm ${muted}`}>{a('noHost')}</p>}
      {live && live.host && !live.imager.connected && !live.guider.connected && (
        <p className={`text-sm ${muted}`}>{a('offline', { name })}</p>
      )}

      {live && (
        <div className="grid gap-3 lg:grid-cols-3">
          <PlanCard live={live} a={a} muted={muted} strong={strong} isDark={isDark} now={query.dataUpdatedAt} />
          <GuidingCard live={live} a={a} muted={muted} strong={strong} isDark={isDark} now={query.dataUpdatedAt} />
          <CameraCard live={live} a={a} muted={muted} strong={strong} isDark={isDark} now={query.dataUpdatedAt} />
        </div>
      )}

      {live && live.plan.recent.length > 0 && (
        <section className={panelClasses(isDark)}>
          <h2 className={`${MICRO_LABEL} flex items-center gap-1.5 ${muted}`}><ListChecks className="h-3.5 w-3.5" aria-hidden="true" />{a('events')}</h2>
          <ol className="space-y-0.5 text-sm">
            {live.plan.recent.map((e, i) => {
              const problem = CAPTURE_PROBLEMS.has(e.type);
              return (
                <li key={`${e.at}-${i}`} className="flex gap-3" title={e.message}>
                  <time dateTime={e.at} className={`shrink-0 tabular-nums ${muted}`}>{formatClock(new Date(e.at))}</time>
                  <span className={problem ? 'flex items-center gap-1 text-red-500' : strong}>
                    {problem && <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                    {eventLabel({ ...e, objectId: null }, c)}
                  </span>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {live && (
        <details className={`text-xs ${muted}`}>
          <summary className="cursor-pointer">{a('diagnostics')}</summary>
          <p className="mt-1">
            {live.logReadAt ? a('logRead', { time: formatClock(new Date(live.logReadAt)) }) : a('logNotRead')}
            {live.plan.lastLineAt && ` · ${a('lastLine', { time: formatClock(new Date(live.plan.lastLineAt)) })}`}
            {live.guider.pixelScale !== null && ` · ${a('pixelScale', { value: live.guider.pixelScale })}`}
          </p>
          {Object.keys(live.heard).length > 0 && (
            <p className="mt-1 font-mono">{Object.entries(live.heard).map(([k, n]) => `${k} ×${n}`).join(' · ')}</p>
          )}
        </details>
      )}
    </div>
  );
}

function LinkPill({ label, on }: { label: string; on: boolean | null }) {
  const dot = on === null ? 'bg-slate-500' : on ? 'bg-emerald-400' : 'bg-red-500';
  return (
    <span className="flex items-center gap-1.5 rounded-full border border-slate-700 px-2 py-0.5">
      <span className={`inline-block h-2 w-2 rounded-full ${dot}`} aria-hidden="true" />
      {label}
    </span>
  );
}

type T = (key: string, options?: Record<string, unknown>) => string;
/** `now` is when the answer came: times are said against it, not against a clock read while drawing. */
interface CardProps { live: AsiairLive; a: T; muted: string; strong: string; isDark: boolean; now: number }

function Fact({ label, value, muted, strong }: { label: string; value: ReactNode; muted: string; strong: string }) {
  return (
    <div>
      <dt className={`text-xs ${muted}`}>{label}</dt>
      <dd className={`text-sm font-medium tabular-nums ${strong}`}>{value ?? '–'}</dd>
    </div>
  );
}

const ago = (iso: string | number | null, a: T, now: number) => {
  if (iso === null) return null;
  const min = Math.max(0, Math.round((now - (typeof iso === 'number' ? iso : Date.parse(iso))) / 60_000));
  return a('ago', { count: min });
};

function PlanCard({ live, a, muted, strong, isDark, now }: CardProps) {
  const p = live.plan;
  const b = p.batch;
  const pct = b && b.count > 0 ? Math.min(100, (b.done / b.count) * 100) : null;
  const state = !p.night ? a('plan.none') : p.running ? a('plan.running') : a('plan.stopped');
  return (
    <section className={panelClasses(isDark)}>
      <h2 className={`${MICRO_LABEL} flex items-center gap-1.5 ${muted}`}><Crosshair className="h-3.5 w-3.5" aria-hidden="true" />{a('plan.title')}</h2>
      <div>
        <p className={`text-lg font-semibold ${strong}`}>{p.target ?? '–'}</p>
        <p className={`text-xs ${p.running ? 'text-emerald-500' : muted}`}>{state}{p.lastLineAt && ` · ${ago(p.lastLineAt, a, now)}`}</p>
      </div>
      {b && (
        <div>
          <div className="flex justify-between text-sm">
            <span className={strong}>{a(b.frameType === 'flat' ? 'plan.flats' : 'plan.frames', { done: b.done, count: b.count })}</span>
            {b.exposureSec !== null && <span className={muted}>{formatDuration(b.exposureSec)}</span>}
          </div>
          {pct !== null && (
            <div className={`mt-1 h-1.5 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}>
              <div className="h-full rounded-full bg-accent-500" style={{ width: `${pct}%` }} />
            </div>
          )}
        </div>
      )}
      <dl className="grid grid-cols-2 gap-2">
        <Fact label={a('plan.tonight')} value={p.lights ? `${formatNumber(p.lights)} · ${formatDuration(p.integrationSec)}` : null} muted={muted} strong={strong} />
        <Fact label={a('plan.lastFrame')} value={p.lastFrameAt ? `${formatClock(new Date(p.lastFrameAt))} (${ago(p.lastFrameAt, a, now)})` : null} muted={muted} strong={strong} />
        <Fact label={a('plan.autofocus')} value={p.lastAutofocus ? `${p.lastAutofocus.position ?? '?'} · ${p.lastAutofocus.temperatureC !== null ? `${formatNumber(p.lastAutofocus.temperatureC, { maximumFractionDigits: 1 })} °C · ` : ''}${formatClock(new Date(p.lastAutofocus.at))}` : null} muted={muted} strong={strong} />
        <Fact label={a('plan.flips')} value={p.flips ? `${p.flips}${p.lastFlipAt ? ` · ${formatClock(new Date(p.lastFlipAt))}` : ''}` : '0'} muted={muted} strong={strong} />
        <Fact label={a('plan.problems')} value={<span className={p.problems ? 'text-red-500' : ''}>{p.problems}</span>} muted={muted} strong={strong} />
      </dl>
    </section>
  );
}

function GuidingCard({ live, a, muted, strong, isDark, now }: CardProps) {
  const g = live.guider;
  const unit = g.pixelScale !== null ? '″' : ' px';
  const fmt = (v: number | null) => (v === null ? '–' : `${formatNumber(v, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${unit}`);
  const steps = g.steps;
  const run = steps.length > 0 ? [{
    startAt: new Date(steps[0][0]).toISOString(), endAt: null, pierSide: null, frames: steps.length, dropped: 0,
    rmsRa: null, rmsDec: null, rmsTotal: null, peakRa: null, peakDec: null,
    samples: steps.map(([at, ra, dec, lost]) => [(at - steps[0][0]) / 1000, ra, dec, lost, 0] as [number, number | null, number | null, number, number]),
  }] : [];
  const lostRecently = g.lastStarLostAt !== null && now - g.lastStarLostAt < 5 * 60_000;
  return (
    <section className={panelClasses(isDark)}>
      <h2 className={`${MICRO_LABEL} flex items-center gap-1.5 ${muted}`}><Focus className="h-3.5 w-3.5" aria-hidden="true" />{a('guiding.title')}</h2>
      <p className={`text-sm font-semibold ${g.appState === 'Guiding' ? 'text-emerald-500' : g.appState === 'LostLock' ? 'text-red-500' : strong}`}>
        {g.appState ? a(`guiding.state.${g.appState}`, { defaultValue: g.appState }) : a('guiding.unknown')}
        {g.settling && ` · ${a('guiding.settling')}`}
      </p>
      {lostRecently && <p className="flex items-center gap-1 text-sm text-red-500"><AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />{a('guiding.starLost', { time: formatClock(new Date(g.lastStarLostAt as number)) })}</p>}
      <dl className="grid grid-cols-3 gap-2">
        <Fact label={a('guiding.total')} value={fmt(g.recent.rmsTotal)} muted={muted} strong={strong} />
        <Fact label={a('guiding.ra')} value={fmt(g.recent.rmsRa)} muted={muted} strong={strong} />
        <Fact label={a('guiding.dec')} value={fmt(g.recent.rmsDec)} muted={muted} strong={strong} />
      </dl>
      <p className={`text-xs ${muted}`}>{a('guiding.window', { steps: g.recent.steps, lost: g.recent.starLost })}</p>
      {run.length > 0 && <GuidingChart runs={run} isDark={isDark} />}
      {g.lastAlert && <p className={`text-xs ${muted}`}>{formatClock(new Date(g.lastAlert.at))} · {g.lastAlert.message}</p>}
    </section>
  );
}

function CameraCard({ live, a, muted, strong, isDark, now }: CardProps) {
  const im = live.imager;
  const n = (v: number | null, digits = 1) => (v === null ? null : formatNumber(v, { maximumFractionDigits: digits }));
  return (
    <section className={panelClasses(isDark)}>
      <h2 className={`${MICRO_LABEL} flex items-center gap-1.5 ${muted}`}><Thermometer className="h-3.5 w-3.5" aria-hidden="true" />{a('camera.title')}</h2>
      <dl className="grid grid-cols-2 gap-2">
        <Fact label={a('camera.sensor')} value={im.temperatureC !== null ? `${n(im.temperatureC)} °C` : null} muted={muted} strong={strong} />
        <Fact label={a('camera.cooler')} value={im.coolerPowerPct !== null ? `${n(im.coolerPowerPct, 0)} %` : null} muted={muted} strong={strong} />
        <Fact label={a('camera.rotator')} value={im.rotatorDeg !== null ? `${n(im.rotatorDeg)}°` : null} muted={muted} strong={strong} />
        <Fact label={a('camera.wifi')} value={im.signalDbm !== null ? `${im.signalDbm} dBm` : null} muted={muted} strong={strong} />
        <Fact label={a('camera.asiair')} value={im.piTempC !== null ? `${n(im.piTempC)} °C` : null} muted={muted} strong={strong} />
      </dl>
      {im.piWarning && <p className="flex items-center gap-1 text-sm text-red-500"><AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />{a(`camera.warning.${im.piWarning}`)}</p>}
      {im.updatedAt !== null && <p className={`text-xs ${muted}`}>{a('camera.updated', { ago: ago(im.updatedAt, a, now) })}</p>}
    </section>
  );
}
