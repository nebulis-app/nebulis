/**
 * Everything the telescope will do when asked over its own control channel (port 4700), one function per job, in plain terms.
 *
 * Message shapes are the ones measured on real devices and written up in the native control contract; nothing here is
 * copied from another project. A shape marked UNVERIFIED in the contract has not been seen working on our telescope yet, so the
 * Control page must not depend on it until the hardware checklist has covered it.
 *
 * Two kinds of function: a plain request (a read, a setting) returns the scope's reply, and a job (a goto, an autofocus) returns an
 * `OperationResult` once the scope's event says how it ended.
 */
import type { ScopeLink, ScopeReply } from '../scopeLink.js';
import { ControlError } from '../controlTypes.js';
import { runOperation, type OperationResult } from './operation.js';
import { precessFromJ2000, precessToJ2000 } from '../../precession.js';
import { log } from '../../logger.js';

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/**
 * Limits asked for here too, so a bad value never leaves the server. The focuser's low end is 0: seestarpy documents 1200 to 2600, but a
 * real S50 Pro (firmware 9.75) reports a focus position of 996, so a floor of 1200 would move it on every command.
 */
export const FOCUSER_RANGE = { min: 0, max: 2600 } as const;
export const NUDGE_LIMITS = { speedMax: 1500, secondsMax: 10 } as const;

/** What the exposure for stacking may be, in seconds. 2 and 5 only on a telescope in expert mode. */
export const STACK_EXPOSURES_S = [10, 20, 30, 60] as const;
export const STACK_EXPOSURES_EXPERT_S = [2, 5, 10, 20, 30, 60] as const;

/** Filter wheel positions as the scope numbers them. */
export const WHEEL = { dark: 0, open: 1, narrow: 2 } as const;

/** The stages a view can be stopped at. `null` ends the whole view. */
export type ViewStage = 'ContinuousExposure' | 'Stack' | 'DarkLibrary' | 'AutoGoto' | 'AutoFocus' | 'PlateSolve' | 'ScopeGoto';

const MINUTE = 60_000;

// ─── Coordinates ─────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The scope's own channel speaks coordinates of the date (what ASCOM calls EquatorialSystem 1, "JNow"), not J2000: its go to, its view, its
 * plan and its position readout all use them. Nebulis holds catalog positions at J2000, so every position crossing to or from the scope is
 * converted here, at the one boundary, and nothing above this file thinks about it. Sent as-is, a go to lands about 20 arcminutes off in
 * 2026, which was measured on an S50 as NGC 891 sitting that far from the middle of a frame the scope believed was centered.
 */
export function toScopeCoordinates(raHours: number, decDegrees: number, now: Date = new Date()): [number, number] {
  const p = precessFromJ2000({ ra: raHours, dec: decDegrees }, now);
  return [p.ra, p.dec];
}

/** A position as the scope reports it, back to J2000. */
export function fromScopeCoordinates(raHours: number, decDegrees: number, now: Date = new Date()): { raHours: number; decDegrees: number } {
  const p = precessToJ2000({ ra: raHours, dec: decDegrees }, now);
  return { raHours: p.ra, decDegrees: p.dec };
}

// ─── Mount ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Raises the arm to the horizontal. The scope will not slew to anything from the folded position. */
export function openArm(link: ScopeLink): Promise<OperationResult> {
  return runOperation(link, { start: () => link.request('scope_move_to_horizon'), terminal: 'ScopeMoveToHorizon', timeoutMs: 2 * MINUTE });
}

/** Folds the arm, in EQ or alt-az mode. */
export function foldArm(link: ScopeLink, eqMode: boolean): Promise<OperationResult> {
  log.info({ equ_mode: eqMode }, '[scope] scope_park');
  return runOperation(link, { start: () => link.request('scope_park', { equ_mode: eqMode }), terminal: 'ScopeHome', timeoutMs: 2 * MINUTE });
}

/** Slews to J2000 coordinates (RA in hours, Dec in degrees) and waits until the mount has arrived. */
export function gotoCoordinates(link: ScopeLink, raHours: number, decDegrees: number): Promise<OperationResult> {
  return runOperation(link, {
    start: () => link.request('scope_goto', toScopeCoordinates(raHours, decDegrees)),
    terminal: 'ScopeGoto',
    timeoutMs: 3 * MINUTE,
    cleanup: () => stopView(link, 'ScopeGoto'),
  });
}

/** Tells the mount that it is pointing at these coordinates, without moving it. */
export const syncCoordinates = (link: ScopeLink, raHours: number, decDegrees: number): Promise<ScopeReply> =>
  link.request('scope_sync', toScopeCoordinates(raHours, decDegrees));

export const setTracking = (link: ScopeLink, on: boolean): Promise<ScopeReply> => link.request('scope_set_track_state', on);

/**
 * A short joystick move. `angle` is in degrees (0 right, 90 up, 180 left, 270 down), `speed` up to 1500 (240 is about one degree a
 * second) and `seconds` up to 10. Values outside that are clamped, not sent.
 */
export function nudge(link: ScopeLink, angleDeg: number, speed: number, seconds: number): Promise<ScopeReply> {
  const angle = ((Math.round(angleDeg) % 360) + 360) % 360;
  return link.request('scope_speed_move', {
    speed: Math.min(NUDGE_LIMITS.speedMax, Math.max(0, Math.round(speed))),
    angle,
    dur_sec: Math.min(NUDGE_LIMITS.secondsMax, Math.max(0, Math.round(seconds))),
  });
}

export interface MountPosition { raHours: number | null; decDegrees: number | null }

export async function readPosition(link: ScopeLink): Promise<MountPosition> {
  const reply = await link.request('scope_get_equ_coord', undefined, { idempotent: true });
  const r = (reply.result ?? {}) as Record<string, unknown>;
  const ra = num(r.ra);
  const dec = num(r.dec);
  // Reported in the scope's coordinates of the date; every caller holds J2000.
  return ra === null || dec === null ? { raHours: ra, decDegrees: dec } : fromScopeCoordinates(ra, dec);
}

// ─── View, stacking and solving ────────────────────────────────────────────────────────────────────────────────

export interface ViewRequest {
  raHours: number;
  decDegrees: number;
  /** Also the folder name on the telescope. */
  targetName: string;
  lightPollutionFilter: boolean;
  mode?: 'star' | 'sun';
  /** A native mosaic: the telescope lays out and overlaps the panels itself. */
  mosaic?: { scale: number; angle: number; starMapAngle: number };
}

/**
 * Points at a target and starts the live view: the telescope slews, plate solves and corrects until it is on target (its AutoGoto), then
 * keeps exposing. The result says how the go to and the solving ended; the view itself carries on after it.
 */
export function startView(link: ScopeLink, view: ViewRequest, onProgress?: (event: import('../scopeLink.js').ScopeEvent) => void): Promise<OperationResult> {
  return runOperation(link, {
    start: () => link.request('iscope_start_view', {
      mode: view.mode ?? 'star',
      target_ra_dec: toScopeCoordinates(view.raHours, view.decDegrees),
      target_name: view.targetName,
      lp_filter: view.lightPollutionFilter,
      ...(view.mosaic === undefined ? {} : { mosaic: { scale: view.mosaic.scale, angle: view.mosaic.angle, star_map_angle: view.mosaic.starMapAngle } }),
    }),
    terminal: 'AutoGoto',
    watch: new Set(['AutoGoto', 'AutoGotoStep', 'ScopeGoto', 'PlateSolve']),
    onProgress,
    timeoutMs: 5 * MINUTE,
    cleanup: () => stopView(link, 'AutoGoto'),
  });
}

/** Starts the live view where the telescope already points, without a go to. */
export const startViewHere = (link: ScopeLink, lightPollutionFilter = false, targetName = 'Unknown'): Promise<ScopeReply> =>
  link.request('iscope_start_view', { mode: 'star', target_ra_dec: [null, null], target_name: targetName, lp_filter: lightPollutionFilter });

/**
 * The telescope's own Moon or Sun view, started exactly as the Seestar app starts it (captured from the iPhone app, fw 9.75, 2026-11-21):
 * no position and no other fields. The view opens but the telescope does not move; `startScanPlanet` is what makes it find the body.
 * Sending a position made the scope run a plate-solve goto that can never solve on the Moon, and after about 190 s it ended the whole
 * view and fell back to its deep-sky mode.
 */
export const startSolarSystemView = (link: ScopeLink, target: 'moon' | 'sun'): Promise<ScopeReply> =>
  link.request('iscope_start_view', {
    mode: 'solar_sys',
    target_name: target === 'moon' ? 'Moon' : 'Sun',
    target_type: target,
  });

/** The app's "GoTo the Moon": the telescope scans the sky for the body and points itself at it. */
export const startScanPlanet = (link: ScopeLink): Promise<ScopeReply> => link.request('start_scan_planet');

/** The app's "Yes, it is in the frame": ends the scan and turns tracking on. */
export async function confirmScan(link: ScopeLink): Promise<void> {
  await link.request('clear_app_state', { name: 'ScanSun' });
  await setTracking(link, true);
}

/** Part of the app's "Center Target" on the Moon, sent before the correction: tells the mount it is pointing at the body. */
export const syncPlanet = (link: ScopeLink): Promise<ScopeReply> => link.request('scope_sync_planet');

// ─── Planet view ─────────────────────────────────────────────────────────────────────────────────────────────
// Every shape below was captured from the Seestar app (iPhone, firmware 9.75) while it showed Jupiter, 2026-11-07.

/** The zoom steps of the planet view's live stream (`rtsp_roi_scale`). 2 and 4 were seen sent by the app; 1 is the scope's own default. */
export const PLANET_ZOOMS = [1, 2, 4] as const;
export type PlanetZoom = (typeof PLANET_ZOOMS)[number];

/**
 * A planet, in the telescope's own planet view: it goes there, tries to plate solve (which always fails on a planet, there are no stars to
 * match, and the view carries on regardless), then streams its camera. Unlike the Moon and the Sun, the app sends the planet's position,
 * in coordinates of the date, so the caller works it out. The app resets the correction first and the view is stopped before this.
 */
export async function startPlanetView(link: ScopeLink, name: string, raHours: number, decDegrees: number): Promise<ScopeReply> {
  await setPlanetCorrection(link, false);
  return link.request('iscope_start_view', { target_ra_dec: [raHours, decDegrees], target_type: 'planet', mode: 'solar_sys', target_name: name });
}

/** The two cameras the Seestar app switches between. The telescope names them by view: the telephoto is `View`, the wide field `SecondView`. */
export const SELECTABLE_CAMERAS = { main: 'View', wide: 'SecondView' } as const;
export type SelectableCamera = keyof typeof SELECTABLE_CAMERAS;

/** Switches the camera the telescope shows and images with, as the app's camera button does (captured: it announces `SelectCamera` after). */
export const setSelectedCamera = (link: ScopeLink, camera: SelectableCamera): Promise<ScopeReply> => changeSettings(link, { selected_cam: SELECTABLE_CAMERAS[camera] });

/** "Center on target": the telescope keeps correcting its pointing to hold the planet in the middle. */
export const setPlanetCorrection = (link: ScopeLink, on: boolean): Promise<ScopeReply> => changeSettings(link, { planet_correction: on ? 1 : 0 });

export const setPlanetZoom = (link: ScopeLink, scale: PlanetZoom): Promise<ScopeReply> => changeSettings(link, { rtsp_roi_scale: scale });

/** The zoom the telescope is at, or null when it does not say. */
export async function readPlanetZoom(link: ScopeLink): Promise<PlanetZoom | null> {
  const settings = (await readSettings(link)).result as Record<string, unknown> | undefined;
  const scale = settings?.rtsp_roi_scale;
  return PLANET_ZOOMS.find(zoom => zoom === scale) ?? null;
}

/** Saves one picture of the live view on the telescope. Answers with where it put it, such as `MyWorks/Planetary_photo/…-Jupiter.jpg`. */
export async function savePlanetPhoto(link: ScopeLink): Promise<string | null> {
  const result = await runOperation(link, { start: () => link.request('save_image'), terminal: 'SaveImage', timeoutMs: 30_000 });
  if (result.state !== 'complete') throw new ControlError(409, 'SAVE_FAILED', result.error ?? 'The telescope did not confirm that it saved the picture.');
  const name = result.event?.fullname;
  return typeof name === 'string' && name !== '' ? name : null;
}

/** Records the live view on the telescope: an mp4, or the raw frames. */
export const startVideoRecording = (link: ScopeLink, raw: boolean): Promise<ScopeReply> => link.request('start_record_avi', { raw });

/** Ends the recording and clears the telescope's record of it, as the app does, so the next one starts clean. */
export async function stopVideoRecording(link: ScopeLink): Promise<void> {
  await link.request('stop_record_avi');
  await link.request('clear_app_state', { name: 'AviRecord' }).catch(() => undefined);
}

/** Starts stacking what the view is exposing. `restart` throws away the stack so far. */
export const startStacking = (link: ScopeLink, restart = false): Promise<ScopeReply> => link.request('iscope_start_stack', { restart });

/** Ends the view, or only one stage of it. */
export const stopView = (link: ScopeLink, stage: ViewStage | null = null): Promise<ScopeReply> => link.request('iscope_stop_view', { stage });

export const startSolve = (link: ScopeLink): Promise<ScopeReply> => link.request('start_solve');
export const stopSolve = (link: ScopeLink): Promise<ScopeReply> => link.request('stop_solve');
export const startDarkLibrary = (link: ScopeLink): Promise<ScopeReply> => link.request('start_create_dark');
export const stopDarkLibrary = (link: ScopeLink): Promise<ScopeReply> => link.request('stop_create_dark');

// ─── Focus, filter wheel, camera ─────────────────────────────────────────────────────────────────────────────

/**
 * The telescope's own autofocus: it sweeps the focuser, measures star size at each stop and moves to the best. A view must already be
 * running, or it fails with code 279 (no star). Takes about 25 to 45 seconds.
 */
export function autofocus(link: ScopeLink): Promise<OperationResult> {
  return runOperation(link, {
    start: () => link.request('start_auto_focuse'),
    terminal: 'AutoFocus',
    watch: new Set(['AutoFocus', 'FocuserMove']),
    timeoutMs: 3 * MINUTE,
    cleanup: () => cancelAutofocus(link),
  });
}

export const cancelAutofocus = (link: ScopeLink): Promise<ScopeReply> => link.request('stop_auto_focuse');

export function moveFocuser(link: ScopeLink, position: number): Promise<ScopeReply> {
  const step = Math.min(FOCUSER_RANGE.max, Math.max(FOCUSER_RANGE.min, Math.round(position)));
  return link.request('move_focuser', { step, ret_step: true });
}

export async function readFocuser(link: ScopeLink): Promise<number | null> {
  const reply = await link.request('get_focuser_position', undefined, { idempotent: true });
  return num(reply.result);
}

export const setFilterWheel = (link: ScopeLink, position: number): Promise<ScopeReply> => link.request('set_wheel_position', [position]);

/** Gain 0 to 300. Below 80 the sensor runs in low-gain mode and from 80 up in high-gain mode. */
export const setGain = (link: ScopeLink, gain: number): Promise<ScopeReply> => link.request('set_control_value', ['gain', Math.round(gain)]);

// ─── Settings ──────────────────────────────────────────────────────────────────────────────────────────────

/** Writes one or more of the telescope's own settings (the keys `get_setting` returns). */
export const changeSettings = (link: ScopeLink, settings: Record<string, unknown>): Promise<ScopeReply> => {
  // Every write to the telescope's settings is logged, so a setting that changed behind the owner's back can be traced to Nebulis or ruled out.
  log.info({ settings }, '[scope] set_setting');
  return link.request('set_setting', settings);
};

/**
 * Writes settings named the way the page reads them. The telemetry flattens the telescope's nested reply to dotted keys, so a dotted key
 * here is put back into the nested shape `set_setting` expects (`stack.save_discrete_frame` becomes `{ stack: { save_discrete_frame } }`).
 */
export function setSettings(link: ScopeLink, changes: Record<string, boolean | number | string>): Promise<ScopeReply> {
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(changes)) {
    const parts = key.split('.');
    let node = body;
    for (let i = 0; i < parts.length - 1; i++) {
      const next = node[parts[i]];
      if (typeof next !== 'object' || next === null) node[parts[i]] = {};
      node = node[parts[i]] as Record<string, unknown>;
    }
    node[parts[parts.length - 1]] = value;
  }
  return changeSettings(link, body);
}

/** The exposure for each frame of the stack, in seconds. */
export const setStackExposure = (link: ScopeLink, seconds: number): Promise<ScopeReply> =>
  changeSettings(link, { exp_ms: { stack_l: Math.round(seconds * 1000) } });

export const setDither = (link: ScopeLink, dither: { enable: boolean; pixels?: number; everyFrames?: number }): Promise<ScopeReply> =>
  changeSettings(link, { stack_dither: { enable: dither.enable, ...(dither.pixels === undefined ? {} : { pix: dither.pixels }), ...(dither.everyFrames === undefined ? {} : { interval: dither.everyFrames }) } });

/** Focus again by itself after every go to. */
export const setAutofocusAfterGoto = (link: ScopeLink, on: boolean): Promise<ScopeReply> => changeSettings(link, { auto_af: on });

/** What the mount is doing (`none` when it is still), or null when the telescope does not say. */
export async function readMountMoveType(link: ScopeLink): Promise<string | null> {
  const reply = await link.request('get_device_state', { keys: ['mount'] }, { idempotent: true });
  const mount = (reply.result as { mount?: { move_type?: unknown } } | undefined)?.mount;
  return typeof mount?.move_type === 'string' ? mount.move_type : null;
}

export const readSettings = (link: ScopeLink): Promise<ScopeReply> => link.request('get_setting', undefined, { idempotent: true });
export const readViewState = (link: ScopeLink): Promise<ScopeReply> => link.request('get_view_state', undefined, { idempotent: true });
export const readAppState = (link: ScopeLink): Promise<ScopeReply> => link.request('iscope_get_app_state', undefined, { idempotent: true });

/**
 * Sets the telescope's clock. The firmware's `pi_get_time` reports `year, mon, day, hour, min, sec, time_zone`; the setter uses the
 * same field names. UNVERIFIED on hardware: if the firmware refuses it, the page shows the refusal and nothing else changes.
 */
export interface ScopeClock {
  year: number; month: number; day: number; hour: number; minute: number; second: number; timeZone: string;
}

export const setClock = (link: ScopeLink, clock: ScopeClock): Promise<ScopeReply> =>
  link.request('pi_set_time', {
    year: clock.year, mon: clock.month, day: clock.day,
    hour: clock.hour, min: clock.minute, sec: clock.second, time_zone: clock.timeZone,
  });

export const setObserverLocation = (link: ScopeLink, latitude: number, longitude: number): Promise<ScopeReply> =>
  link.request('set_user_location', { lat: latitude, lon: longitude, force: true });

// ─── Plans ──────────────────────────────────────────────────────────────────────────────────────────────────

/** The firmware's native mosaic framing: one target whose field is scaled up, not a list of panels. */
export interface PlanMosaic {
  /** The Seestar app's field multiplier, 1.1 to 2.0 in steps of 0.1. */
  scale: number;
  /** Framing rotation, degrees. */
  angle: number;
  /** The sky orientation the app computes; the web sends 0 (north-up). */
  starMapAngle: number;
}

export interface PlanTarget {
  /** Unique within the plan. The telescope's own app uses ten digits (a Unix time in seconds). */
  targetId: number;
  name: string;
  raHours: number;
  decDegrees: number;
  lightPollutionFilter: boolean;
  /** Minutes after local midnight, on the telescope's clock. */
  startMinute: number;
  durationMinutes: number;
  /** Set for a native mosaic block; the scope does the panel layout and overlap itself. */
  mosaic?: PlanMosaic;
}

export interface PlanOptions {
  /** Focus again at every target (the plan's own `plan_target_af`). */
  autofocusEachTarget: boolean;
  /** Fold the arm and park when the plan ends (`viewplan_gohome`). */
  goHomeWhenDone: boolean;
}

/** The firmware's own plan: it keeps the list and runs it without us. `date` is the telescope's local date as yyyy.MM.dd. */
export function sendPlan(link: ScopeLink, name: string, date: string, targets: PlanTarget[], options: PlanOptions = { autofocusEachTarget: false, goHomeWhenDone: false }): Promise<ScopeReply> {
  return link.request('set_view_plan', {
    plan_name: name,
    update_time_seestar: date,
    plan_target_af: options.autofocusEachTarget,
    viewplan_gohome: options.goHomeWhenDone,
    list: targets.map(t => ({
      target_id: t.targetId,
      target_name: t.name,
      alias_name: t.name,
      // A plan holds J2000, unlike the live commands above: the Seestar app's own saved plans carry catalog J2000 values, and a plan
      // sent in the date's coordinates landed about 20 arcminutes off its targets (seen on Bode's Galaxy, 2026-11-14).
      target_ra_dec: [t.raHours, t.decDegrees],
      lp_filter: t.lightPollutionFilter,
      // The telescope refuses a plan whose targets carry no camera ("fail to operate"). Its own app sends "tele" for the main camera.
      camera_mode: 'tele',
      start_min: t.startMinute,
      duration_min: t.durationMinutes,
      ...(t.mosaic === undefined ? {} : {
        mosaic: { scale: t.mosaic.scale, angle: t.mosaic.angle, star_map_angle: t.mosaic.starMapAngle },
      }),
    })),
  });
}

export const stopPlan = (link: ScopeLink): Promise<ScopeReply> => link.request('stop_func', { name: 'ViewPlan' });
