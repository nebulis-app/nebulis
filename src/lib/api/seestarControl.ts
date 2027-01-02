import { BASE, fetchBinary, fetchJSON } from './client';
import type { ScopeTelemetry } from './seestarScope';

/** Mirrors SeestarStatus in server/lib/seestar/controlTypes.ts. */
export interface SeestarStatus {
  checkedAt: string;
  reachable: boolean;
  error: string | null;
  name: string | null;
  mount: {
    connected: boolean;
    tracking: boolean | null;
    slewing: boolean | null;
    atPark: boolean | null;
    atHome: boolean | null;
    /** Hours, 0-24. */
    ra: number | null;
    /** Degrees, -90 to 90. */
    dec: number | null;
  };
  camera: {
    connected: boolean;
    /** ASCOM CameraStates: 0 idle, 1 waiting, 2 exposing, 3 reading, 4 download, 5 error. */
    state: number | null;
    temperatureC: number | null;
    gain: number | null;
    fanSpeed: number | null;
    dewHeaterOn: boolean | null;
  };
  focuser: { connected: boolean; position: number | null; isMoving: boolean | null };
  filterWheel: { connected: boolean; position: number | null; names: string[] };
  limits: {
    camera: {
      width: number;
      height: number;
      gainMin: number;
      gainMax: number;
      exposureMinS: number;
      exposureMaxS: number;
    } | null;
    focuserMax: number | null;
    axisMaxRate: { primary: number; secondary: number } | null;
    dewHeaterSupported: boolean;
  };
}

const base = (id: string) => `/telescopes/${encodeURIComponent(id)}/control`;

function post(id: string, path: string, body: Record<string, unknown> = {}): Promise<SeestarStatus> {
  return fetchJSON<SeestarStatus>(`${base(id)}${path}`, { method: 'POST', body: JSON.stringify(body) });
}

export const getSeestarStatus = (id: string) => fetchJSON<SeestarStatus>(`${base(id)}/status`);
export const connectSeestar = (id: string) => post(id, '/connect');
export const disconnectSeestar = (id: string) => post(id, '/disconnect');
export const slewSeestar = (id: string, ra: number, dec: number, name?: string | null) => post(id, '/slew', { ra, dec, ...(name ? { name } : {}) });
export const abortSeestar = (id: string) => post(id, '/abort');
export const parkSeestar = (id: string) => post(id, '/park');
export const unparkSeestar = (id: string) => post(id, '/unpark');
export const setSeestarTracking = (id: string, on: boolean) => post(id, '/tracking', { on });
export const nudgeSeestar = (id: string, axis: 0 | 1, rate: number, seconds: number) =>
  post(id, '/nudge', { axis, rate, seconds });
export const focusSeestar = (id: string, position: number) => post(id, '/focus', { position });
export const setSeestarGain = (id: string, gain: number) => post(id, '/gain', { gain });
export const setSeestarFilter = (id: string, position: number) => post(id, '/filter', { position });

// ---- Center on target ---------------------------------------------------------

/** Mirrors CentringState in server/lib/seestar/centring.ts. */
export interface CenteringState {
  running: boolean;
  mode: 'measure' | 'centre' | null;
  phase: 'idle' | 'slewing' | 'exposing' | 'solving' | 'done' | 'failed' | 'cancelled';
  round: number;
  maxRounds: number;
  steps: Array<{
    solved: { raDeg: number; decDeg: number };
    /** East positive: the frame center is east of the target. */
    error: { eastArcsec: number; northArcsec: number; totalArcsec: number };
  }>;
  /** Set when the job ended: whether the target is within tolerance. */
  centred: boolean | null;
  message: string | null;
  startedAt: string | null;
  /** The telescope centered with its own AutoGoto: no frames or offsets, only the stage. */
  native?: boolean;
  /** Native only: how many times the scope corrected its aim after a solve. */
  corrections?: number;
  targetName?: string | null;
  /** The newest frame it exposed, kept after the job ends. */
  frame: {
    /** Changes whenever the picture does. */
    version: number;
    at: string;
    round: number;
    /** Solved, so the ring marking the target is on the picture. */
    solved: boolean;
    /** The target falls inside the frame; null until solved. */
    targetInFrame: boolean | null;
  } | null;
}

/** The newest centering frame as a JPEG blob (the request carries the login, which an <img> src could not). */
export async function fetchCenteringPreview(id: string, marks = true): Promise<Blob> {
  const bytes = await fetchBinary(`${BASE}${base(id)}/center/preview.jpg${marks ? '' : '?marks=0'}`);
  return new Blob([bytes], { type: 'image/jpeg' });
}

export const getCentering = (id: string) => fetchJSON<CenteringState | null>(`${base(id)}/center`);

// ---- What the telescope is imaging --------------------------------------------

/** Mirrors NowImaging in server/lib/seestar/nowImaging.ts. */
export interface NowImaging {
  /** A frame landed on the telescope's share within the last couple of exposures. */
  imaging: boolean;
  /** `share`: what the telescope is writing. `position`: only the catalog object nearest where the mount points. */
  source: 'share' | 'position' | null;
  /** Catalog id to look the object up under. */
  objectId: string | null;
  /** What the telescope calls its target, e.g. "NGC 925". */
  targetName: string | null;
  session: {
    frames: number;
    integrationS: number;
    exposureS: number | null;
    filter: string | null;
    lastFrameAt: string;
    secondsSinceLastFrame: number;
  } | null;
  /** It was capturing and has been quiet for several exposures (not parked, not long over). */
  stalled?: { sinceS: number } | null;
  /** How far the mount is from the object's catalog position, arcminutes. */
  /** The last go to or start failed and the mount has not moved since. */
  aimUnconfirmed?: boolean;
  offsetArcmin: number | null;
  /** Set while the wide camera is capturing Star Trails; the card names that instead of an object. */
  wide?: { kind: 'startrails' | 'wide'; elapsedS: number | null } | null;
  /** The telescope shows the Moon, the Sun or a planet: name that, not the catalog object the mount points at. */
  solar?: { name: string } | null;
  /** `unavailable` means the share could not be read; the card says so instead of implying the scope is idle. */
  shareState?: 'ok' | 'unavailable';
}

export const getSeestarTarget = (id: string) => fetchJSON<NowImaging>(`${base(id)}/target`);

// ---- How the night is going -----------------------------------------------------

/** Mirrors SessionHealth in server/lib/seestar/sessionHealth.ts. */
export interface HealthFrame {
  name: string;
  at: string;
  starCount: number;
  /** Star size in pixels of the analyzed grid. */
  fwhm: number | null;
  elongation: number | null;
  grade: 'good' | 'fair' | 'bad';
  flags: string[];
}

export type HealthReason =
  | { code: 'focus'; percentSofter: number }
  | { code: 'clouds'; percentFewer: number }
  | { code: 'trails'; elongation: number }
  | { code: 'noStars' };

/** What went wrong in part of a finished run, and how much of the run it was. */
export interface RunReason {
  code: 'focus' | 'clouds' | 'trails';
  percentOfRun: number;
}

export interface SessionHealth {
  target: string | null;
  frames: HealthFrame[];
  /** Frames chosen for the chart that are not measured yet. */
  pending: number;
  assessment: {
    status: 'unknown' | 'good' | 'watch' | 'poor';
    reasons: HealthReason[];
    baseline: { fwhm: number | null; stars: number } | null;
    recent: { fwhm: number | null; stars: number } | null;
  };
  /** How the whole run went, for once it is over. Mirrors RunAssessment on the server; absent from an older one. */
  run?: {
    status: 'unknown' | 'good' | 'watch' | 'poor';
    reasons: RunReason[];
    baseline: { fwhm: number | null; stars: number } | null;
    /** When dawn came, if the run went on into it and the stars faded. Later frames are not graded. */
    dawnAt: string | null;
  };
  error: string | null;
}

export const getSeestarHealth = (id: string) => fetchJSON<SessionHealth>(`${base(id)}/health`);

/** Mirrors SkyConditions in server/lib/seestar/skyConditions.ts. */
export interface SkyConditions {
  siteName: string | null;
  hourAt: string;
  cloudCover: number;
  humidity: number;
  temperatureC: number;
  dewPointC: number;
  dewMarginC: number;
  dewRisk: 'none' | 'possible' | 'likely';
  windKmh: number;
  seeing: number | null;
  moon: {
    illumination: number;
    altitudeDeg: number;
    up: boolean;
    separationDeg: number | null;
    verdict: 'ok' | 'caution' | 'warning' | null;
  };
  units: { temperature: string; wind: string };
  /** When tonight's imaging dark ends. Null on a night with no dark, or from a server older than this field. */
  darkEnd?: string | null;
  timezone?: string | null;
}

export const getSeestarConditions = (id: string) => fetchJSON<SkyConditions | null>(`${base(id)}/conditions`);

/** Writes one setting from the allowlist and returns a refreshed telemetry snapshot. */
export const setScopeSetting = (id: string, key: string, value: boolean | number | string) =>
  fetchJSON<ScopeTelemetry>(`${base(id)}/settings`, { method: 'PUT', body: JSON.stringify({ key, value }) });

/** Mirrors NativeImagingState in server/lib/seestar/native/imagingService.ts. */
export interface NativeImagingState {
  running: boolean;
  phase: 'idle' | 'arm' | 'aiming' | 'stacking' | 'live' | 'stopped' | 'ended' | 'failed';
  message: string | null;
  target: string | null;
  exposureS: number | null;
  startedAt: string | null;
  endedAt: string | null;
  /** What the run watch found; null for a run with no stack to watch (the Moon, the Sun, a planet). */
  watch: NativeRunWatch | null;
  /** The telescope's own stack counters, refreshed with the run monitor. */
  stack?: { stacked: number | null; dropped: number | null } | null;
  /** Another app replaced the stack this server was following; the figures are the new one's. */
  takenOver?: boolean;
  /** Set while the telescope shows a planet: what its controls are doing. */
  planet?: PlanetViewState | null;
}

/** The Moon, the Sun and the planets the telescope can show in its own view. Mirrors SOLAR_BODY_IDS in server/lib/solarSystem.ts. */
export const SOLAR_BODY_IDS = ['moon', 'sun', 'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'] as const;
export type SolarBodyId = (typeof SOLAR_BODY_IDS)[number];
export const isSolarBodyId = (value: unknown): value is SolarBodyId => SOLAR_BODY_IDS.some(id => id === value);
/** The zoom steps of a planet's live stream. */
export const PLANET_ZOOMS = [1, 2, 4] as const;
export type PlanetZoom = (typeof PLANET_ZOOMS)[number];

/** Mirrors PlanetViewState in server/lib/seestar/native/imagingService.ts. */
export interface PlanetViewState {
  zoom: PlanetZoom | null;
  centered: boolean;
  recording: 'mp4' | 'raw' | null;
  /** When the running recording was started (ISO). */
  recordingStartedAt?: string | null;
  /** Where the telescope saved the last picture. */
  lastPhoto: string | null;
  /** The Moon or Sun view is scanning for the body and waits for the person to say it is in the frame. Absent for a planet. */
  scan?: 'confirm';
}

/** Mirrors WatchState in server/lib/seestar/native/watchdog.ts. */
export interface NativeRunWatch {
  checkedAt: string | null;
  offsetArcmin: number | null;
  moved: boolean;
  dropping: boolean;
  /** Dawn has come, which is why frames are dropped. Absent from an older server. */
  dawn?: boolean;
  stackEnded: boolean;
  trackingRestored: boolean;
  droppedFrames: number | null;
  stackedFrames: number | null;
}

export interface NativeImagingRequest {
  /** J2000 hours and degrees. Null starts imaging where the telescope already points. */
  target: { name: string; ra: number; dec: number } | null;
  /** The telescope's own Moon, Sun or planet view instead of a deep-sky stack. */
  solarSystem?: SolarBodyId;
  /** A Sun view is refused unless this confirms the solar filter is fitted. */
  solarFilterConfirmed?: boolean;
  exposureS: number;
  /** A native mosaic: 1.1× to 2× around the target, with a framing rotation. */
  mosaic?: { scale: number; angle: number; starMapAngle: number };
  lightPollutionFilter?: boolean;
  autofocus?: boolean;
  /** Watch the star size and refocus by itself when the focus drifts. */
  focusGuard?: boolean;
  /** Switch the dew heater on and off by itself from the site forecast while the run goes. */
  dewHeater?: boolean;
  /** Planets only: turn on "Center on target" as soon as the view starts. */
  centerOnTarget?: boolean;
}

export const getNativeImaging = (id: string) => fetchJSON<NativeImagingState>(`${base(id)}/native/imaging`);
export const startNativeImaging = (id: string, request: NativeImagingRequest) =>
  fetchJSON<NativeImagingState>(`${base(id)}/native/imaging`, { method: 'POST', body: JSON.stringify(request) });

/** Mirrors FocusGuardState in server/lib/seestar/focusGuard.ts. */
export type FocusGuardPhase = 'off' | 'collecting' | 'watching' | 'refocusing' | 'waiting' | 'stopped';
export type FocusGuardStop = 'maxRefocuses' | 'noStars' | 'focusFailed' | 'timeout' | 'stopFailed' | 'restartFailed' | 'noRequest';

/** What the guard is attached to: a run Nebulis started, or a plan the telescope runs by itself. */
export type FocusGuardMode = 'run' | 'plan';

export interface FocusGuardState {
  enabled: boolean;
  mode: FocusGuardMode;
  phase: FocusGuardPhase;
  stoppedReason: FocusGuardStop | null;
  /** The guard gave up on refocusing but started the stack again, so imaging goes on at the old focus. */
  resumed: boolean;
  baselineFwhm: number | null;
  recentFwhm: number | null;
  percentSofter: number | null;
  cloudy: boolean;
  /** Why bigger stars are not acted on: stretched stars, or no temperature change since the last focus. */
  hold: 'trails' | 'seeing' | null;
  frames: { have: number; need: number };
  refocusCount: number;
  lastRefocusAt: string | null;
  lastRefocusPercent: number | null;
  /** Whether the stars were clearly smaller after the last refocus; null until known. */
  lastRefocusHelped: boolean | null;
  attempt: number;
  nextAttemptAt: string | null;
  /** Something that keeps the guard from seeing the night: no sub-frames, frames stopped arriving, or the share cannot be read. */
  warning: 'noFrames' | 'stalled' | 'shareUnreadable' | null;
}

/** Mirrors FocusGuardConfig in server/lib/seestar/focusGuardConfig.ts. */
export interface FocusGuardConfig {
  softerPercent: number;
  confirmFrames: number;
  cooldownMin: number;
  maxRefocuses: number;
  retries: number;
  retryWaitMin: number;
  maxRecoveryMin: number;
}

export interface FocusGuardSettings {
  config: FocusGuardConfig;
  defaults: FocusGuardConfig;
  limits: Record<keyof FocusGuardConfig, { min: number; max: number }>;
}

/** Mirrors ScopeSyncConfig in server/lib/seestar/scopeSyncConfig.ts. */
export interface ScopeSyncConfig {
  syncAfterPlanTarget: boolean;
  syncAfterManualRun: boolean;
  syncSubFrames: boolean;
  keepFramesSaved: boolean;
  autoDeleteSubFrames: boolean;
}
/** Mirrors FrameSavingCheck in server/lib/seestar/native/frameSaving.ts. */
export interface FrameSavingCheck {
  at: string;
  before: 'plan' | 'mosaic' | 'run';
  outcome: 'alreadyOn' | 'turnedOn' | 'failed' | 'skipped';
  detail: string | null;
}
/** `frameSaving` is absent from an older server. */
export interface ScopeSyncSettings { config: ScopeSyncConfig; defaults: ScopeSyncConfig; frameSaving?: FrameSavingCheck | null }

/** Mirrors DewHeaterState in server/lib/seestar/dewHeater.ts. */
export type DewHeaterPhase = 'off' | 'watching' | 'manual' | 'alreadyOn';
export type DewHeaterReason = 'margin' | 'humidity' | 'lookAhead' | 'dry' | 'minOn' | 'hold';
export interface DewHeaterState {
  enabled: boolean;
  mode: 'run' | 'plan';
  phase: DewHeaterPhase;
  heaterOn: boolean | null;
  ownedByGuard: boolean;
  /** Degrees Celsius between the optics and the dew point, from the forecast. */
  marginC: number | null;
  powerPercent: number | null;
  reason: DewHeaterReason | null;
  warning: 'noWeather' | 'commandFailed' | 'batteryLow' | null;
  lastCheckAt: string | null;
}

/** Mirrors DewHeaterConfig in server/lib/seestar/dewHeaterConfig.ts. */
export interface DewHeaterConfig {
  onMarginC: number;
  offMarginC: number;
  lookAheadMin: number;
  minOnMin: number;
  batteryFloorPercent: number;
  /** Closing the arm from Nebulis switches the dew heater off afterwards. Shown in the arm card, not in the dew heater card. */
  offOnArmClose: boolean;
}
export type DewHeaterNumberKey = Exclude<keyof DewHeaterConfig, 'offOnArmClose'>;
export interface DewHeaterSettings {
  config: DewHeaterConfig;
  defaults: DewHeaterConfig;
  limits: Record<DewHeaterNumberKey, { min: number; max: number }>;
}

export const getDewHeater = (id: string) => fetchJSON<DewHeaterState>(`${base(id)}/native/dew-heater`);
export const setDewHeaterGuard = (id: string, enabled: boolean) =>
  fetchJSON<DewHeaterState>(`${base(id)}/native/dew-heater`, { method: 'POST', body: JSON.stringify({ enabled }) });
export const getDewHeaterSettings = (id: string) => fetchJSON<DewHeaterSettings>(`${base(id)}/dew-heater/settings`);
export const saveDewHeaterSettings = (id: string, change: Partial<DewHeaterConfig>) =>
  fetchJSON<DewHeaterSettings>(`${base(id)}/dew-heater/settings`, { method: 'PUT', body: JSON.stringify(change) });
export const resetDewHeaterSettings = (id: string) =>
  fetchJSON<DewHeaterSettings>(`${base(id)}/dew-heater/settings/reset`, { method: 'POST', body: JSON.stringify({}) });

export const getFocusGuard = (id: string) => fetchJSON<FocusGuardState>(`${base(id)}/native/focus-guard`);
export const setFocusGuard = (id: string, enabled: boolean) =>
  fetchJSON<FocusGuardState>(`${base(id)}/native/focus-guard`, { method: 'POST', body: JSON.stringify({ enabled }) });
export const getFocusGuardSettings = (id: string) => fetchJSON<FocusGuardSettings>(`${base(id)}/focus-guard/settings`);
export const saveFocusGuardSettings = (id: string, change: Partial<FocusGuardConfig>) =>
  fetchJSON<FocusGuardSettings>(`${base(id)}/focus-guard/settings`, { method: 'PUT', body: JSON.stringify(change) });
export const resetFocusGuardSettings = (id: string) =>
  fetchJSON<FocusGuardSettings>(`${base(id)}/focus-guard/settings/reset`, { method: 'POST', body: JSON.stringify({}) });

export const stopNativeImaging = (id: string) =>
  fetchJSON<NativeImagingState>(`${base(id)}/native/imaging/stop`, { method: 'POST', body: JSON.stringify({}) });

// ─── Moon, Sun and planets ──────────────────────────────────────────────────

/** A solar system body a search named, with where it is now. `ra` is J2000 hours and `dec` J2000 degrees, like a catalog result. */
export interface SolarSearchResult {
  id: SolarBodyId;
  name: string;
  kind: 'moon' | 'sun' | 'planet';
  ra: number;
  dec: number;
  /** Null when the active observing site has no position. */
  altitudeDeg: number | null;
  azimuthDeg: number | null;
  magnitude: number | null;
}

export const searchSolarSystem = (id: string, query: string) =>
  fetchJSON<{ results: SolarSearchResult[]; locationSet: boolean }>(`${base(id)}/solar-system?q=${encodeURIComponent(query)}`);

/** The telescope's two cameras: the main telephoto and the wide field. */
export type TelescopeCamera = 'main' | 'wide';
export const TELESCOPE_CAMERAS: readonly TelescopeCamera[] = ['main', 'wide'];

/** The camera the telescope last announced, or null when it has not said since the server connected. */
export const getTelescopeCamera = (id: string) => fetchJSON<{ camera: TelescopeCamera | null }>(`${base(id)}/native/camera`);
export const setTelescopeCamera = (id: string, camera: TelescopeCamera) =>
  fetchJSON<{ camera: TelescopeCamera | null }>(`${base(id)}/native/camera`, { method: 'POST', body: JSON.stringify({ camera }) });

const planetPost = (id: string, path: string, body: unknown) =>
  fetchJSON<NativeImagingState>(`${base(id)}/native/planet/${path}`, { method: 'POST', body: JSON.stringify(body) });

/** "Center on target": the telescope keeps the planet in the middle of the frame. */
export const setPlanetCentered = (id: string, on: boolean) => planetPost(id, 'correction', { on });
/** "Yes, it is in the frame" for the Moon or Sun scan: ends the scan and turns tracking on. */
export const confirmPlanetScan = (id: string) => planetPost(id, 'scan/confirm', {});
export const setPlanetZoom = (id: string, scale: PlanetZoom) => planetPost(id, 'zoom', { scale });
/** Saves one picture of the live view on the telescope. */
export const takePlanetPhoto = (id: string) => planetPost(id, 'photo', {});
export const startPlanetRecording = (id: string, raw: boolean) => planetPost(id, 'recording', { action: 'start', raw });
export const stopPlanetRecording = (id: string) => planetPost(id, 'recording', { action: 'stop' });
export const getScopeSyncSettings = (id: string) => fetchJSON<ScopeSyncSettings>(`${base(id)}/sync-settings`);
export const saveScopeSyncSettings = (id: string, change: Partial<ScopeSyncConfig>) =>
  fetchJSON<ScopeSyncSettings>(`${base(id)}/sync-settings`, { method: 'PUT', body: JSON.stringify(change) });
