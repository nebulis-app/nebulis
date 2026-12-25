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
import { ProtoReader, ProtoWriter } from './protobuf.js';
import type { DwarfCamera } from './liveView.js';
import { encodeSetTime, encodeSetTimezone } from './messages.js';
import { DwarfExportError, dwarfHost, dwarfModelOf } from './service.js';
import { gainIsValid, type DwarfModel } from './models.js';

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
  /** The shooting mode Nebulis knows: deep sky (2), or solar system (3, and its Sun, Moon and planets: 8, 9, 10). */
  mode: DwarfModeName | null;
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
  /** The telephoto's focus motor position (16405, then notice 15257), in the DWARF's steps. */
  focusPosition: number | null;
  /** The DWARF's own lights, on or off: the status ring and the battery level's four dots. Null until it reports them. */
  lights: Record<DwarfLight, boolean | null>;
  /**
   * What the telephoto's controls offer: astro exposures (1 s and longer, as the DWARF names them), gains, the built-in filters and
   * the most frames. Bound by the model's table (models.ts): a DWARF 3 lists gains under 40 too, and the DWARFLAB app does not.
   */
  options: {
    exposures: { value: number; name: string }[];
    gains: number[];
    filters: { index: number; label: string }[];
    maxCount: number;
  } | null;
  /** The last order the DWARF refused, with its code (-11501 busy, -11504 calibration failed, …). */
  lastError: { command: DwarfCommand; code: number; at: number } | null;
}

export type DwarfLight = 'ring' | 'battery';
/** The orders for each light (module 5). 13502 and 13505 between them power off and restart the DWARF: never sent. */
const LIGHT_ORDERS: Record<DwarfLight, { on: number; off: number }> = { ring: { on: 13500, off: 13501 }, battery: { on: 13503, off: 13504 } };
export type DwarfCommand = 'calibrate' | 'goto' | 'shoot' | 'stop' | 'focus' | 'autofocus' | 'mode' | 'settings' | 'light';
/** The DWARF's shooting modes. Nebulis sets deep sky and solar system; the others it only reports. */
export type DwarfModeName = 'general' | 'deep-sky' | 'solar-system' | 'milky-way' | 'star-trails' | 'auto-capture' | 'panorama';
export type DwarfMode = 'deep-sky' | 'solar-system';

/** The DWARF's shooting mode numbers (16402), as the app lists them: 1 general, 2 deep sky, 3 solar system (8 Sun, 9 Moon, 10 planets), 4 Milky Way, 5 star trails, 6 auto capture, 7 panorama. */
export function modeFromNumber(n: number): DwarfModeName | null {
  if (n === 8 || n === 9 || n === 10) return 'solar-system';
  const names: DwarfModeName[] = ['general', 'deep-sky', 'solar-system', 'milky-way', 'star-trails', 'auto-capture', 'panorama'];
  return names[n - 1] ?? null;
}
/** The four camera settings the shoot order writes, by their 64-bit ids. */
interface ParamIds { exp: bigint; gain: bigint; filter: bigint; count: bigint }

/** How long the connection stays open after the page last asked. */
const IDLE_MS = 30_000;
const SETTINGS_EVERY_MS = 4_000;
const DEVICE_STATE_EVERY_MS = 30_000;
/** Between a dropped connection and the next try. */
const RETRY_MS = 10_000;
/** Between the end of a capture Nebulis started and the order to go back to the live view. */
const GO_LIVE_AFTER_MS = 1_500;
const FILTERS = ['VIS', 'Astro', 'HO'];
/** The camera settings' resolutionType: 0 on the telephoto while the app showed 4K. */
const RESOLUTIONS = ['4K', '1080P'];
const ACTIVITY_STATES: Record<number, DwarfActivityState> = { 1: 'running', 2: 'stopping', 4: 'solving' };
/** The one-click GOTO's phases (15233): the oneof field number names the phase. */
const ONE_CLICK_PHASES: Record<number, DwarfActivityKind> = { 1: 'focusing', 2: 'calibrating', 3: 'goto', 4: 'tracking' };

const emptyCamera = (): DwarfCameraSettings => ({ exposure: null, exposureAuto: false, gain: null, gainAuto: false, filter: null, resolution: null });
const emptyStatus = (): DwarfLiveStatus => ({
  connected: false, error: null, mode: null, cameras: { tele: emptyCamera(), wide: emptyCamera() }, activity: null,
  mount: null, temperatureC: null, batteryPercent: null, charging: null, storage: null, focusPosition: null, lights: { ring: null, battery: null }, options: null, lastError: null,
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
  private params: ParamIds | null = null;
  private focusRun: Promise<void> | null = null;
  /** A capture Nebulis started, until it ends: the DWARF is then sent back to its live view. One started in the app is left to it. */
  private ownCapture = false;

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
      if (res.ok) {
        const body = await res.text();
        applySettings(this.status, body);
        this.params = readParamIds(body) ?? this.params;
        this.status.options = readOptions(body) ?? this.status.options;
      }
    } catch {
      /* the next read tries again; the WebSocket says whether the DWARF is there */
    }
  }

  /** The open connection, opening it when needed: the orders go through the one the status listens on. */
  async connection(): Promise<DwarfClient> {
    this.lastAskedMs = Date.now();
    if (this.held > 0) throw new DwarfExportError('occupied', 'A plan is being sent to the DWARF');
    if (!this.client) {
      if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
      while (this.connecting) await new Promise(r => setTimeout(r, 100));
      if (!this.client) await this.open();
    }
    if (!this.client) {
      throw new DwarfExportError(this.status.error === 'occupied' ? 'occupied' : 'unreachable', `Could not connect to the DWARF at ${this.host}`);
    }
    return this.client;
  }

  /**
   * Sends an order that answers only when it ends (a calibration or a GOTO answers after a minute or more): the reply's code is
   * kept as the last error when the DWARF refuses, and the status notifications show the progress meanwhile.
   */
  private send(command: DwarfCommand, client: DwarfClient, cmd: number, data: Buffer, onCode?: (code: number) => boolean): void {
    this.status.lastError = null;
    // Focus orders (15000-15099) go to module 8; the rest here to the astro module, 3.
    client.request(cmd >= 15000 && cmd < 15100 ? 8 : 3, cmd, data, 15 * 60_000).then(
      reply => {
        const code = new ProtoReader(reply).int32(cmd === 11005 ? 1 : 2) || new ProtoReader(reply).int32(1);
        if (code < 0 && !(onCode?.(code))) this.status.lastError = { command, code, at: Date.now() };
      },
      err => { if (err instanceof DwarfConnectionError) this.dropped(); },
    );
  }

  /**
   * The one-click GOTO to a solar system target (11014): `index` is the DWARF's (1 Mercury … 7 Neptune, 8 Moon). The mode goes to
   * the target's solar-system child first (9 Moon, 10 planets), as the app does; the DWARF calibrates when it needs to, then tracks.
   */
  async gotoSolar(index: number, name: string, latitude: number, longitude: number): Promise<void> {
    const client = await this.connection();
    const mode = index === 8 ? 9 : 10;
    await prepareAstro(client, mode);
    this.status.mode = 'solar-system';
    this.send('goto', client, 11014, Buffer.from(new ProtoWriter()
      .int(1, index).double(2, longitude).double(3, latitude).string(4, name).int(5, mode).finish()));
  }

  async calibrate(latitude: number, longitude: number): Promise<void> {
    const client = await this.connection();
    this.send('calibrate', client, 11000, Buffer.from(new ProtoWriter().double(1, longitude).double(2, latitude).finish()));
  }

  /** The one-click GOTO (11013): it calibrates first when needed, then tracks. Astro mode and the camera are set up first. */
  async goto(target: { name: string; raHours: number; decDeg: number }, latitude: number, longitude: number): Promise<void> {
    const client = await this.connection();
    await prepareAstro(client);
    this.send('goto', client, 11013, Buffer.from(new ProtoWriter()
      .double(1, target.raHours).double(2, target.decDeg).string(3, target.name).double(4, longitude).double(5, latitude).int(6, 2).finish()));
  }

  /**
   * Writes the telephoto's filter, exposure, gain and frame count, then starts shooting (11005). Without a dark for these settings
   * the DWARF answers -11503 or -11530, and the order to go on without one (11050) is sent, as the app does.
   */
  /**
   * Writes the telephoto's settings at once, as the app does when one is changed: `auto` puts the exposure in the camera's auto
   * mode (16700 mode 0; the gain has none), or back to manual with the given values; or one of exposure (16700), gain (16701), filter
   * (16703). The settings read again afterwards, so the overlay shows what the DWARF took.
   */
  async applySettings(change: { auto?: boolean; exposure?: number; gain?: number; filter?: number }): Promise<void> {
    const client = await this.connection();
    if (!this.params) await this.readSettings();
    const ids = this.params;
    if (!ids) throw new DwarfExportError('unreachable', 'The DWARF did not give its camera settings');
    this.status.lastError = null;
    const put = async (cmd: number, data: Buffer) => {
      const reply = await client.request(15, cmd, data, 3_000).catch((err: unknown) => {
        if (err instanceof DwarfConnectionError && err.code === 'timeout') return null;
        throw err;
      });
      const code = reply ? new ProtoReader(reply).int32(1) : 0;
      if (code < 0) this.status.lastError = { command: 'settings', code, at: Date.now() };
    };
    // Only the exposure has an auto mode in deep sky (its modes are 0 and 1); the gain is manual only, and 16701 mode 0 gives -3.
    if (change.auto === true) await put(16700, Buffer.from(new ProtoWriter().int(1, ids.exp).int(2, 0).finish()));
    if (change.exposure !== undefined) await put(16700, Buffer.from(new ProtoWriter().int(1, ids.exp).int(2, 1).int(3, change.exposure).finish()));
    if (change.gain !== undefined) await put(16701, Buffer.from(new ProtoWriter().int(1, ids.gain).int(2, 1).int(3, change.gain).finish()));
    if (change.filter !== undefined) await put(16703, Buffer.from(new ProtoWriter().int(1, ids.filter).int(2, change.filter).finish()));
    await this.readSettings();
  }

  /** With `auto`, the exposure goes to the camera's auto mode (16700 mode 0); gain and filter are left as they are. */
  async shoot(settings: { exposure: number; gain: number; filter: number | null; count: number; auto?: boolean }): Promise<void> {
    const client = await this.connection();
    if (!this.params) await this.readSettings();
    const ids = this.params;
    if (!ids) throw new DwarfExportError('unreachable', 'The DWARF did not give its camera settings');
    const put = async (cmd: number, data: Buffer) => {
      try { await client.request(15, cmd, data, 3_000); } catch (err) { if (!(err instanceof DwarfConnectionError && err.code === 'timeout')) throw err; }
    };
    if (settings.auto) {
      await put(16700, Buffer.from(new ProtoWriter().int(1, ids.exp).int(2, 0).finish()));
    } else {
      if (settings.filter !== null) await put(16703, Buffer.from(new ProtoWriter().int(1, ids.filter).int(2, settings.filter).finish()));
      await put(16700, Buffer.from(new ProtoWriter().int(1, ids.exp).int(2, 1).int(3, settings.exposure).finish()));
      await put(16701, Buffer.from(new ProtoWriter().int(1, ids.gain).int(2, 1).int(3, settings.gain).finish()));
    }
    await put(16703, Buffer.from(new ProtoWriter().int(1, ids.count).int(2, settings.count).finish()));
    void this.readSettings();
    this.ownCapture = true;
    this.send('shoot', client, 11005, Buffer.from(new ProtoWriter().int(1, settings.filter ?? 0).finish()), code => {
      if (code !== -11503 && code !== -11530) {
        // -11513 and -11514 only say there was no GOTO: it shoots all the same.
        if (code !== -11513 && code !== -11514) this.ownCapture = false;
        return false;
      }
      client.request(3, 11050, Buffer.alloc(0), 30_000).catch(() => { /* the DWARF does not always answer it, and goes on */ });
      return true;
    });
  }

  /**
   * One step of the telephoto's focus motor (15001): `up` raises the position (direction 0, towards far), `down` lowers it. The
   * DWARF answers at once and sends the new position (15257).
   */
  async focusStep(direction: 'up' | 'down'): Promise<void> {
    const client = await this.connection();
    this.status.lastError = null;
    const reply = await client.request(8, 15001, Buffer.from(new ProtoWriter().int(1, direction === 'up' ? 0 : 1).finish()), 6_000);
    const code = new ProtoReader(reply).int32(1);
    if (code < 0) this.status.lastError = { command: 'focus', code, at: Date.now() };
  }

  /**
   * Steps the focus to the infinity position the DWARF keeps (15011), one step at a time as the app's +/- do: there is no single
   * order for it. Runs in the background, at most 400 steps, and stops on a refusal or once the position is reached.
   */
  async focusInfinity(): Promise<void> {
    const client = await this.connection();
    this.status.lastError = null;
    const target = new ProtoReader(await client.request(8, 15011, Buffer.alloc(0), 6_000)).int32(2);
    if (this.focusRun) return;
    this.focusRun = (async () => {
      try {
        if (this.status.focusPosition === null) await this.readDeviceState();
        for (let i = 0; i < 400 && this.client === client; i++) {
          const now = this.status.focusPosition;
          if (now === null || now === target) break;
          const reply = await client.request(8, 15001, Buffer.from(new ProtoWriter().int(1, now < target ? 0 : 1).finish()), 6_000);
          const code = new ProtoReader(reply).int32(1);
          if (code < 0) { this.status.lastError = { command: 'focus', code, at: Date.now() }; break; }
          // The new position comes as a notice; without one, count the step.
          const before = now;
          for (let w = 0; w < 16 && this.status.focusPosition === before; w++) await new Promise(r => setTimeout(r, 50));
          if (this.status.focusPosition === before) this.status.focusPosition = before + (before < target ? 1 : -1);
        }
      } catch (err) {
        if (err instanceof DwarfConnectionError) this.dropped();
      } finally {
        this.focusRun = null;
      }
    })();
  }

  /**
   * Switches the shooting mode (16402): deep sky (2) or solar system (3). Going to deep sky, the telephoto is made the main
   * camera again, as the app's T button does. The DWARF answers with the mode it is in.
   */
  async setMode(mode: DwarfMode): Promise<void> {
    const client = await this.connection();
    this.status.lastError = null;
    const reply = new ProtoReader(await client.request(14, 16402, Buffer.from(new ProtoWriter().int(1, mode === 'deep-sky' ? 2 : 3).finish()), 10_000));
    const code = reply.int32(1);
    if (code < 0) { this.status.lastError = { command: 'mode', code, at: Date.now() }; return; }
    this.status.mode = modeFromNumber(reply.int32(2)) ?? this.status.mode;
    if (mode === 'deep-sky') await mainTelephoto(client);
  }

  /** The astro autofocus (15004, mode 0: the full, slow one). It needs stars; its progress comes as notices 15278 and 15280. */
  async autofocus(): Promise<void> {
    const client = await this.connection();
    this.send('autofocus', client, 15004, Buffer.from(new ProtoWriter().int(1, 0).finish()));
  }

  /**
   * Switches one of the DWARF's own lights. It switches without answering the order (V1.5.5.1), so the order is not waited for: the
   * light's notice (15221, 15222) gives the new state.
   */
  async setLight(light: DwarfLight, on: boolean): Promise<void> {
    const client = await this.connection();
    this.status.lastError = null;
    client.request(5, LIGHT_ORDERS[light][on ? 'on' : 'off'], Buffer.alloc(0), 8_000).then(
      reply => {
        const code = new ProtoReader(reply).int32(1);
        if (code < 0) this.status.lastError = { command: 'light', code, at: Date.now() };
      },
      err => { if (err instanceof DwarfConnectionError && err.code !== 'timeout') this.dropped(); },
    );
  }

  /** Stops what runs: the capture (11006) when shooting, the autofocus (15005) while it focuses, else the GOTO or tracking (11015). */
  async stop(): Promise<void> {
    const client = await this.connection();
    const kind = this.status.activity?.kind;
    if (kind === 'focusing' && this.phases.get('focusing')) this.send('stop', client, 15005, Buffer.alloc(0));
    else this.send('stop', client, kind === 'shooting' ? 11006 : 11015, Buffer.alloc(0));
  }

  /** One notification from the DWARF (public for the tests). */
  handleNotify(cmd: number, data: Buffer): void {
    const r = new ProtoReader(data);
    switch (cmd) {
      case 15201: this.status.batteryPercent = r.uint(1); break;
      case 15202: this.status.charging = r.uint(1) === 1; break;
      case 15203: this.status.storage = { freeGb: r.uint(1), totalGb: r.uint(2) }; break;
      case 15243: this.status.temperatureC = r.int32(2); break;
      case 15221: this.status.lights.ring = r.uint(1) === 1; return;
      case 15222: this.status.lights.battery = r.uint(1) === 1; return;
      case 15257: this.status.focusPosition = r.int32(1); return;
      // Astro autofocus, slow (15278) and fast (15280): { 1: state }.
      case 15278:
      case 15280: this.phase('focusing', r.uint(1), null); break;
      case 15208:
        this.phase('shooting', r.uint(1), null);
        if (r.uint(1) !== 1 && r.uint(1) !== 2) this.frames = null;
        if (r.uint(1) === 3) this.captureEnded();
        break;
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

  /**
   * After a deep-sky capture the DWARF stays on its result: the wide-angle video stands still and the app asks to edit or close
   * it. Going live (11010) ends that, and keeps the mount tracking. Checked on a DWARF 3 (V1.5.5.1) on 2026-12-23.
   */
  private captureEnded(): void {
    if (!this.ownCapture) return;
    this.ownCapture = false;
    setTimeout(() => {
      this.client?.request(3, 11010, Buffer.alloc(0), 30_000).catch(() => { /* the capture is saved: only the video would wait */ });
    }, GO_LIVE_AFTER_MS);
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
  status.mode = modeFromNumber(r.uint(1));
  // Field 4 holds the focus: { 2: { 1: position } }.
  if (r.fields.has(4)) {
    const focus = new ProtoReader(r.bytes(4));
    if (focus.fields.has(2)) status.focusPosition = new ProtoReader(focus.bytes(2)).int32(1);
  }
  if (!r.fields.has(6)) return;
  const d = new ProtoReader(r.bytes(6));
  const sub = (field: number) => (d.fields.has(field) ? new ProtoReader(d.bytes(field)) : null);
  const ring = sub(1), dots = sub(2);
  if (ring) status.lights.ring = ring.uint(1) === 1;
  if (dots) status.lights.battery = dots.uint(1) === 1;
  const storage = sub(4);
  if (storage) status.storage = { freeGb: storage.uint(1), totalGb: storage.uint(2) };
  const temperature = sub(7);
  if (temperature?.fields.has(2)) status.temperatureC = temperature.int32(2);
  const mount = sub(8)?.uint(1);
  status.mount = mount === 1 ? 'eq' : mount === 2 ? 'altaz' : null;
  const battery = sub(9);
  if (battery?.fields.has(1)) status.batteryPercent = battery.uint(1);
}

/** The 64-bit ids of the telephoto's exposure, gain, filter and frame count, read as text (they do not fit a JavaScript number). */
export function readParamIds(body: string): ParamIds | null {
  type Param = { name?: string; paramId?: string };
  const data = (JSON.parse(body.replace(/"paramId"\s*:\s*(\d+)/g, '"paramId":"$1"')) as {
    data?: { cameraParams?: { cameraId: number; specialParams?: Record<string, Param>; generalParams?: Param[] }[];
      shootingTechSettings?: { cameraId: number; generalParams?: Param[] }[] };
  }).data;
  const tele = data?.cameraParams?.find(p => p.cameraId === 0);
  const tech = data?.shootingTechSettings?.find(p => p.cameraId === 0);
  const ids = [tele?.specialParams?.exp?.paramId, tele?.specialParams?.gain?.paramId,
    tele?.generalParams?.find(p => p.name === 'filterType')?.paramId, tech?.generalParams?.find(p => p.name === 'stackCount')?.paramId];
  if (ids.some(id => !id || id === '0')) return null;
  const [exp, gain, filter, count] = ids.map(id => BigInt(id!));
  return { exp, gain, filter, count };
}

/** The astro exposures (1 s and longer), gains and most frames the telephoto offers. */
export function readOptions(body: string): DwarfLiveStatus['options'] {
  type Param = { name?: string; values?: ({ value: number; name: string } | number)[]; maxValue?: number };
  const data = (JSON.parse(body) as {
    data?: { cameraParams?: { cameraId: number; specialParams?: Record<string, Param> }[]; shootingTechSettings?: { cameraId: number; generalParams?: Param[] }[] };
  }).data;
  const tele = data?.cameraParams?.find(p => p.cameraId === 0)?.specialParams;
  if (!tele?.exp?.values || !tele.gain?.values) return null;
  const exposures = tele.exp.values
    .filter((v): v is { value: number; name: string } => typeof v === 'object' && /^\d+(\.\d+)?$/.test(v.name) && Number(v.name) >= 1);
  const gains = tele.gain.values.filter((v): v is number => typeof v === 'number');
  const maxCount = data?.shootingTechSettings?.find(p => p.cameraId === 0)?.generalParams?.find(p => p.name === 'stackCount')?.maxValue ?? 999;
  return { exposures, gains, filters: [], maxCount };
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
  const status = watcherFor(dwarfHost(telescopeId)).ask();
  return { ...status, options: optionsForModel(status.options, dwarfModelOf(telescopeId)) };
}

/** What the DWARF offers, kept to what its model's table allows (models.ts), with the model's built-in filters. */
export function optionsForModel(options: DwarfLiveStatus['options'], model: DwarfModel): DwarfLiveStatus['options'] {
  if (!options) return null;
  const indexes = new Set(model.exposures.map(e => e.index));
  return {
    exposures: options.exposures.filter(e => indexes.has(e.value)),
    gains: options.gains.filter(g => gainIsValid(model, g)),
    filters: model.filters.map(f => ({ index: f.index, label: f.label })),
    maxCount: options.maxCount,
  };
}

/** The watcher of a DWARF, for its orders (liveControl.ts). */
export function dwarfWatcher(telescopeId: string): StatusWatcher {
  return watcherFor(dwarfHost(telescopeId));
}

/** Closes the status connection to this DWARF until the returned function is called (around sending or deleting a plan). */
export function holdDwarfStatus(host: string): () => void {
  return watcherFor(host).hold();
}

/** Clock, timezone, astro (deep-sky) mode and the telephoto as the main camera, as the app sets them before a GOTO. Each step best-effort. */
async function prepareAstro(client: DwarfClient, mode = 2): Promise<void> {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const steps: Array<[number, number, Buffer]> = [
    [4, 13000, encodeSetTime(Math.floor(Date.now() / 1000), -new Date().getTimezoneOffset() / 60)],
    [4, 13001, encodeSetTimezone(tz)],
    [14, 16402, Buffer.from(new ProtoWriter().int(1, mode).finish())],
    [14, 16404, Buffer.from(new ProtoWriter().message(3, new ProtoWriter().int(1, 1).finish()).finish())],
  ];
  for (const [module, cmd, data] of steps) {
    try { await client.request(module, cmd, data, 8_000); } catch (err) { if (err instanceof DwarfConnectionError && err.code !== 'timeout') throw err; }
  }
  if (mode === 2) await mainTelephoto(client);
}

/**
 * The telephoto as the main camera, as the app's T button does: high preview quality on the telephoto (10050 {1: 1}), low on
 * the wide angle (12036 {}). The DWARF has no "main camera" order; the app shows big the camera in high quality. Best-effort.
 */
async function mainTelephoto(client: DwarfClient): Promise<void> {
  const steps: Array<[number, number, Buffer]> = [[1, 10050, Buffer.from(new ProtoWriter().int(1, 1).finish())], [2, 12036, Buffer.alloc(0)]];
  for (const [module, cmd, data] of steps) {
    try { await client.request(module, cmd, data, 8_000); } catch (err) { if (err instanceof DwarfConnectionError && err.code !== 'timeout') throw err; }
  }
}
