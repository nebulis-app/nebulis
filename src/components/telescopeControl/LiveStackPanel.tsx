import { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Aperture, Layers, Loader2, Maximize2, ParkingSquare, Play, Square, X } from 'lucide-react';
import { CenteringProgress } from './CentringProgress';
import { SessionPanel } from '../ui/Panel';
import { Tip } from '../ui/Tip';
import { Modal } from '../ui/Modal';
import {
  fetchLiveStackPreview,
  getLiveStackAnnotations,
  getLivePreview,
  getLiveStackStatus,
  startLivePreview,
  stopLivePreview,
  startLiveStack,
  watchLiveStack,
  type LiveStackCamera,
  type LiveStackStatus,
} from '../../lib/api/liveStack';
import { getNativeImaging, type CenteringState, type NowImaging } from '../../lib/api/seestarControl';
import { installPlateSolver } from '../../lib/api/annotate';
import { PictureStatsOverlay } from './PictureStatsOverlay';
import { PlanetViewBar } from './PlanetViewBar';
import { NATIVE_IMAGING_KEY } from './ops/helpers';
import { LiveAnnotationLayer } from './LiveAnnotationLayer';
import { ZoomableFrame } from './ZoomableFrame';
import { AnnotateToggle } from '../lightbox/LightboxActions';
import { PICTURE_GLASS, PICTURE_GLASS_BUTTON } from './pictureGlass';
import type { PictureSource } from './PictureSourceToggle';
import { pictureName } from '../../lib/controlOwner';
import type { PanelStage } from '../../lib/scopeStage';
import { OpenArmButton } from './OpenArmButton';
import { FrameChip, RunSteps, StageBanner } from './RunOverlays';
import { FOCUS_GUARD_KEY } from './FocusGuardStatus';
import { currentRunStep } from '../../lib/stageProgress';
import { getFocusGuard } from '../../lib/api/seestarControl';
import type { ScopeTelemetry } from '../../lib/api/seestarScope';
import { STREAM_SAFETY_POLL_MS, useStreamLive } from '../../hooks/useControlStream';
import { useControlClock } from '../../hooks/useControlClock';

interface Props {
  isDark: boolean;
  id: string;
  /** Only an admin may start or stop; anyone can watch. */
  canControl: boolean;
  /** The centering job, whose progress is shown over the picture while it runs. Native centering takes no picture. */
  centering?: CenteringState | null;
  /** What the telescope points at or was sent to: named while it gets there. */
  caption?: string | null;
  /** What the telescope is writing now, to tell which target the picture is of. */
  target?: NowImaging | null;
  /** The telescope is imaging, by any route. */
  imaging?: boolean;
  /** Which camera the picture comes from. The page owns it, because the switch is in the tool rail beside the picture. */
  source: PictureSource;
  /** When the current run or go to began (ISO). A picture whose last frame is older than this is of the previous target and is hidden until a newer frame arrives. */
  runStartedAt?: string | null;
  /** What the telescope reports it is doing (focusing, going to a target, solving), shown over the picture. */
  stage?: PanelStage | null;
  /** What the telescope reports, for the numbers over the picture (slew distance, focuser position, frames). */
  telemetry?: ScopeTelemetry | null;
  /** Where the telescope was sent from this page, J2000 hours and degrees, for how far a slew has to go. */
  destination?: { ra: number; dec: number } | null;
  /** The mount is parked. Whatever picture is showing is old, and the dark frame is not the sky. */
  parked?: boolean;
  /** Opens the arm from the parked note; omitted when the viewer cannot command the telescope. */
  onOpenArm?: () => void;
  /** The arm cannot be opened right now (busy, imaging, not connected). */
  openArmDisabled?: boolean;
  /** The telescope has stopped answering: what is on the picture is the last it sent, not what is happening now. */
  unreachable?: boolean;
}

/** A picture newer than this counts as live. The scope's picture changes once per exposure (up to 60 s) and the status is asked for every second while it runs. */
const LIVE_WITHIN_S = 120;
/** A wide-angle camera that has sent nothing this long after the fetch began is not going to. */
const NO_WIDE_PICTURE_AFTER_S = 50;
/** The status is small: ask for it about as often as the preview itself changes, and less often once nothing is being fetched. */
const STATUS_POLL_MS = 1_000;
const STATUS_IDLE_POLL_MS = 3_000;

/** When a frame arrived. A frame from another day names the day, so last night does not read as tonight. */
const frameTime = (at: Date, now: Date, { day, dateTime }: ReturnType<typeof useControlClock>): string =>
  dateTime(at, { ...(day(at) === day(now) ? {} : { month: 'short', day: 'numeric' }), hour: 'numeric', minute: '2-digit' });

/** The time, refreshed every `intervalMs`, so how old the picture is keeps moving without anything else changing. */
function useNowMs(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** A small icon button on the picture. Big enough for a finger on a phone, and smaller where there is a pointer. */
const ON_PICTURE = 'flex h-9 w-9 items-center justify-center text-white transition disabled:opacity-40';

/**
 * An annotate toggle drawn in the picture's own chrome, so it reads as the twin of the enlarge
 * button beside it: same square glass, same size. `relative` anchors the quality dot.
 */
const ON_PICTURE_TOGGLE = `${ON_PICTURE} relative rounded-xl ${PICTURE_GLASS} ${PICTURE_GLASS_BUTTON}`;

/**
 * The stack the Seestar is building, as its own app builds it. It starts by itself when the page opens, so what the telescope is
 * capturing is on screen without a click, and it keeps refreshing. The picture is drawn as the telescope sends it: it arrives already
 * stretched, so there is no brightness to choose, and there is no pause, because stopping the picture does not stop the telescope.
 *
 * Only the telescope's own cameras are shown.
 */
export function LiveStackPanel({ isDark, id, canControl, centering = null, caption = null, target = null, imaging = false, source, runStartedAt = null, stage = null, telemetry = null, destination = null, parked = false, onOpenArm, openArmDisabled = false, unreachable = false }: Props) {
  const siteClock = useControlClock();
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  // The picture on screen and which camera it came from, so one that has just been switched away from is never shown under the other's name.
  const [shown, setShown] = useState<{ url: string; source: PictureSource } | null>(null);
  // The picture enlarged over the page.
  const [enlarged, setEnlarged] = useState(false);
  // Width over height of the enlarged picture, known once it has loaded. The Seestar's frame is portrait until then.
  const [enlargedAspect, setEnlargedAspect] = useState(9 / 16);
  const active: PictureSource = source;
  // A planet on screen has controls at the foot of the enlarged picture in place of the figures, which are about stacking.
  const streaming = useStreamLive(id);
  const planetRun = useQuery({ queryKey: NATIVE_IMAGING_KEY(id), queryFn: () => getNativeImaging(id), refetchInterval: q => (streaming ? STREAM_SAFETY_POLL_MS : q.state.data?.running ? 2000 : 5000), retry: false });
  const planetControls = canControl && planetRun.data?.running === true && planetRun.data.planet !== null && planetRun.data.planet !== undefined;
  const showProgress = centering !== null && centering.running;
  // The focus guard refocusing says why, over the same step.
  const guard = useQuery({ queryKey: FOCUS_GUARD_KEY(id), queryFn: () => getFocusGuard(id), enabled: canControl && stage === 'focusing', refetchInterval: 4000, retry: false });
  const refocus = stage === 'focusing' && guard.data?.phase === 'refocusing' ? { percent: guard.data.percentSofter } : null;
  const stack = telemetry?.activity.stack ?? null;
  const camera: LiveStackCamera = active === 'wide' ? 'wide' : active === 'live' ? 'view' : 'main';

  // The live view only has frames while the telescope runs a view. When none is running (nothing imaged, the Seestar app closed), a button
  // starts the telescope's own preview where it points. It is Nebulis's to end: imaging, a plan, Stop and closing the page all do.
  const previewKey = ['live-preview', id] as const;
  const preview = useQuery({ queryKey: previewKey, queryFn: () => getLivePreview(id), enabled: active === 'live' && canControl, refetchInterval: 3_000, retry: false });
  const previewing = preview.data?.previewing === true;
  const togglePreview = useMutation({
    mutationFn: () => (previewing ? stopLivePreview(id) : startLivePreview(id)),
    onSuccess: next => queryClient.setQueryData(previewKey, next),
  });
  const viewWorking = telemetry?.activity.viewState === 'working';
  const showPreviewButton = active === 'live' && canControl && !parked && telemetry != null && (previewing || (!viewWorking && !planetRun.data?.running));

  const status = useQuery({
    queryKey: ['live-stack-status', id],
    queryFn: () => getLiveStackStatus(id),
    // The stream carries the main camera's status; the wide and live-view sessions are not in it and keep polling.
    refetchInterval: q => (streaming ? STREAM_SAFETY_POLL_MS : q.state.data?.running ? STATUS_POLL_MS : STATUS_IDLE_POLL_MS),
    // Only the camera on show is asked for, as the panel says; the wide source is its own session.
    enabled: active === 'scope',
  });
  const wideStatus = useQuery({
    queryKey: ['live-stack-status', id, 'wide'],
    queryFn: () => getLiveStackStatus(id, 'wide'),
    refetchInterval: q => (q.state.data?.running ? STATUS_POLL_MS : STATUS_IDLE_POLL_MS),
    enabled: active === 'wide',
  });
  // The telescope's live frame, with no stacking: its own session, asked for only while it is the picture on show.
  const viewStatus = useQuery({
    queryKey: ['live-stack-status', id, 'view'],
    queryFn: () => getLiveStackStatus(id, 'view'),
    refetchInterval: q => (q.state.data?.running ? STATUS_POLL_MS : STATUS_IDLE_POLL_MS),
    enabled: active === 'live',
  });
  const s: LiveStackStatus | undefined = camera === 'wide' ? wideStatus.data : camera === 'view' ? viewStatus.data : status.data;
  const statusKey = camera === 'main' ? ['live-stack-status', id] : ['live-stack-status', id, camera];
  const nowMs = useNowMs(15_000);

  // A new picture exists whenever the version moves: fetch then, never on every poll.
  const version = s?.version ?? 0;
  const hasImage = s?.hasImage ?? false;
  // The scope keeps showing its last stack until the new target's first frame lands, so a picture older than the run is the previous target's.
  // Both times are the server's, and a run taken up after a refresh began before its frames, so a page that opens mid-run keeps its picture.
  // A picture with no time was already on the telescope when first asked, so it is not the new run's either.
  const pictureIsOld = runStartedAt !== null && hasImage && (s?.imageAt == null || Date.parse(s.imageAt) < Date.parse(runStartedAt));
  const imageUrl = shown && shown.source === active && !pictureIsOld ? shown.url : null;
  // A parked scope's last frame is taken as the arm folds and is stretched to white; the parked note says why there is no picture.
  const parkedCover = parked && !stage;
  const showPicture = hasImage && imageUrl !== null && !parkedCover;

  // Object names over the picture, the same rings and cards as the image viewer. One switch for the small picture and the enlarged one.
  const [annotate, setAnnotate] = useState(false);
  const [selectedRing, setSelectedRing] = useState<string | null>(null);
  const installSolver = useMutation({
    mutationFn: installPlateSolver,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['live-stack-annotations', id] }),
  });
  const annotations = useQuery({
    queryKey: ['live-stack-annotations', id, camera, version],
    queryFn: () => getLiveStackAnnotations(id, camera),
    enabled: annotate && imageUrl !== null,
    placeholderData: keepPreviousData,
    // Quick while the solver works or installs, so the solid rings appear as soon as they exist; otherwise the field changes slowly.
    refetchInterval: q => {
      const d = q.state.data;
      return d && (d.solve.state === 'running' || d.solver.state === 'downloading' || d.solver.state === 'extracting') ? 2000 : 15_000;
    },
    staleTime: 5_000,
    retry: false,
  });
  useEffect(() => {
    if (!hasImage) return;
    let canceled = false;
    fetchLiveStackPreview(id, 'seestar', 1080, camera)
      .then(blob => {
        if (canceled) return;
        const created = URL.createObjectURL(blob);
        setShown(previous => { if (previous) URL.revokeObjectURL(previous.url); return { url: created, source: active }; });
      })
      .catch(() => { /* the next version tries again */ });
    return () => { canceled = true; };
  }, [id, version, hasImage, active, camera]);
  useEffect(() => () => { if (shown) URL.revokeObjectURL(shown.url); }, [shown]);

  // Opening the page starts it. A pause left on the server from before (there is no button for it now) is cleared the same way, so the
  // picture is never stuck off with nothing to turn it on. One ask per ten seconds at most, so a failing server is not hammered.
  const lastWatch = useRef(0);
  const running = s?.running ?? false;
  const paused = s?.paused ?? false;
  const loaded = s !== undefined;
  useEffect(() => {
    // Starting the fetch is an admin action; a viewer waits for one and then follows the status.
    if (!canControl || !loaded || running || Date.now() - lastWatch.current < 10_000) return;
    lastWatch.current = Date.now();
    void (paused ? startLiveStack(id, camera) : watchLiveStack(id, camera))
      .then(next => queryClient.setQueryData(statusKey, next))
      .catch(() => { /* the status poll shows what is wrong */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `statusKey` is built from `id` and `camera`, both listed
  }, [id, camera, loaded, running, paused, queryClient]);

  // Whether what is on screen is happening now. A scope that has been parked or stopped keeps its last picture, and this says it is old.
  const imageAgeS = s?.imageAt ? (nowMs - Date.parse(s.imageAt)) / 1000 : null;
  const lastFrameTime = s?.imageAt ? frameTime(new Date(s.imageAt), new Date(nowMs), siteClock) : '';
  const liveness: 'live' | 'stale' | 'unknown' = imageAgeS === null ? 'unknown' : !unreachable && s?.running && imageAgeS <= LIVE_WITHIN_S ? 'live' : 'stale';

  // The picture is named for the session that made it. The wide camera and the live view show what is in front of them now.
  const nameOnPicture = !showPicture || active !== 'scope' ? caption
    : pictureName({ imageAt: s?.imageAt ?? null, live: liveness === 'live', imaging, run: planetRun.data, target, pointing: caption });

  // The scope answers "there is no image now" when its wide camera is not running, and the fetch gives up quietly. Say so after a fair wait
  // (a fetch can take up to 20 s, twice) instead of leaving a spinner that never ends.
  const noWidePicture = active === 'wide' && running && !hasImage && !s?.error && s?.startedAt != null && nowMs - Date.parse(s.startedAt) > NO_WIDE_PICTURE_AFTER_S * 1000;

  const updatedAt = s?.imageAt ? t('telescopeControl.liveStack.updated', { time: siteClock.dateTime(new Date(s.imageAt), { timeStyle: 'medium' }) }) : t('telescopeControl.liveStack.state.unknownHint');

  // What the centering job is saying: the round and, for a native job, the stage.
  const centeringNote = (() => {
    if (!centering?.running) return null;
    if (centering.phase === 'slewing') return t('telescopeControl.liveStack.centringSlewing', { round: centering.round, max: centering.maxRounds });
    if (centering.phase === 'solving') return t('telescopeControl.liveStack.centringSolving', { round: centering.round });
    return null;
  })();

  return (
    <SessionPanel title={t('telescopeControl.liveStack.title')} icon={Layers} className="!border-0 !bg-transparent !p-0 !shadow-none" hideHeader>
      <div className="space-y-2">
        <h2 className="sr-only">{t('telescopeControl.liveStack.title')}</h2>
        {/* The Seestar's frame is portrait (9:16). The box keeps that shape with or without a picture, and the controls sit on it, so the picture gets all the height. */}
        <div className={`relative aspect-[9/16] w-full overflow-hidden rounded-xl border ${isDark ? 'border-slate-800 bg-slate-950' : 'border-slate-200 bg-slate-100'}`}>
          {showPicture ? (
            // A pinch zooms the picture, and the rings with it. A plain click still opens it enlarged; a drag does not.
            <ZoomableFrame className="absolute inset-0" resetLabel={t('telescopeControl.stage.resetZoom')}>
              {({ scale, pan, host }) => (
                <>
                  <img
                    src={imageUrl}
                    alt={t('telescopeControl.liveStack.imageAlt')}
                    onClick={() => setEnlarged(true)}
                    className={`absolute inset-0 h-full w-full cursor-zoom-in object-contain transition ${liveness !== 'live' ? 'opacity-60 saturate-50' : ''}`}
                  />
                  {annotate && (
                    <LiveAnnotationLayer data={annotations.data} selectedId={selectedRing} onSelect={setSelectedRing} loading={annotations.isLoading} canInstall={canControl} onInstall={() => installSolver.mutate()} installPending={installSolver.isPending} scale={scale} pan={pan} host={host} />
                  )}
                </>
              )}
            </ZoomableFrame>
          ) : parkedCover ? null : (
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="flex max-w-[16rem] flex-col items-center gap-3 p-6 text-center text-sm opacity-70">
                {(!canControl && loaded && !running) || noWidePicture ? <Aperture className="h-6 w-6" aria-hidden="true" /> : <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />}
                <p>{pictureIsOld ? t('telescopeControl.liveStack.newTarget', { target: caption ?? t('telescopeControl.slewing.theTarget') })
                  : !canControl && loaded && !running ? t('telescopeControl.liveStack.adminStart')
                  : noWidePicture ? t('telescopeControl.liveStack.noWidePicture')
                    : active === 'wide' ? t('telescopeControl.liveStack.waitingForWide') : active === 'live' ? t('telescopeControl.liveStack.waitingForLive') : t('telescopeControl.liveStack.waitingForScope')}</p>
              </div>
            </div>
          )}
          {/* While the telescope is finding the target, focusing or taking darks, the picture is behind a dark cover that says so, as the Seestar's own app does. It lifts when the step ends. */}
          {stage && !showPicture && (
            <div role="status" className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-black/85 p-6 text-center text-white">
              <Loader2 className="h-8 w-8 animate-spin opacity-80" aria-hidden="true" />
              <p className="font-display text-lg font-semibold">
                {stage === 'slewing' || stage === 'solving'
                  ? t('telescopeControl.liveStack.cover.finding', { target: caption ?? t('telescopeControl.slewing.theTarget') })
                  : t(`telescopeControl.liveStack.cover.${stage}`)}
              </p>
              {stage === 'focusing' && caption && <p className="text-sm opacity-70">{caption}</p>}
            </div>
          )}
          {parked && !stage && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
              <div role="status" className={`flex max-w-[15rem] flex-col items-center gap-1 rounded-2xl ${PICTURE_GLASS} px-4 py-3 text-center text-white`}>
                <ParkingSquare className="h-5 w-5 opacity-80" aria-hidden="true" />
                <p className="font-display text-sm font-semibold">{t('telescopeControl.liveStack.parked.title')}</p>
                <p className="text-xs opacity-75">{t('telescopeControl.liveStack.parked.hint')}</p>
                {onOpenArm && <OpenArmButton isDark onOpen={onOpenArm} disabled={openArmDisabled} className="mt-1.5" />}
              </div>
            </div>
          )}
          <div className="pointer-events-none absolute left-2 top-2 flex max-w-[calc(100%-3.5rem)] flex-col items-start gap-1.5">
            {nameOnPicture && <div className={`max-w-full truncate rounded-xl ${PICTURE_GLASS} px-2.5 py-1 font-display text-sm font-semibold text-white`}>{nameOnPicture}</div>}
          </div>
          {showPicture && (
            <div className="absolute right-2 top-2 flex gap-1.5">
              <AnnotateToggle active={annotate} quality={annotations.data?.quality ?? null} onToggle={() => { setAnnotate(v => !v); setSelectedRing(null); }} className={ON_PICTURE_TOGGLE} />
              <Tip text={t('telescopeControl.stage.enlarge')} describe={false}>
                <button type="button" onClick={() => setEnlarged(true)} aria-label={t('telescopeControl.stage.enlarge')} className={`${ON_PICTURE} rounded-xl ${PICTURE_GLASS} ${PICTURE_GLASS_BUTTON}`}>
                  <Maximize2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </Tip>
            </div>
          )}
          {/* What is happening, over the picture and above its buttons, so a message never moves anything. */}
          {/* The steps of a start, in order, while the telescope is getting ready. */}
          {showPicture && stage && currentRunStep({ stage, stacking: false }) !== null && (
            <div className="pointer-events-none absolute inset-x-2 top-12 z-10"><RunSteps current={currentRunStep({ stage, stacking: false }) ?? 'goto'} /></div>
          )}
          <div className="pointer-events-none absolute inset-x-2 bottom-12 space-y-1.5 text-white sm:bottom-10">
            {stage && showPicture && <StageBanner stage={stage} target={caption} telemetry={telemetry} destination={destination} refocus={refocus} />}
            {centering && showProgress && <div className="on-dark rounded-xl bg-black/70 backdrop-blur-sm"><CenteringProgress isDark centering={centering} /></div>}
            {centeringNote && <p role="status" className="on-dark rounded-lg bg-black/70 px-2.5 py-1.5 text-xs backdrop-blur-sm">{centeringNote}</p>}
            {s?.error && <p role="alert" className="on-dark rounded-lg bg-black/70 px-2.5 py-1.5 text-xs text-red-300 backdrop-blur-sm">{t('telescopeControl.liveStack.error', { message: s.error })}</p>}
          </div>
          {/* Whether the picture is live, at the foot. Which camera it is from is the switch in the tool rail. */}
          <div className="pointer-events-none absolute inset-x-2 bottom-2 flex items-center justify-end gap-2">
            <div className="mr-auto flex min-w-0 items-center gap-2">
            {!unreachable && !stage && showPicture && stack && <FrameChip stacked={stack.stackedFrames} dropped={stack.droppedFrames} exposureS={stack.exposureSec} />}
            {showPreviewButton && (
              <Tip text={t('telescopeControl.liveStack.previewHint')} className="pointer-events-auto inline-flex min-w-0">
                <button
                  type="button"
                  onClick={() => togglePreview.mutate()}
                  disabled={togglePreview.isPending}
                  className={`inline-flex items-center gap-1.5 rounded-full ${PICTURE_GLASS} px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-black/80 disabled:opacity-50`}
                >
                  {togglePreview.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : previewing ? <Square className="h-3.5 w-3.5" aria-hidden="true" /> : <Play className="h-3.5 w-3.5" aria-hidden="true" />}
                  {previewing ? t('telescopeControl.liveStack.previewStop') : t('telescopeControl.liveStack.previewStart')}
                </button>
              </Tip>
            )}
            </div>
            {togglePreview.isError && <p role="alert" className="on-dark pointer-events-auto rounded-lg bg-black/70 px-2.5 py-1 text-xs text-red-300 backdrop-blur-sm">{togglePreview.error instanceof Error ? togglePreview.error.message : ''}</p>}
            {/* Whether the picture is happening now, at the foot opposite the camera buttons. */}
            {showPicture && (
              <Tip text={updatedAt} className="pointer-events-auto inline-flex min-w-0">
                <span className={`inline-flex max-w-full items-center gap-1.5 rounded-full ${PICTURE_GLASS} px-2.5 py-1 text-xs font-semibold text-white`}>
                  <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${liveness === 'live' ? 'animate-pulse bg-emerald-400' : imaging && !unreachable ? 'bg-amber-400' : 'bg-slate-400'}`} />
                  <span className="truncate">
                    {liveness === 'live' ? t('telescopeControl.liveStack.state.live')
                      : liveness === 'unknown' ? t('telescopeControl.liveStack.state.unknown')
                        
                        // Old only matters while a run should be adding frames. With nothing imaging it is simply the last one.
                        : t(imaging && !unreachable ? 'telescopeControl.liveStack.state.stale' : 'telescopeControl.liveStack.state.last', { time: lastFrameTime })}
                  </span>
                </span>
              </Tip>
            )}
          </div>
        </div>
      </div>
      <Modal
        isOpen={enlarged && imageUrl !== null}
        onClose={() => setEnlarged(false)}
        title={t('telescopeControl.stage.enlargedTitle')}
        focusOnOpen="dialog"
        className="relative"
      >
        {imageUrl && (
          <>
            {/* The box takes the picture's own shape, as high as the window allows, so the rings sit on the picture with no bars around it. */}
            <ZoomableFrame
              className="relative rounded-2xl"
              style={{ aspectRatio: enlargedAspect, height: `min(calc(100vh - 2rem), calc((100vw - 2rem) / ${enlargedAspect}))` }}
              wheelZoom
              doubleClickZoom
              resetLabel={t('telescopeControl.stage.resetZoom')}
              resetPosition="left-3 top-16"
            >
              {({ scale, pan, host }) => (
                <>
                  <img
                    src={imageUrl}
                    alt={t('telescopeControl.liveStack.imageAlt')}
                    onLoad={e => { if (e.currentTarget.naturalWidth > 0 && e.currentTarget.naturalHeight > 0) setEnlargedAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight); }}
                    className="absolute inset-0 block h-full w-full select-none object-contain"
                  />
                  {annotate && <LiveAnnotationLayer data={annotations.data} selectedId={selectedRing} onSelect={setSelectedRing} loading={annotations.isLoading} canInstall={canControl} onInstall={() => installSolver.mutate()} installPending={installSolver.isPending} scale={scale} pan={pan} host={host} />}
                </>
              )}
            </ZoomableFrame>
            {/* Only the telescope's own stack has a run to describe; the wide camera is a separate picture. */}
            {active === 'scope' && <PictureStatsOverlay id={id} name={nameOnPicture} canControl={canControl} showFigures={!planetControls} />}
            {/* While a planet is on screen: center, zoom, autofocus, focus and gain, picture and recording, without leaving the picture. */}
            {planetControls && <PlanetViewBar id={id} />}
            <div className="absolute right-14 top-3">
              <AnnotateToggle active={annotate} quality={annotations.data?.quality ?? null} onToggle={() => { setAnnotate(v => !v); setSelectedRing(null); }} className={ON_PICTURE_TOGGLE} />
            </div>
            <button
              type="button"
              onClick={() => setEnlarged(false)}
              aria-label={t('telescopeControl.stage.closeEnlarged')}
              className={`absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-xl text-white transition ${PICTURE_GLASS} ${PICTURE_GLASS_BUTTON}`}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </>
        )}
      </Modal>
    </SessionPanel>
  );
}
