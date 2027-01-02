/**
 * The Control page for an ASIAIR: its night as it happens, read-only, laid out like a Seestar's (the same dark bar, gauges, sky
 * strip and cards). The ASIAIR app keeps the controls; Nebulis listens to the imager and guider events and reads the plan's
 * log (server/lib/asiair/live.ts). Asked every five seconds while open.
 */
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Camera, Compass, Cpu, Disc3, Eye, Focus, ListChecks, Locate, RotateCw, Snowflake, Thermometer, Wifi } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { getAsiairConditions, getAsiairLive, type AsiairLive } from '../../lib/api/asiairLive';
import { CAPTURE_PROBLEMS } from '../../lib/api/captureLog';
import { eventLabel } from '../../lib/captureEvents';
import { formatDuration } from '../../lib/captureMetrics';
import { formatNumber } from '../../lib/formatLocale';
import { formatDecDms, formatRaHms } from '../../lib/seestarCoords';
import { GuidingChart } from '../observationDetail/CaptureLogPanel';
import { ConditionsStrip } from './ConditionsStrip';
import { OfflineCard } from './OfflineCard';
import { VitalTile } from './VitalTile';
import { MICRO_LABEL, statusCardClasses } from './styles';
import { ControlZoneNote } from './ControlClock';
import { useControlClock } from '../../hooks/useControlClock';

const POLL_MS = 5_000;
const ICON = 'h-3.5 w-3.5';

type T = (key: string, options?: Record<string, unknown>) => string;

/** What the bar says the ASIAIR is doing, most telling first. */
type Activity = 'unreachable' | 'capturing' | 'running' | 'guiding' | 'idle';

function activityOf(live: AsiairLive | undefined, now: number): Activity | null {
  if (!live) return null;
  if (!live.imager.connected && !live.guider.connected) return 'unreachable';
  // What the imager said as it happened comes first: the log is read a minute later at best.
  const seq = live.rig.sequence;
  if (seq) {
    const quietMs = (live.rig.exposure?.seconds ?? 60) * 1000 + 5 * 60_000;
    if (seq.state === 'running' && live.now - seq.at < quietMs) return live.rig.goto?.state === 'running' || live.rig.autofocus?.state === 'running' ? 'running' : 'capturing';
    if (seq.state !== 'running') return live.guider.appState === 'Guiding' ? 'guiding' : 'idle';
  }
  const p = live.plan;
  const exposureMs = (p.batch?.exposureSec ?? 60) * 1000;
  if (p.running && p.lastFrameAt && now - Date.parse(p.lastFrameAt) < exposureMs + 5 * 60_000) return 'capturing';
  if (p.running) return 'running';
  if (live.guider.appState === 'Guiding') return 'guiding';
  return 'idle';
}

// The bar is dark in every theme, as on a Seestar's page (ControlBar.tsx).
const PILL_TONE: Record<Activity, string> = {
  unreachable: 'bg-red-500/15 text-red-200 ring-red-400/30',
  capturing: 'bg-emerald-500/15 text-emerald-200 ring-emerald-400/30',
  running: 'bg-sky-500/15 text-sky-200 ring-sky-400/30',
  guiding: 'bg-sky-500/15 text-sky-200 ring-sky-400/30',
  idle: 'bg-white/10 text-slate-400 ring-white/15',
};
const DOT_TONE: Record<Activity, string> = {
  unreachable: 'bg-red-400', capturing: 'bg-emerald-400 animate-pulse', running: 'bg-sky-400 animate-pulse', guiding: 'bg-sky-400', idle: 'bg-white/40',
};
const GROUP = 'inline-flex items-center gap-2 overflow-hidden rounded-xl border border-white/15 bg-black/30 px-3.5 py-2 text-sm font-medium text-white/75 backdrop-blur-sm';

export function AsiairControl({ id, name, leading }: { id: string; name: string; leading?: ReactNode }) {
  const { clock } = useControlClock();
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const a: T = (key, options) => t(`asiairControl.${key}`, options);
  const c: T = (key, options) => t(`observationDetail.captureLog.${key}`, options);
  const query = useQuery({ queryKey: ['asiair-live', id], queryFn: () => getAsiairLive(id), refetchInterval: POLL_MS, retry: false });
  const live = query.data;
  const now = query.dataUpdatedAt;
  const activity = activityOf(live, now);
  const reachable = activity !== null && activity !== 'unreachable';
  const waiting = query.isPending;
  const activityText = activity === null ? a('state.checking')
    : activity === 'capturing' ? a('state.capturing', { target: live?.rig.progress?.target ?? live?.plan.target ?? '' })
    : a(`state.${activity}`);

  return (
    <div className="-mt-3 space-y-3">
      <div className="relative z-30 lg:sticky lg:top-[calc(var(--control-nav-height)+0.25rem)]">
        <section aria-label={name} className="hero-soft hero-flat">
          <div className="relative flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
            <h1 className="sr-only">{name}</h1>
            {leading}
            <div className="relative ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-2">
              <ControlZoneNote className="text-slate-400" />
              <span role="status" className={`inline-flex min-w-0 max-w-full items-center gap-2 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset xl:px-3 ${PILL_TONE[activity ?? 'idle']}`}>
                <span className={`h-2 w-2 shrink-0 rounded-full ${DOT_TONE[activity ?? 'idle']}`} aria-hidden="true" />
                <span className="truncate">{activityText}</span>
              </span>
              <span className={GROUP} title={a('readOnlyHint')}>
                <Eye className="h-4 w-4" aria-hidden="true" />
                <span className="lg:max-xl:sr-only">{a('readOnly')}</span>
              </span>
            </div>
          </div>
        </section>
      </div>

      {query.isError && <p role="alert" className="text-sm text-red-500">{query.error.message}</p>}
      {live && !live.host && <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{a('noHost')}</p>}

      <div className={statusCardClasses(isDark)}>
        {live && <Gauges live={live} a={a} isDark={isDark} now={now} />}
        <ConditionsStrip isDark={isDark} id={id} load={getAsiairConditions} />
      </div>

      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(19rem,24rem)] xl:items-start">
        <div className="min-w-0 space-y-2">
          {live && (reachable || live.plan.night) ? (
            <>
              <PlanCard live={live} a={a} isDark={isDark} now={now} />
              <EquipmentCard live={live} a={a} isDark={isDark} now={now} />
              <GuidingCard live={live} a={a} isDark={isDark} now={now} />
            </>
          ) : (
            <>
              <OfflineCard isDark={isDark} waiting={waiting} icon={Camera} title={a('plan.title')} hint={a('offline', { name })} rows={2} />
              <OfflineCard isDark={isDark} waiting={waiting} icon={Focus} title={a('guiding.title')} hint={a('guiding.unknown')} rows={3} />
            </>
          )}
        </div>
        <div className="min-w-0 space-y-2">
          {live && live.plan.recent.length > 0 ? (
            <section aria-label={a('events')} className={card(isDark)}>
              <h2 className={`${MICRO_LABEL} mb-1.5 flex items-center gap-1.5 ${muted(isDark)}`}><ListChecks className={ICON} aria-hidden="true" />{a('events')}</h2>
              <ol className="space-y-0.5 text-sm">
                {live.plan.recent.map((e, i) => {
                  const problem = CAPTURE_PROBLEMS.has(e.type);
                  return (
                    <li key={`${e.at}-${i}`} className="flex gap-3" title={e.message}>
                      <time dateTime={e.at} className={`shrink-0 tabular-nums ${muted(isDark)}`}>{clock(new Date(e.at))}</time>
                      <span className={problem ? 'flex min-w-0 items-center gap-1 text-red-500' : 'min-w-0'}>
                        {problem && <AlertTriangle className={`${ICON} shrink-0`} aria-hidden="true" />}
                        <span className="truncate">{eventLabel({ ...e, objectId: null }, c)}</span>
                      </span>
                    </li>
                  );
                })}
              </ol>
            </section>
          ) : (
            <OfflineCard isDark={isDark} waiting={waiting} icon={ListChecks} title={a('events')} hint={a('plan.none')} rows={3} />
          )}
          {live && (
            <details className={`px-1 text-xs ${muted(isDark)}`}>
              <summary className="cursor-pointer">{a('diagnostics')}</summary>
              <p className="mt-1">
                {live.logReadAt ? a('logRead', { time: clock(new Date(live.logReadAt)) }) : a('logNotRead')}
                {live.plan.lastLineAt && ` · ${a('lastLine', { time: clock(new Date(live.plan.lastLineAt)) })}`}
                {live.guider.pixelScale !== null && ` · ${a('pixelScale', { value: live.guider.pixelScale })}`}
                {` · ${a('imager')} ${live.imager.connected ? '✓' : '✗'} · ${a('guider')} ${live.guider.connected ? '✓' : '✗'}`}
              </p>
              {Object.keys(live.heard).length > 0 && (
                <p className="mt-1 break-words font-mono">{Object.entries(live.heard).map(([k, n]) => `${k} ×${n}`).join(' · ')}</p>
              )}
            </details>
          )}
        </div>
      </div>
    </div>
  );
}

const card = (isDark: boolean) => `rounded-2xl border p-2.5 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`;
const muted = (isDark: boolean) => (isDark ? 'text-slate-400' : 'text-slate-500');

/** `now` is when the answer came: times are said against it, not against a clock read while drawing. */
interface CardProps { live: AsiairLive; a: T; isDark: boolean; now: number }

const ago = (iso: string | number | null, a: T, now: number) => {
  if (iso === null) return null;
  const min = Math.max(0, Math.round((now - (typeof iso === 'number' ? iso : Date.parse(iso))) / 60_000));
  return a('ago', { count: min });
};

const num = (v: number | null, digits = 1) => (v === null ? '-' : formatNumber(v, { maximumFractionDigits: digits }));

/** The camera angle the plan last sent the rotator to: live from the imager, else from the log. */
const rotatorOf = (live: AsiairLive) => live.rig.rotatorTargetDeg ?? live.plan.rotatorDeg;

/** What the rig is busy with right now, most telling first, and whether it is a problem. */
function liveStatus(live: AsiairLive, a: T): { text: string; tone: 'bad' | 'warn' | 'busy' } | null {
  const r = live.rig;
  if (r.sequence?.state === 'failed') return { text: a('plan.failed', { error: r.sequence.error ?? '' }), tone: 'bad' };
  if (r.goto?.state === 'running') return r.goto.kind === 'flip'
    ? { text: a('plan.flipping'), tone: 'busy' }
    : { text: a('plan.centering', { n: (r.goto.attempts ?? 0) + 1 }), tone: 'busy' };
  if (r.goto?.state === 'failed') return { text: a('plan.centerFailed', { error: r.goto.error ?? '' }), tone: 'bad' };
  if (r.autofocus?.state === 'running') return { text: a('plan.autofocusRunning'), tone: 'busy' };
  if (r.solve && !r.solve.ok && r.solve.failsInRow >= 2) return { text: a('plan.solvesFailed', { n: r.solve.failsInRow, stars: r.solve.stars ?? '-' }), tone: 'warn' };
  if (r.sequence?.state === 'ended') return { text: a('plan.ended'), tone: 'busy' };
  return null;
}

const STATUS_TONE = { bad: 'text-red-500', warn: 'text-amber-500', busy: 'text-sky-500' } as const;

/** The exposure purpose the ASIAIR tags each exposure with. */
const exposurePurpose = (tag: string | null) => tag === 'Exposure' ? 'light' : tag?.includes('AutoGoto') ? 'center' : tag?.includes('AutoFocus') ? 'focus' : tag?.includes('MeridianFlip') ? 'flip' : 'other';

/** The gauges row, as a Seestar's: one figure per tile, the detail in its tooltip. */
function Gauges({ live, a, isDark, now }: CardProps) {
  const im = live.imager;
  const g = live.guider;
  const unit = g.pixelScale !== null ? '″' : ' px';
  const rms = g.recent.rmsTotal === null ? '-' : `${formatNumber(g.recent.rmsTotal, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${unit}`;
  const rmsTone = g.recent.rmsTotal === null ? '' : g.pixelScale !== null && g.recent.rmsTotal > 2 ? 'text-amber-500' : '';
  const updated = im.updatedAt !== null ? a('camera.updated', { ago: ago(im.updatedAt, a, now) }) : null;
  return (
    <section aria-label={a('camera.title')} className="grid grid-cols-3 gap-x-1 sm:grid-cols-6">
      <VitalTile isDark={isDark} label={a('camera.sensor')} icon={<Thermometer className={ICON} aria-hidden="true" />} value={im.temperatureC === null ? '-' : `${num(im.temperatureC)} °C`} tip={updated} />
      <VitalTile isDark={isDark} label={a('camera.cooler')} icon={<Snowflake className={ICON} aria-hidden="true" />} value={im.coolerPowerPct === null ? '-' : `${num(im.coolerPowerPct, 0)} %`} tip={updated} />
      <VitalTile isDark={isDark} label={a('guiding.total')} icon={<Focus className={ICON} aria-hidden="true" />} value={rms} tone={rmsTone}
        tip={`${a('guiding.ra')} ${g.recent.rmsRa === null ? '-' : formatNumber(g.recent.rmsRa, { maximumFractionDigits: 2 })}${unit} · ${a('guiding.dec')} ${g.recent.rmsDec === null ? '-' : formatNumber(g.recent.rmsDec, { maximumFractionDigits: 2 })}${unit}. ${a('guiding.window', { steps: g.recent.steps, lost: g.recent.starLost })}`} />
      <VitalTile isDark={isDark} label={a('camera.rotator')} icon={<RotateCw className={ICON} aria-hidden="true" />} value={rotatorOf(live) === null ? '-' : `${num(rotatorOf(live))}°`} tip={im.rotatorDeg !== null ? a('equipment.caaLive', { angle: num(im.rotatorDeg) }) : null} />
      <VitalTile isDark={isDark} label={a('camera.wifi')} icon={<Wifi className={ICON} aria-hidden="true" />} value={im.signalDbm === null ? '-' : `${im.signalDbm} dBm`} />
      <VitalTile isDark={isDark} label={a('camera.asiair')} icon={<Cpu className={ICON} aria-hidden="true" />}
        value={im.piTempC === null ? '-' : `${num(im.piTempC)} °C`}
        tone={im.piWarning ? 'text-red-500' : ''}
        tip={im.piWarning ? a(`camera.warning.${im.piWarning}`) : null} />
    </section>
  );
}

/** What is being imaged, like a Seestar's Now imaging card: the target, a live pill, the batch and the night's figures. */
function PlanCard({ live, a, isDark, now }: CardProps) {
  const { clock } = useControlClock();
  const p = live.plan;
  const r = live.rig;
  // The imager's own counters when heard, else the batch the log describes.
  const b = r.progress && r.progress.total !== null && r.progress.done !== null
    ? { count: r.progress.total, done: r.progress.done, frameType: r.progress.frameType ?? 'light', exposureSec: r.exposure?.seconds ?? p.batch?.exposureSec ?? null }
    : p.batch;
  const pct = b && b.count > 0 ? Math.min(100, (b.done / b.count) * 100) : null;
  const target = r.progress?.target ?? p.target;
  const running = r.sequence ? r.sequence.state === 'running' : p.running;
  const status = liveStatus(live, a);
  // Running, and not long past its length: an exposure whose end was never heard is not shown forever.
  const open = r.exposure?.state === 'running' ? r.exposure : null;
  const elapsedOf = (e: NonNullable<typeof open>) => Math.max(0, (live.now - e.startedAt) / 1000);
  const exp = open && (open.seconds === null || elapsedOf(open) <= open.seconds + 120) ? open : null;
  const elapsed = exp ? elapsedOf(exp) : 0;
  const expPct = exp?.seconds ? Math.min(100, (elapsed / exp.seconds) * 100) : null;
  const alert = live.imager.lastAlert && live.now - live.imager.lastAlert.at < 30 * 60_000 ? live.imager.lastAlert : null;
  const facts: [string, string | null][] = [
    [a('plan.tonight'), p.lights ? `${formatNumber(p.lights)} · ${formatDuration(p.integrationSec)}` : null],
    [a('plan.lastFrame'), p.lastFrameAt ? `${clock(new Date(p.lastFrameAt))} (${ago(p.lastFrameAt, a, now)})` : null],
    [a('plan.autofocus'), r.autofocus?.state === 'complete' && (!p.lastAutofocus || r.autofocus.at > Date.parse(p.lastAutofocus.at))
      ? [r.autofocus.position, r.autofocus.hfd !== null ? a('plan.hfd', { hfd: num(r.autofocus.hfd, 2) }) : null, clock(new Date(r.autofocus.at))].filter(v => v !== null).join(' · ')
      : p.lastAutofocus ? [p.lastAutofocus.position, p.lastAutofocus.temperatureC !== null ? `${num(p.lastAutofocus.temperatureC)} °C` : null, clock(new Date(p.lastAutofocus.at))].filter(v => v !== null).join(' · ') : null],
    [a('plan.flips'), p.flips ? `${p.flips}${p.lastFlipAt ? ` · ${clock(new Date(p.lastFlipAt))}` : ''}` : '0'],
  ];
  return (
    <section aria-label={a('plan.title')} className={card(isDark)}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <h2 className="truncate font-display text-base font-semibold leading-tight">{target ?? a('plan.none')}</h2>
        {running ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wide text-emerald-500">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" aria-hidden="true" />
            {a('plan.running')}
          </span>
        ) : p.night && (
          <span className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wide ${isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-500'}`}>{a('plan.stopped')}</span>
        )}
        {p.problems > 0 && (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-500"><AlertTriangle className={ICON} aria-hidden="true" />{a('plan.problemsCount', { count: p.problems })}</span>
        )}
      </div>
      {status && <p className={`mt-0.5 text-sm font-semibold ${STATUS_TONE[status.tone]}`}>{status.text}</p>}
      {r.progress && r.progress.targets !== null && r.progress.targetIndex !== null && (
        <p className={`mt-0.5 text-xs tabular-nums ${muted(isDark)}`}>
          {a('plan.targetOf', { index: r.progress.targetIndex, total: r.progress.targets })}
          {r.progress.planDone !== null && r.progress.planTotal !== null && ` · ${a('plan.planFrames', { done: r.progress.planDone, total: r.progress.planTotal })}`}
        </p>
      )}
      {p.lastLineAt && <p className="mt-0.5 text-xs opacity-70">{a('lastLine', { time: `${clock(new Date(p.lastLineAt))} (${ago(p.lastLineAt, a, now)})` })}</p>}
      {exp && (
        <div className="mt-2">
          <div className="flex justify-between text-xs">
            <span className="font-medium">{a(`plan.exposure.${exposurePurpose(exp.tag)}`)}</span>
            <span className={`tabular-nums ${muted(isDark)}`}>{formatDuration(Math.round(elapsed))}{exp.seconds !== null && ` / ${formatDuration(exp.seconds)}`}</span>
          </div>
          {expPct !== null && (
            <div className={`mt-1 h-1 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}>
              <div className="h-full rounded-full bg-sky-500" style={{ width: `${expPct}%` }} />
            </div>
          )}
        </div>
      )}
      {b && (
        <div className="mt-2">
          <div className="flex justify-between text-sm">
            <span className="font-medium tabular-nums">{a(b.frameType === 'flat' ? 'plan.flats' : 'plan.frames', { done: b.done, count: b.count })}</span>
            {b.exposureSec !== null && <span className={`tabular-nums ${muted(isDark)}`}>{formatDuration(b.exposureSec)}</span>}
          </div>
          {pct !== null && (
            <div className={`mt-1 h-1.5 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}>
              <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
            </div>
          )}
        </div>
      )}
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-4">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className={`${MICRO_LABEL} truncate ${muted(isDark)}`}>{label}</dt>
            <dd className="truncate text-sm font-semibold tabular-nums">{value ?? '-'}</dd>
          </div>
        ))}
      </dl>
      {r.solve && (
        <p className={`mt-1.5 text-xs ${r.solve.ok ? muted(isDark) : 'text-amber-500'}`}>
          {a(r.solve.ok ? 'plan.solveOk' : 'plan.solveFailed', { time: clock(new Date(r.solve.at)), stars: r.solve.stars ?? '-' })}
        </p>
      )}
      {alert && (
        <p className="mt-1 flex items-center gap-1 text-xs text-amber-500">
          <AlertTriangle className={`${ICON} shrink-0`} aria-hidden="true" />{a('alert', { time: clock(new Date(alert.at)), message: alert.message })}
        </p>
      )}
    </section>
  );
}

function GuidingCard({ live, a, isDark, now }: CardProps) {
  const { clock } = useControlClock();
  const g = live.guider;
  const steps = g.steps;
  const run = steps.length > 0 ? [{
    startAt: new Date(steps[0][0]).toISOString(), endAt: null, pierSide: null, frames: steps.length, dropped: 0,
    rmsRa: null, rmsDec: null, rmsTotal: null, peakRa: null, peakDec: null,
    samples: steps.map(([at, ra, dec, lost]) => [(at - steps[0][0]) / 1000, ra, dec, lost, 0] as [number, number | null, number | null, number, number]),
  }] : [];
  const lostRecently = g.lastStarLostAt !== null && now - g.lastStarLostAt < 5 * 60_000;
  const tone = g.appState === 'Guiding' ? 'bg-emerald-500/15 text-emerald-500' : g.appState === 'LostLock' ? 'bg-red-500/15 text-red-500' : isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-500';
  return (
    <section aria-label={a('guiding.title')} className={card(isDark)}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <h2 className="font-display text-base font-semibold leading-tight">{a('guiding.title')}</h2>
        <span className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wide ${tone}`}>
          {g.appState ? a(`guiding.state.${g.appState}`, { defaultValue: g.appState }) : a('guiding.unknown')}
          {g.settling && ` · ${a('guiding.settling')}`}
        </span>
        {g.appState && g.appStateAt !== null && <span className={`text-xs ${muted(isDark)}`}>{a('guiding.since', { time: clock(new Date(g.appStateAt)) })}</span>}
        {lostRecently && (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-500">
            <AlertTriangle className={ICON} aria-hidden="true" />{a('guiding.starLost', { time: clock(new Date(g.lastStarLostAt as number)) })}
          </span>
        )}
      </div>
      <p className="mt-0.5 text-xs opacity-70">{a('guiding.window', { steps: g.recent.steps, lost: g.recent.starLost })}</p>
      {run.length > 0 && <div className="mt-2"><GuidingChart runs={run} isDark={isDark} /></div>}
      {g.lastSettle && (
        <p className={`mt-1 text-xs ${g.lastSettle.ok ? muted(isDark) : 'text-amber-500'}`}>
          {g.lastSettle.ok
            ? a('guiding.settleOk', { time: clock(new Date(g.lastSettle.at)) })
            : a('guiding.settleFailed', { time: clock(new Date(g.lastSettle.at)), error: g.lastSettle.error ?? '' })}
        </p>
      )}
      {g.lastAlert && <p className={`mt-1 text-xs ${muted(isDark)}`}>{clock(new Date(g.lastAlert.at))} · {g.lastAlert.message}</p>}
    </section>
  );
}

/** The rig, one row per device, like a Seestar's Mount card: what the night's log, the guide log and the imager's events say
 *  about each. Each figure is as of the line that said it, which the row's time gives. */
function EquipmentCard({ live, a, isDark, now }: CardProps) {
  const { clock } = useControlClock();
  const p = live.plan;
  const r = live.rig;
  // The mount as the ports said it, when that is newer than the log's last line about it.
  const liveMount = r.mount && (p.mount.at === null || r.mount.at > Date.parse(p.mount.at)) ? r.mount : null;
  const m = liveMount
    ? { raHours: liveMount.raHours, decDeg: liveMount.decDeg, solved: false, at: new Date(liveMount.at).toISOString(), tracking: liveMount.tracking, home: liveMount.home }
    : p.mount;
  const clockAgo = (iso: string | null) => (iso ? `${clock(new Date(iso))} (${ago(iso, a, now)})` : null);
  const rows: { icon: ReactNode; label: string; value: string; note: string | null }[] = [
    {
      icon: <Compass className={ICON} aria-hidden="true" />,
      label: a('equipment.mount'),
      value: m.home ? a('equipment.home') : m.raHours !== null && m.decDeg !== null ? `${formatRaHms(m.raHours)} · ${formatDecDms(m.decDeg)}` : '-',
      note: [
        liveMount?.slewing ? a('equipment.slewing') : m.tracking === null ? null : a(m.tracking ? 'equipment.tracking' : 'equipment.notTracking'),
        live.pierSide ? a('equipment.pierSide', { side: a(`equipment.side.${live.pierSide.side}`, { defaultValue: live.pierSide.side }) }) : null,
        liveMount ? a('equipment.liveAt', { time: clockAgo(m.at) }) : m.raHours !== null && !m.home ? a(m.solved ? 'equipment.solvedAt' : 'equipment.sentAt', { time: clockAgo(m.at) }) : null,
      ].filter(Boolean).join(' · ') || null,
    },
    {
      icon: <Locate className={ICON} aria-hidden="true" />,
      label: a('equipment.focuser'),
      value: r.focuserPosition !== null ? a('equipment.position', { position: r.focuserPosition })
        : p.lastAutofocus?.position != null ? a('equipment.position', { position: p.lastAutofocus.position }) : '-',
      note: r.focuserPosition !== null ? a('equipment.live')
        : p.lastAutofocus
        ? [p.lastAutofocus.temperatureC !== null ? `${num(p.lastAutofocus.temperatureC)} °C` : null, a('equipment.atAutofocus', { time: clockAgo(p.lastAutofocus.at) })].filter(Boolean).join(' · ')
        : null,
    },
    {
      icon: <Disc3 className={ICON} aria-hidden="true" />,
      label: a('equipment.wheel'),
      value: p.filter ?? (r.filterSlot !== null ? a('equipment.slot', { slot: r.filterSlot }) : '-'),
      note: p.filter || r.filterSlot !== null ? null : a('equipment.noFilterChange'),
    },
    {
      icon: <RotateCw className={ICON} aria-hidden="true" />,
      label: a('equipment.rotator'),
      value: rotatorOf(live) === null ? '-' : `${num(rotatorOf(live))}°`,
      note: live.imager.rotatorDeg !== null ? a('equipment.caaLive', { angle: num(live.imager.rotatorDeg) }) : null,
    },
  ];
  return (
    <section aria-label={a('equipment.title')} className={card(isDark)}>
      <h2 className="font-display text-base font-semibold leading-tight">{a('equipment.title')}</h2>
      <ul className={`mt-1.5 divide-y ${isDark ? 'divide-slate-800' : 'divide-slate-100'}`}>
        {rows.map(r => (
          <li key={r.label} className="flex items-baseline gap-2 py-1.5">
            <span className={`flex w-40 shrink-0 items-center gap-1.5 ${MICRO_LABEL} ${muted(isDark)}`}>{r.icon}<span className="truncate" title={r.label}>{r.label}</span></span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold tabular-nums">{r.value}</span>
              {r.note && <span className={`block truncate text-xs ${muted(isDark)}`}>{r.note}</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
