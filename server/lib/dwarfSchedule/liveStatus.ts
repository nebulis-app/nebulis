/**
 * What the DWARFLAB app writes over its live view, for the same view in Nebulis: the camera's exposure, gain and filter, the
 * resolution and shooting mode, what the DWARF is doing (calibrating, going to a target, tracking, shooting n of m), and the mount
 * mode, temperature, battery and free space. Read only: nothing here moves the DWARF or changes a setting.
 *
 * One WebSocket per DWARF stays open while the page asks (it closes 30 s after the last ask) and listens to the notifications
 * the DWARF sends every client; the device state (16405) is read on connecting and every 30 s, and the camera settings, which
 * the DWARF does not notify, from its HTTP API (port 8082) every 4 s. Measured on a DWARF 3, firmware V1.5.5.1, 2026-12-21.
 *
 * The device state also carries the DWARF's location: it is not read here, and never leaves this file.
 */
import { DwarfClient, DwarfConnectionError } from './client.js';
import { ProtoReader } from './protobuf.js';
import type { DwarfCamera } from './liveView.js';
import { dwarfHost } from './service.js';

/** Activity phases, as the one-click GOTO (15233) and the calibration, GOTO and tracking notifications name them. */
export type DwarfActivityKind = 'focusing' | 'calibrating' | 'goto' | 'tracking' | 'shooting';
/** 1 running, 2 stopping, 4 plate solving, as the DWARF numbers them (3 stopped and 0 idle are not shown). */
export type DwarfActivityState = 'running' | 'stopping' | 'solving';

export interface DwarfCameraSettings {
  /** The exposure's name in the DWARF's list ("10", "1/30"), with auto when the camera sets it. */
  exposure: string | null;
  exposureAuto: boolean;
  gain: number | null;
  gainAuto: boolean;
  /** VIS, Astro or HO; null on the wide-angle camera, which has no filter. */
  filter: string | null;
  /** "4K" or "1080P". */
  resolution: string | null;
}

export interface DwarfLiveStatus {
  /** Null while connecting or when the DWARF cannot be reached; then `error` says why. */
  connected: boolean;
  error: 'unreachable' | 'occupied' | null;
  /** "deep-sky" in the DWARF's astro mode; null for any other mode. */
  mode: 'deep-sky' | null;
  cameras: Record<DwarfCamera, DwarfCameraSettings>;
  activity: {
    kind: DwarfActivityKind;
    state: DwarfActivityState;
    target: string | null;
    /** While shooting: frames asked for, taken and stacked. */
    frames: { total: number; done: number; stacked: number } | null;
  } | null;
  mount: 'eq' | 'altaz' | null;
  temperatureC: number | null;
  batteryPercent: number | null;
  charging: boolean | null;
  storage: { freeGb: number; totalGb: number } | null;
}

/** How long the connection stays open after the page last asked. */
const IDLE_MS = 30_000;
const SETTINGS_EVERY_MS = 4_000;
const DEVICE_STATE_EVERY_MS = 30_000;
/** Between a dropped connection and the next try. */
const RETRY_MS = 10_000;
const FILTERS = ['VIS', 'Astro', 'HO'];
/** The camera settings' resolutionType: 0 on the telephoto while the app showed 4K. */
const RESOLUTIONS = ['4K', '1080P'];
const ACTIVITY_STATES: Record<number, DwarfActivityState> = { 1: 'running', 2: 'stopping', 4: 'solving' };
/** The one-click GOTO's phases (15233): the oneof field number names the phase. */
const ONE_CLICK_PHASES: Record<number, DwarfActivityKind> = { 1: 'focusing', 2: 'calibrating', 3: 'goto', 4: 'tracking' };

const emptyCamera = (): DwarfCameraSettings => ({ exposure: null, exposureAuto: false, gain: null, gainAuto: false, filter: null, resolution: null });
const emptyStatus = (): DwarfLiveStatus => ({
  connected: false, error: null, mode: null, cameras: { tele: emptyCamera(), wide: emptyCamera() }, activity: null,
  mount: null, temperatureC: null, batteryPercent: null, charging: null, storage: null,
});

/** One DWARF's status, kept up to date while the page asks. */
export class StatusWatcher {
  readonly status = emptyStatus();
  private client: DwarfClient | null = null;
  private connecting = false;
  private lastAskedMs = 0;
  private timers: NodeJS.Timeout[] = [];
  private retryTimer: NodeJS.Timeout | null = null;
  private held = 0;
  /** Per phase, its last state: the one shown is the newest one still running. */
  private phases = new Map<DwarfActivityKind, { state: number; target: string | null; at: number }>();
  private frames: { total: number; done: number; stacked: number } | null = null;

  constructor(private readonly host: string) {}

  ask(): DwarfLiveStatus {
    this.lastAskedMs = Date.now();
    if (!this.client && !this.connecting && !this.retryTimer && this.held === 0) void this.open();
    return this.status;
  }

  /** Closes the connection while a plan is sent, so the two never meet on a DWARF that takes one client. */
  hold(): () => void {
    this.held++;
    this.close();
    return () => { this.held = Math.max(0, this.held - 1); };
  }

  private async open(): Promise<void> {
    this.connecting = true;
    try {
      const client = await DwarfClient.connect(this.host);
      if (this.held > 0) { client.close(); return; }
      this.client = client;
      this.status.connected = true;
      this.status.error = null;
      client.onNotify(p => this.handleNotify(p.cmd, p.data));
      void this.readDeviceState();
      void this.readSettings();
      this.timers.push(
        setInterval(() => void this.readSettings(), SETTINGS_EVERY_MS),
        setInterval(() => void this.readDeviceState(), DEVICE_STATE_EVERY_MS),
        setInterval(() => { if (Date.now() - this.lastAskedMs > IDLE_MS) this.close(); }, 5_000),
      );
    } catch (err) {
      this.status.connected = false;
      this.status.error = err instanceof DwarfConnectionError && err.code === 'occupied' ? 'occupied' : 'unreachable';
      this.retryTimer = setTimeout(() => { this.retryTimer = null; }, RETRY_MS);
    } finally {
      this.connecting = false;
    }
  }

  private close(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.client?.close();
    this.client = null;
    this.status.connected = false;
  }

  /** A request failed because the connection dropped: start again on the next ask. */
  private dropped(): void {
    if (!this.client) return;
    this.close();
    this.status.error = 'unreachable';
  }

  private async readDeviceState(): Promise<void> {
    if (!this.client) return;
    try {
      applyDeviceState(this.status, await this.client.request(14, 16405, Buffer.alloc(0), 8_000));
    } catch (err) {
      if (err instanceof DwarfConnectionError) this.dropped();
    }
  }

  private async readSettings(): Promise<void> {
    try {
      const res = await fetch(`http://${this.host.includes(':') ? `[${this.host}]` : this.host}:8082/shootingMode/getParamAndSetting`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"modeId":2}', signal: AbortSignal.timeout(5_000),
      });
      if (res.ok) applySettings(this.status, await res.text());
    } catch {
      /* the next read tries again; the WebSocket says whether the DWARF is there */
    }
  }

  /** One notification from the DWARF (public for the tests). */
  handleNotify(cmd: number, data: Buffer): void {
    const r = new ProtoReader(data);
    switch (cmd) {
      case 15201: this.status.batteryPercent = r.uint(1); break;
      case 15202: this.status.charging = r.uint(1) === 1; break;
      case 15203: this.status.storage = { freeGb: r.uint(1), totalGb: r.uint(2) }; break;
      case 15243: this.status.temperatureC = r.int32(2); break;
      case 15208: this.phase('shooting', r.uint(1), null); if (r.uint(1) !== 1 && r.uint(1) !== 2) this.frames = null; break;
      case 15209: {
        const total = r.uint(1);
        // A shot frame carries 3 (taken); a stacked one 4 (stacked so far). Each notice carries one of the two.
        this.frames = {
          total: total || this.frames?.total || 0,
          done: r.fields.has(3) ? r.uint(3) : this.frames?.done ?? 0,
          stacked: r.fields.has(4) ? r.uint(4) : this.frames?.stacked ?? 0,
        };
        if (!this.phases.has('shooting')) this.phase('shooting', 1, r.string(7) || null);
        else if (r.string(7)) this.phases.get('shooting')!.target = r.string(7);
        break;
      }
      case 15210: this.phase('calibrating', r.uint(1), null); break;
      case 15211: this.phase('goto', r.uint(1), r.string(2) || null); break;
      case 15212: this.phase('tracking', r.uint(1), r.string(2) || null); break;
      case 15233:
        for (const [field, kind] of Object.entries(ONE_CLICK_PHASES)) {
          if (!r.fields.has(Number(field))) continue;
          const sub = new ProtoReader(r.bytes(Number(field)));
          this.phase(kind, sub.uint(1), sub.string(2) || null);
        }
        break;
      default: return;
    }
    this.status.activity = this.currentActivity();
  }

  private phase(kind: DwarfActivityKind, state: number, target: string | null): void {
    const before = this.phases.get(kind);
    this.phases.set(kind, { state, target: target ?? before?.target ?? null, at: Date.now() });
  }

  /** Shooting wins over the rest; otherwise the newest phase still running. */
  private currentActivity(): DwarfLiveStatus['activity'] {
    const live = [...this.phases.entries()].filter(([, p]) => ACTIVITY_STATES[p.state]);
    if (live.length === 0) return null;
    const shooting = live.find(([kind]) => kind === 'shooting');
    const [kind, p] = shooting ?? live.sort((a, b) => b[1].at - a[1].at)[0];
    const target = p.target ?? live.map(([, q]) => q.target).find(Boolean) ?? null;
    return { kind, state: ACTIVITY_STATES[p.state], target, frames: kind === 'shooting' ? this.frames : null };
  }
}

/** The device state (16405): shooting mode, mount mode, temperature, battery and storage. Its location field is left unread. */
export function applyDeviceState(status: DwarfLiveStatus, data: Buffer): void {
  const r = new ProtoReader(data);
  status.mode = r.uint(1) === 2 ? 'deep-sky' : null;
  if (!r.fields.has(6)) return;
  const d = new ProtoReader(r.bytes(6));
  const sub = (field: number) => (d.fields.has(field) ? new ProtoReader(d.bytes(field)) : null);
  const storage = sub(4);
  if (storage) status.storage = { freeGb: storage.uint(1), totalGb: storage.uint(2) };
  const temperature = sub(7);
  if (temperature?.fields.has(2)) status.temperatureC = temperature.int32(2);
  const mount = sub(8)?.uint(1);
  status.mount = mount === 1 ? 'eq' : mount === 2 ? 'altaz' : null;
  const battery = sub(9);
  if (battery?.fields.has(1)) status.batteryPercent = battery.uint(1);
}

/** The camera settings from the HTTP API: the 64-bit paramIds are not needed, so plain JSON.parse is fine. */
export function applySettings(status: DwarfLiveStatus, body: string): void {
  type Param = { name?: string; currentValue?: number; currentMode?: number; values?: { value: number; name: string }[] };
  const data = (JSON.parse(body) as { data?: { cameraParams?: { cameraId: number; specialParams?: Record<string, Param>; generalParams?: Param[] }[] } }).data;
  for (const params of data?.cameraParams ?? []) {
    const camera: DwarfCamera | null = params.cameraId === 0 ? 'tele' : params.cameraId === 1 ? 'wide' : null;
    if (!camera) continue;
    const { exp, gain } = params.specialParams ?? {};
    const general = (name: string) => params.generalParams?.find(p => p.name === name)?.currentValue;
    const filter = general('filterType');
    const resolution = general('resolutionType');
    status.cameras[camera] = {
      exposure: exp?.values?.find(v => v.value === exp.currentValue)?.name ?? null,
      exposureAuto: exp?.currentMode === 0,
      gain: gain?.currentValue ?? null,
      gainAuto: gain?.currentMode === 0,
      filter: camera === 'tele' && filter !== undefined ? FILTERS[filter] ?? null : null,
      resolution: resolution !== undefined ? RESOLUTIONS[resolution] ?? null : null,
    };
  }
}

const watchers = new Map<string, StatusWatcher>();

function watcherFor(host: string): StatusWatcher {
  let watcher = watchers.get(host);
  if (!watcher) { watcher = new StatusWatcher(host); watchers.set(host, watcher); }
  return watcher;
}

/** The DWARF's status now, opening the connection on the first ask. Throws as the schedule calls do for a non-DWARF or no address. */
export function dwarfLiveStatus(telescopeId: string): DwarfLiveStatus {
  return watcherFor(dwarfHost(telescopeId)).ask();
}

/** Closes the status connection to this DWARF until the returned function is called (around sending or deleting a plan). */
export function holdDwarfStatus(host: string): () => void {
  return watcherFor(host).hold();
}
