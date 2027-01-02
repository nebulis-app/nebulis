/**
 * "Telescope imaging": the telescope does the imaging itself. Nebulis tells it what to do over port 4700 (raise the arm, set the
 * exposure, go to the target and solve, start stacking) and then only watches. The telescope keeps its own stack and saves its own
 * `.fit` files, which Nebulis imports like any other. The picture on the Control page comes from the telescope's own stack.
 *
 * The camera is shared with autofocus and polar alignment, so the camera claim keeps them from running together.
 */
import { ScopeLinkError, type ScopeEvent, type ScopeLink } from '../scopeLink.js';
import { claimCamera } from '../cameraGuard.js';
import { ControlError } from '../controlTypes.js';
import { log } from '../../logger.js';
import { requireComplete, ensureArmOpen, ensureTracking, isStacking } from './channel.js';
import * as scope from './commands.js';
import { nearestObject, DEFAULT_FIELD_DEG } from '../nowImaging.js';
import { isGenericTargetName } from '../genericTarget.js';
import { isAfterDawn } from '../skyConditions.js';
import { getActiveSite } from '../../observingSites.js';
import { FRESH_WATCH, startSolarViewMonitor, startStackMonitor, startWatch, type WatchState } from './watchdog.js';
import { nativeStopInFlight } from './inflight.js';
import { forgetPreview } from './previewFlag.js';
import { ensureFramesSaved } from './frameSaving.js';
import { isHiddenSolarBody, isPlanetId, solarBodyName, type SolarBodyId } from '../../solarSystem.js';

/** `ended`: the telescope's stack stopped by itself, not because it was asked to. */
export type ImagingPhase = 'idle' | 'arm' | 'aiming' | 'stacking' | 'live' | 'stopped' | 'ended' | 'failed';

/** What the Moon, Sun or planet view is doing, which the page shows controls for. Null for a stack. */
export interface PlanetViewState {
  /** The zoom of the live stream, or null when the telescope did not say. */
  zoom: scope.PlanetZoom | null;
  /** The telescope is correcting its pointing to hold the planet in the middle. */
  centered: boolean;
  /** A recording is running: an mp4, or the raw frames. */
  recording: 'mp4' | 'raw' | null;
  /** When the running recording was started (ISO), so a page can show how long it has gone on. Null or absent when none runs. */
  recordingStartedAt?: string | null;
  /** Where the telescope saved the last picture, such as `MyWorks/Planetary_photo/2026-11-07-061345-Jupiter.jpg`. */
  lastPhoto: string | null;
  /** The Moon or Sun view is scanning for the body and waits for the person to say it is in the frame. Absent for a planet. */
  scan?: 'confirm';
}

export interface NativeImagingState {
  running: boolean;
  phase: ImagingPhase;
  /** A plain sentence for the page: what it is doing, or why it failed. */
  message: string | null;
  target: string | null;
  exposureS: number | null;
  startedAt: string | null;
  endedAt: string | null;
  /** What the watch found. Null for a run that has no stack to watch (the Moon, the Sun, a planet) and while the run is still aiming. */
  watch: WatchState | null;
  /** The telescope's own stack counters, read with the run monitor (about every 30 s). Null before the first reading. */
  stack: { stacked: number | null; dropped: number | null } | null;
  /** Another app replaced the stack this server was following, and this is the one it started. */
  takenOver?: boolean;
  /** Set while the telescope shows a Moon, Sun or planet view. */
  planet: PlanetViewState | null;
}

const IDLE: NativeImagingState = { running: false, phase: 'idle', message: null, target: null, exposureS: null, startedAt: null, endedAt: null, watch: null, stack: null, planet: null };

export interface NativeImagingRequest {
  /** Where to point. Null starts the view and the stack where the telescope already points. */
  target: { name: string; raHours: number; decDegrees: number } | null;
  /** The telescope's own Moon, Sun or planet view instead of a deep-sky stack. */
  solarSystem?: SolarBodyId;
  /** Where the planet is now, in coordinates of the date. Needed for a planet, which the telescope will not find by itself. */
  planet?: { raHours: number; decDegrees: number };
  /** Seconds per frame; the telescope allows 10, 20, 30 and 60 (2 and 5 in expert mode). */
  exposureS: number;
  /** A native mosaic: 2× or 3×, with a framing rotation. Only for a named target. */
  mosaic?: { scale: number; angle: number; starMapAngle: number };
  lightPollutionFilter: boolean;
  /** Focus again by itself after the go to. */
  autofocus: boolean;
  /** The long side of the telescope's field, degrees. Lets a view started where it already points be named after the object there. */
  fieldLongSideDeg?: number;
  /** Dither between frames, for the telescope's own stack. */
  dither?: boolean;
  /** A planet view only: turn on the telescope's "Center on target" as soon as the view starts, so it holds the planet in the middle. */
  centerOnTarget?: boolean;
}

const states = new Map<string, NativeImagingState>();
/** The request each telescope's newest run was started with, so the focus guard can start the same run again after a refocus. */
const requests = new Map<string, NativeImagingRequest>();

export function lastNativeRequest(id: string): NativeImagingRequest | null {
  return requests.get(id) ?? null;
}
/** Counts the runs of each telescope, so a run that has been stopped can tell it is no longer the current one and stay quiet. */
const generations = new Map<string, number>();
const releases = new Map<string, () => void>();
const watchers = new Map<string, () => void>();
/** How to start the watchers again after Disconnect, while the telescope's run carries on. */
const arms = new Map<string, () => void>();

function stopWatching(id: string): void {
  watchers.get(id)?.();
  watchers.delete(id);
}

/** Ends a run's watching for good: the run is over, so there is nothing to arm again. */
function retireWatching(id: string): void {
  stopWatching(id);
  arms.delete(id);
}

/**
 * Disconnect stops the background checks, Connect starts them again for a run the telescope is still doing. The run itself is never
 * stopped by this: Disconnect is about Nebulis no longer reading, not about ending the telescope's night.
 */
export function setNativeWatching(id: string, on: boolean): void {
  if (on) arms.get(id)?.();
  else stopWatching(id);
}

const runNumbers = new Map<string, number>();

/** Goes up each time a run begins or is taken up, so the session log can tell a restart from the run it was already logging. */
export const nativeRunNumber = (id: string): number => runNumbers.get(id) ?? 0;
const beginRun = (id: string): void => { runNumbers.set(id, nativeRunNumber(id) + 1); };

export function nativeImagingState(id: string): NativeImagingState {
  return states.get(id) ?? IDLE;
}

function update(id: string, change: Partial<NativeImagingState>): void {
  states.set(id, { ...nativeImagingState(id), ...change });
}

const isCurrent = (id: string, generation: number): boolean => generations.get(id) === generation;

function fail(id: string, message: string): void {
  retireWatching(id);
  update(id, { running: false, phase: 'failed', message, endedAt: new Date().toISOString(), planet: null });
  releases.get(id)?.();
  releases.delete(id);
}

/** A Moon, Sun or planet view is showing. It has no stack to protect, so a new target may take its place without a Stop first. */
export function solarViewRunning(id: string): boolean {
  const state = nativeImagingState(id);
  return state.running && state.phase === 'live' && state.stack === null;
}

export async function startNativeImaging(id: string, link: ScopeLink, request: NativeImagingRequest): Promise<NativeImagingState> {
  // A stop the page has already given up waiting for may still be sending its last view stop. Let it finish, or that command arrives
  // after this run's start view and cancels it, and the page goes on saying "Stacking" over an idle telescope.
  const stopping = nativeStopInFlight(id);
  if (stopping) await stopping.catch(() => {});
  // This run starts its own view, which replaces a preview; a stop for the preview sent now would arrive after it and cancel the run.
  forgetPreview(id);
  if (nativeImagingState(id).running) {
    if (!solarViewRunning(id)) throw new ControlError(409, 'IMAGING_RUNNING', 'The telescope is already imaging. Stop it first.');
    // Leaving a Moon, Sun or planet view for another target: end this run as a stop would, then go on and start the next one. A recording
    // would be left running with nothing on the page to stop it.
    if (nativeImagingState(id).planet?.recording) await scope.stopVideoRecording(link).catch(() => undefined);
    generations.set(id, (generations.get(id) ?? 0) + 1);
    retireWatching(id);
    releases.get(id)?.();
    releases.delete(id);
    // The solar views stop the old view as they start; a deep-sky run does not, and the scope can only show one.
    if (!request.solarSystem) await scope.stopView(link).catch(() => undefined);
  }
  if (!request.solarSystem && !(request.exposureS > 0)) throw new ControlError(422, 'BAD_EXPOSURE', 'Pick an exposure.');
  if (isPlanetId(request.solarSystem) && !request.planet) throw new ControlError(422, 'NO_POSITION', 'A planet needs its position.');
  releases.set(id, claimCamera(id, 'telescope imaging'));
  requests.set(id, request);
  const generation = (generations.get(id) ?? 0) + 1;
  generations.set(id, generation);
  beginRun(id);
  const solar = request.solarSystem;
  // The first step is checking the arm, which is quick and needs no words. The state says "arm" only once the arm is found folded and is
  // being raised; claiming it up front told people the arm was moving when it was already up.
  states.set(id, {
    running: true, phase: 'aiming', message: null,
    target: solar ? solarBodyName(solar) : request.target?.name ?? null,
    exposureS: solar ? null : request.exposureS,
    startedAt: new Date().toISOString(), endedAt: null, watch: null, stack: null, planet: null, takenOver: false,
  });
  stopWatching(id);
  // The steps take a minute or more, so the request answers now and the page follows the state.
  void (solar ? runSolar(id, link, solar, request.planet ?? null, generation, request.centerOnTarget === true) : run(id, link, request, generation)).catch(err => {
    log.warn({ id, err: err instanceof Error ? err.message : err }, '[native-imaging] failed');
    // A run that was stopped meanwhile ends with an error of its own (the aim was canceled); that is not a failure to report.
    if (isCurrent(id, generation)) fail(id, err instanceof Error ? err.message : 'The telescope could not start imaging.');
  });
  return nativeImagingState(id);
}

/** Where the scope points (J2000 degrees), or null when it cannot be read. */
async function pointingHere(link: ScopeLink): Promise<{ raDeg: number; decDeg: number } | null> {
  try {
    const { raHours, decDegrees } = await scope.readPosition(link);
    return raHours === null || decDegrees === null ? null : { raDeg: raHours * 15, decDeg: decDegrees };
  } catch {
    return null;
  }
}

async function run(id: string, link: ScopeLink, request: NativeImagingRequest, generation: number): Promise<void> {
  // After a stop this run is no longer the current one: it ends quietly, whatever step it was in.
  const live = (): boolean => isCurrent(id, generation);
  await ensureArmOpen(link, () => { if (live()) update(id, { phase: 'arm', message: null }); });
  if (!live()) return;
  update(id, { phase: 'aiming', message: null });
  // The scope's own view starts stacking by itself once it has aimed, so a go to made a moment ago can have one running, and the scope refuses
  // the settings below while it does. Imaging is what the person asked for, so that stack is ended and this run starts its own.
  if (await isStacking(link)) await scope.stopView(link, 'Stack');
  if (!live()) return;
  await scope.setStackExposure(link, request.exposureS);
  // Dithering is a telescope setting, not a per-frame command; write it only when asked so an ordinary run sends one less setting.
  if (request.dither) await scope.setDither(link, { enable: true });
  await scope.setAutofocusAfterGoto(link, request.autofocus);
  // With the other settings, before the view starts: the telescope refuses setting changes while it stacks.
  await ensureFramesSaved(id, link, request.mosaic === undefined ? 'run' : 'mosaic');
  if (!live()) return;
  // Where the mount should stay: the target, or for a run with none, where it pointed when the run began.
  let here: { raDeg: number; decDeg: number } | null = null;
  if (request.target) {
    const aimed = await scope.startView(link, {
      raHours: request.target.raHours, decDegrees: request.target.decDegrees, targetName: request.target.name,
      lightPollutionFilter: request.lightPollutionFilter,
      ...(request.mosaic === undefined ? {} : { mosaic: request.mosaic }),
    });
    if (!live()) return;
    requireComplete(aimed, 'Aiming at the target');
  } else {
    // Without a target the scope names the run after whatever it is told, and "Unknown" is what the Mount card and the saved folder then
    // say. Name it after the catalog object it is pointing at instead.
    here = await pointingHere(link);
    const name = here ? nearestObject(here, request.fieldLongSideDeg ?? DEFAULT_FIELD_DEG)?.id ?? null : null;
    if (name) update(id, { target: name });
    await scope.startViewHere(link, request.lightPollutionFilter, name ?? 'Unknown');
  }
  if (!live()) return;
  // The stack needs the mount to follow the sky for as long as it runs.
  await ensureTracking(link);
  if (!live()) return;
  await scope.startStacking(link, true);
  if (!live()) return;
  update(id, { phase: 'stacking', message: null, watch: { ...FRESH_WATCH } });
  // A view the scope cancels just after it starts would otherwise sit at Stacking until the monitor gives up, up to ninety seconds later.
  const startCheck = setTimeout(() => { void confirmStackStarted(id, link, generation); }, 5000);
  startCheck.unref();
  // A mosaic moves the mount from panel to panel, so its distance from the target is expected, not a fault: there is no baseline to
  // hold it to, and the watch keeps restoring tracking and reporting dropped frames without calling the mount moved.
  const baseline = request.mosaic !== undefined
    ? null
    : request.target ? { raDeg: request.target.raHours * 15, decDeg: request.target.decDegrees } : here;
  armStackChecks(id, link, generation, baseline);
}

/**
 * The background checks of a stack: the stack monitor, which ends the run when the stack is gone, and the watch, which turns tracking back
 * on and reports a mount that moved or a stack that stopped taking frames. Both are always on. The baseline is where the mount should stay;
 * a run taken up after a restart does not know its target, so it has none and the watch skips the mount check. They are armed again
 * by Connect after a Disconnect. Shared by a run started here and one taken up after a restart.
 */
function armStackChecks(id: string, link: ScopeLink, generation: number, watchBaseline: { raDeg: number; decDeg: number } | null): void {
  const live = (): boolean => isCurrent(id, generation);
  const arm = (): void => {
    stopWatching(id);
    const stopWatch = startWatch({ link, baseline: watchBaseline, isCurrent: live, isDawn: () => isAfterDawn(getActiveSite(), new Date()), onState: watch => update(id, { watch }) });
    const stopMonitor = startStackMonitor({
      link,
      isCurrent: live,
      // A reading that has no counts (the stack is just being stopped, or a check that was under way when it was) must not wipe the last
      // ones: they are the run's totals once it is over.
      onReading: reading => {
        if (!live() || (reading.stacked === null && reading.dropped === null)) return;
        update(id, { stack: { stacked: reading.stacked, dropped: reading.dropped } });
      },
      onEnded: at => {
        retireWatching(id);
        update(id, { running: false, phase: 'ended', message: null, endedAt: at });
        releases.get(id)?.();
        releases.delete(id);
      },
      // What was followed is gone. Say so, and take up what the telescope is doing now, so its frames are not counted as this run's.
      onReplaced: () => {
        retireWatching(id);
        update(id, { running: false, phase: 'ended', message: null, takenOver: true, endedAt: new Date().toISOString() });
        releases.get(id)?.();
        releases.delete(id);
        void adoptRunningStack(id, link, { takenOver: true });
      },
    });
    watchers.set(id, () => { stopWatch(); stopMonitor(); });
  };
  arms.set(id, arm);
  arm();
}

interface RunningView {
  state?: unknown;
  mode?: unknown;
  target_name?: unknown;
  target_type?: unknown;
  planet_correction?: unknown;
  lapse_ms?: unknown;
  Stack?: { state?: unknown; stacked_frame?: unknown; dropped_frame?: unknown; lapse_ms?: unknown; Exposure?: { exp_ms?: unknown } };
}

const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** Telescopes being looked at for a run to take up, so two looks at once do not both claim it. */
const adopting = new Set<string>();
const lastLook = new Map<string, number>();
const LOOK_EVERY_MS = 15_000;
/** When each telescope last accepted a stop from here. */
const stoppedAt = new Map<string, number>();
/**
 * How long after a stop the telescope is not looked at for a run to take up. It accepts the stop at once, then saves its picture and
 * reports the stack as working for a few seconds more; a look in that time took the stopped run up again, and the page said "Stacking"
 * until the monitor gave up on it. A stack still going after this really is running, and is shown.
 */
const STOP_SETTLE_MS = 30_000;

/**
 * Takes up a stack the telescope is running that this server has no record of: the server restarted while it imaged (the run state is only
 * in memory), or the Seestar app started it. The telescope reports everything a Stacking card needs (target, exposure, how long it has
 * run, stacked and dropped), so the run is rebuilt from that and the background checks start again. The run is not touched: this only reads.
 * Returns whether a run was taken up. It leaves alone a telescope that is running its own plan (the plan runner owns that), one this
 * server is already tracking, and one whose camera something else holds.
 */
export async function adoptRunningStack(id: string, link: ScopeLink, { takenOver = false }: { takenOver?: boolean } = {}): Promise<boolean> {
  if (nativeImagingState(id).running || adopting.has(id)) return false;
  adopting.add(id);
  try {
    const app = (await scope.readAppState(link)).result as { View?: RunningView; ViewPlan?: { state?: unknown } } | undefined;
    const view = app?.View;
    const stack = view?.Stack;
    // Between frames the scope reports the stack as `frame_complete`; a stack that is still going says `working` or that, never one of the others.
    const stackLive = stack?.state === 'working' || stack?.state === 'frame_complete';
    if (view?.state === 'working' && view.mode === 'solar_sys') return await adoptSolarView(id, link, view);
    if (view?.state !== 'working' || view.mode !== 'star' || !stackLive) return false;
    if (app?.ViewPlan?.state === 'working') {
      // The telescope is running its own plan, which the plan runner and the plan card show. A finished run left here from earlier would
      // still say "Stack stopped" over it, so a record that is over is dropped; a run this server is tracking was ruled out above.
      states.delete(id);
      return false;
    }
    // A run may have been started while the telescope was being read.
    if (nativeImagingState(id).running) return false;
    let release: () => void;
    try {
      release = claimCamera(id, 'telescope imaging');
    } catch {
      return false;
    }
    releases.set(id, release);
    const generation = (generations.get(id) ?? 0) + 1;
    generations.set(id, generation);

    let target = typeof view.target_name === 'string' ? view.target_name.trim() : '';
    if (isGenericTargetName(target)) {
      const here = await pointingHere(link);
      target = (here ? nearestObject(here, DEFAULT_FIELD_DEG)?.id : null) ?? '';
    }
    const exposureMs = finite(stack.Exposure?.exp_ms);
    const lapseMs = finite(stack.lapse_ms);
    states.set(id, {
      running: true, phase: 'stacking', message: null,
      target: target || null,
      exposureS: exposureMs === null ? null : exposureMs / 1000,
      startedAt: new Date(Date.now() - (lapseMs ?? 0)).toISOString(), endedAt: null,
      watch: { ...FRESH_WATCH },
      stack: { stacked: finite(stack.stacked_frame), dropped: finite(stack.dropped_frame) },
      planet: null,
      takenOver,
    });
    stopWatching(id);
    // The target is not known now, so the watch has no position to hold the mount to; it still restores tracking and reports dropped frames.
    armStackChecks(id, link, generation, null);
    log.info({ id, target: target || null }, '[native-imaging] took up a stack the telescope was already running');
    return true;
  } catch (err) {
    // Not connected, no key, or the telescope did not answer: nothing to take up.
    log.debug({ id, err: err instanceof Error ? err.message : err }, '[native-imaging] could not look for a running stack');
    return false;
  } finally {
    adopting.delete(id);
  }
}

/**
 * Takes up a Moon, Sun or planet view the telescope is already showing: after a restart of this server, or one the Seestar app started.
 * Without it the page shows the telescope idle and hides the planet controls while the view goes on. Called from adoptRunningStack,
 * which holds the `adopting` guard.
 */
async function adoptSolarView(id: string, link: ScopeLink, view: RunningView): Promise<boolean> {
  const name = typeof view.target_name === 'string' ? view.target_name.trim() : '';
  const type = typeof view.target_type === 'string' ? view.target_type : '';
  const body = name.toLowerCase();
  // The Moon and the Sun are not shown in Control (see HIDDEN_SOLAR_BODY_IDS): a view started in the Seestar app is left alone.
  if (isHiddenSolarBody(type) || isHiddenSolarBody(body)) return false;
  // Every solar-system view gets the close-up controls (center, zoom, picture, video), not only a planet.
  const planet = (type === 'planet' && isPlanetId(body)) || type === 'moon' || type === 'sun';
  if (nativeImagingState(id).running) return false;
  let release: () => void;
  try {
    release = claimCamera(id, 'telescope imaging');
  } catch {
    return false;
  }
  releases.set(id, release);
  const generation = (generations.get(id) ?? 0) + 1;
  generations.set(id, generation);
  const zoom = planet ? announcedZoom(link) ?? await scope.readPlanetZoom(link).catch(() => null) : null;
  const lapseMs = finite(view.lapse_ms);
  states.set(id, {
    running: true, phase: 'live', message: null,
    target: name || (type === 'moon' ? 'Moon' : type === 'sun' ? 'Sun' : null),
    exposureS: null,
    startedAt: new Date(Date.now() - (lapseMs ?? 0)).toISOString(), endedAt: null,
    watch: null,
    stack: null,
    planet: planet ? { zoom, centered: view.planet_correction === true || view.planet_correction === 1, recording: null, lastPhoto: null } : null,
  });
  armSolarMonitor(id, link, generation);
  if (planet) followPlanetSettings(id, link, generation);
  log.info({ id, target: name || type }, '[native-imaging] took up a solar-system view the telescope was already showing');
  return true;
}

/** A page is looking at an idle telescope: look for a stack to take up, at most every 15 seconds, without making the page wait. */
export function lookForRunningStack(id: string, link: ScopeLink): void {
  if (nativeImagingState(id).running) return;
  const now = Date.now();
  if (now - (stoppedAt.get(id) ?? 0) < STOP_SETTLE_MS) return;
  if (now - (lastLook.get(id) ?? 0) < LOOK_EVERY_MS) return;
  lastLook.set(id, now);
  void adoptRunningStack(id, link);
}

/** Finds `key` in an event, at the top or nested a few levels down (the scope nests settings by group), or undefined. */
function findField(value: unknown, key: string, depth = 3): unknown {
  if (typeof value !== 'object' || value === null || depth < 0) return undefined;
  const record = value as Record<string, unknown>;
  if (key in record) return record[key];
  for (const child of Object.values(record)) {
    const found = findField(child, key, depth - 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * The planet a `View` event says the telescope is now showing, or null when the event is not a planet view that is starting or running.
 * A view that is ending (`cancel`, `fail`) names the planet it was showing, so it must not count. Pure.
 */
export function planetShownBy(event: ScopeEvent): string | null {
  if (event.Event !== 'View') return null;
  const state = findField(event, 'state');
  if (typeof state === 'string' && /^(cancel|fail|failed|complete)/i.test(state)) return null;
  if (findField(event, 'mode') !== 'solar_sys' || findField(event, 'target_type') !== 'planet') return null;
  const name = findField(event, 'target_name');
  return typeof name === 'string' && isPlanetId(name.trim().toLowerCase()) ? name.trim() : null;
}

const planetZoomOf = (value: unknown): scope.PlanetZoom | null => scope.PLANET_ZOOMS.find(zoom => zoom === value) ?? null;
const correctionOf = (value: unknown): boolean | null => (value === true || value === 1 ? true : value === false || value === 0 ? false : null);

/** The zoom the scope last announced, from its newest Setting event. Preferred over `get_setting`, which read 1 on 2026-11-14 after a zoom of 4. */
function announcedZoom(link: ScopeLink): scope.PlanetZoom | null {
  return planetZoomOf(findField(link.latestEvent('Setting'), 'rtsp_roi_scale'));
}

const cameraOfName = (name: unknown): scope.SelectableCamera | null =>
  name === scope.SELECTABLE_CAMERAS.main ? 'main' : name === scope.SELECTABLE_CAMERAS.wide ? 'wide' : null;

/** The camera each telescope last said it uses. The scope announces it when it changes and does not report it when asked, so it is unknown until then. */
const selectedCameras = new Map<string, scope.SelectableCamera>();
const cameraFollowed = new WeakSet<ScopeLink>();

/** Starts listening for camera switches on this link, once. A switch made in the Seestar app then reaches the page too. */
function followSelectedCamera(id: string, link: ScopeLink): void {
  const known = cameraOfName(findField(link.latestEvent('SelectCamera'), 'selected_cam'));
  if (known && !selectedCameras.has(id)) selectedCameras.set(id, known);
  if (cameraFollowed.has(link)) return;
  cameraFollowed.add(link);
  link.on('event', (event: ScopeEvent) => {
    if (event.Event !== 'SelectCamera') return;
    const camera = cameraOfName(event.selected_cam);
    if (camera) selectedCameras.set(id, camera);
  });
}

/** The camera the telescope is on, or null when it has not said since this server connected. */
export function selectedCameraOf(id: string, link: ScopeLink): scope.SelectableCamera | null {
  followSelectedCamera(id, link);
  return selectedCameras.get(id) ?? null;
}

export async function selectNativeCamera(id: string, link: ScopeLink, camera: scope.SelectableCamera): Promise<scope.SelectableCamera> {
  followSelectedCamera(id, link);
  await scope.setSelectedCamera(link, camera);
  selectedCameras.set(id, camera);
  return camera;
}

const planetListeners = new Map<string, () => void>();
let loggedSettingEvents = 0;

/**
 * Keeps the planet controls in step with the telescope. The scope announces a changed setting with a `Setting` event to every client, so
 * a zoom or "Center on target" changed in the Seestar app shows here too, not only what this page sent.
 */
function followPlanetSettings(id: string, link: ScopeLink, generation: number): void {
  planetListeners.get(id)?.();
  const onEvent = (event: ScopeEvent): void => {
    if (!isCurrent(id, generation) || !nativeImagingState(id).planet) { stop(); return; }
    // Camera switches are logged whole (rarely, small) so the shape the Seestar app causes can be read before the page sends one.
    if (event.Event === 'SelectCamera') log.info({ id, event }, '[native-imaging] telescope announced a camera switch');
    if (event.Event !== 'Setting' && event.Event !== 'View' && event.Event !== 'SecondView') return;
    // The telescope moved on to another planet (started in the Seestar app, or by another client): the run is about that planet now,
    // so the page, the session log and its sync name the right object instead of the one the view began with.
    const shown = planetShownBy(event);
    const current = nativeImagingState(id).target;
    if (shown && shown.toLowerCase() !== (current ?? '').toLowerCase()) {
      log.info({ id, from: current, to: shown }, '[native-imaging] the telescope switched to another planet');
      update(id, { target: shown, startedAt: new Date().toISOString() });
    }
    const zoom = planetZoomOf(findField(event, 'rtsp_roi_scale'));
    const centered = correctionOf(findField(event, 'planet_correction'));
    // The first few, so the shape the firmware uses can be checked in the log; they are small and carry no credentials.
    if ((zoom !== null || centered !== null) && loggedSettingEvents < 5) {
      loggedSettingEvents++;
      log.info({ id, event }, '[native-imaging] planet setting announced by the telescope');
    }
    const change: Partial<PlanetViewState> = {};
    if (zoom !== null) change.zoom = zoom;
    if (centered !== null) change.centered = centered;
    if (Object.keys(change).length > 0) patchPlanet(id, change);
  };
  const stop = (): void => {
    link.off('event', onEvent);
    if (planetListeners.get(id) === stop) planetListeners.delete(id);
  };
  link.on('event', onEvent);
  planetListeners.set(id, stop);
}

/**
 * The Moon, the Sun and the planets use the telescope's own solar_sys view: it points itself at the body, tracks it and streams its
 * camera, with no stack and no exposure to set. The Moon and the Sun it finds itself; a planet is sent its position. The page's picture
 * comes from the live stack's get_current_img fallback.
 */
async function runSolar(
  id: string, link: ScopeLink, target: SolarBodyId, planet: { raHours: number; decDegrees: number } | null, generation: number, centerOnTarget = false,
): Promise<void> {
  const live = (): boolean => isCurrent(id, generation);
  await ensureArmOpen(link, () => { if (live()) update(id, { phase: 'arm', message: null }); });
  if (!live()) return;
  update(id, { phase: 'aiming', message: null });
  // A deep-sky stack, or a view the Seestar app started, would fight the solar view; the telescope can only show one.
  await scope.stopView(link).catch(() => undefined);
  if (!live()) return;
  if (isPlanetId(target) && planet) {
    await scope.startPlanetView(link, solarBodyName(target), planet.raHours, planet.decDegrees);
    if (!live()) return;
    // The zoom is the telescope's own setting and survives between views, so read it rather than assume the default.
    const zoom = announcedZoom(link) ?? await scope.readPlanetZoom(link).catch(() => null);
    // startPlanetView turns the correction off first, as the app does; the person's choice is applied after it. A refusal leaves the
    // view running uncorrected, and the page shows the toggle off so it can be tried again.
    const centered = centerOnTarget ? await scope.setPlanetCorrection(link, true).then(() => true, () => false) : false;
    if (!live()) return;
    update(id, { planet: { zoom, centered, recording: null, lastPhoto: null } });
    followPlanetSettings(id, link, generation);
  } else {
    // The Moon and the Sun are started as the Seestar app does: the view with no position, then the scan that finds the body. A position
    // sent here made the scope run a goto that can never plate solve on the Moon, and it ended the view itself after about 190 s.
    await scope.startSolarSystemView(link, target === 'sun' ? 'sun' : 'moon');
    if (!live()) return;
    await scope.startScanPlanet(link);
    if (!live()) return;
    // The Moon and the Sun get the same close-up controls as a planet (the Seestar app shows "Center Target" on the Moon): center, zoom,
    // picture and video. Centering is NOT sent here: on 2026-11-21 `planet_correction: 1` sent 1.7 s after a Moon start, mid-goto, was
    // followed by the telescope dropping its connections and restarting; the person turns it on from the card once the mount has stopped.
    const zoom = announcedZoom(link) ?? await scope.readPlanetZoom(link).catch(() => null);
    if (!live()) return;
    update(id, { planet: { zoom, centered: false, recording: null, lastPhoto: null, scan: 'confirm' } });
    followPlanetSettings(id, link, generation);
  }
  if (!live()) return;
  update(id, { phase: 'live', message: null });
  armSolarMonitor(id, link, generation);
}

/** Watches a Moon, Sun or planet view until the telescope ends it, then marks the run ended and lets the camera go. */
function armSolarMonitor(id: string, link: ScopeLink, generation: number): void {
  const live = (): boolean => isCurrent(id, generation);
  const arm = (): void => {
    stopWatching(id);
    const stopMonitor = startSolarViewMonitor({
      link,
      isCurrent: live,
      onEnded: at => {
        retireWatching(id);
        update(id, { running: false, phase: 'ended', message: null, endedAt: at, planet: null });
        releases.get(id)?.();
        releases.delete(id);
      },
    });
    watchers.set(id, stopMonitor);
  };
  arms.set(id, arm);
  arm();
}

/** One look soon after the start: a view the scope canceled must not be reported as stacking. */
async function confirmStackStarted(id: string, link: ScopeLink, generation: number): Promise<void> {
  if (!isCurrent(id, generation) || !nativeImagingState(id).running) return;
  try {
    const app = (await scope.readAppState(link)).result as { View?: { state?: unknown; Stack?: { state?: unknown } } } | undefined;
    const stack = typeof app?.View?.Stack?.state === 'string' ? app.View.Stack.state : null;
    const view = typeof app?.View?.state === 'string' ? app.View.state : null;
    if (stack === 'cancel' || stack === 'fail' || stack === 'failed' || view === 'cancel' || view === 'failed') {
      if (isCurrent(id, generation) && nativeImagingState(id).running) {
        fail(id, 'The telescope canceled the view before it started stacking. Stop it and try again.');
      }
    }
  } catch {
    // The run monitor keeps watching; a check that could not be made says nothing.
  }
}

/** How long a stop is given to end the stack (the telescope saves its picture first), and how often it is read. Tests shorten them. */
export const stopTiming = { settleMs: 6000, pollMs: 750 };

/** Whether the stack ended in time. A telescope that cannot be read is given the benefit of the doubt: it accepted the stop. */
async function stackEnds(link: ScopeLink): Promise<boolean> {
  const deadline = performance.now() + stopTiming.settleMs;
  for (;;) {
    let going: boolean | null = null;
    try {
      const view = ((await scope.readAppState(link)).result as { View?: RunningView } | undefined)?.View;
      going = view?.state === 'working' && (view.Stack?.state === 'working' || view.Stack?.state === 'frame_complete');
    } catch { /* read again */ }
    if (going === false) return true;
    if (performance.now() >= deadline) return going === null;
    await new Promise(resolve => setTimeout(resolve, stopTiming.pollMs));
  }
}

async function stopAndConfirm(id: string, link: ScopeLink, stacking: boolean): Promise<void> {
  if (stacking) {
    try {
      await scope.stopView(link, 'Stack');
      if (await stackEnds(link)) return;
      log.warn({ id }, '[native-imaging] the telescope accepted a stop of its stack and went on stacking; ending the whole view');
    } catch (err) {
      if (!(err instanceof ScopeLinkError && err.kind === 'command')) throw err;
      log.warn({ id, code: err.code, err: err.message }, '[native-imaging] the telescope refused to stop its stack; ending the whole view');
    }
  }
  await scope.stopView(link);
  if (await stackEnds(link)) return;
  log.warn({ id }, '[native-imaging] the telescope is still stacking after its view was stopped');
  throw new ControlError(409, 'STILL_IMAGING', 'The telescope accepted the stop but is still imaging. Press Stop All, or stop it in the Seestar app.');
}

async function readFinalCounts(id: string, link: ScopeLink): Promise<void> {
  const app = (await scope.readAppState(link).catch(() => null))?.result as { View?: RunningView } | undefined;
  const stacked = finite(app?.View?.Stack?.stacked_frame);
  const dropped = finite(app?.View?.Stack?.dropped_frame);
  const known = nativeImagingState(id).stack;
  // A stack that is gone from the reply keeps what was last read.
  if (stacked !== null || dropped !== null) update(id, { stack: { stacked: stacked ?? known?.stacked ?? null, dropped: dropped ?? known?.dropped ?? null } });
}

/**
 * Ends the imaging run. A deep-sky stack is stopped on its own and the telescope's view is left running, so the page keeps a live preview
 * as the Seestar app does; Stop all is what puts the camera away. A run still aiming, and the Moon, Sun and planet views, have no stack to
 * stop and end with the whole view. It is only recorded as stopped once the telescope has accepted the stop: if it did not, the run stays
 * marked as running with a message, so the page does not say "stopped" over a telescope that is still stacking.
 *
 * `confirm` is for the person's own Stop: it reads the telescope until the stack is really over, and ends the whole view if stopping the
 * stack alone did not do it. Stop all and the focus guard leave it off: they do not wait, and send their own steps after this one.
 */
export async function stopNativeImaging(id: string, link: ScopeLink, { confirm = false }: { confirm?: boolean } = {}): Promise<NativeImagingState> {
  // A recording that is still going would be left running on the telescope, with nothing on the page to stop it.
  if (nativeImagingState(id).planet?.recording) await scope.stopVideoRecording(link).catch(() => undefined);
  const stacking = nativeImagingState(id).phase === 'stacking';
  try {
    if (confirm) await stopAndConfirm(id, link, stacking);
    else await (stacking ? scope.stopView(link, 'Stack') : scope.stopView(link));
  } catch (err) {
    update(id, { message: 'The telescope did not confirm the stop. Try again, or stop it in the Seestar app.' });
    throw err;
  }
  stoppedAt.set(id, Date.now());
  // The monitor reads now and then, so ask once more: these are the run's totals. Only for a person's own Stop, which waits anyway.
  if (confirm && stacking) await readFinalCounts(id, link);
  // A new generation retires the background run, so its late "aim canceled" error cannot overwrite this.
  generations.set(id, (generations.get(id) ?? 0) + 1);
  retireWatching(id);
  update(id, { running: false, phase: 'stopped', message: null, endedAt: new Date().toISOString(), planet: null });
  releases.get(id)?.();
  releases.delete(id);
  return nativeImagingState(id);
}

// ─── Planet view controls ───────────────────────────────────────────────────

function requirePlanetView(id: string): PlanetViewState {
  const state = nativeImagingState(id);
  if (!state.running || !state.planet) throw new ControlError(409, 'NOT_PLANET_VIEW', 'The telescope is not showing a planet.');
  return state.planet;
}

function patchPlanet(id: string, change: Partial<PlanetViewState>): NativeImagingState {
  const current = nativeImagingState(id).planet;
  if (current) update(id, { planet: { ...current, ...change } });
  return nativeImagingState(id);
}

/** "Center on target": the telescope holds the planet in the middle of the frame. */
export async function setNativePlanetCorrection(id: string, link: ScopeLink, on: boolean): Promise<NativeImagingState> {
  requirePlanetView(id);
  // Not while the mount is still slewing to the Moon or the Sun. On 2026-11-21 `planet_correction: 1` sent 1.7 s into a Moon goto was
  // followed by the telescope dropping its connections and restarting; the Seestar app sends it only after its scan and sync. A planet
  // was run on hardware with the correction right after the start, so it is not held back.
  const target = (nativeImagingState(id).target ?? '').toLowerCase();
  if (on && (target === 'moon' || target === 'sun')) {
    const moving = await scope.readMountMoveType(link).catch(() => null);
    if (moving !== null && moving !== 'none') {
      throw new ControlError(409, 'STILL_MOVING', `The telescope is still moving to the ${nativeImagingState(id).target}. Turn on Center once it has stopped.`);
    }
    // The app's "Center Target" on the Moon syncs the mount to the body first, then turns the correction on.
    await scope.syncPlanet(link);
  }
  await scope.setPlanetCorrection(link, on);
  return patchPlanet(id, { centered: on });
}

/** The person says the Moon or Sun is in the frame: ends the scan and turns tracking on, as the app's "Yes" does. */
export async function confirmNativeScan(id: string, link: ScopeLink): Promise<NativeImagingState> {
  const planet = requirePlanetView(id);
  if (planet.scan !== 'confirm') return nativeImagingState(id);
  await scope.confirmScan(link);
  const current = nativeImagingState(id).planet;
  if (current) {
    const next = { ...current };
    delete next.scan;
    update(id, { planet: next });
  }
  return nativeImagingState(id);
}

export async function setNativePlanetZoom(id: string, link: ScopeLink, zoom: scope.PlanetZoom): Promise<NativeImagingState> {
  requirePlanetView(id);
  await scope.setPlanetZoom(link, zoom);
  return patchPlanet(id, { zoom });
}

/** One picture of the live view, saved on the telescope. */
export async function takeNativePlanetPhoto(id: string, link: ScopeLink): Promise<NativeImagingState> {
  requirePlanetView(id);
  const saved = await scope.savePlanetPhoto(link);
  return patchPlanet(id, { lastPhoto: saved });
}

export async function startNativePlanetRecording(id: string, link: ScopeLink, raw: boolean): Promise<NativeImagingState> {
  if (requirePlanetView(id).recording) throw new ControlError(409, 'ALREADY_RECORDING', 'The telescope is already recording. Stop that recording first.');
  await scope.startVideoRecording(link, raw);
  return patchPlanet(id, { recording: raw ? 'raw' : 'mp4', recordingStartedAt: new Date().toISOString() });
}

export async function stopNativePlanetRecording(id: string, link: ScopeLink): Promise<NativeImagingState> {
  if (!requirePlanetView(id).recording) throw new ControlError(409, 'NOT_RECORDING', 'The telescope is not recording.');
  await scope.stopVideoRecording(link);
  return patchPlanet(id, { recording: null, recordingStartedAt: null });
}

/** For tests. */
export function resetNativeImaging(): void {
  for (const stop of [...planetListeners.values()]) stop();
  selectedCameras.clear();
  loggedSettingEvents = 0;
  adopting.clear();
  lastLook.clear();
  stoppedAt.clear();
  requests.clear();
  states.clear();
  generations.clear();
  for (const stop of watchers.values()) stop();
  watchers.clear();
  arms.clear();
  for (const release of releases.values()) release();
  releases.clear();
}
