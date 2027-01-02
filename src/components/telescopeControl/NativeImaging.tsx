import { useEffect, useId, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowLeft, Camera, Info, Loader2 } from 'lucide-react';
import {
  getNativeImaging, getSeestarTarget, startNativeImaging, stopNativeImaging,
  type NativeImagingState, type NativeRunWatch, type SolarBodyId,
} from '../../lib/api/seestarControl';
import type { GoToTarget } from './MountPanel';
import { ChoiceRow, OptionCheck } from './missionParts';
import { Tip } from '../ui/Tip';
import { Checkbox } from '../ui/Checkbox';
import { PlanetaryControls } from './PlanetaryControls';
import { FOCUS_GUARD_KEY, FocusGuardStatus } from './FocusGuardStatus';
import { DEW_HEATER_KEY, DewHeaterStatus } from './DewHeaterStatus';
import { buttonClasses } from './styles';
import { NATIVE_IMAGING_KEY } from './ops/helpers';
import { formatDuration } from '../../lib/captureMetrics';
import { useAutofocusAlways } from '../../hooks/useAutofocusAlways';
import { MOSAIC_SCALE_MAX, MOSAIC_SCALE_MIN, MOSAIC_SCALE_STEP, formatMosaicScale, snapMosaicScale } from '../../lib/seestarMosaic';
import { NATIVE_EXPOSURES as EXPOSURES, NATIVE_KEYS as KEYS, storedNativeSettings, type NativeOptions as Options } from './nativeImagingOptions';
import { stackFigures } from '../../lib/stackFigures';
import { STREAM_SAFETY_POLL_MS, useStreamLive } from '../../hooks/useControlStream';
import { setUiSetting, type UiSettingKey } from '../../lib/uiSettings';
import { useControlClock } from '../../hooks/useControlClock';

interface Props {
  isDark: boolean;
  id: string;
  /** The position in the Go to boxes, if valid. The telescope aims at it. */
  goTo: GoToTarget | null;
  /** Names the folder on the telescope when the position was typed in. */
  targetName: string | null;
  isAdmin: boolean;
  /** Another job is using the camera. */
  otherBusy: boolean;
  /** The telescope is connected and can be commanded. */
  usable: boolean;
  /** The target form, which stays mounted while a run hides it, so the chosen position is still there afterward. */
  aim?: ReactNode;
  /** Whether this object is a narrowband target, where the Seestar's LP filter helps; null when the object is unknown. */
  recommendedLp: boolean | null;
  /** Asked before a run starts; false when the owner keeps the current run instead. */
  onBeforeStart?: () => Promise<boolean>;
  /** The telescope has stopped answering, so a run's last known step is not claimed as happening. */
  unreachable?: boolean;
}

/** An offset as the page says it: under an arcminute, or in arcminutes. */
const RECENT_RUN_MS = 30 * 60_000;
const offsetText = (arcmin: number): string => (arcmin < 1 ? '<1\u2032' : `${arcmin.toFixed(1)}\u2032`);

/** What the run watch found: warnings first, and otherwise the time of the last check. */
function RunWatch({ isDark, watch }: { isDark: boolean; watch: NativeRunWatch }) {
  const { t } = useTranslation('settings');
  const m = (key: string, values?: Record<string, unknown>) => t(`telescopeControl.mission.native.watch.${key}`, values);
  const warnings = [
    watch.moved && watch.offsetArcmin !== null ? m('moved', { offset: offsetText(watch.offsetArcmin) }) : null,
    watch.dropping ? m(watch.dawn ? 'droppingDawn' : 'dropping') : null,
    watch.stackEnded ? m('stackEnded') : null,
  ].filter((w): w is string => w !== null);
  // The checks run all the time; the card says something only when one finds a problem. "Nothing wrong so far" on every run was filler.
  if (warnings.length === 0 && !watch.trackingRestored) return null;
  return (
    <div className="space-y-1.5 text-sm">
      {warnings.map(w => (
        <p key={w} role="alert" className={`rounded-lg bg-amber-500/15 px-2.5 py-1.5 ${isDark ? 'text-amber-400' : 'text-amber-600'}`}>{w}</p>
      ))}
      {watch.trackingRestored && <p className={`text-xs ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{m('trackingRestored')}</p>}
    </div>
  );
}

/**
 * The form for "Telescope imaging": the telescope goes to the target, focuses if asked, stacks and saves its own files. Only what the
 * telescope lets you choose is offered: the exposure, focusing after the go to, and the light pollution filter. The exposure is locked
 * once a run starts, because the telescope refuses that setting while it stacks, so the running view shows it without a way to change it.
 */
export function NativeImaging({ isDark, id, goTo, targetName, isAdmin, otherBusy, usable, aim, recommendedLp, onBeforeStart, unreachable = false }: Props) {
  const { clock } = useControlClock();
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const initial = storedNativeSettings();
  const [exposureS, setExposureS] = useState(initial.exposure);
  // React's own id, so two Control panes side by side never share the label's `for`.
  const mosaicId = useId();
  // The Seestar stacks 10, 20, 30 and 60 s frames. A shorter one stored from an older version falls back to 10 s.
  const exposures: number[] = [...EXPOSURES];
  const shownExposure = exposures.includes(exposureS) ? exposureS : 10;
  const [options, setOptions] = useState<Options>(initial.options);
  // 1.0 is an ordinary single frame; 1.1 to 2.0 lets the telescope lay out and overlap a native mosaic, as the Seestar app's slider does.
  const [mosaicScale, setMosaicScale] = useState(1);
  const [mosaicAngle, setMosaicAngle] = useState(0);
  const [startError, setStartError] = useState<string | null>(null);
  // A stop that did not go through, with the run it was for: a later run must not show it.
  const [stopError, setStopError] = useState<{ run: string | null; message: string } | null>(null);
  // The target the solar filter was confirmed for. A Sun run is refused until it is confirmed, here and on the server, and a new pick asks again.
  const [filterConfirmedFor, setFilterConfirmedFor] = useState('');
  const m = (key: string, values?: Record<string, unknown>) => t(`telescopeControl.mission.native.${key}`, values);

  const streaming = useStreamLive(id);
  const state = useQuery({
    queryKey: NATIVE_IMAGING_KEY(id),
    queryFn: () => getNativeImaging(id),
    refetchInterval: query => (streaming ? STREAM_SAFETY_POLL_MS : query.state.data?.running ? 2000 : 5000),
    retry: false,
  });
  const current: NativeImagingState | undefined = state.data;
  const running = current?.running ?? false;
  // The frames the telescope has written to its share for this run, the same query as the session card's. While a run started here
  // goes, this card holds the run's figures and the session card shows only the target, so nothing is on the page twice.
  const share = useQuery({ queryKey: ['seestar-target', id], queryFn: () => getSeestarTarget(id), refetchInterval: 15_000, retry: false, enabled: running });
  const shareSession = running && share.data?.imaging ? share.data.session : null;
  // The run's figures come from the telescope's stack count, which needs nothing saved. A run just over keeps its last count.
  const { integrationS } = stackFigures({ running: running || current?.stack != null, stacked: current?.stack?.stacked ?? null, exposureS: current?.exposureS ?? null, session: null });
  // A finished run's summary stands in for the target form until it is dismissed. The key tells one run from the next, so dismissing a
  // run cannot hide the one after it.
  const runKey = current ? `${current.startedAt ?? ''}|${current.endedAt ?? ''}` : null;
  const [dismissedRun, setDismissedRun] = useState<string | null>(null);
  // Only a recent run is worth a summary. One that finished hours ago (the telescope since parked) would otherwise greet every visit.
  const [visitedAt] = useState(() => Date.now());

  const name = goTo?.name ?? targetName;
  const alwaysFocus = useAutofocusAlways();
  const start = useMutation({
    mutationFn: () => startNativeImaging(id, {
      target: effectiveSolar ? null : goTo ? { name: goTo.name ?? name ?? 'Target', ra: goTo.ra, dec: goTo.dec } : null,
      solarSystem: effectiveSolar ?? undefined,
      solarFilterConfirmed: effectiveSolar === 'sun' ? true : undefined,
      exposureS: shownExposure,
      mosaic: !effectiveSolar && mosaicScale > MOSAIC_SCALE_MIN ? { scale: mosaicScale, angle: mosaicAngle, starMapAngle: 0 } : undefined,
      autofocus: options.autofocus || alwaysFocus,
      lightPollutionFilter: options.lightPollution,
      focusGuard: effectiveSolar ? undefined : options.focusGuard,
      dewHeater: options.dewHeater,
      centerOnTarget: isPlanet ? options.centerPlanet : undefined,
    }),
    onMutate: () => setStartError(null),
    onSuccess: next => {
      queryClient.setQueryData(NATIVE_IMAGING_KEY(id), next);
      void queryClient.invalidateQueries({ queryKey: FOCUS_GUARD_KEY(id) });
      void queryClient.invalidateQueries({ queryKey: DEW_HEATER_KEY(id) });
    },
    onError: err => setStartError(err instanceof Error ? err.message : String(err)),
  });
  // Without a word the button only comes back, and the person walks away from a telescope that is still imaging.
  const stopFailed = (err: Error) => setStopError({ run: current?.startedAt ?? null, message: err.message });
  const stop = useMutation({
    mutationFn: () => stopNativeImaging(id),
    onMutate: () => setStopError(null),
    onSuccess: next => queryClient.setQueryData(NATIVE_IMAGING_KEY(id), next),
    onError: stopFailed,
  });
  // A Moon, Sun or planet view has no stack to stop. Leaving it ends the view and goes straight back to choosing a target, with no
  // "Stopped" screen to click through.
  const leave = useMutation({
    mutationFn: () => stopNativeImaging(id),
    onSuccess: next => {
      queryClient.setQueryData(NATIVE_IMAGING_KEY(id), next);
      setDismissedRun(`${next.startedAt ?? ''}|${next.endedAt ?? ''}`);
    },
    onMutate: () => setStopError(null),
    onError: stopFailed,
  });
  const solarRunning = running && current?.phase === 'live' && !current.stack;

  const remember = (key: UiSettingKey, value: string) => { try { setUiSetting(key, value); } catch { /* the choice still applies this visit */ } };
  const pickExposure = (value: number) => { setExposureS(value); remember(KEYS.exposure, String(value)); };
  const toggle = (key: keyof Options) => {
    const next = { ...options, [key]: !options[key] };
    setOptions(next);
    remember(KEYS.options, JSON.stringify(next));
  };

  // The telescope's dual-band LP filter is for narrowband objects; set it with the target so a nebula is not forgotten,
  // and clear it for a galaxy or cluster. The owner can still override it before starting.
  const targetKey = goTo ? `${goTo.ra}:${goTo.dec}:${goTo.name ?? ''}` : '';
  useEffect(() => {
    if (recommendedLp === null) return;
    // The recommendation follows the target; the owner can still override it before starting, so it is synchronized once per pick.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOptions(previous => {
      if (previous.lightPollution === recommendedLp) return previous;
      const next = { ...previous, lightPollution: recommendedLp };
      try { setUiSetting(KEYS.options, JSON.stringify(next)); } catch { /* the choice still applies this visit */ }
      return next;
    });
  }, [recommendedLp, targetKey]);

  // A target picked while the run goes is staged for the next run. Without a line for it the card looks as if the pick was ignored,
  // and the aim pane that would hold it is hidden behind the running view.
  const nextName = goTo?.name ?? null;
  // The Moon, Sun and planets are found by searching for them ("Uranus"); the pick carries the body. Picking anything else takes over from it.
  const effectiveSolar: SolarBodyId | null = goTo?.solarBody ?? null;
  const isPlanet = effectiveSolar !== null && effectiveSolar !== 'sun' && effectiveSolar !== 'moon';
  const solarFilterConfirmed = filterConfirmedFor === targetKey;
  // A pick made while a solar-system view runs can take its place directly; a stack has to be stopped first.
  const showsNext = running && (effectiveSolar === null || solarRunning) && nextName !== null && nextName !== current?.target;
  const solarName = effectiveSolar ? m(`solar.${effectiveSolar}`) : null;

  const canStart = isAdmin && usable && !running && !otherBusy && !start.isPending && (effectiveSolar !== 'sun' || solarFilterConfirmed);
  const beginStart = async () => {
    if (onBeforeStart && !(await onBeforeStart())) return;
    start.mutate();
  };
  const line = isDark ? 'border-slate-800' : 'border-slate-200';
  const ended = current?.phase === 'ended';
  const dismissed = runKey !== null && dismissedRun === runKey;
  const endedMs = current?.endedAt ? Date.parse(current.endedAt) : Number.NaN;
  const recent = Number.isFinite(endedMs) && visitedAt - endedMs < RECENT_RUN_MS;
  const showingRun = running || (!dismissed && recent && (ended || current?.phase === 'failed' || current?.phase === 'stopped'));

  return (
    <>
      <div hidden={showingRun} className={`border-b p-3 ${line}`}>{aim}</div>
      {showingRun ? (
        <div className="space-y-2.5 p-3" aria-live="polite">
          <Tip text={running ? m('running') : null} className="block">
            <span className="flex items-center gap-2 text-sm font-semibold">
              {running && !unreachable && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent-500" aria-hidden="true" />}
              {running && unreachable && <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />}
              {ended && <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />}
              {/* The session card and the bar already name the target, so a stacking run just says it is stacking. */}
              {running && unreachable ? t('telescopeControl.status.unreachable') : current?.phase === 'stacking' ? m('phase.stackingPlain') : m(`phase.${current?.phase ?? 'idle'}`, { target: current?.target ?? '', time: current?.endedAt ? clock(new Date(current.endedAt)) : '' })}
            </span>
          </Tip>
          {current?.takenOver && <p role="status" className="text-sm text-amber-500">{m('takenOver')}</p>}
          {current?.phase === 'failed' && current.message && <p role="alert" className="text-sm text-red-500">{current.message}</p>}
          {running && current?.exposureS != null && (
            <p className="flex items-baseline justify-between gap-2 text-xs">
              <Tip text={m('exposureLocked')} focusable className="inline-flex cursor-help items-center gap-1 opacity-80">{t('telescopeControl.capture.exposure')}<Info className="h-3 w-3 opacity-60" aria-hidden="true" /></Tip>
              <b className="font-display tabular-nums text-sm">{t('telescopeControl.capture.seconds', { count: current.exposureS })}</b>
            </p>
          )}
          {/* Kept once the run is over: together with the integration below, it is what the run made. */}
          {current?.stack && (current.stack.stacked !== null || current.stack.dropped !== null) && (
            <p className="flex items-baseline justify-between gap-2 text-xs">
              <span className="opacity-70">{m('stack.label')}</span>
              <b className="font-display tabular-nums text-sm">{m('stack.value', { stacked: current.stack.stacked ?? '-', dropped: current.stack.dropped ?? '-' })}</b>
            </p>
          )}
          {integrationS !== null && integrationS > 0 && (
            <p className="flex items-baseline justify-between gap-2 text-xs">
              <span className="opacity-70">{t('telescopeControl.target.integration')}</span>
              <b className="font-display tabular-nums text-sm">{formatDuration(integrationS)}</b>
            </p>
          )}
          {shareSession && (
            <p className="flex items-baseline justify-between gap-2 text-xs">
              <span className="opacity-70">{t('telescopeControl.target.lastFrame')}</span>
              <b className="font-display tabular-nums text-sm">{clock(new Date(shareSession.lastFrameAt))}</b>
            </p>
          )}
          {/* The last check outlives the run. After a stop by hand there is nothing left to act on; when the telescope ended the run itself, it helps say why. */}
          {current?.watch && current.phase !== 'stopped' && <RunWatch isDark={isDark} watch={current.watch} />}
          {!current?.planet && <FocusGuardStatus isDark={isDark} id={id} isAdmin={isAdmin} stacking={running && current?.phase === 'stacking'} />}
          <DewHeaterStatus isDark={isDark} id={id} isAdmin={isAdmin} running={running} />
          {running && current?.planet && (
            <PlanetaryControls isDark={isDark} id={id} planet={current.planet} targetName={current.target} isAdmin={isAdmin} onState={next => queryClient.setQueryData(NATIVE_IMAGING_KEY(id), next)} />
          )}
          {running && stopError && stopError.run === (current?.startedAt ?? null) && (
            <p role="alert" className={`rounded-lg bg-red-500/10 px-2.5 py-1.5 text-sm ${isDark ? 'text-red-400' : 'text-red-600'}`}>{m('stopFailed', { message: stopError.message })}</p>
          )}
          {solarRunning && (
            <button type="button" disabled={!isAdmin || leave.isPending} className={`inline-flex items-center gap-1.5 rounded-xl px-1 py-1 text-sm font-medium opacity-70 transition hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-40`} onClick={() => leave.mutate()}>
              {leave.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ArrowLeft className="h-4 w-4" aria-hidden="true" />}
              {m('solar.leave')}
            </button>
          )}
          {running && !solarRunning && (
            <button type="button" disabled={!isAdmin || stop.isPending} className={`${buttonClasses(isDark, 'danger')} w-full`} onClick={() => stop.mutate()}>
              {stop.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {m('stopImaging')}
            </button>
          )}
          {showsNext && (
            <div className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${isDark ? 'border-slate-700 bg-slate-800/60' : 'border-slate-200 bg-slate-50'}`}>
              <span className="min-w-0 flex-1 truncate">
                <span className="opacity-70">{m('next')}:</span> <b className="font-semibold">{nextName}</b>
              </span>
              <button
                type="button"
                disabled={!isAdmin || start.isPending}
                onClick={() => void beginStart()}
                className="shrink-0 font-semibold text-accent-500 transition hover:text-accent-400 disabled:opacity-50"
              >
                {t('telescopeControl.best.image')}
              </button>
            </div>
          )}
          {ended && (
            <button type="button" disabled={!isAdmin || start.isPending} className={`${buttonClasses(isDark, 'accent')} w-full`} onClick={() => void beginStart()}>
              {start.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Camera className="h-4 w-4" aria-hidden="true" />}
              {name ? m('image', { name }) : t('telescopeControl.capture.start')}
            </button>
          )}
          {ended && startError && <p role="alert" className="text-center text-sm text-red-500">{startError}</p>}
          {!running && (
            <button type="button" className={`${buttonClasses(isDark)} w-full`} onClick={() => setDismissedRun(runKey)}>{m('again')}</button>
          )}
        </div>
      ) : (
        <div className="space-y-2.5 p-3">
          {effectiveSolar === 'sun' && <p className="text-xs text-amber-500">{m('solar.sunHint')}</p>}
          {isPlanet && <p className="text-xs opacity-70">{m('solar.planetHint')}</p>}
          {isPlanet && (
            <OptionCheck isDark={isDark} label={m('planet.center')} hint={m('planet.centerHint')} checked={options.centerPlanet} disabled={!canStart} onChange={() => toggle('centerPlanet')} />
          )}
          {effectiveSolar === 'sun' && (
            <Checkbox
              checked={solarFilterConfirmed}
              onChange={on => setFilterConfirmedFor(on ? targetKey : '')}
              className="!min-h-0 !items-start !gap-2 !text-xs"
            >
              <span className={isDark ? 'text-amber-400' : 'text-amber-600'}>{m('solar.confirm')}</span>
            </Checkbox>
          )}
          {!effectiveSolar && <ChoiceRow
            isDark={isDark}
            label={t('telescopeControl.capture.exposure')}
            hint={m('shoot.note')}
            disabled={!canStart}
            options={exposures.map(value => ({ value: value as number, label: t('telescopeControl.capture.seconds', { count: value }) }))}
            selected={shownExposure}
            onSelect={pickExposure}
          />}
          {!effectiveSolar && (
            <div className="space-y-1">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <label htmlFor={mosaicId} className="opacity-70">{m('mosaic.label')}</label>
                <b className="font-display tabular-nums text-sm">{mosaicScale > MOSAIC_SCALE_MIN ? formatMosaicScale(mosaicScale) : m('mosaic.off')}</b>
              </div>
              <input
                id={mosaicId}
                type="range"
                min={MOSAIC_SCALE_MIN}
                max={MOSAIC_SCALE_MAX}
                step={MOSAIC_SCALE_STEP}
                value={mosaicScale}
                disabled={!canStart}
                onChange={e => setMosaicScale(snapMosaicScale(Number(e.target.value)))}
                className="w-full accent-accent-500 disabled:opacity-40"
                aria-valuetext={mosaicScale > MOSAIC_SCALE_MIN ? formatMosaicScale(mosaicScale) : m('mosaic.off')}
              />
              {/* Only once a mosaic is chosen; at a single frame the sentence explained something not in use. */}
              {mosaicScale > MOSAIC_SCALE_MIN && <p className="text-[0.6875rem] opacity-60">{m('mosaic.hint')}</p>}
            </div>
          )}
          {!effectiveSolar && mosaicScale > MOSAIC_SCALE_MIN && (
            <label className="flex items-center gap-2 text-xs">
              <span className="opacity-70">{m('mosaic.rotation')}</span>
              <input
                type="number"
                min={-180}
                max={180}
                step={15}
                value={mosaicAngle}
                disabled={!canStart}
                onChange={e => setMosaicAngle(Math.min(180, Math.max(-180, Math.round(Number(e.target.value) || 0))))}
                className={`w-20 rounded-lg border px-1.5 py-0.5 text-right font-mono text-xs disabled:opacity-40 ${isDark ? 'border-slate-700 bg-slate-950 text-slate-100' : 'border-slate-300 bg-white text-slate-900'}`}
                aria-label={m('mosaic.rotation')}
              />
              <span className="opacity-60">°</span>
            </label>
          )}
          {!effectiveSolar && <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 min-[26rem]:grid-cols-2">
            <OptionCheck isDark={isDark} label={m('prep.focusLabel')} hint={alwaysFocus ? m('prep.focusAlwaysHint') : m('prep.focusHint')} checked={options.autofocus || alwaysFocus} disabled={!canStart || alwaysFocus} onChange={() => toggle('autofocus')} />
            <span className="inline-flex items-center gap-1.5">
              <OptionCheck isDark={isDark} label={m('prep.lpLabel')} checked={options.lightPollution} disabled={!canStart} onChange={() => toggle('lightPollution')} />
              {recommendedLp === true && (
                <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wide text-emerald-500" title={m('prep.lpRecommended')}>
                  {m('prep.lpRecommended')}
                </span>
              )}
            </span>
            <OptionCheck isDark={isDark} label={m('focusGuard.label')} hint={m('focusGuard.hint')} checked={options.focusGuard} disabled={!canStart} onChange={() => toggle('focusGuard')} />
            <OptionCheck isDark={isDark} label={m('dewHeater.label')} hint={m('dewHeater.hint')} checked={options.dewHeater} disabled={!canStart} onChange={() => toggle('dewHeater')} />
          </div>}
          <Tip text={[!usable ? t('telescopeControl.capture.needsConnection') : null, effectiveSolar ? m('solar.hint') : goTo ? m('flow.aim') : m('flow.here')].filter(Boolean).join(' ')} className="block">
            <button type="button" disabled={!canStart} className={`${buttonClasses(isDark, 'accent')} w-full !py-2.5 !text-base`} onClick={() => void beginStart()}>
              {start.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Camera className="h-4 w-4" aria-hidden="true" />}
              {solarName ? m('image', { name: solarName }) : name ? m('image', { name }) : t('telescopeControl.capture.start')}
            </button>
          </Tip>
          {otherBusy && <p className="text-center text-xs opacity-70">{m('busy')}</p>}
          {startError && <p role="alert" className="text-center text-sm text-red-500">{startError}</p>}
        </div>
      )}
    </>
  );
}
