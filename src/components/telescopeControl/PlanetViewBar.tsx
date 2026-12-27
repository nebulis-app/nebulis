import { useEffect, useState } from 'react';
import { Toggle } from '../settings/SettingsUI';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Camera, Circle, Crosshair, Loader2, SlidersHorizontal, Square, Video, Wand2 } from 'lucide-react';
import {
  PLANET_ZOOMS, focusSeestar, getNativeImaging, getSeestarStatus, setPlanetCentered, setPlanetZoom, setSeestarGain,
  startPlanetRecording, stopPlanetRecording, takePlanetPhoto,
  type NativeImagingState, type PlanetZoom,
} from '../../lib/api/seestarControl';
import { Tip } from '../ui/Tip';
import { NATIVE_IMAGING_KEY } from './ops/helpers';
import { PICTURE_GLASS, PICTURE_GLASS_BUTTON } from './pictureGlass';
import { useAutofocusJob } from './useAutofocusJob';
import { STREAM_SAFETY_POLL_MS, useStreamLive } from '../../hooks/useControlStream';

interface Props {
  id: string;
}

const FOCUS_STEPS = [-100, -10, 10, 100] as const;
const NOTE_MS = 6000;

/**
 * One control in the bar, as on the iPhone: a round button with its label under it. The main action is larger and white, like Start there.
 * A pressed or open control turns white with a dark icon.
 */
function Item({ label, tip, children, onClick, disabled, pressed, tone, expanded, primary }: {
  label: string; tip: string; children: React.ReactNode; onClick: () => void; disabled?: boolean; pressed?: boolean; tone?: 'danger'; expanded?: boolean; primary?: boolean;
}) {
  const white = primary || pressed || expanded;
  const round = primary ? 'h-10 w-10' : 'h-8 w-8';
  const colors = tone === 'danger' ? 'bg-red-500 text-white' : white ? 'bg-white text-black' : 'bg-white/15 text-white hover:bg-white/25';
  return (
    <Tip text={tip} describe={false} className="min-w-0 flex-1">
      <button
        type="button"
        aria-label={tip}
        aria-pressed={pressed}
        aria-expanded={expanded}
        disabled={disabled}
        onClick={onClick}
        className="flex w-full min-w-0 flex-col items-center gap-0.5 rounded-lg px-0.5 py-0.5 text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 disabled:opacity-40"
      >
        {/* Every control gets the same slot height, so the labels line up under the larger main button. */}
        <span className="flex h-10 items-center justify-center">
          <span className={`flex items-center justify-center rounded-full font-display text-xs font-semibold tabular-nums transition ${round} ${colors}`}>{children}</span>
        </span>
        <span className="w-full truncate text-center text-[0.625rem] font-medium leading-tight text-white/60">{label}</span>
      </button>
    </Tip>
  );
}

/**
 * The planet view's controls on the enlarged picture, in the same frosted glass as the caption: hold the planet centered, zoom, autofocus,
 * save a picture, record, and (behind one button) the focuser and the gain. It sends what the card beside the picture sends, so the
 * telescope cannot tell the two apart. It shows only for an admin while a planet is on screen.
 */
export function PlanetViewBar({ id }: Props) {
  const { t } = useTranslation('settings');
  const m = (key: string, values?: Record<string, unknown>) => t(`telescopeControl.mission.native.planet.${key}`, values);
  const queryClient = useQueryClient();
  const streaming = useStreamLive(id);
  const run = useQuery({ queryKey: NATIVE_IMAGING_KEY(id), queryFn: () => getNativeImaging(id), refetchInterval: q => (streaming ? STREAM_SAFETY_POLL_MS : q.state.data?.running ? 2000 : 5000), retry: false });
  // The page polls the same query; this one only reads it.
  const status = useQuery({ queryKey: ['seestar-status', id], queryFn: () => getSeestarStatus(id), retry: false });
  const focus = useAutofocusJob(id);

  const [open, setOpen] = useState(false);
  // Whether Record saves the raw frames instead of an mp4.
  const [raw, setRaw] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  // The telescope takes a few seconds to confirm a zoom or centering, so the button shows the choice at once and goes back if it is refused.
  const [optimistic, setOptimistic] = useState<{ zoom?: PlanetZoom; centered?: boolean }>({});
  const [gain, setGain] = useState<number | null>(null);
  useEffect(() => {
    if (note === null) return;
    const timer = setTimeout(() => setNote(null), NOTE_MS);
    return () => clearTimeout(timer);
  }, [note]);

  const setState = (state: NativeImagingState) => queryClient.setQueryData(NATIVE_IMAGING_KEY(id), state);
  const send = useMutation({
    mutationFn: (job: { kind: 'center' | 'zoom' | 'photo' | 'record'; command: () => Promise<NativeImagingState>; shown?: { zoom?: PlanetZoom; centered?: boolean } }) => job.command(),
    onMutate: job => { setNote(null); if (job.shown) setOptimistic(job.shown); },
    onSuccess: (state, job) => {
      setState(state);
      if (job.kind === 'photo' && state.planet?.lastPhoto) setNote({ text: m('saved', { path: state.planet.lastPhoto }), bad: false });
    },
    onError: err => setNote({ text: err instanceof Error ? err.message : String(err), bad: true }),
    onSettled: () => setOptimistic({}),
  });
  // Focus and gain answer with the telescope's status, which the page's own poll then keeps fresh.
  const tune = useMutation({
    mutationFn: (job: () => Promise<unknown>) => job(),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['seestar-status', id] }); },
    onError: err => setNote({ text: err instanceof Error ? err.message : String(err), bad: true }),
  });

  const planet = run.data?.running ? run.data.planet : null;
  if (!planet) return null;

  const centered = optimistic.centered ?? planet.centered;
  const zoom = optimistic.zoom ?? planet.zoom;
  const recording = planet.recording !== null;
  const waiting = send.isPending;
  const pending = (kind: string) => send.isPending && send.variables?.kind === kind;
  const focuser = status.data?.focuser;
  const limits = status.data?.limits;
  const position = focuser?.position ?? null;
  const focusMax = limits?.focuserMax ?? null;
  const canFocus = focuser?.connected === true && position !== null && focusMax !== null && !tune.isPending;
  const gainLimits = limits?.camera ?? null;
  const gainNow = gain ?? status.data?.camera.gain ?? null;

  const focusNote = focus.state !== null && !focus.running && focus.state.phase !== 'idle' ? focus.summary : null;
  const message = note ?? (focus.startError ? { text: focus.startError, bad: true } : focusNote ? { text: focusNote, bad: focus.state?.phase === 'failed' } : null);

  return (
    <div className={`absolute inset-x-3 z-10 flex flex-col items-center gap-2 bottom-3`}>
      {message && (
        <p role={message.bad ? 'alert' : 'status'} className={`w-full break-words rounded-xl px-3 py-2 text-center text-xs text-white backdrop-blur-xl ${message.bad ? 'bg-red-500/85' : PICTURE_GLASS}`}>{message.text}</p>
      )}
      {open && (
        <div className={`w-full space-y-3 rounded-xl p-3 ${PICTURE_GLASS}`}>
          <div>
            <div className="mb-1.5 flex items-center text-xs">
              <span className="font-medium text-white/70">{t('telescopeControl.focus.title')}</span>
              <span className="ml-auto mr-2 font-display tabular-nums">{position ?? '-'}{focusMax !== null && <span className="text-white/50"> / {focusMax}</span>}</span>
              {focus.running ? (
                <Tip text={m('autofocusStop')} describe={false}>
                  <button type="button" aria-label={m('autofocusStop')} disabled={focus.cancel.isPending} onClick={() => focus.cancel.mutate()} className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-red-500 px-2.5 font-medium text-white transition hover:bg-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 disabled:opacity-40">
                    <Square className="h-3 w-3" aria-hidden="true" />{t('telescopeControl.stage.planetStop')}
                  </button>
                </Tip>
              ) : (
                <Tip text={m('autofocusHint')} describe={false}>
                  <button type="button" disabled={waiting || focus.start.isPending} onClick={() => focus.start.mutate()} className={`inline-flex h-7 items-center gap-1.5 rounded-lg border border-white/15 px-2.5 font-medium text-white transition disabled:opacity-40 ${PICTURE_GLASS_BUTTON}`}>
                    {focus.start.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />}{m('autofocus')}
                  </button>
                </Tip>
              )}
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {FOCUS_STEPS.map(step => (
                <button
                  key={step}
                  type="button"
                  disabled={!canFocus}
                  onClick={() => { if (position !== null && focusMax !== null) tune.mutate(() => focusSeestar(id, Math.min(focusMax, Math.max(0, position + step)))); }}
                  className={`h-9 rounded-lg border border-white/15 text-sm font-medium tabular-nums transition disabled:opacity-40 ${PICTURE_GLASS_BUTTON}`}
                >
                  {step > 0 ? `+${step}` : step}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="font-medium text-white/70">{m('recordRawHint')}</span>
            <Toggle checked={raw} onChange={setRaw} label={m('recordRaw')} />
          </div>
          {gainLimits && (
            <div>
              <div className="mb-1.5 flex items-baseline justify-between text-xs">
                <label htmlFor={`planet-gain-${id}`} className="font-medium text-white/70">{t('telescopeControl.quick.gain')}</label>
                <span className="font-display tabular-nums">{gainNow ?? '-'}</span>
              </div>
              <input
                id={`planet-gain-${id}`}
                type="range"
                min={gainLimits.gainMin}
                max={gainLimits.gainMax}
                step={1}
                value={gainNow ?? gainLimits.gainMin}
                onChange={e => setGain(Number(e.target.value))}
                // Sent when the thumb is let go, not on every step it passes.
                onPointerUp={() => { if (gain !== null) tune.mutate(() => setSeestarGain(id, gain)); }}
                onKeyUp={() => { if (gain !== null) tune.mutate(() => setSeestarGain(id, gain)); }}
                disabled={tune.isPending}
                className="h-2 w-full accent-white"
              />
            </div>
          )}
        </div>
      )}
      <div role="toolbar" aria-label={t('telescopeControl.stage.planetBar')} className={`flex w-full items-start justify-around gap-1 rounded-xl px-2 py-1.5 ${PICTURE_GLASS}`}>
        <Item label={t('telescopeControl.stage.planetCenter')} tip={m(centered ? 'centered' : 'center')} pressed={centered} disabled={waiting} onClick={() => send.mutate({ kind: 'center', command: () => setPlanetCentered(id, !centered), shown: { centered: !centered } })}>
          {pending('center') ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Crosshair className="h-4 w-4" aria-hidden="true" />}
        </Item>
        <Item label={m('zoom')} tip={m('zoomHint')} disabled={waiting} onClick={() => { const next = PLANET_ZOOMS[(PLANET_ZOOMS.indexOf((zoom ?? 1) as PlanetZoom) + 1) % PLANET_ZOOMS.length]; send.mutate({ kind: 'zoom', command: () => setPlanetZoom(id, next), shown: { zoom: next } }); }}>
          {pending('zoom') ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : m('zoomStep', { scale: zoom ?? 1 })}
        </Item>
        <Item primary label={t('telescopeControl.stage.planetPhoto')} tip={m('photo')} disabled={waiting} onClick={() => send.mutate({ kind: 'photo', command: () => takePlanetPhoto(id) })}>
          {pending('photo') ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Camera className="h-5 w-5" aria-hidden="true" />}
        </Item>
        <Item label={t('telescopeControl.stage.planetAdjust')} tip={t('telescopeControl.stage.planetTune')} expanded={open} onClick={() => setOpen(v => !v)}>
          {/* Autofocus lives in this panel; while it runs the button spins, so a closed panel still shows it is going. */}
          {focus.running ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />}
        </Item>
        {recording ? (
          <Item label={t('telescopeControl.stage.planetStop')} tip={m(planet.recording === 'raw' ? 'stopRecordingRaw' : 'stopRecording')} tone="danger" disabled={waiting} onClick={() => send.mutate({ kind: 'record', command: () => stopPlanetRecording(id) })}>
            <Circle className="h-3 w-3 animate-pulse fill-current" aria-hidden="true" />
          </Item>
        ) : (
          <Item label={t('telescopeControl.stage.planetVideo')} tip={raw ? m('recordRaw') : m('recordVideo')} disabled={waiting} onClick={() => send.mutate({ kind: 'record', command: () => startPlanetRecording(id, raw) })}>
            <Video className="h-4 w-4" aria-hidden="true" />
          </Item>
        )}
      </div>
    </div>
  );
}
