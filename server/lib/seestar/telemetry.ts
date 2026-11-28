/**
 * Everything the Seestar reports on its own control channel, as one snapshot for the control page.
 *
 * One `get_device_state` carries most of it (power, network, storage, mount, cameras, focusers, capabilities); a handful of small reads
 * add where it points, the filter wheel, the last plate solve, what it is doing right now, its clock and its settings. They go out
 * together on the one connection. A read that fails leaves its part of the snapshot empty; it never fails the whole snapshot, because
 * firmware versions differ in what they answer.
 *
 * Nothing secret leaves here: the scope's Wi-Fi name and password, its serial number and any setting that looks like a credential
 * are dropped before the snapshot is built.
 */
import { zonedDateTimeToUtc } from '../timezone.js';
import { precessToJ2000 } from '../precession.js';
import { ScopeLinkError, type RecentEvent, type ScopeLink } from './scopeLink.js';

type Json = Record<string, unknown>;

const rec = (v: unknown): Json | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);
const numList = (v: unknown): number[] | null =>
  Array.isArray(v) && v.every(x => typeof x === 'number' && Number.isFinite(x)) ? (v as number[]) : null;

export interface CameraFacts {
  chipWidth: number | null;
  chipHeight: number | null;
  pixelSizeUm: number | null;
  focalLengthMm: number | null;
  fNumber: number | null;
  debayer: string | null;
  hotPixelCount: number | null;
  gain: number | null;
  /** The sensor temperature, when the firmware reports it. Older firmware does not, and it stays null. */
  temperatureC: number | null;
  /** The camera's own state word or number, when the firmware reports one. */
  state: string | null;
  /** The fan speed, when the firmware reports one. */
  fanSpeed: number | null;
}

export interface FocuserFacts {
  state: string | null;
  position: number | null;
  max: number | null;
}

export interface StorageVolume {
  name: string;
  state: string | null;
  totalMb: number | null;
  freeMb: number | null;
  usedPercent: number | null;
}

export interface SettingValue {
  key: string;
  value: string | number | boolean;
}

export interface ScopeTelemetry {
  readAt: string;
  device: {
    name: string | null;
    model: string | null;
    firmware: string | null;
    system: string | null;
    focalLengthMm: number | null;
    fNumber: number | null;
    /** The `can_*` features the firmware says this model has, without the prefix. */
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
    /** Estimated minutes of use left, from this server's own history (at least ten minutes and a two-point drop). */
    minutesLeft: number | null;
    /** How much history the estimate is based on, in minutes. Null until there is any. */
    trendMinutes: number | null;
  };
  network: {
    signalDbm: number | null;
    frequencyMhz: number | null;
    /** '2.4' or '5', worked out from the frequency. */
    band: string | null;
  };
  storage: { volumes: StorageVolume[]; current: string | null; usbConnected: boolean | null };
  mount: { armClosed: boolean | null; eqMode: boolean | null; tracking: boolean | null; moveType: string | null };
  pointing: { raHours: number | null; decDeg: number | null; altDeg: number | null; azDeg: number | null };
  /** The gravity vector the tilt sensor reads, in g, and the angle it reports. */
  tilt: { x: number | null; y: number | null; z: number | null; angleDeg: number | null };
  cameras: { main: CameraFacts | null; wide: CameraFacts | null };
  focusers: { main: FocuserFacts | null; wide: FocuserFacts | null };
  filterWheel: { names: string[]; position: number | null; exposureSec: number[] };
  /** The scope's last plate solve: where it looked, how wide, and the focal length that fits. */
  solve: {
    /** When this server first saw this result, so the page can say how old it is. */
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
  /** The scope's last polar alignment, which it keeps until the next one. */
  polar: { at: string | null; state: string | null; totalDeg: number | null; azimuthDeg: number | null; altitudeDeg: number | null; durationMs: number | null } | null;
  activity: {
    /** Jobs the scope reports as running right now, such as "Imaging" or "EqModePA". */
    working: string[];
    /** The steps of the running view that are working right now (`AutoGoto`, `ScopeGoto`, `PlateSolve`, `AutoFocus`, `Stack`...). */
    stages?: string[];
    viewMode: string | null;
    viewState: string | null;
    /** The running view's stack counters, whoever started it (this server, the Seestar app or a plan). Null when no stack is going. */
    stack?: { state: string | null; stackedFrames: number | null; droppedFrames: number | null; exposureSec: number | null; elapsedSec: number | null; target: string | null } | null;
    /** The wide camera's own view, which is where the Star Trails and Milky Way modes run. Left out by older snapshots. */
    secondView?: { mode: string | null; state: string | null; stages: string[]; fields: Record<string, string | number | boolean> };
  };
  clock: { iso: string | null; timeZone: string | null; driftSeconds: number | null };
  location: { latitude: number | null; longitude: number | null };
  settings: SettingValue[];
  events: RecentEvent[];
}

/** The dew heater switch from the scope's settings, or null when it did not report one. */
export function heaterOnFromTelemetry(t: ScopeTelemetry): boolean | null {
  const value = t.settings.find(x => x.key === 'heater_enable')?.value;
  return typeof value === 'boolean' ? value : null;
}

/** Setting names that hold something private, or are not worth showing. They never leave the server. */
const PRIVATE_SETTING = /pass|pwd|ssid|psk|secret|token|(^|_)key|serial|^sn$|(^|_)mac(_|$)|location|(^|_)(lon|lat)(_|$)|annotation|^isp_/i;
const MAX_SETTINGS = 120;

function flattenSettings(source: Json | null, prefix = ''): SettingValue[] {
  if (!source) return [];
  const out: SettingValue[] = [];
  for (const [key, value] of Object.entries(source)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (PRIVATE_SETTING.test(key)) continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out.push({ key: path, value });
    } else if (Array.isArray(value)) {
      if (value.length <= 4 && value.every(v => typeof v === 'number' || typeof v === 'string')) out.push({ key: path, value: value.join(', ') });
    } else {
      const inner = rec(value);
      if (inner) out.push(...flattenSettings(inner, path));
    }
    if (out.length >= MAX_SETTINGS) break;
  }
  return out;
}

function camera(source: unknown): CameraFacts | null {
  const c = rec(source);
  if (!c) return null;
  const chip = numList(c.chip_size);
  return {
    chipWidth: chip?.[0] ?? null,
    chipHeight: chip?.[1] ?? null,
    pixelSizeUm: num(c.pixel_size_um),
    focalLengthMm: num(c.focal_len),
    fNumber: num(c.fnumber),
    debayer: str(c.debayer_pattern),
    hotPixelCount: num(c.hpc_num),
    gain: num(c.gain),
    temperatureC: num(c.temp) ?? num(c.temperature) ?? num(c.ccd_temp),
    state: str(c.state) ?? (typeof c.state === 'number' && Number.isFinite(c.state) ? String(c.state) : null),
    fanSpeed: num(c.fan_speed) ?? num(c.fanSpeed),
  };
}

function focuser(source: unknown): FocuserFacts | null {
  const f = rec(source);
  if (!f) return null;
  return { state: str(f.state), position: num(f.step), max: num(f.max_step) };
}

/** True when any is true, false when all are known and false, otherwise unknown. */
function anyTrue(...values: Array<boolean | null>): boolean | null {
  if (values.some(v => v === true)) return true;
  return values.every(v => v === false) ? false : null;
}

function bandOf(frequencyMhz: number | null): string | null {
  if (frequencyMhz === null) return null;
  return frequencyMhz >= 4900 ? '5' : '2.4';
}

function clockOf(source: unknown, now: Date): ScopeTelemetry['clock'] {
  const t = rec(source);
  const year = num(t?.year), month = num(t?.mon), day = num(t?.day);
  const hour = num(t?.hour), minute = num(t?.min), second = num(t?.sec);
  const timeZone = str(t?.time_zone);
  if (year === null || month === null || day === null || hour === null || minute === null || second === null || !timeZone) {
    return { iso: null, timeZone, driftSeconds: null };
  }
  const dateKey = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  let at: Date;
  try {
    at = zonedDateTimeToUtc(dateKey, { hour, minute, second }, timeZone);
  } catch {
    return { iso: null, timeZone, driftSeconds: null };
  }
  if (Number.isNaN(at.getTime())) return { iso: null, timeZone, driftSeconds: null };
  return { iso: at.toISOString(), timeZone, driftSeconds: Math.round((at.getTime() - now.getTime()) / 1000) };
}

/** A read that failed because the scope could not be reached or signed in to, as opposed to one it does not answer. */
interface Failures { connection: ScopeLinkError | null }

/** A reply's result, or null when that read failed. */
async function read(link: ScopeLink, failures: Failures, method: string, params?: unknown): Promise<unknown> {
  try {
    return (await link.request(method, params, { idempotent: true })).result;
  } catch (err) {
    if (err instanceof ScopeLinkError && err.kind !== 'command') failures.connection ??= err;
    return null;
  }
}

/** When each link first saw a solve/polar result, so the page can date a value the scope keeps for days. */
interface StampState { solveKey?: string; solveAt?: string; polarKey?: string; polarAt?: string }
const stamped = new WeakMap<ScopeLink, StampState>();

function observedAt(link: ScopeLink, kind: 'solve' | 'polar', value: unknown, now: Date): string {
  const state = stamped.get(link) ?? {};
  const key = value === null ? 'null' : JSON.stringify(value);
  const keyField = kind === 'solve' ? 'solveKey' : 'polarKey';
  const atField = kind === 'solve' ? 'solveAt' : 'polarAt';
  if (state[keyField] !== key) {
    state[keyField] = key;
    state[atField] = now.toISOString();
  }
  stamped.set(link, state);
  return state[atField] ?? now.toISOString();
}

/** Battery readings seen on one link, so the estimate outlives a page reload. Weak: a reconnect starts a fresh history. */
interface BatteryPoint { at: number; battery: number; charging: boolean }
const batteryHistory = new WeakMap<ScopeLink, BatteryPoint[]>();
/** A long enough window to be a trend, not a wobble, and long enough to survive a page refresh. */
const BATTERY_WINDOW_MS = 60 * 60_000;
const BATTERY_MIN_SPAN_MS = 10 * 60_000;

/** Minutes left from the server's own readings. Pure enough to test: the history is passed in. */
/** The counters of a stack that is going. `frame_complete` is the scope's word for between frames, so it counts as going. */
function stackOf(view: Json | null): NonNullable<ScopeTelemetry['activity']['stack']> | null {
  const stack = rec(view?.Stack);
  const state = str(stack?.state);
  if (view === null || str(view.state) !== 'working' || !stack || (state !== 'working' && state !== 'frame_complete')) return null;
  const exposureMs = num(rec(stack.Exposure)?.exp_ms);
  const lapseMs = num(stack.lapse_ms);
  return {
    state, stackedFrames: num(stack.stacked_frame), droppedFrames: num(stack.dropped_frame),
    exposureSec: exposureMs === null ? null : exposureMs / 1000, elapsedSec: lapseMs === null ? null : Math.round(lapseMs / 1000),
    target: str(view.target_name),
  };
}

export function batteryEstimate(points: BatteryPoint[]): { minutesLeft: number | null; trendMinutes: number | null } {
  // A charge anywhere in the window makes the drop meaningless.
  if (points.length === 0 || points.some(p => p.charging)) return { minutesLeft: null, trendMinutes: null };
  const first = points[0];
  const last = points[points.length - 1];
  const spanMin = (last.at - first.at) / 60_000;
  const drop = first.battery - last.battery;
  const trendMinutes = spanMin > 0 ? Math.round(spanMin) : null;
  if (spanMin * 60_000 < BATTERY_MIN_SPAN_MS || drop < 2) return { minutesLeft: null, trendMinutes };
  return { minutesLeft: Math.max(0, Math.round(last.battery / (drop / spanMin))), trendMinutes };
}

function observeBattery(link: ScopeLink, battery: number | null, charging: boolean | null, now: Date): { minutesLeft: number | null; trendMinutes: number | null } {
  if (battery === null) return { minutesLeft: null, trendMinutes: null };
  const at = now.getTime();
  const points = batteryHistory.get(link) ?? [];
  const last = points[points.length - 1];
  // One point per half minute unless the reading changed, so a page polling every three seconds does not fill the window.
  if (!last || at - last.at >= 30_000 || last.battery !== battery || last.charging !== (charging === true)) {
    points.push({ at, battery, charging: charging === true });
  }
  const cutoff = at - BATTERY_WINDOW_MS;
  while (points.length > 0 && points[0].at < cutoff) points.shift();
  batteryHistory.set(link, points);
  return batteryEstimate(points);
}

export async function readTelemetry(link: ScopeLink, now: Date = new Date()): Promise<ScopeTelemetry> {
  const failures: Failures = { connection: null };
  // The first read signs in; the rest wait for it, so they all go out on one connection.
  const [state, equ, horiz, solve, app, wheel, wheelPosition, time, setting, sequence] = await Promise.all([
    read(link, failures, 'get_device_state', { keys: [] }),
    read(link, failures, 'scope_get_equ_coord'),
    read(link, failures, 'scope_get_horiz_coord'),
    read(link, failures, 'get_last_solve_result'),
    read(link, failures, 'iscope_get_app_state'),
    read(link, failures, 'get_wheel_setting'),
    read(link, failures, 'get_wheel_position'),
    read(link, failures, 'pi_get_time'),
    read(link, failures, 'get_setting'),
    read(link, failures, 'get_sequence_setting'),
  ]);
  const s = rec(state);
  // A refusal, or a reply with none of the blocks the scope is supposed to send, is not a telescope with nothing to say: it is a
  // failed read. Returning an all-null snapshot made the page show "Connected" over a telescope it could not actually read.
  if (state === null || !s || (!s.device && !s.pi_status && !s.mount && !s.camera)) {
    throw failures.connection ?? new ScopeLinkError('protocol', 'The telescope did not report its state.');
  }
  const device = rec(s?.device);
  const power = rec(s?.pi_status);
  const station = rec(s?.station);
  const storage = rec(s?.storage);
  const mount = rec(s?.mount);
  const tilt = rec(rec(s?.balance_sensor)?.data);
  const lonLat = numList(s?.location_lon_lat);
  const coords = rec(equ);
  const altAz = numList(horiz);
  const wheelNames = rec(wheel)?.names;
  const lastSolve = rec(solve);
  const fov = numList(lastSolve?.fov);
  // The scope reports positions of the date; the page and the catalog speak J2000, so they are converted once, here.
  const j2000 = (ra: number | null | undefined, dec: number | null | undefined): { ra: number | null; dec: number | null } => {
    if (typeof ra !== 'number' || typeof dec !== 'number') return { ra: null, dec: null };
    return precessToJ2000({ ra, dec }, now);
  };
  const pointed = j2000(num(coords?.ra), num(coords?.dec));
  const solveCoords = numList(lastSolve?.ra_dec);
  const solved = j2000(solveCoords?.[0], solveCoords?.[1]);
  const appState = rec(app);
  const view = rec(appState?.View);
  const polarRun = rec(appState?.EqModePA);
  const second = rec(appState?.SecondView);
  // Plain values of the wide view, so the page and the log can name the mode it is in without us guessing at its shape.
  const secondFields: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(second ?? {})) if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') secondFields[k] = v;
  const secondStages = second ? Object.entries(second).filter(([, v]) => rec(v)?.state === 'working').map(([name]) => name) : [];
  const frequency = num(station?.freq);

  const working = appState
    ? Object.entries(appState).filter(([, v]) => rec(v)?.state === 'working').map(([name]) => name)
    : [];

  // The view's own steps. `View.state` says the view is working; these say what it is working on, which is what the page must show.
  const stages = view
    ? Object.entries(view).filter(([, v]) => rec(v)?.state === 'working').map(([name]) => name)
    : [];

  const solveValue = lastSolve
    ? {
        state: str(lastSolve.state),
        raHours: solved.ra,
        decDeg: solved.dec,
        fovShortDeg: fov ? Math.min(...fov) : null,
        fovLongDeg: fov ? Math.max(...fov) : null,
        focalLengthMm: num(lastSolve.focal_len),
        angleDeg: num(lastSolve.angle),
        stars: num(lastSolve.star_number),
      }
    : null;
  const polarValue = polarRun
    ? {
        state: str(polarRun.state),
        totalDeg: num(polarRun.total),
        azimuthDeg: num(polarRun.x),
        altitudeDeg: num(polarRun.y),
        durationMs: num(polarRun.lapse_ms),
      }
    : null;

  const battery = num(power?.battery_capacity);
  const charging = bool(power?.charge_online);
  const trend = observeBattery(link, battery, charging, now);

  return {
    readAt: now.toISOString(),
    device: {
      name: str(device?.name),
      model: str(device?.product_model) ?? str(device?.user_product_model),
      firmware: str(device?.firmware_ver_string),
      system: str(device?.ios_ver),
      focalLengthMm: num(device?.focal_len),
      fNumber: num(device?.fnumber),
      capabilities: device
        ? Object.entries(device).filter(([k, v]) => k.startsWith('can_') && v === true).map(([k]) => k.slice(4))
        : [],
    },
    power: {
      batteryPercent: battery,
      chargerStatus: str(power?.charger_status),
      charging,
      cpuTempC: num(power?.temp),
      batteryTempC: num(power?.battery_temp),
      batteryTempState: str(power?.battery_temp_type),
      overTemp: anyTrue(bool(power?.is_overtemp), bool(power?.battery_overtemp)),
      minutesLeft: trend.minutesLeft,
      trendMinutes: trend.trendMinutes,
    },
    network: { signalDbm: num(station?.sig_lev), frequencyMhz: frequency, band: bandOf(frequency) },
    storage: {
      volumes: (Array.isArray(storage?.storage_volume) ? storage.storage_volume : []).flatMap((raw: unknown): StorageVolume[] => {
        const v = rec(raw);
        const name = str(v?.name);
        if (!v || !name) return [];
        return [{
          name,
          state: str(v.state),
          totalMb: num(v.total_mb) ?? num(v.totalMB),
          freeMb: num(v.free_mb) ?? num(v.freeMB),
          usedPercent: num(v.used_percent),
        }];
      }),
      current: str(storage?.cur_storage),
      usbConnected: bool(storage?.is_typec_connected),
    },
    mount: { armClosed: bool(mount?.close), eqMode: bool(mount?.equ_mode), tracking: bool(mount?.tracking), moveType: str(mount?.move_type) },
    pointing: { raHours: pointed.ra, decDeg: pointed.dec, altDeg: altAz?.[0] ?? null, azDeg: altAz?.[1] ?? null },
    tilt: { x: num(tilt?.x), y: num(tilt?.y), z: num(tilt?.z), angleDeg: num(tilt?.angle) },
    cameras: { main: camera(s?.camera), wide: camera(s?.second_camera) },
    focusers: { main: focuser(s?.focuser), wide: focuser(s?.second_focuser) },
    filterWheel: {
      names: Array.isArray(wheelNames) ? wheelNames.filter((n): n is string => typeof n === 'string') : [],
      position: num(wheelPosition),
      exposureSec: numList(rec(wheel)?.exp_sec) ?? [],
    },
    solve: solveValue ? { at: observedAt(link, 'solve', lastSolve, now), ...solveValue } : null,
    polar: polarValue ? { at: observedAt(link, 'polar', polarRun, now), ...polarValue } : null,
    activity: {
      working, stages, viewMode: str(view?.mode), viewState: str(view?.state),
      stack: stackOf(view),
      secondView: second ? { mode: str(second.mode), state: str(second.state), stages: secondStages, fields: secondFields } : undefined,
    },
    clock: clockOf(time, now),
    location: { latitude: lonLat?.[1] ?? null, longitude: lonLat?.[0] ?? null },
    settings: [...flattenSettings(rec(setting)), ...flattenSettings(rec(sequence), 'sequence')],
    events: link.recentEvents(),
  };
}

interface Cached {
  at: number;
  value: ScopeTelemetry | null;
  pending: Promise<ScopeTelemetry> | null;
}

const TTL_MS = 3_000;
const cache = new Map<string, Cached>();

/** A snapshot at most a few seconds old, shared by every tab that asks, with one read in flight at a time. */
export function getTelemetry(link: ScopeLink, fresh = false): Promise<ScopeTelemetry> {
  const entry = cache.get(link.host) ?? { at: 0, value: null, pending: null };
  cache.set(link.host, entry);
  // `fresh` is for the answer to a command, which must show what the command did and not the snapshot from before it.
  if (!fresh && entry.value && Date.now() - entry.at < TTL_MS) return Promise.resolve(entry.value);
  entry.pending ??= readTelemetry(link)
    .then(value => {
      entry.value = value;
      entry.at = Date.now();
      return value;
    })
    .finally(() => {
      entry.pending = null;
    });
  return entry.pending;
}

/** For tests. */
export function resetTelemetryCache(): void {
  cache.clear();
}
