import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Camera, Circle, Crosshair, Loader2, Video, Wand2 } from 'lucide-react';
import {
  PLANET_ZOOMS, confirmPlanetScan, setPlanetCentered, setPlanetZoom, startPlanetRecording, stopPlanetRecording, takePlanetPhoto,
  type NativeImagingState, type PlanetViewState, type PlanetZoom,
} from '../../lib/api/seestarControl';
import { useAutofocusJob } from './useAutofocusJob';
import { MICRO_LABEL, buttonClasses } from './styles';
import { Tip } from '../ui/Tip';

/** The small chip the deep-sky form's choice rows use, so both forms read the same. */
const chip = '!px-2 !py-1 !text-xs';
/** A text-only action that sits in a micro-label line, like the deep-sky form's info links. */
const quietLink = 'inline-flex items-center gap-1 normal-case tracking-normal text-xs font-medium opacity-70 transition hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-40';

/** How long the "Saved on the telescope" line stays after a picture is saved. */
const SAVED_NOTE_MS = 4000;
/** How long how an autofocus went stays on the card after it finishes. */
const FOCUS_NOTE_MS = 8000;

interface Props {
  isDark: boolean;
  id: string;
  planet: PlanetViewState;
  /** What the telescope is showing, for the scan question ("Is the Moon in the frame?"). */
  targetName?: string | null;
  isAdmin: boolean;
  /** The imaging state the telescope answered with, so the card updates at once instead of at the next poll. */
  onState: (state: NativeImagingState) => void;
}

/**
 * What the telescope's planet view can do while it shows a planet: hold it in the middle, zoom its live stream, save a picture, and
 * record a video. The Seestar app offers the same four, and each one here sends what the app sends.
 */
export function PlanetaryControls({ isDark, id, planet, targetName = null, isAdmin, onState }: Props) {
  const { t } = useTranslation('settings');
  const m = (key: string, values?: Record<string, unknown>) => t(`telescopeControl.mission.native.planet.${key}`, values);
  const [error, setError] = useState<string | null>(null);
  // The telescope takes a few seconds to confirm a zoom or centering, so the button shows the choice at once and goes back if it is refused.
  const [optimistic, setOptimistic] = useState<{ zoom?: PlanetZoom; centered?: boolean }>({});
  // Where the last picture went is shown for a moment after the save, not kept on the page: the telescope keeps the file, and an old
  // path would sit there on every later visit.
  const [savedPath, setSavedPath] = useState<string | null>(null);
  useEffect(() => {
    if (savedPath === null) return;
    const timer = setTimeout(() => setSavedPath(null), SAVED_NOTE_MS);
    return () => clearTimeout(timer);
  }, [savedPath]);

  // Autofocus is the same job the Focus tool runs. How it went shows only for a run started from this card, and only for a moment, so an
  // old result is not on the card at the next visit.
  const focus = useAutofocusJob(id);
  const [focusRun, setFocusRun] = useState<string | null>(null);
  const [focusNoteGone, setFocusNoteGone] = useState<string | null>(null);
  const focusFinished = focus.state !== null && !focus.running && focus.state.phase !== 'idle' && focus.state.startedAt === focusRun;
  useEffect(() => {
    if (!focusFinished || focusRun === null) return;
    const timer = setTimeout(() => setFocusNoteGone(focusRun), FOCUS_NOTE_MS);
    return () => clearTimeout(timer);
  }, [focusFinished, focusRun]);
  const focusNote = focusFinished && focusNoteGone !== focusRun ? focus.summary : null;

  // The kind says which button is waiting, so only that one shows a spinner.
  const send = useMutation({
    mutationFn: (job: { kind: 'center' | 'zoom' | 'photo' | 'record' | 'scan'; command: () => Promise<NativeImagingState>; shown?: { zoom?: PlanetZoom; centered?: boolean } }) => job.command(),
    onMutate: job => { setError(null); if (job.shown) setOptimistic(job.shown); },
    onSuccess: (state, job) => {
      onState(state);
      if (job.kind === 'photo' && state.planet?.lastPhoto) setSavedPath(state.planet.lastPhoto);
    },
    onError: err => setError(err instanceof Error ? err.message : String(err)),
    onSettled: () => setOptimistic({}),
  });
  const centered = optimistic.centered ?? planet.centered;
  const zoom = optimistic.zoom ?? planet.zoom;
  const busy = !isAdmin || send.isPending;
  const recording = planet.recording !== null;

  const focusBusy = busy || focus.start.isPending;
  return (
    <div className="space-y-2">
      {planet.scan === 'confirm' && (
        <div className={`space-y-1.5 rounded-xl border p-2.5 ${isDark ? 'border-accent-500/30 bg-accent-400/10' : 'border-accent-500/40 bg-accent-400/10'}`}>
          <p className="text-sm font-medium">{m('scanConfirm', { name: targetName ?? '' })}</p>
          <p className="text-xs opacity-70">{m('scanConfirmHint')}</p>
          <button type="button" disabled={busy} className={`${buttonClasses(isDark, 'accent')} w-full`} onClick={() => send.mutate({ kind: 'scan', command: () => confirmPlanetScan(id) })}>
            {send.isPending && send.variables?.kind === 'scan' ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" /> : null}
            {m('scanConfirmYes')}
          </button>
        </div>
      )}
      {/* The same shape as the deep-sky form: a micro-label over a row of small chips, so the card is not a wall of big buttons. */}
      <div className="space-y-1.5">
        <div className={`flex items-center justify-between gap-2 ${MICRO_LABEL}`}>
          <span className="opacity-80">{m('view')}</span>
          {focus.running ? (
            <button type="button" disabled={!isAdmin || focus.cancel.isPending} className={`${quietLink} text-red-500`} onClick={() => focus.cancel.mutate()}>
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
              {m('autofocusStop')}
            </button>
          ) : (
            <Tip text={m('autofocusHint')}>
              <button
                type="button"
                disabled={focusBusy}
                className={quietLink}
                onClick={() => focus.start.mutate(undefined, { onSuccess: next => setFocusRun(next.startedAt) })}
              >
                {focus.start.isPending ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" /> : <Wand2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                {m('autofocus')}
              </button>
            </Tip>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <div role="group" aria-label={m('zoom')} title={m('zoomHint')} className="flex gap-1.5">
            {PLANET_ZOOMS.map(scale => (
              <button
                key={scale}
                type="button"
                aria-pressed={(zoom ?? 0) === scale}
                disabled={busy}
                onClick={() => send.mutate({ kind: 'zoom', command: () => setPlanetZoom(id, scale), shown: { zoom: scale } })}
                className={`${buttonClasses(isDark, (zoom ?? 0) === scale ? 'selected' : 'neutral')} ${chip} min-w-[2.75rem]`}
              >
                {m('zoomStep', { scale })}
              </button>
            ))}
          </div>
          <Tip text={m('centerHint')} describe={false} className="inline-flex min-w-0 flex-1">
            <button
              type="button"
              aria-pressed={centered}
              disabled={busy}
              onClick={() => send.mutate({ kind: 'center', command: () => setPlanetCentered(id, !centered), shown: { centered: !centered } })}
              className={`${buttonClasses(isDark, centered ? 'selected' : 'neutral')} ${chip} min-w-0 flex-1`}
            >
              {send.isPending && send.variables?.kind === 'center'
                ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                : <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
              <span className="truncate">{m(centered ? 'centered' : 'center')}</span>
            </button>
          </Tip>
        </div>
      </div>
      <div className="space-y-1.5">
        <div className={`opacity-80 ${MICRO_LABEL}`}>{m('capture')}</div>
        {recording ? (
          <button type="button" disabled={busy} className={`${buttonClasses(isDark, 'danger')} ${chip} w-full`} onClick={() => send.mutate({ kind: 'record', command: () => stopPlanetRecording(id) })}>
            <Circle className="h-3.5 w-3.5 shrink-0 animate-pulse fill-current" aria-hidden="true" />
            <span className="truncate">{m(planet.recording === 'raw' ? 'stopRecordingRaw' : 'stopRecording')}</span>
          </button>
        ) : (
          <div className="grid grid-cols-3 gap-1.5">
            <button type="button" disabled={busy} className={`${buttonClasses(isDark)} ${chip} min-w-0`} onClick={() => send.mutate({ kind: 'photo', command: () => takePlanetPhoto(id) })}>
              {send.isPending && send.variables?.kind === 'photo' ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" /> : <Camera className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
              <span className="truncate">{m('photo')}</span>
            </button>
            <button type="button" disabled={busy} className={`${buttonClasses(isDark)} ${chip} min-w-0`} onClick={() => send.mutate({ kind: 'record', command: () => startPlanetRecording(id, false) })}>
              <Video className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{m('recordVideo')}</span>
            </button>
            <Tip text={m('recordRawHint')} describe={false} className="inline-flex min-w-0">
              <button type="button" disabled={busy} className={`${buttonClasses(isDark)} ${chip} w-full min-w-0`} onClick={() => send.mutate({ kind: 'record', command: () => startPlanetRecording(id, true) })}>
                <Video className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{m('recordRaw')}</span>
              </button>
            </Tip>
          </div>
        )}
      </div>
      {focus.startError && <p role="alert" className="text-sm text-red-500">{focus.startError}</p>}
      {focusNote && <p role="status" className={`text-xs ${focus.state?.phase === 'failed' ? 'text-red-500' : 'opacity-70'}`}>{focusNote}</p>}
      {savedPath && <p role="status" className="break-all text-xs opacity-70">{m('saved', { path: savedPath })}</p>}
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    </div>
  );
}
