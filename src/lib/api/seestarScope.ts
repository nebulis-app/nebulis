import { BASE, authHeaders, errorMessage, fetchBinary, fetchJSON } from './client';

/** Mirrors ConnectionKeyStatus in server/lib/seestar/connectionKey.ts. The key itself never reaches the browser. */
export interface ConnectionKeyStatus {
  present: boolean;
  fingerprint: string | null;
  savedAt: string | null;
  /** This browser runs on the server's own computer, so the server can look in its Downloads folder. Only on the status read. */
  sameComputer?: boolean;
}

/** Mirrors ScopeState in server/lib/seestar/scopeControl.ts. */
export interface ScopeState {
  model: string | null;
  firmware: string | null;
  serial: string | null;
  battery: {
    percent: number | null;
    chargerStatus: string | null;
    charging: boolean | null;
    temperatureC: number | null;
    overTemperature: boolean | null;
  };
  armClosed: boolean | null;
  eqMode: boolean | null;
  tracking: boolean | null;
}

export type PolarAlignStep =
  | 'starting'
  | 'moving-first'
  | 'solving-first'
  | 'moving-second'
  | 'solving-second'
  | 'solving-third'
  | 'measuring';

/** Mirrors PolarAlignState in server/lib/seestar/polarAlign.ts. */
export interface PolarAlignState {
  phase: 'idle' | 'running' | 'done' | 'failed' | 'cancelled';
  step: PolarAlignStep | null;
  error: { totalDeg: number; azimuthDeg: number; altitudeDeg: number; totalArcsec: number | null } | null;
  message: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export const POLAR_ALIGN_BANDS = [2, 3, 4] as const;

const keyBase = '/seestar/connection-key';
const scopeBase = (id: string) => `/telescopes/${encodeURIComponent(id)}/scope`;

export interface ScopeCameraFacts {
  chipWidth: number | null;
  chipHeight: number | null;
  pixelSizeUm: number | null;
  focalLengthMm: number | null;
  fNumber: number | null;
  debayer: string | null;
  hotPixelCount: number | null;
  gain: number | null;
}

export interface ScopeFocuserFacts {
  state: string | null;
  position: number | null;
  max: number | null;
}

export interface ScopeStorageVolume {
  name: string;
  state: string | null;
  totalMb: number | null;
  freeMb: number | null;
  usedPercent: number | null;
}

export interface ScopeEvent {
  at: string;
  event: string;
  state: string | null;
  detail: string | null;
}

/** Mirrors ScopeTelemetry in server/lib/seestar/telemetry.ts: everything the scope reports, in one snapshot. */
export interface ScopeTelemetry {
  readAt: string;
  device: {
    name: string | null;
    model: string | null;
    firmware: string | null;
    system: string | null;
    focalLengthMm: number | null;
    fNumber: number | null;
    capabilities: string[];
  };
  power: {
    batteryPercent: number | null;
    chargerStatus: string | null;
    charging: boolean | null;
    cpuTempC: number | null;
    batteryTempC: number | null;
    batteryTempState: string | null;
    overTemp: boolean | null;
    /** Server-side estimate of minutes left, which outlives a page reload. */
    minutesLeft?: number | null;
    /** How much server history the estimate uses, in minutes. */
    trendMinutes?: number | null;
  };
  network: { signalDbm: number | null; frequencyMhz: number | null; band: string | null };
  storage: { volumes: ScopeStorageVolume[]; current: string | null; usbConnected: boolean | null };
  mount: { armClosed: boolean | null; eqMode: boolean | null; tracking: boolean | null; moveType: string | null };
  pointing: { raHours: number | null; decDeg: number | null; altDeg: number | null; azDeg: number | null };
  tilt: { x: number | null; y: number | null; z: number | null; angleDeg: number | null };
  cameras: { main: ScopeCameraFacts | null; wide: ScopeCameraFacts | null };
  focusers: { main: ScopeFocuserFacts | null; wide: ScopeFocuserFacts | null };
  filterWheel: { names: string[]; position: number | null; exposureSec: number[] };
  solve: {
    /** When this server first saw this result. */
    at: string | null;
    state: string | null;
    raHours: number | null;
    decDeg: number | null;
    fovShortDeg: number | null;
    fovLongDeg: number | null;
    focalLengthMm: number | null;
    angleDeg: number | null;
    stars: number | null;
  } | null;
  polar: { at: string | null; state: string | null; totalDeg: number | null; azimuthDeg: number | null; altitudeDeg: number | null; durationMs: number | null } | null;
  activity: {
    working: string[]; stages?: string[]; viewMode: string | null; viewState: string | null;
    /** The telescope's own stack, while it has one. Mirrors `activity.stack` in server/lib/seestar/telemetry.ts. */
    stack?: { state: string | null; stackedFrames: number | null; droppedFrames: number | null; exposureSec: number | null; elapsedSec: number | null; target: string | null } | null;
    /** The wide camera's own view, where Star Trails and Milky Way run. */
    secondView?: { mode: string | null; state: string | null; stages: string[]; fields: Record<string, string | number | boolean> };
  };
  clock: { iso: string | null; timeZone: string | null; driftSeconds: number | null };
  location: { latitude: number | null; longitude: number | null };
  settings: Array<{ key: string; value: string | number | boolean }>;
  events: ScopeEvent[];
}

export const getScopeTelemetry = (id: string) => fetchJSON<ScopeTelemetry>(`${scopeBase(id)}/telemetry`);

/** Mirrors StorageForecast in server/lib/seestar/storageForecast.ts: minutes of imaging the telescope's storage has left. */
export interface StorageForecast {
  freeMb: number | null;
  mbPerMinute: number | null;
  /** Counted from the 1 GB below which the telescope stops saving. 0 at or under it. */
  minutesLeft: number | null;
  basis: 'history' | 'estimate';
  sessions: number;
}

export const getStorageForecast = (id: string, exposureS?: number) =>
  fetchJSON<StorageForecast>(`${scopeBase(id)}/storage-forecast${exposureS ? `?exposureS=${exposureS}` : ''}`);

/** Sets the telescope's clock to now in the zone it already reports, and returns the refreshed snapshot. */
export const syncScopeClock = (id: string) => fetchJSON<ScopeTelemetry>(`${scopeBase(id)}/time`, { method: 'POST', body: JSON.stringify({}) });

/** Sends the active site's position to the telescope, for its own pointing and planning. */
export const sendScopeLocation = (id: string) => fetchJSON<ScopeTelemetry>(`${scopeBase(id)}/location`, { method: 'POST', body: JSON.stringify({}) });

export type LogReason = 'capture' | 'plan' | 'manual';

/** Mirrors LogSessionSummary in server/lib/seestar/scopeLogStore.ts. */
export interface ScopeLogSession {
  id: string;
  telescopeId: string;
  night: string;
  startedAt: string;
  endedAt: string | null;
  reason: LogReason;
  target: string | null;
  samples: number;
  durationS: number;
  startBattery: number | null;
  endBattery: number | null;
  minBattery: number | null;
  pluggedIn: boolean;
  maxCpuTempC: number | null;
  minSignalDbm: number | null;
  minFreeMb: number | null;
  /** Where it took place: the observing site Nebulis was using, or the telescope's own position. Null for sessions logged before this was kept. */
  latitude: number | null;
  longitude: number | null;
  siteName: string | null;
  /** The scope's last polar alignment as it stood at the first reading, and when it was made. Null when it had none. */
  polarTotalDeg: number | null;
  polarAzimuthDeg: number | null;
  polarAltitudeDeg: number | null;
  polarAt: string | null;
  /** The run's own figures. Null for sessions logged before they were kept. */
  exposureS: number | null;
  framesStacked: number | null;
  framesDropped: number | null;
  /** The filter the telescope's wheel was on at the session's first reading ("LP", "IRCUT"), or null for an older session. */
  filterName?: string | null;
  /** The file name of the kept stack picture; null when no page showed the stack during the session. */
  picture: string | null;
  /** Star health as measured during the session; null when nobody was watching it. */
  health: ScopeSessionHealth | null;
  healthFrames: Array<{ at: string; fwhm: number | null; starCount: number; elongation: number | null }>;
  /** The library object the session is about, whether the library has it, and where its picture loads from. */
  objectId: string | null;
  inLibrary: boolean;
  /** Whether files of the object came in since the session began. Absent from an older server. */
  syncedSince?: boolean;
  pictureUrl: string | null;
  /** Sub-frames the library holds for the object inside the session's time window, and their exposure. Worked out by the server for a finished session with no figures of its own; null when there are none, absent from an older server. */
  libraryFrames?: number | null;
  libraryExposureS?: number | null;
}

/** Mirrors SessionHealthSummary in server/lib/seestar/scopeLogStore.ts. */
export interface ScopeSessionHealth {
  status: 'unknown' | 'good' | 'watch' | 'poor';
  reasons: Array<{ code: string; [key: string]: unknown }>;
  frameCount: number;
  medianFwhm: number | null;
  medianStars: number | null;
  medianElongation: number | null;
}

/** Mirrors LogSample in server/lib/seestar/scopeLogStore.ts. */
export interface ScopeLogSample {
  at: string;
  batteryPercent: number | null;
  charging: boolean | null;
  cpuTempC: number | null;
  batteryTempC: number | null;
  signalDbm: number | null;
  freeMb: number | null;
  armClosed: boolean | null;
  tracking: boolean | null;
  raHours: number | null;
  decDeg: number | null;
  altDeg: number | null;
  azDeg: number | null;
  tiltDeg: number | null;
  focuserPos: number | null;
  filterPos: number | null;
  working: string | null;
  framesTaken: number | null;
  framesStacked: number | null;
  /** The dew heater switch. Null when the scope did not say, and for sessions logged before this was kept. */
  heaterOn: boolean | null;
  /** The forecast for the site in this hour, not a measurement. Null when none was cached. Metric: percent, percent, °C, km/h. */
  cloudPercent: number | null;
  humidityPercent: number | null;
  dewPointC: number | null;
  windKmh: number | null;
}

/** One event the scope reported during a session, other than the per-frame heartbeat. */
export interface ScopeLogEvent {
  at: string;
  event: string;
  state: string | null;
  detail: string | null;
}

/** Mirrors TargetRun in server/lib/seestar/scopeLogTargets.ts: where the mount settled, and the catalog object there. */
export interface ScopeLogTarget {
  from: string;
  to: string;
  label: string | null;
}

export interface ScopeLogOverview {
  recording: { recording: boolean; manual: boolean; sessionId: string | null; reason: LogReason | null };
  sessions: ScopeLogSession[];
  /** Days finished sessions are kept; 0 keeps them for good. */
  keepDays: LogKeepDays;
  /** Whether this telescope's own sync copies sub-frames: where the session card's sub-frames box starts. */
  syncsSubFrames: boolean;
}

export const LOG_KEEP_DAYS = [30, 90, 180, 365, 0] as const;
export type LogKeepDays = (typeof LOG_KEEP_DAYS)[number];

export const getScopeLog = (id: string) => fetchJSON<ScopeLogOverview>(`${scopeBase(id)}/log`);
export const setScopeRecording = (id: string, on: boolean) => send<ScopeLogOverview>(id, '/log/recording', { on });
export const setScopeLogKeepDays = (id: string, keepDays: LogKeepDays) =>
  fetchJSON<{ keepDays: LogKeepDays }>(`${scopeBase(id)}/log/settings`, { method: 'PUT', body: JSON.stringify({ keepDays }) });
/** Syncs the object a finished session is about into the library through the standard sync. Progress is GET /library/import/status. */
export const syncScopeLogSession = (id: string, sessionId: string, includeSubFrames: boolean) =>
  send<{ started: true; objectId: string }>(id, `/log/${encodeURIComponent(sessionId)}/sync`, { includeSubFrames });
export const getScopeLogSession = (id: string, sessionId: string) =>
  fetchJSON<{ session: ScopeLogSession; samples: ScopeLogSample[]; targets: ScopeLogTarget[]; events: ScopeLogEvent[] }>(`${scopeBase(id)}/log/${encodeURIComponent(sessionId)}`);
export const deleteScopeLogSession = (id: string, sessionId: string) =>
  fetchJSON<{ deleted: true }>(`${scopeBase(id)}/log/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });

/** Saves a session's readings as a CSV file through the browser. */
export async function downloadScopeLogCsv(id: string, session: Pick<ScopeLogSession, 'id' | 'night'>): Promise<void> {
  const bytes = await fetchBinary(`${BASE}${scopeBase(id)}/log/${encodeURIComponent(session.id)}/csv`);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'text/csv' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `seestar-log-${session.night}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export const getConnectionKey = () => fetchJSON<ConnectionKeyStatus>(keyBase);
/** The Seestar app file in the Downloads folder of this computer, when the server runs on it too. */
export const getDownloadedApp = () => fetchJSON<{ name: string | null }>(`${keyBase}/downloaded`);
export const importDownloadedApp = () => fetchJSON<ConnectionKeyStatus>(`${keyBase}/downloaded`, { method: 'POST' });
export const removeConnectionKey = () => fetchJSON<ConnectionKeyStatus>(keyBase, { method: 'DELETE' });

/** Sends the official Seestar app file (.apk or .xapk). The server reads the key out of it and keeps only the key. */
export async function importConnectionKey(file: File): Promise<ConnectionKeyStatus> {
  const form = new FormData();
  form.append('file', file, file.name);
  const res = await fetch(`${BASE}${keyBase}`, { method: 'POST', headers: authHeaders(), body: form });
  const body: unknown = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(errorMessage(body, res.statusText));
  return (body as { data: ConnectionKeyStatus }).data;
}

export const getScopeState = (id: string) => fetchJSON<ScopeState>(scopeBase(id));

const send = <T>(id: string, path: string, body: Record<string, unknown> = {}) =>
  fetchJSON<T>(`${scopeBase(id)}${path}`, { method: 'POST', body: JSON.stringify(body) });

export const openScopeArm = (id: string) => send<ScopeState>(id, '/arm', { action: 'open' });
/** `eqMode` left out parks the scope in the mode it is in now. */
export const closeScopeArm = (id: string, eqMode?: boolean) => send<ScopeState>(id, '/arm', { action: 'close', eqMode });
export const setScopeDewHeater = (id: string, on: boolean, power: number) => send<ScopeState>(id, '/dew-heater', { on, power });
export const rebootScope = (id: string) => send<{ ok: true }>(id, '/reboot', { confirm: true });
export const shutDownScope = (id: string) => send<{ ok: true }>(id, '/shutdown', { confirm: true });

export interface DarkLibraryState { running: boolean; startedAt: string | null; message: string | null }
export const getDarkLibrary = (id: string) => fetchJSON<DarkLibraryState>(`${scopeBase(id)}/dark-library`);
export const startSolve = (id: string) => send<{ started: true }>(id, '/solve');
export const startDarkLibrary = (id: string) => send<DarkLibraryState>(id, '/dark-library');
export const stopDarkLibrary = (id: string) => fetchJSON<DarkLibraryState>(`${scopeBase(id)}/dark-library`, { method: 'DELETE' });

export const getPolarAlign = (id: string) => fetchJSON<PolarAlignState>(`${scopeBase(id)}/polar-align`);
export const startPolarAlign = (id: string, restart: boolean, decBand: number) =>
  send<PolarAlignState>(id, '/polar-align', { restart, decBand });
export const cancelPolarAlign = (id: string) => send<PolarAlignState>(id, '/polar-align/cancel');

/** Mirrors SubFolderInfo in server/lib/seestar/subFrameCleanup.ts. */
export interface ScopeSubFolder {
  name: string;
  files: number;
  /** The raw sub-frames among them, without the preview pictures. */
  frames: number;
  bytes: number;
  /** Holds another folder, so it is listed but never deleted. */
  hasFolders: boolean;
  /** When the folder was last changed on the telescope, in ms, or null when the share reports no folder times. */
  mtimeMs: number | null;
  /** Files with a copy in the library, and the ones that exist only on the telescope. Preview pictures are in neither count. */
  copied: number;
  notCopied: number;
  framesNotCopied: number;
  notCopiedBytes: number;
}

export interface ScopeSubFolderScan {
  folders: ScopeSubFolder[];
  totalBytes: number;
  /** Whether Nebulis copies sub-frames from this telescope. When it does not, deleting them removes the only copy. */
  syncsSubFrames: boolean;
}

export interface ScopeSubFolderResult {
  name: string;
  files: number;
  bytesFreed: number;
  error: string | null;
}

/** The scope's `_sub` folders and what each takes, read live from its share. */
export const getScopeSubFolders = (id: string) => fetchJSON<ScopeSubFolderScan>(`${scopeBase(id)}/subs`);

/** Permanently deletes the named `_sub` folders from the scope. */
export const deleteScopeSubFolders = (id: string, folders: string[]) =>
  send<{ results: ScopeSubFolderResult[]; bytesFreed: number; filesDeleted: number }>(id, '/subs/delete', { folders });
