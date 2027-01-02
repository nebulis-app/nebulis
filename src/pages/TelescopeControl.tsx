/**
 * The Seestar control center for one telescope, shown by `ControlCenter` at /control/:id.
 *
 * A slim bar that stays in view carries the telescope, the tabs, what it is doing and the two page-wide commands (connect, Stop). Three
 * tabs hold the rest: Operate (what a night of imaging needs), Instruments (everything the telescope reports) and Setup (arm and power,
 * polar alignment, the connection key, its settings).
 *
 * Operate is laid out by how often each thing is looked at, and on anything from a small laptop up it fits the window, with no page scroll.
 * The picture takes its own column at full height, sized from the window. Beside it are the session, how long its target stays up, what can
 * be changed during the run, the mount and one small status card for the telescope and the sky, with whether the telescope lasts the night
 * and what it just did under that. The last column is for deciding what to shoot and sending it: the card that starts a run, and what to
 * image next. It holds no status. A column scrolls by itself only if a window is too small for it. Errors and warnings are in the bar, so
 * nothing moves or is covered when one appears. On a phone it all stacks and the
 * page scrolls, with the mission card first while nothing is being imaged.
 *
 * The telescope is driven entirely over its own control channel (port 4700, JSON-RPC, needs the connection key). The telescope does its
 * own imaging and runs its own plans.
 *
 * Status is polled from the server's cached snapshot; every command answers with a fresh one, which is written straight into
 * the query cache so the page reacts at once. The picture does not need the command channel (it is fetched from the
 * telescope's imaging port), so it shows even when the rest is unreachable.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useControlClock } from '../hooks/useControlClock';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../hooks/useTheme';
import { useAuth } from '../contexts/AuthContext';
import { listTelescopes } from '../lib/api/telescopes';
import { isSeestarKind } from '../lib/telescopePresets';
import { FOV_PROFILES, fovProfileIdForKind } from '../lib/telescopeFov';
import {
  abortSeestar,
  connectSeestar,
  disconnectSeestar,
  getCentering,
  getNativeImaging,
  getSeestarConditions,
  getSeestarStatus,
  unparkSeestar,
  getSeestarTarget,
  type SeestarStatus,
} from '../lib/api/seestarControl';
import { Camera, Compass, SlidersHorizontal } from 'lucide-react';
import { OfflineCard } from '../components/telescopeControl/OfflineCard';
import { ControlBar } from '../components/telescopeControl/ControlBar';
import { CardBoundary } from '../components/telescopeControl/CardBoundary';
import { ControlIntro } from '../components/telescopeControl/ControlIntro';
import { useControlNotices, type ControlNotice } from '../components/telescopeControl/ControlNotices';
import { statusCardClasses } from '../components/telescopeControl/styles';
import { NATIVE_IMAGING_KEY } from '../components/telescopeControl/ops/helpers';
import { NowImagingCard } from '../components/telescopeControl/NowImagingCard';
import { SessionInsights, type InsightPart } from '../components/telescopeControl/SessionInsights';
import { GotoForm, MountPanel, type GoToTarget, type RunCommand, type RunLabel } from '../components/telescopeControl/MountPanel';
import { LiveStackPanel } from '../components/telescopeControl/LiveStackPanel';
import { CameraSwitch } from '../components/telescopeControl/CameraSwitch';
import { PictureSourceToggle, type PictureSource } from '../components/telescopeControl/PictureSourceToggle';
import { BestNowList } from '../components/telescopeControl/BestNowList';
import { CapturePanel } from '../components/telescopeControl/CapturePanel';
import { getNearestCatalogObject } from '../lib/api/catalog';
import { getTelescopePlan } from '../lib/api/planRun';
import { bandForObjectType } from '../lib/filterBands';
import { QuickControls } from '../components/telescopeControl/QuickControls';
import { StageRail } from '../components/telescopeControl/StageRail';
import { SessionHealthPanel } from '../components/telescopeControl/SessionHealthPanel';
import { useScopeTelemetry } from '../hooks/useScopeTelemetry';
import { useStorageForecast } from '../hooks/useStorageForecast';
import { startConcerns, type StartConcern } from '../lib/startChecks';
import { BEST_NOW_MIN_ALT } from '../lib/bestNow';
import { targetWindow } from '../lib/sessionForecast';
import { getRawForecastForSite, getPlannerCurve } from '../lib/api/planner';
import { STREAM_SAFETY_POLL_MS, useControlStream, useStreamLive } from '../hooks/useControlStream';
import { storedNativeSettings } from '../components/telescopeControl/nativeImagingOptions';
import type { StorageForecast } from '../lib/api/seestarScope';
import { scopeStageOf, type PanelStage } from '../lib/scopeStage';
import { useFitColumn } from '../hooks/useFitColumn';
import { getActiveSite } from '../lib/api/sites';
import { evaluateReadiness, issuesOf, STORAGE_NOTICE_MINUTES, STORAGE_URGENT_MINUTES } from '../lib/scopeReadiness';
import { NO_SPACE_MB } from '../lib/sessionHistory';
import { OpsTabs } from '../components/telescopeControl/ops/OpsTabs';
import { instrumentsAnchor, isOpsTab, panelId, tabId, useConnectionKey, type OpsTab } from '../components/telescopeControl/ops/helpers';
import { TelemetryStrip } from '../components/telescopeControl/ops/TelemetryStrip';
import { Modal } from '../components/ui/Modal';
import { FreeUpSpaceModal } from '../components/telescopeControl/FreeUpSpaceModal';
import { SetupTab } from '../components/telescopeControl/ops/SetupTab';
import { ReadinessBoard } from '../components/telescopeControl/ops/ReadinessBoard';
import { PointingPanel } from '../components/telescopeControl/ops/PointingPanel';
import { OpticsPanel } from '../components/telescopeControl/ops/OpticsPanel';
import { HardwarePanel } from '../components/telescopeControl/ops/HardwarePanel';
import { SystemPanel } from '../components/telescopeControl/ops/SystemPanel';
import { EventFeed } from '../components/telescopeControl/ops/EventFeed';
import { InstrumentsJump } from '../components/telescopeControl/ops/InstrumentsJump';
import { KeyBanner } from '../components/telescopeControl/ops/KeyManager';
import { KeyLanding } from '../components/telescopeControl/ops/KeyLanding';
import { HistoryTab } from '../components/telescopeControl/HistoryTab';
import { LastSessionLine } from '../components/telescopeControl/LastSessionLine';
import { ConditionsStrip } from '../components/telescopeControl/ConditionsStrip';
import { TonightCard } from '../components/telescopeControl/TonightCard';
import { SkyViewModal, type SkyScope } from '../components/telescopeControl/SkyViewModal';

const STATUS_POLL_MS = 3000;
/** How long the slew banner stays up after the last sign of a slew, as a short slew can fall between two polls. */
const SLEW_HOLD_MS = 6000;
/** How long after its button a slew is still taken for the arm opening or closing. */
const ARM_MOVE_MS = 60_000;
/** Starting a run with less storage than this many minutes of imaging asks first. */
const STORAGE_ASK_MINUTES = 60;
/** The telescope stops saving below this much free space (server/lib/seestar/storageForecast.ts), so a start is not offered. */
const STORAGE_FLOOR_MB = NO_SPACE_MB;

/**
 * The picture's width, from the height the window leaves it: (height) x 9/16, its shape. A phone is one column, so it takes the column's
 * width. A portrait tablet is one column too, but keeps some of the screen for the gauges under it. Beside other columns it also gives way
 * to them, which the share of the window's width sees to. 12.75rem is the nav,
 * the page's padding, the bar and the card's own padding, measured so the whole picture is on screen with nothing above it to scroll past.
 */
/** The picture in a half-width pane. The window's width is no guide there, so the height and the pane's own width set it. */
// Sized from the pane (cqw is a share of the pane's own width, not the window's) and, side by side, from the window's height.
const COMPACT_PICTURE_WIDTH = 'w-[min(70cqw,max(14rem,calc((100dvh-18rem)*9/16)))] @min-[34rem]:w-full @min-[34rem]:max-w-[calc((100dvh-19rem)*9/16)]';
const PICTURE_WIDTH = 'w-[min(100%,max(14rem,calc((100dvh-10rem)*9/16)))] sm:w-[min(calc(100vw-9rem),max(14rem,calc(62dvh*9/16)))] lg:w-[min(34vw,max(14rem,calc((100dvh-15rem)*9/16)))] xl:w-[min(28vw,44rem,max(14rem,calc((100dvh-var(--control-picture-reserve-xl,12.75rem))*9/16)))]';

/** The control center for one telescope. `ControlCenter` (the page) picks which, and gives each its own instance. */
export function TelescopeControl({ id, leading, compact = false, imageOnly = false, paneKey = '', keyLanding = true }: {
  id: string;
  /** Shown at the left of the top row, ahead of the tabs. The page puts its telescope switcher here. */
  leading?: ReactNode;
  /** Side by side with a second telescope: one narrow column, the night charts left out, and its own tab instead of the address's. */
  compact?: boolean;
  /** Side by side image only: just the picture and its own tools, with no bar or cards. */
  imageOnly?: boolean;
  /** Tells two panes apart in element ids, so two of these on one page never share one. */
  paneKey?: string;
  /** The connection key landing page. It is about the whole server, so side by side only one pane shows it. */
  keyLanding?: boolean;
}) {
  const { t } = useTranslation('settings');
  const { isDark } = useTheme();
  const { isAdmin } = useAuth();
  const queryClient = useQueryClient();
  // The position in the Go to boxes, which the imaging session can center on.
  const [goTo, setGoTo] = useState<GoToTarget | null>(null);
  // An object picked from Best right now. A new pick (its counter) remounts the Aim form so it starts on that object.
  const [pick, setPick] = useState<{ target: GoToTarget; n: number } | null>(null);
  // Which camera the picture shows; the switch is in the tool rail, the picture is beside it.
  const [pictureSource, setPictureSource] = useState<PictureSource>('scope');
  // The middle column never scrolls on a wide screen: the cards under the controls show in order of importance while they fit.
  const middleColumn = useFitColumn();
  const rightColumn = useFitColumn();
  const [skyOpen, setSkyOpen] = useState(false);
  const [skyScope, setSkyScope] = useState<SkyScope | null>(null);
  /** Returns the mission card to its One target view once the sky view has picked a target. */
  const skyDone = useRef<(() => void) | null>(null);
  const [pendingImage, setPendingImage] = useState<{ resolve: (start: boolean) => void; next?: string } | null>(null);
  const [pendingStorage, setPendingStorage] = useState<{ resolve: (start: boolean) => void; forecast: StorageForecast } | null>(null);
  const [pendingConcerns, setPendingConcerns] = useState<{ resolve: (start: boolean) => void; concerns: StartConcern[] } | null>(null);
  const renderNotices = useControlNotices();

  /** A field or view from the sky, or a search pick: fill the right-hand aim pane, identifying it against the catalog when it can. */
  const chooseTarget = async (target: GoToTarget) => {
    let next = target;
    // Not for the Moon or a planet: the nearest catalog object is only what happens to be behind it.
    if (!target.objectType && !target.solarBody) {
      const near = await getNearestCatalogObject(target.ra, target.dec, 3).catch(() => null);
      if (near?.type) next = { ...target, name: target.name ?? near.name ?? near.id, objectType: near.type };
    }
    setPick(previous => ({ target: next, n: (previous?.n ?? 0) + 1 }));
    setGoTo(next);
    setSkyOpen(false);
    // The mission card was on its Sky tab; the target is in its aim form, so show that.
    skyDone.current?.();
    skyDone.current = null;
  };

  // A target picked elsewhere may arrive without its type: resolve it so the light-pollution recommendation can be made.
  useEffect(() => {
    if (!goTo || goTo.objectType || goTo.solarBody) return;
    let canceled = false;
    getNearestCatalogObject(goTo.ra, goTo.dec, 3).then(near => {
      if (canceled || !near?.type) return;
      setGoTo(current => current && current.ra === goTo.ra && current.dec === goTo.dec
        ? { ...current, name: current.name ?? near.name ?? near.id, objectType: near.type }
        : current);
    }).catch(() => {});
    return () => { canceled = true; };
  }, [goTo]);

  // Narrowband objects (emission/planetary/supernova nebulas) are what the Seestar's dual-band LP filter is for.
  const recommendedLp = goTo?.objectType ? bandForObjectType(goTo.objectType) === 'narrowband' : null;

  // The full list of readiness checks, opened from its gauge.
  const [readinessOpen, setReadinessOpen] = useState(false);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [lastHeard, setLastHeard] = useState<number | null>(null);
  const statusKey = ['seestar-status', id] as const;

  const { data: telescopes, isPending: loadingProfiles } = useQuery({ queryKey: ['telescopes'], queryFn: listTelescopes });
  const profile = telescopes?.find(p => p.id === id);
  const supported = profile !== undefined && isSeestarKind(profile.kind);

  // One stream carries the status, the run, the picture's state, the focus guard, the dew heater and the telemetry; while it delivers,
  // those queries only poll as a safety net.
  useControlStream(id, supported);
  const streaming = useStreamLive(id);
  const statusQuery = useQuery({
    queryKey: statusKey,
    queryFn: () => getSeestarStatus(id),
    enabled: supported,
    refetchInterval: streaming ? STREAM_SAFETY_POLL_MS : STATUS_POLL_MS,
    retry: false,
  });
  const status = statusQuery.data;
  // The time the server itself last read the telescope, so the bar can say how old what is on screen is. Taken from the answer, not
  // inside the query function: two panes on one telescope share one request, and only the pane that made it would have seen the time.
  const heardAt = status?.reachable ? Date.parse(status.checkedAt) : null;
  if (heardAt !== null && heardAt !== lastHeard) setLastHeard(heardAt);
  // The same query the Now imaging card in the Mount panel makes, so the banner and the card share one request.
  const targetQuery = useQuery({
    queryKey: ['seestar-target', id],
    queryFn: () => getSeestarTarget(id),
    enabled: supported,
    refetchInterval: 15_000,
    retry: false,
  });
  // Star Trails running on the wide camera: its picture is the one worth seeing, so it comes up by itself, once per run. After that the
  // person's own choice of picture stands.
  const wideRunning = targetQuery.data?.wide != null;
  const [wideShown, setWideShown] = useState(false);
  if (wideRunning !== wideShown) {
    setWideShown(wideRunning);
    if (wideRunning) setPictureSource('wide');
  }

  // The centering job, whose progress is drawn over the picture while it runs.
  const centeringQuery = useQuery({
    queryKey: ['seestar-centring', id],
    queryFn: () => getCentering(id),
    enabled: supported,
    refetchInterval: query => (query.state.data?.running ? 1500 : false),
    retry: false,
  });

  // The telescope's own imaging run. Idle, it is still asked every 5 s: the server takes up a stack the Seestar app started when this is
  // asked (at most every 15 s), and the page only sees it if it keeps asking. The same query the mission card makes.
  const nativeQuery = useQuery({
    queryKey: NATIVE_IMAGING_KEY(id),
    queryFn: () => getNativeImaging(id),
    enabled: supported,
    refetchInterval: query => (streaming ? STREAM_SAFETY_POLL_MS : query.state.data?.running ? 2000 : 5000),
    retry: false,
  });

  // The plan the telescope runs by itself. It is a kind of imaging: arm, power and a new run must not interrupt it.
  const firmwarePlan = useQuery({
    queryKey: ['telescope-plan', id],
    queryFn: () => getTelescopePlan(id),
    enabled: supported,
    refetchInterval: 10_000,
    retry: false,
  });
  const planRunning = firmwarePlan.data?.state === 'working';

  // The control center's own data: what the telescope reports over its control channel, and the key that channel needs.
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  // Side by side, the address holds the two telescopes, so each pane keeps its own tab.
  const [paneTab, setPaneTab] = useState<OpsTab>('operate');
  const tab: OpsTab = !isAdmin ? 'operate' : compact ? paneTab : isOpsTab(requestedTab) ? requestedTab : 'operate';
  const goTab = (next: OpsTab) => {
    if (compact) { setPaneTab(next); return; }
    setSearchParams(prev => {
      const params = new URLSearchParams(prev);
      params.set('tab', next);
      return params;
    }, { replace: true });
  };
  const opsEnabled = supported && isAdmin;
  // Disconnected on purpose: the telescope is not read, and the readings from before must not stay on screen looking current.
  const released = status?.reachable === true && !status.mount.connected;
  const { telemetry, error: telemetryError, history } = useScopeTelemetry(id, opsEnabled && !released);
  const scopeStage = scopeStageOf(telemetry);
  // The arm opening at the start of a run is not one of the scope's own steps; the run state says it. Only the picture shows it.
  const keyQuery = useConnectionKey(opsEnabled);
  const { data: site } = useQuery({ queryKey: ['active-site'], queryFn: getActiveSite, staleTime: 60_000, enabled: opsEnabled });
  // The mount's current position and the telescope's own field, read when the sky view opens so tracking does not move it.
  const scopePointing: SkyScope | null = (() => {
    const ra = status?.mount.ra ?? null;
    const dec = status?.mount.dec ?? null;
    if (!status?.mount.connected || ra === null || dec === null) return null;
    const fov = FOV_PROFILES.find(p => p.id === fovProfileIdForKind(profile?.kind)) ?? FOV_PROFILES[0];
    return { ra, dec, fovW: fov.widthDeg, fovH: fov.heightDeg, portrait: profile ? isSeestarKind(profile.kind) : false };
  })();
  const { zone: timeZone, clock } = useControlClock();
  // A new object every poll would change the sky iframe's URL and reload it; keep it stable while the place is the same.
  const skySite = useMemo(
    () => (site && site.latitude !== null && site.longitude !== null
      ? { name: site.name, latitude: site.latitude, longitude: site.longitude, timezone: site.timezone }
      : null),
    [site],
  );

  const command = useMutation({
    mutationFn: (request: { fn: () => Promise<SeestarStatus>; label?: RunLabel }) => request.fn(),
    onSuccess: next => queryClient.setQueryData(statusKey, next),
    onError: () => { void queryClient.invalidateQueries({ queryKey: statusKey }); },
  });
  // Stop must never wait behind, or be disabled by, another command.
  const stop = useMutation({
    mutationFn: () => abortSeestar(id),
    // A Stop the telescope refused still ends some things, so the cards are read again whichever way it went.
    onSettled: next => {
      if (next) queryClient.setQueryData(statusKey, next);
      else void queryClient.invalidateQueries({ queryKey: statusKey });
      // Each of these is asked on its own clock, up to 15 s apart: read them all now, so no card goes on imaging beside one that says Stopped.
      for (const key of [['seestar-target', id], NATIVE_IMAGING_KEY(id), ['telescope-plan', id], ['seestar-centring', id], ['seestar-telemetry', id]]) {
        void queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });
  const run: RunCommand = (fn, label) => command.mutate({ fn, label });

  // The bar's "slewing" ribbon, and the hold that keeps it up between two polls. Declared before the early returns so the
  // hooks are called in the same order whatever the profile query does (the Rules of Hooks).
  const nativeRun = nativeQuery.data;
  const reachable = status?.reachable === true;
  const live = reachable ? status : undefined;
  const nativeSlewing = nativeRun?.running === true && nativeRun.phase === 'aiming';
  // A go to or sync is one long request (a go to can take minutes), so it needs the ribbon even though the status has no `slewing`.
  const pendingLabel = command.isPending ? command.variables?.label : undefined;
  const slewing = live?.mount.slewing === true || nativeSlewing || centeringQuery.data?.running === true || pendingLabel === 'slew';
  // The arm opening or closing is a slew to the mount, but it is not going to any target. The label outlives the request, as the slew does.
  const armMove = command.variables?.label === 'openArm' || command.variables?.label === 'closeArm' ? command.variables.label : null;
  const armMoving = armMove !== null && !nativeSlewing && centeringQuery.data?.running !== true
    && (command.isPending || (live !== undefined && Date.parse(live.checkedAt) - command.submittedAt < ARM_MOVE_MS)) ? armMove : null;
  const slewLabel = (pendingLabel === 'slew' ? goTo?.name ?? t('telescopeControl.slewing.theTarget') : null)
    ?? (nativeSlewing ? nativeRun?.target : null)
    ?? targetQuery.data?.targetName
    ?? nativeRun?.target
    ?? goTo?.name
    ?? t('telescopeControl.slewing.theTarget');
  // A short slew can fall between two polls: keep the banner up for a few seconds after the last signal.
  const [holdingSlew, setHoldingSlew] = useState(false);
  const slewHoldTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!slewing) return;
    // A ribbon that outlives the poll that saw the slew, not state derived from props. One timeout ends the hold, so nothing ticks meanwhile.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHoldingSlew(true);
    if (slewHoldTimer.current) window.clearTimeout(slewHoldTimer.current);
    slewHoldTimer.current = window.setTimeout(() => setHoldingSlew(false), SLEW_HOLD_MS);
  }, [slewing, live?.checkedAt, nativeRun?.phase]);
  useEffect(() => () => { if (slewHoldTimer.current) window.clearTimeout(slewHoldTimer.current); }, []);
  const showSlew = slewing || holdingSlew;
  // Minutes of imaging the telescope's storage has left, for the run's own exposure while one goes, else the one chosen for the next.
  const forecastExposure = nativeRun?.running === true && nativeRun.exposureS ? Math.round(nativeRun.exposureS) : storedNativeSettings().exposure;
  const storageForecast = useStorageForecast(id, forecastExposure, opsEnabled && reachable);
  // What the "Before you start" question is judged from. Each is a query another part of the page already makes (same key, same cache), so
  // asking costs nothing new; a missing one just leaves its check out.
  const startName = goTo && !goTo.solarBody ? goTo.name : null;
  const startCurve = useQuery({ queryKey: ['control-curve', startName], queryFn: () => getPlannerCurve(startName ?? ''), enabled: opsEnabled && startName !== null, staleTime: 10 * 60_000, retry: false });
  const startForecast = useQuery({ queryKey: ['control-sky-forecast', site?.id ?? null], queryFn: () => getRawForecastForSite(site?.id ?? ''), enabled: opsEnabled && Boolean(site?.id), staleTime: 10 * 60_000, retry: false });
  const startConditions = useQuery({ queryKey: ['seestar-conditions', id], queryFn: () => getSeestarConditions(id), enabled: opsEnabled, staleTime: 60_000, retry: false });
  const panelStage: PanelStage | null = (armMoving === 'openArm' && scopeStage === 'slewing' ? 'arm' : scopeStage) ?? (nativeRun?.running === true && nativeRun.phase === 'arm' ? 'arm' : null);

  if (loadingProfiles) return <div aria-busy="true" className="min-h-[40vh]" />;
  if (!profile) return <p>{t('telescopeControl.notFound')}</p>;
  if (!supported) return <p>{t('telescopeControl.notSeestar')}</p>;

  const errorText = command.error?.message ?? stop.error?.message ?? null;
  const busy = command.isPending;
  // The first status answer takes a few seconds (the server asks the telescope). Keep the page's shape meanwhile, so nothing jumps.
  const waiting = statusQuery.isPending;
  const canControl = isAdmin && reachable;

  // Frames are being made by a run Nebulis started or by the telescope's own plan: the star-health card sits under the run in both cases.
  const framesGoing = nativeRun?.running === true || planRunning === true;
  // A Moon, Sun or planet view streams video and makes no stack, so there are no stars to measure for the star-health card.
  const solarView = nativeRun?.running === true && nativeRun.planet !== null;
  const scopeBusy = nativeRun?.running === true || centeringQuery.data?.running === true || planRunning === true;
  // Imaging by any route, including a stack started on the telescope or in its own app, which Nebulis only sees from the frames it writes.
  const imaging = scopeBusy || targetQuery.data?.imaging === true;
  const readiness = evaluateReadiness({ telemetry, status, keyPresent: keyQuery.data?.present ?? null, site, imaging });
  const issues = issuesOf(readiness.checks);
  const needsKey = opsEnabled && keyQuery.data?.present === false;
  // The Seestar refuses unsigned commands, so Operate has nothing to offer without the key: the landing page is the only way in.
  const showKeyLanding = keyLanding && needsKey && tab === 'operate';
  const toggleReadiness = () => {
    goTab('operate');
    setReadinessOpen(open => !open);
    requestAnimationFrame(() => document.getElementById(`scope-readiness${paneKey}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
  };
  const noTelemetry = <p className="text-sm opacity-80">{t(needsKey ? 'telescopeControl.ops.needKey' : 'telescopeControl.ops.noTelemetry')}</p>;

  // A start into little room asks first: a run that fills the telescope stops saving frames without a word.
  const checkStorage = (): Promise<boolean> => new Promise<boolean>(resolve => {
    // Anything but a real number of minutes (no answer yet, an older server) never holds a start up.
    if (storageForecast === null || typeof storageForecast.minutesLeft !== 'number' || storageForecast.minutesLeft >= STORAGE_ASK_MINUTES) { resolve(true); return; }
    setPendingStorage({ resolve, forecast: storageForecast });
  });
  // Image is the only start now: ask about room first, then before it replaces a run that is already going. A start from a list or a
  // popup says which object it is for; without one, it is the Target tab's pick.
  const beforeStart = async (next?: { id: string; name: string }): Promise<boolean> => {
    if (!(await checkStorage())) return false;
    if (!(await checkConcerns(next?.id))) return false;
    return new Promise<boolean>(resolve => {
      if (!imaging) { resolve(true); return; }
      setPendingImage({ resolve, next: next?.name });
    });
  };
  // Anything worth a second thought is asked about once, after the storage question; a start is never refused for it.
  const checkConcerns = async (objectId?: string): Promise<boolean> => {
    if (!telemetry) return true;
    const targetName = objectId ?? startName;
    // The Target tab's curve is already here; another object's is read now, and without it the altitude checks are left out.
    const curve = targetName === startName ? startCurve.data
      : await queryClient.fetchQuery({ queryKey: ['control-curve', targetName], queryFn: () => getPlannerCurve(targetName ?? ''), staleTime: 10 * 60_000, retry: false }).catch(() => undefined);
    const readAtMs = Date.parse(telemetry.readAt);
    const points = Array.isArray(curve?.curve) ? curve.curve : [];
    const nightEnd = curve?.nightEnd ? Date.parse(curve.nightEnd) : NaN;
    const minAlt = site?.minAlt ?? BEST_NOW_MIN_ALT;
    const ahead = (startForecast.data?.hourly ?? []).filter(h => { const at = Date.parse(h.time); return at >= readAtMs - 30 * 60_000 && at <= readAtMs + 2 * 3_600_000; });
    const heater = telemetry.settings.find(s => s.key === 'heater_enable');
    const concerns = startConcerns({
      readAtMs,
      charging: telemetry.power.charging,
      batteryMinutesLeft: telemetry.power.minutesLeft ?? null,
      targetName,
      window: points.length > 0 ? targetWindow(points, readAtMs, minAlt) : null,
      minAlt,
      nightEndMs: Number.isFinite(nightEnd) ? nightEnd : null,
      cloudNextHours: ahead.length > 0 ? ahead.reduce((sum, h) => sum + h.cloudCover, 0) / ahead.length : null,
      dewRisk: startConditions.data?.dewRisk ?? null,
      heaterOn: heater ? heater.value === true : null,
      eqMode: telemetry.mount.eqMode,
      polarDeg: telemetry.polar?.totalDeg ?? null,
    });
    if (concerns.length === 0) return true;
    return new Promise<boolean>(resolve => setPendingConcerns({ resolve, concerns }));
  };
  const closeConcerns = (start: boolean) => {
    pendingConcerns?.resolve(start);
    setPendingConcerns(null);
  };
  const closeStorage = (start: boolean, freeUp = false) => {
    pendingStorage?.resolve(start);
    setPendingStorage(null);
    if (freeUp) setCleanupOpen(true);
  };
  const keepImaging = () => { pendingImage?.resolve(false); setPendingImage(null); };
  const stopAndImage = async () => {
    const pending = pendingImage;
    if (!pending) return;
    try { await stop.mutateAsync(); } catch { return; }
    setPendingImage(null);
    pending.resolve(true);
  };

  // Opening the arm from a note that says the telescope is parked, with the same rule as the Mount card's button.
  const canOpenArm = isAdmin && live?.mount.connected === true && !busy && !imaging;
  const openArm = () => run(() => unparkSeestar(id), 'openArm');
  // What the charts and the next-target list are about: the run's own target while one runs, otherwise what is picked or where it points.
  const aboutObject = nativeRun?.running ? nativeRun.target ?? targetQuery.data?.objectId ?? null : goTo?.name ?? targetQuery.data?.objectId ?? null;
  const telemetryRow = opsEnabled && (
    <TelemetryStrip isDark={isDark} telemetry={telemetry} history={history} verdict={readiness.verdict} issues={issues} onOpenReadiness={toggleReadiness} readinessOpen={readinessOpen} onFreeUpSpace={isAdmin ? () => setCleanupOpen(true) : undefined} storage={storageForecast} />
  );
  // Beside the picture, the rail carries the same gauges from `sm` up, so they stay in view; the status card then keeps only the sky.
  const railStatus = reachable ? status ?? null : null;
  const railVitals = Boolean(!compact && opsEnabled && railStatus);
  // Where the telescope is or is going: the run's target, not a field picked for the next run. A picture from before is named by the panel, from its own time.
  const pictureCaption = nativeRun?.running === true
    ? nativeRun.target ?? targetQuery.data?.targetName ?? targetQuery.data?.objectId ?? null
    : goTo?.name ?? targetQuery.data?.targetName ?? targetQuery.data?.objectId ?? null;
  // When this run or go to began: a picture older than that is of the previous target.
  const pictureRunStartedAt = nativeRun?.running === true ? nativeRun.startedAt : centeringQuery.data?.running ? centeringQuery.data.startedAt : null;
  const insights = (parts: InsightPart[], fit?: Partial<Record<InsightPart, number>>, skyNow?: ReactNode) => (
    <SessionInsights isDark={isDark} parts={parts} objectId={aboutObject} telemetry={telemetry} siteId={site?.id ?? null} imaging={imaging} onPick={target => setPick(previous => ({ target, n: (previous?.n ?? 0) + 1 }))} fit={fit} skyNow={skyNow} />
  );

  const missionCards = (
    <>
              {/* Without a connection the readiness check leads, since it says why. */}
              {opsEnabled && !live && !waiting && <ReadinessBoard id={id} siteName={site?.name} compact={compact} domId={`scope-readiness${paneKey}`} isDark={isDark} verdict={readiness.verdict} checks={readiness.checks} onSetup={() => goTab('setup')} />}
              <CapturePanel
                isDark={isDark}
                id={id}
                targetName={targetQuery.data?.targetName ?? targetQuery.data?.objectId ?? null}
                goTo={goTo}
                isAdmin={isAdmin}
                keyPresent={keyQuery.data?.present ?? true}
                planRunning={planRunning}
                usable={live?.mount.connected === true}
                recommendedLp={recommendedLp}
                onBeforeStart={beforeStart}
                unreachable={status?.reachable === false}
                onOpenSky={done => { skyDone.current = done; setSkyScope(scopePointing); setSkyOpen(true); }}
                aim={<GotoForm key={pick?.n ?? 0} initialTarget={pick?.target ?? null} isDark={isDark} id={id} run={run} usable={live?.mount.connected === true && isAdmin && !busy && live.mount.atPark !== true} armFolded={live?.mount.atPark === true} onOpenArm={openArm} openArmDisabled={!canOpenArm} onTargetChange={setGoTo} imaging={{
                  onBeforeStart: beforeStart,
                  // The same reasons the Best now list gives. A run of the telescope's own imaging can be replaced (the page asks first).
                  blockedReason: live?.mount.atPark === true ? t('telescopeControl.best.parked')
                    : live?.mount.connected !== true || !isAdmin ? t('telescopeControl.best.notReady')
                    : scopeBusy && nativeRun?.running !== true ? t('telescopeControl.best.busy') : null,
                }} />}
                renderBest={done => (
                  <BestNowList
                    isDark={isDark}
                    id={id}
                    usable={live?.mount.connected === true && isAdmin && !busy && live.mount.atPark !== true}
                    parked={live?.mount.atPark === true}
                    onOpenArm={openArm}
                    openArmDisabled={!canOpenArm}
                    fovLongDeg={(FOV_PROFILES.find(p => p.id === fovProfileIdForKind(profile.kind)) ?? FOV_PROFILES[0]).widthDeg}
                    // A run of the telescope's own imaging can be replaced (the page asks first); centering and a plan cannot.
                    busy={scopeBusy && nativeRun?.running !== true}
                    onBeforeStart={beforeStart}
                    onPick={target => setPick(previous => ({ target, n: (previous?.n ?? 0) + 1 }))}
                    onDone={done}
                  />
                )}
              />
              {/* While a run goes, how the frames are holding up sits under the run that makes them. Once it stops it moves to the middle, where there is room. */}
              {!compact && live && isAdmin && framesGoing && !solarView && <SessionHealthPanel isDark={isDark} id={id} fast run={nativeRun?.running ? nativeRun : null} />}
              {opsEnabled && readinessOpen && live && <ReadinessBoard id={id} siteName={site?.name} compact domId={`scope-readiness${paneKey}`} isDark={isDark} verdict={readiness.verdict} checks={readiness.checks} onSetup={() => goTab('setup')} />}
              {/* The Best now tab is this same list, so it is not said twice. */}
              {/* Once the telescope stops imaging, what it finished tonight. It may give way when the column is short (useFitColumn). */}
              {!imaging && <div data-fit={compact ? '2' : '1'}><LastSessionLine isDark={isDark} id={id} onOpen={() => goTab('history')} /></div>}
    </>
  );

  // Side by side. A pane lays itself out by its own width (container queries), and from 1200px up by the window's height as well:
  // the picture beside the cards when the pane is wide enough, stacked when not, and the cards that do not fit drop out, least
  // important first (useFitColumn). The run and its Stop never drop out. The night charts are left out; single view has them.
  const compactOperate = (
    <div className="@container min-[1200px]:h-full">
      <div className="grid gap-3 min-[1200px]:h-full @min-[34rem]:grid-cols-[minmax(0,38cqw)_minmax(0,1fr)] @min-[34rem]:grid-rows-[minmax(0,1fr)] @min-[34rem]:items-start">
        {/* The picture with its tools in a row under it, and under that what room is left: how the frames are holding up. */}
        <div ref={rightColumn} className="relative min-w-0 space-y-2 min-[1200px]:flex min-[1200px]:h-full min-[1200px]:max-h-full min-[1200px]:flex-col min-[1200px]:overflow-y-auto">
          <section aria-label={t('telescopeControl.stage.title')} className={`rounded-2xl border p-3 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
            <StageRail horizontal isDark={isDark} id={id} status={railStatus} disabled={!isAdmin || busy} imaging={imaging} run={run} sources={railStatus ? <><PictureSourceToggle isDark={isDark} source={pictureSource} onChange={setPictureSource} />{imaging && <CameraSwitch isDark={isDark} id={id} isAdmin={isAdmin} />}</> : undefined} footer={null}>
              <div className={`mx-auto ${COMPACT_PICTURE_WIDTH}`}>
                <LiveStackPanel isDark={isDark} id={id} canControl={isAdmin} centering={centeringQuery.data ?? null} caption={pictureCaption} target={targetQuery.data} imaging={imaging} runStartedAt={pictureRunStartedAt} stage={panelStage} telemetry={telemetry} destination={goTo ? { ra: goTo.ra, dec: goTo.dec } : null} parked={live?.mount.atPark === true} onOpenArm={isAdmin ? openArm : undefined} openArmDisabled={!canOpenArm} source={pictureSource} unreachable={status?.reachable === false} />
              </div>
            </StageRail>
          </section>
          {live && isAdmin && !solarView && <div data-fit="1"><SessionHealthPanel isDark={isDark} id={id} fast={framesGoing} ended={!framesGoing} run={nativeRun?.running ? nativeRun : null} pointingAt={targetQuery.data?.objectId ?? null} /></div>}
        </div>
        <div ref={middleColumn} className="relative min-w-0 space-y-2 min-[1200px]:flex min-[1200px]:h-full min-[1200px]:max-h-full min-[1200px]:flex-col min-[1200px]:overflow-y-auto">
          {missionCards}
          {live ? (
            <>
              <div data-fit="3"><NowImagingCard isDark={isDark} id={id} telemetry={telemetry} timeZone={timeZone} /></div>
              <div data-fit="1">
                <MountPanel isDark={isDark} id={id} status={live} telemetry={telemetry} disabled={!isAdmin || busy} run={run} imaging={imaging}
                  above={<QuickControls bare isDark={isDark} id={id} status={live} telemetry={telemetry} disabled={!isAdmin || busy} run={run} imaging={imaging} />}
                  below={<ConditionsStrip isDark={isDark} id={id} />} />
              </div>
            </>
          ) : (
            <OfflineCard isDark={isDark} waiting={waiting} icon={Compass} title={t('telescopeControl.placeholder.mount.title')} hint={t('telescopeControl.placeholder.mount.hint')} rows={3} />
          )}
          {telemetryRow && <div data-fit="4" className={statusCardClasses(isDark)}>{telemetryRow}</div>}
        </div>
      </div>
    </div>
  );

  const operate = (
    <>
      <div className="grid gap-3 lg:h-full lg:grid-cols-[auto_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:items-start">
        {/* One tree whether or not the telescope answers, so the picture keeps its state when it connects. */}
        <section aria-label={t('telescopeControl.stage.title')} className={`z-10 rounded-2xl border p-3 xl:sticky xl:top-[calc(var(--control-nav-height)+4.25rem)] ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
          <StageRail
            isDark={isDark}
            id={id}
            status={railStatus}
            disabled={!isAdmin || busy}
            imaging={imaging}
            run={run}
            sources={railStatus ? <><PictureSourceToggle isDark={isDark} source={pictureSource} onChange={setPictureSource} />{imaging && <CameraSwitch isDark={isDark} id={id} isAdmin={isAdmin} />}</> : undefined}
            footer={railVitals ? <TelemetryStrip layout="rail" isDark={isDark} telemetry={telemetry} history={history} verdict={readiness.verdict} issues={issues} onOpenReadiness={toggleReadiness} readinessOpen={readinessOpen} onFreeUpSpace={isAdmin ? () => setCleanupOpen(true) : undefined} storage={storageForecast} /> : null}
          >
            <div className={`mx-auto ${PICTURE_WIDTH}`}>
              <LiveStackPanel isDark={isDark} id={id} canControl={isAdmin} centering={centeringQuery.data ?? null} caption={pictureCaption} target={targetQuery.data} imaging={imaging} runStartedAt={pictureRunStartedAt} stage={panelStage} telemetry={telemetry} destination={goTo ? { ra: goTo.ra, dec: goTo.dec } : null} parked={live?.mount.atPark === true} onOpenArm={isAdmin ? openArm : undefined} openArmDisabled={!canOpenArm} source={pictureSource} unreachable={status?.reachable === false} />
            </div>
          </StageRail>
        </section>

        <div className="relative min-w-0 space-y-3 lg:h-full lg:overflow-y-auto xl:overflow-visible">
          <div className="grid gap-3 xl:h-full xl:grid-cols-[minmax(0,1fr)_minmax(19rem,24rem)] xl:grid-rows-[minmax(0,1fr)] xl:items-start">
            {/* The live readings and controls come first and never move; the cards about the night follow, in order of importance, and the
                least important give way when the window is short (useFitColumn). */}
            <div ref={middleColumn} className="relative min-w-0 space-y-2 [@media(max-height:760px)]:space-y-0.5 xl:flex xl:h-full xl:max-h-full xl:flex-col xl:overflow-y-auto">
              {live ? (
                <>
                  <NowImagingCard isDark={isDark} id={id} telemetry={telemetry} timeZone={timeZone} />
                  {/* One card for the telescope: the filter, gain and heater above, the mount in the middle and the sky it sits under below. */}
                  <MountPanel
                    isDark={isDark}
                    id={id}
                    status={live}
                    telemetry={telemetry}
                    disabled={!isAdmin || busy}
                    run={run}
                    imaging={imaging}
                    above={<QuickControls bare isDark={isDark} id={id} status={live} telemetry={telemetry} disabled={!isAdmin || busy} run={run} imaging={imaging} />}
                  />
                </>
              ) : (
                <>
                  <OfflineCard isDark={isDark} waiting={waiting} icon={Camera} title={t('telescopeControl.placeholder.session.title')} hint={t('telescopeControl.placeholder.session.hint')} rows={2} />
                  <OfflineCard isDark={isDark} waiting={waiting} icon={SlidersHorizontal} title={t('telescopeControl.placeholder.controls.title')} hint={t('telescopeControl.placeholder.controls.hint')} rows={2} />
                  <OfflineCard isDark={isDark} waiting={waiting} icon={Compass} title={t('telescopeControl.placeholder.mount.title')} hint={t('telescopeControl.placeholder.mount.hint')} rows={3} />
                </>
              )}
              {/* With the gauges in the rail, the card hides from `sm` up when the sky readings are all it would have held and they are empty. */}
              <div className={`${statusCardClasses(isDark)} ${railVitals ? 'sm:divide-y-0 sm:[&:not(:has(>:not([data-rail-gauges])))]:hidden' : ''}`}>
                {telemetryRow && <div data-rail-gauges={railVitals ? '' : undefined} className={railVitals ? 'sm:hidden' : ''}>{telemetryRow}</div>}
                {/* Without a connection there is no Mount card to carry the sky, so it keeps this card. */}
                {!live && <ConditionsStrip isDark={isDark} id={id} />}
              </div>
              {live && isAdmin && !framesGoing && !solarView && <div data-fit="1"><SessionHealthPanel ended isDark={isDark} id={id} pointingAt={targetQuery.data?.objectId ?? null} /></div>}
              {/* The sky now leads the sky card, with the hourly cloud under it; it stays when the window is short, the target's curve goes first. */}
              {insights(['sky', 'tonight'], { sky: 1, tonight: 2 }, live ? <ConditionsStrip isDark={isDark} id={id} /> : undefined)}
              {/* While idle the column would be mostly empty: tonight's plan and the best targets now fill it, and go first when the window is short. */}
              {live && isAdmin && !imaging && <div data-fit="9"><TonightCard isDark={isDark} timeZone={timeZone} onPick={target => setPick(previous => ({ target, n: (previous?.n ?? 0) + 1 }))} /></div>}
            </div>
            {/* Stacked on a smaller screen, the card that starts a run comes first until something is being imaged. */}
            <div ref={rightColumn} className={`relative min-w-0 space-y-2 xl:flex xl:h-full xl:max-h-full xl:flex-col xl:overflow-y-auto ${imaging ? '' : 'order-first xl:order-none'}`}>
              {missionCards}
            </div>
          </div>
        </div>
      </div>
    </>
  );

  const instruments = telemetry ? (
    <div className="space-y-4">
      <InstrumentsJump isDark={isDark} paneKey={paneKey} compact={compact} />
      <div id={instrumentsAnchor('pointing', paneKey)} className={`grid gap-4 ${compact ? '' : 'xl:grid-cols-2'} [&>*>section]:h-full`}>
        <div><PointingPanel isDark={isDark} telemetry={telemetry} tracking={live ? { id, mount: live.mount, disabled: !isAdmin || busy, run, imaging } : undefined} /></div>
        <div><OpticsPanel isDark={isDark} id={id} canEdit={isAdmin && !busy} telemetry={telemetry} /></div>
      </div>
      <div id={instrumentsAnchor('health', paneKey)}><SystemPanel isDark={isDark} id={id} telemetry={telemetry} history={history} site={site ? { name: site.name, latitude: site.latitude, longitude: site.longitude } : null} onFreeUpSpace={isAdmin ? () => setCleanupOpen(true) : undefined} /></div>
      <div id={instrumentsAnchor('hardware', paneKey)}><HardwarePanel isDark={isDark} telemetry={telemetry} /></div>
      <div id={instrumentsAnchor('events', paneKey)}><EventFeed events={telemetry.events} /></div>
    </div>
  ) : noTelemetry;

  const setup = (
    <SetupTab
      isDark={isDark}
      id={id}
      paneKey={paneKey}
      compact={compact}
      telemetry={telemetry ?? null}
      busy={scopeBusy}
      canEdit={isAdmin}
      settingsEditable={isAdmin && !busy}
      noTelemetry={needsKey ? null : noTelemetry}
      readiness={opsEnabled && readinessOpen ? <ReadinessBoard id={id} siteName={site?.name} compact domId={`scope-readiness${paneKey}`} isDark={isDark} verdict={readiness.verdict} checks={readiness.checks} onSetup={() => goTab('setup')} /> : null}
    />
  );

  // Image only, side by side: the picture and its own tools, with nothing else on screen.
  if (imageOnly) {
    return (
      <div className="flex min-h-0 w-full flex-col items-center justify-center">
        <div className="w-full max-w-[min(100%,calc((100dvh-11rem)*9/16))]">
          <StageRail
            horizontal
            isDark
            id={id}
            status={railStatus}
            disabled={!isAdmin || busy}
            imaging={imaging}
            run={run}
            sources={railStatus ? <><PictureSourceToggle isDark source={pictureSource} onChange={setPictureSource} />{imaging && <CameraSwitch isDark id={id} isAdmin={isAdmin} />}</> : undefined}
          >
            <div className="w-full">
              <LiveStackPanel isDark id={id} canControl={isAdmin} centering={centeringQuery.data ?? null} caption={pictureCaption} target={targetQuery.data} imaging={imaging} runStartedAt={pictureRunStartedAt} stage={panelStage} telemetry={telemetry} destination={goTo ? { ra: goTo.ra, dec: goTo.dec } : null} parked={live?.mount.atPark === true} onOpenArm={isAdmin ? openArm : undefined} openArmDisabled={!canOpenArm} source={pictureSource} unreachable={status?.reachable === false} />
            </div>
          </StageRail>
        </div>
      </div>
    );
  }

  const notices: ControlNotice[] = [];
  const notice = (key: string, tone: ControlNotice['tone'], short: string, text: string, body?: ControlNotice['body']) => notices.push({ key, tone, short, text, body });
  if (status && !status.reachable) {
    const text = t('telescopeControl.unreachableHelp', { host: profile.hostname });
    notice('unreachable', 'error', t('telescopeControl.status.unreachable'), text, <><p>{text}</p>{status.error && <p className="mt-1 text-xs opacity-70">{status.error}</p>}</>);
  }
  if (errorText) notice(`command:${errorText}`, 'error', t('telescopeControl.bar.short.command'), errorText);
  if (opsEnabled && !needsKey && telemetryError) notice(`telemetry:${telemetryError.message}`, 'info', t('telescopeControl.bar.short.telemetry'), telemetryError.message);
  if (nativeRun?.phase === 'ended') {
    const at = nativeRun.endedAt ? clock(new Date(nativeRun.endedAt)) : '';
    notice('stack-ended', 'warn', t('telescopeControl.bar.short.ended', { time: at }), t('telescopeControl.bar.ended', { time: at }));
  } else if (targetQuery.data?.stalled) {
    const minutes = Math.max(1, Math.round(targetQuery.data.stalled.sinceS / 60));
    notice('stalled', 'warn', t('telescopeControl.bar.short.stalled', { minutes }), t('telescopeControl.stalled', { minutes }));
  }
  if (imaging && storageForecast?.minutesLeft != null && storageForecast.minutesLeft <= STORAGE_NOTICE_MINUTES) {
    const minutes = storageForecast.minutesLeft;
    notice('storage-low', minutes <= STORAGE_URGENT_MINUTES ? 'error' : 'warn', t('telescopeControl.bar.short.storage', { minutes }), t('telescopeControl.bar.storageLow', { minutes }));
  }
  if (!isAdmin) notice('view-only', 'info', t('telescopeControl.viewOnly'), t('telescopeControl.viewOnly'));
  const { pill: noticePill, announcements } = renderNotices(notices);

  return (
    // On Operate the page is exactly the window's height from a small laptop up: the nav, the page's top padding and a small gap below are taken off, and the page's bottom padding is canceled.
    <div className={`-mt-3 space-y-3 [--control-nav-height:calc(4.0625rem+var(--safe-top))] ${compact ? 'min-[1200px]:flex min-[1200px]:h-[calc(100dvh-var(--control-nav-height)-2rem)] min-[1200px]:min-h-[28rem] min-[1200px]:flex-col min-[1200px]:gap-3 min-[1200px]:space-y-0' : tab === 'operate' ? 'lg:-mb-8 lg:flex lg:h-[calc(100dvh-var(--control-nav-height)-2rem)] lg:min-h-[28rem] lg:flex-col lg:gap-3 lg:space-y-0' : ''}`}>
      <ControlBar
        compact={compact}
        name={profile.name}
        status={status}
        target={targetQuery.data}
        canControl={canControl}
        canRetry={isAdmin}
        busy={busy}
        stopping={stop.isPending}
        onConnect={() => run(() => connectSeestar(id))}
        onDisconnect={() => run(() => disconnectSeestar(id))}
        confirmDisconnect={scopeBusy || scopeStage !== null}
        onStop={() => stop.mutate()}
        leading={leading}
        tabs={opsEnabled ? <OpsTabs active={tab} onChange={goTab} suffix={paneKey} /> : undefined}
        stacking={nativeRun?.running && nativeRun.phase === 'stacking' ? { target: nativeRun.target } : null}
        notice={noticePill}
        noticeControls={announcements}
        // Admins only: they are who can run the controls. `keyLanding` is true in one pane, so side by side shows one popup.
        help={isAdmin && keyLanding ? <ControlIntro /> : null}
        lastHeardMs={lastHeard}
        stage={scopeStage}
        commands={!showKeyLanding}
      />

      {showSlew && (
        <div className="pointer-events-none fixed bottom-4 right-4 z-[75] max-w-[min(92vw,28rem)] sm:bottom-6 sm:right-6" role="status" aria-live="polite">
          <div className={`flex items-center gap-3 rounded-3xl border px-4 py-3 shadow-2xl ${isDark ? 'border-sky-400/40 bg-slate-950/95 text-sky-100' : 'border-sky-200 bg-white/95 text-sky-950'}`}>
            <span className="relative flex h-5 w-5 shrink-0">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-sky-400 opacity-40" />
              <span className="relative inline-flex h-5 w-5 animate-spin rounded-full border-2 border-sky-300 border-t-transparent" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold">{t('telescopeControl.slewing.title')}</p>
              {armMoving !== 'closeArm' && <p className="truncate text-xs opacity-75">{armMoving === 'openArm' ? t('telescopeControl.liveStack.banner.arm') : t('telescopeControl.slewing.to', { target: slewLabel })}</p>}
            </div>
          </div>
        </div>
      )}

      {skyOpen && (
        <SkyViewModal
          isDark={isDark}
          site={skySite}
          target={goTo}
          scope={skyScope}
          onClose={() => setSkyOpen(false)}
          onUseTarget={target => void chooseTarget(target)}
        />
      )}

      {opsEnabled && tab !== 'operate' && tab !== 'history' && (
        <>
          <div className={statusCardClasses(isDark)}>{telemetryRow}</div>
          {needsKey && tab === 'instruments' && <KeyBanner isDark={isDark} onSetup={() => goTab('setup')} />}
        </>
      )}

      <div
        className={`space-y-3 ${compact ? 'min-[1200px]:min-h-0 min-[1200px]:flex-1 min-[1200px]:overflow-y-auto' : tab === 'operate' ? 'lg:min-h-0 lg:flex-1' : ''}`}
        {...(opsEnabled ? { role: 'tabpanel', id: panelId(tab, paneKey), 'aria-labelledby': tabId(tab, paneKey) } : {})}
      >
        <CardBoundary key={tab}>
          {tab === 'operate' && (showKeyLanding ? <KeyLanding isDark={isDark} /> : compact ? compactOperate : operate)}
          {tab === 'instruments' && instruments}
          {tab === 'history' && <HistoryTab isDark={isDark} id={id} compact={compact} />}
          {tab === 'setup' && setup}
        </CardBoundary>

      </div>
      {cleanupOpen && <FreeUpSpaceModal id={id} onClose={() => setCleanupOpen(false)} />}
      {pendingStorage && (
        <Modal isOpen role="alertdialog" hideTitle title={t('telescopeControl.storagePrompt.title')} onClose={() => closeStorage(false)} className="w-full max-w-md">
          <div className={`rounded-3xl p-5 shadow-2xl ring-1 ${isDark ? 'bg-slate-900 text-slate-100 ring-slate-700' : 'bg-white text-slate-900 ring-slate-200'}`}>
            <h2 aria-hidden="true" className="font-display text-base font-semibold">{t('telescopeControl.storagePrompt.title')}</h2>
            <p className={`mt-2 text-sm ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
              {(pendingStorage.forecast.freeMb ?? 0) < STORAGE_FLOOR_MB
                ? t('telescopeControl.storagePrompt.bodyFull', { free: ((pendingStorage.forecast.freeMb ?? 0) / 1024).toFixed(1) })
                : t('telescopeControl.storagePrompt.bodyLow', { minutes: pendingStorage.forecast.minutesLeft ?? 0, free: ((pendingStorage.forecast.freeMb ?? 0) / 1024).toFixed(1) })}
            </p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" data-autofocus onClick={() => closeStorage(false)} className={`rounded-xl px-3 py-1.5 text-sm font-medium transition ${isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`}>
                {t('telescopeControl.storagePrompt.cancel')}
              </button>
              {(pendingStorage.forecast.freeMb ?? 0) >= STORAGE_FLOOR_MB && (
                <button type="button" onClick={() => closeStorage(true)} className={`rounded-xl px-3 py-1.5 text-sm font-medium transition ${isDark ? 'text-slate-200 hover:bg-slate-800' : 'text-slate-700 hover:bg-slate-100'}`}>
                  {t('telescopeControl.storagePrompt.startAnyway')}
                </button>
              )}
              {isAdmin && (
                <button type="button" onClick={() => closeStorage(false, true)} className="rounded-xl bg-action px-3 py-1.5 text-sm font-medium text-action-ink transition hover:bg-action-hover">
                  {t('telescopeControl.storagePrompt.freeUp')}
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
      {pendingConcerns && (
        <Modal isOpen role="alertdialog" hideTitle title={t('telescopeControl.startCheck.title')} onClose={() => closeConcerns(false)} className="w-full max-w-md">
          <div className={`rounded-3xl p-5 shadow-2xl ring-1 ${isDark ? 'bg-slate-900 text-slate-100 ring-slate-700' : 'bg-white text-slate-900 ring-slate-200'}`}>
            <h2 aria-hidden="true" className="font-display text-base font-semibold">{t('telescopeControl.startCheck.title')}</h2>
            <p className={`mt-1 text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('telescopeControl.startCheck.intro')}</p>
            <ul className="mt-3 space-y-2 text-sm">
              {pendingConcerns.concerns.map(concern => (
                <li key={concern.code} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
                  <span>{t(`telescopeControl.startCheck.${concern.code}`, concern.data)}</span>
                </li>
              ))}
            </ul>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" data-autofocus onClick={() => closeConcerns(false)} className={`rounded-xl px-3 py-1.5 text-sm font-medium transition ${isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`}>
                {t('telescopeControl.startCheck.cancel')}
              </button>
              <button type="button" onClick={() => closeConcerns(true)} className="rounded-xl bg-action px-3 py-1.5 text-sm font-medium text-action-ink transition hover:bg-action-hover">
                {t('telescopeControl.startCheck.proceed')}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {pendingImage && (
        <Modal isOpen role="alertdialog" hideTitle title={t('telescopeControl.imagePrompt.title')} onClose={() => { if (!stop.isPending) keepImaging(); }} className="w-full max-w-md">
          <div className={`rounded-3xl p-5 shadow-2xl ring-1 ${isDark ? 'bg-slate-900 text-slate-100 ring-slate-700' : 'bg-white text-slate-900 ring-slate-200'}`}>
            <h2 aria-hidden="true" className="font-display text-base font-semibold">{t('telescopeControl.imagePrompt.title')}</h2>
            <p className={`mt-2 text-sm ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
              {t('telescopeControl.imagePrompt.body', {
                current: targetQuery.data?.targetName ?? nativeRun?.target ?? t('telescopeControl.imagePrompt.theTarget'),
                next: pendingImage.next ?? goTo?.name ?? t('telescopeControl.imagePrompt.theTarget'),
              })}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" data-autofocus onClick={keepImaging} disabled={stop.isPending} className={`rounded-xl px-3 py-1.5 text-sm font-medium transition disabled:opacity-50 ${isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`}>
                {t('telescopeControl.imagePrompt.keep')}
              </button>
              <button type="button" onClick={() => void stopAndImage()} disabled={stop.isPending} className="rounded-xl bg-danger-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-danger-500 disabled:opacity-50">
                {stop.isPending ? t('telescopeControl.imagePrompt.stopping') : t('telescopeControl.imagePrompt.stopAndImage')}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
