/**
 * An ASIAIR night while it happens, for the Control page. Read-only: Nebulis listens, the ASIAIR app keeps the controls.
 *
 * Three sources, each what it is good at:
 *
 * - **The plan**, from the Autorun log of the night under way (captureLog.ts reads it into asiairEvents): the target,
 *   the batch and how far it has got, autofocus, flips, problems. Read again at most every LOG_EVERY_MS while someone
 *   watches, so it is as fresh as the ASIAIR's last line, and its problems reach the logbook during the night.
 * - **The guider**, port 4400: the ASIAIR's guider speaks PHD2's event-server protocol (one JSON object per line). Its
 *   GuideStep, StarLost, Settle*, AppState and GuidingStopped events give guiding as it happens.
 * - **The imager**, port 4700: it pushes events unasked. Seen on a real one (firmware 45.21): Temperature and CoolerPower
 *   (`value`), Station (Wi-Fi `sig_lev`), PiStatus (`temp`, `is_undervolt`, `is_overtemp`), and the rotator's own angle
 *   in CAAMove (`current_angle`). SolveAngleUpdate also has a `current_angle`, but it is a solved sky angle.
 *
 * Nothing is ever written to either socket. A telescope's two connections open when its live state is first asked for
 * and close IDLE_MS after it was last asked for, so they only exist while a Control page is open on it.
 */
import net from 'net';
import db from '../db.js';
import { log } from '../logger.js';
import { getProfileById, type TelescopeProfile } from '../telescopes.js';
import { syncAsiairLogs } from './captureLog.js';
import { PROBLEM_TYPES, type AutorunEventType } from './logParse.js';

export const IMAGER_PORT = 4700;
export const GUIDER_PORT = 4400;
const IDLE_MS = 90_000;
const LOG_EVERY_MS = 60_000;
/** Guide steps kept for the chart: an hour at the usual exposures. */
const STEPS_KEPT = 720;
const EVENTS_SEEN_KEPT = 40;

// ─── Guider: PHD2 events ─────────────────────────────────────────────────────

export interface GuideStep {
  /** When it was received, ms since the epoch. */
  at: number;
  /** Raw RA and Dec offset in guide-camera pixels; null when the star was lost. */
  ra: number | null;
  dec: number | null;
  starLost: boolean;
}

export interface GuiderState {
  /** PHD2's app state: Guiding, Stopped, Looping, Calibrating, LostLock, Paused, Selected. Null until heard. */
  appState: string | null;
  settling: boolean;
  steps: GuideStep[];
  lastStarLostAt: number | null;
  lastSettle: { at: number; ok: boolean; error: string | null } | null;
  lastDitherAt: number | null;
  /** A message the guider raised (PHD2 `Alert`). */
  lastAlert: { at: number; message: string } | null;
}

export const emptyGuider = (): GuiderState => ({
  appState: null, settling: false, steps: [], lastStarLostAt: null, lastSettle: null, lastDitherAt: null, lastAlert: null,
});

const numberOf = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Apply one guider event. Unknown events change nothing: the ASIAIR's guider may send more than PHD2 documents. */
export function applyGuiderEvent(state: GuiderState, ev: Record<string, unknown>, at: number): GuiderState {
  const push = (step: GuideStep) => {
    state.steps.push(step);
    if (state.steps.length > STEPS_KEPT) state.steps.splice(0, state.steps.length - STEPS_KEPT);
  };
  switch (ev.Event) {
    case 'AppState':
      state.appState = typeof ev.State === 'string' ? ev.State : state.appState;
      break;
    case 'GuideStep':
      state.appState = 'Guiding';
      push({ at, ra: numberOf(ev.RADistanceRaw), dec: numberOf(ev.DECDistanceRaw ?? ev.DecDistanceRaw), starLost: false });
      break;
    case 'StarLost':
      state.lastStarLostAt = at;
      push({ at, ra: null, dec: null, starLost: true });
      break;
    case 'StartGuiding':
      state.appState = 'Guiding';
      break;
    case 'GuidingStopped':
      state.appState = 'Stopped';
      state.settling = false;
      break;
    case 'Paused':
      state.appState = 'Paused';
      break;
    case 'Resumed':
      state.appState = 'Guiding';
      break;
    case 'LockPositionLost':
      state.appState = 'LostLock';
      break;
    case 'StartCalibration':
      state.appState = 'Calibrating';
      break;
    case 'LoopingExposures':
      if (state.appState !== 'Guiding') state.appState = 'Looping';
      break;
    case 'SettleBegin':
    case 'Settling':
      state.settling = true;
      break;
    case 'SettleDone':
      state.settling = false;
      state.lastSettle = { at, ok: ev.Status === 0, error: typeof ev.Error === 'string' && ev.Error ? ev.Error : null };
      break;
    case 'GuidingDithered':
      state.lastDitherAt = at;
      break;
    case 'Alert':
      if (typeof ev.Msg === 'string') state.lastAlert = { at, message: ev.Msg };
      break;
  }
  return state;
}

export interface GuideFigures {
  /** RMS over the last `windowMin` minutes of guided steps, in arc-seconds when the pixel scale is known, else pixels. */
  rmsRa: number | null;
  rmsDec: number | null;
  rmsTotal: number | null;
  steps: number;
  starLost: number;
}

export function recentGuiding(steps: GuideStep[], now: number, scale: number | null, windowMin = 10): GuideFigures {
  const recent = steps.filter(s => now - s.at <= windowMin * 60_000);
  const ok = recent.filter(s => s.ra !== null && s.dec !== null);
  const k = scale ?? 1;
  const rms = (v: number[]) => {
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    return Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length) * k;
  };
  const enough = ok.length >= 5;
  const rmsRa = enough ? rms(ok.map(s => s.ra as number)) : null;
  const rmsDec = enough ? rms(ok.map(s => s.dec as number)) : null;
  return {
    rmsRa, rmsDec, rmsTotal: rmsRa !== null && rmsDec !== null ? Math.hypot(rmsRa, rmsDec) : null,
    steps: recent.length, starLost: recent.filter(s => s.starLost).length,
  };
}

// ─── Imager ──────────────────────────────────────────────────────────────────

export interface ImagerState {
  temperatureC: number | null;
  coolerPowerPct: number | null;
  signalDbm: number | null;
  firmware: number | null;
  /** The ASIAIR's own computer: CPU temperature and power warnings. */
  piTempC: number | null;
  piWarning: 'undervolt' | 'overtemp' | 'overcurrent' | null;
  /** The rotator's mechanical angle while it moves (CAAMove). Not the camera angle the plan asks for. */
  rotatorDeg: number | null;
  updatedAt: number | null;
}

export const emptyImager = (): ImagerState => ({ temperatureC: null, coolerPowerPct: null, signalDbm: null, firmware: null, piTempC: null, piWarning: null, rotatorDeg: null, updatedAt: null });

export function applyImagerEvent(state: ImagerState, ev: Record<string, unknown>, at: number): ImagerState {
  const value = (...keys: string[]) => {
    for (const k of keys) {
      const n = numberOf(ev[k]);
      if (n !== null) return n;
    }
    return null;
  };
  switch (ev.Event) {
    case 'Temperature':
      state.temperatureC = value('value', 'temperature', 'temp') ?? state.temperatureC;
      state.updatedAt = at;
      break;
    case 'CoolerPower':
      state.coolerPowerPct = value('value', 'power', 'percent') ?? state.coolerPowerPct;
      state.updatedAt = at;
      break;
    case 'Station':
      state.signalDbm = value('sig_lev') ?? state.signalDbm;
      break;
    case 'Version':
      state.firmware = value('firmware_ver_int') ?? state.firmware;
      break;
    case 'PiStatus':
      state.piTempC = value('temp') ?? state.piTempC;
      state.piWarning = ev.is_undervolt === true ? 'undervolt' : ev.is_overtemp === true ? 'overtemp' : ev.is_over_current === true ? 'overcurrent' : null;
      break;
    // SolveAngleUpdate's current_angle is a solved sky angle, not the rotator's: left out.
    case 'CAAMove':
      state.rotatorDeg = value('current_angle') ?? state.rotatorDeg;
      break;
  }
  return state;
}

// ─── The plan, from the night's Autorun log ─────────────────────────────────

export interface PlanRow { at: string; type: AutorunEventType; target: string | null; message: string; data: Record<string, unknown> }

export interface PlanState {
  night: string | null;
  target: string | null;
  /** The last thing the log says: a target under way (true), or its run finished, paused or stopped (false). */
  running: boolean;
  batch: { count: number; exposureSec: number | null; frameType: string; done: number } | null;
  lastFrameAt: string | null;
  lastLineAt: string | null;
  lights: number;
  integrationSec: number;
  lastAutofocus: { at: string; position: number | null; temperatureC: number | null } | null;
  flips: number;
  lastFlipAt: string | null;
  problems: number;
  /** Where the mount was last sent or solved, and whether it tracks. From the log, so as of its last line about it. */
  mount: { raHours: number | null; decDeg: number | null; solved: boolean; at: string | null; tracking: boolean | null; home: boolean };
  /** The filter wheel's filter after its last change, or null when the night's log never changed it. */
  filter: string | null;
  /** The camera angle the rotator was last sent to (`CAA starts rotating … target angle`). */
  rotatorDeg: number | null;
  /** The latest events worth reading, newest first. */
  recent: PlanRow[];
}

const QUIET: ReadonlySet<AutorunEventType> = new Set<AutorunEventType>(['light', 'flat', 'center', 'guide_settle_failed', 'guide_start', 'guide_stop', 'slew', 'solve', 'tracking']);

/** What a night's Autorun events (oldest first) say about where the plan is. */
export function planState(night: string | null, rows: PlanRow[]): PlanState {
  const state: PlanState = {
    night, target: null, running: false, batch: null, lastFrameAt: null, lastLineAt: rows.at(-1)?.at ?? null,
    lights: 0, integrationSec: 0, lastAutofocus: null, flips: 0, lastFlipAt: null, problems: 0,
    mount: { raHours: null, decDeg: null, solved: false, at: null, tracking: null, home: false }, filter: null, rotatorDeg: null, recent: [],
  };
  for (const r of rows) {
    switch (r.type) {
      case 'target':
        state.target = r.target;
        state.running = true;
        state.batch = null;
        break;
      case 'run_end':
      case 'shutdown':
        state.running = false;
        break;
      case 'shooting':
        state.batch = {
          count: Number(r.data.count) || 0,
          exposureSec: numberOf(r.data.exposureSec),
          frameType: typeof r.data.frameType === 'string' ? r.data.frameType : 'light',
          done: 0,
        };
        break;
      case 'light':
      case 'flat': {
        const index = Number(r.data.index) || 0;
        if (state.batch) state.batch.done = Math.max(state.batch.done, index);
        state.lastFrameAt = r.at;
        if (r.type === 'light') {
          state.lights++;
          state.integrationSec += Number(r.data.exposureSec) || 0;
        }
        break;
      }
      case 'autofocus':
        state.lastAutofocus = { at: r.at, position: numberOf(r.data.position), temperatureC: numberOf(r.data.temperatureC) };
        break;
      case 'flip':
        state.flips++;
        state.lastFlipAt = r.at;
        break;
      case 'slew':
      case 'solve':
        state.mount = { ...state.mount, raHours: numberOf(r.data.raHours), decDeg: numberOf(r.data.decDeg), solved: r.type === 'solve', at: r.at, home: false };
        // A solve's Angle is the sky's position angle, not the rotator's (180° and more apart on a real night): left out.
        break;
      case 'tracking':
        state.mount.tracking = r.data.on === true;
        break;
      case 'home':
        state.mount = { ...state.mount, home: true, tracking: false, at: r.at };
        break;
      case 'filter':
        state.filter = typeof r.data.to === 'string' ? r.data.to : state.filter;
        break;
      case 'rotate':
        state.rotatorDeg = numberOf(r.data.toDeg) ?? state.rotatorDeg;
        break;
    }
    if (PROBLEM_TYPES.has(r.type)) state.problems++;
  }
  state.recent = rows.filter(r => !QUIET.has(r.type)).slice(-15).reverse();
  return state;
}

function readPlan(telescopeId: string): PlanState {
  const latest = db.prepare<[string], { night: string | null }>('SELECT MAX(night) AS night FROM asiairEvents WHERE telescopeId = ?').get(telescopeId);
  const night = latest?.night ?? null;
  if (!night) return planState(null, []);
  const rows = db.prepare<[string, string], { at: string; type: AutorunEventType; target: string | null; message: string; dataJson: string }>(
    'SELECT at, type, target, message, dataJson FROM asiairEvents WHERE telescopeId = ? AND night = ? ORDER BY at, file, seq',
  ).all(telescopeId, night);
  return planState(night, rows.map(r => {
    let data: Record<string, unknown> = {};
    try { data = JSON.parse(r.dataJson) as Record<string, unknown>; } catch { /* keep empty */ }
    return { at: r.at, type: r.type, target: r.target, message: r.message, data };
  }));
}

/** The pier side at the start of the latest guiding run, from its guide log header. */
function lastPierSide(telescopeId: string): { side: string; at: string } | null {
  const r = db.prepare<[string], { pierSide: string | null; startAt: string }>(
    'SELECT pierSide, startAt FROM asiairGuideRuns WHERE telescopeId = ? AND pierSide IS NOT NULL ORDER BY startAt DESC LIMIT 1',
  ).get(telescopeId);
  return r?.pierSide ? { side: r.pierSide, at: r.startAt } : null;
}

/** The guide camera's pixel scale, from the latest guide log read: PHD2's events give offsets in pixels. */
function guidePixelScale(telescopeId: string): number | null {
  return db.prepare<[string], { pixelScale: number | null }>(
    'SELECT pixelScale FROM asiairGuideRuns WHERE telescopeId = ? AND pixelScale IS NOT NULL ORDER BY startAt DESC LIMIT 1',
  ).get(telescopeId)?.pixelScale ?? null;
}

// ─── Connections ─────────────────────────────────────────────────────────────

interface PortLink {
  socket: net.Socket | null;
  connected: boolean;
  lastLineAt: number | null;
  error: string | null;
  retryTimer: NodeJS.Timeout | null;
}

interface Watch {
  id: string;
  host: string;
  lastAskedAt: number;
  imager: ImagerState;
  guider: GuiderState;
  ports: Record<number, PortLink>;
  /** Event names heard and how often, so an unknown one can be found and read. */
  seen: Map<string, number>;
  logReadAt: number;
  logReading: boolean;
  idleTimer: NodeJS.Timeout;
}

const watches = new Map<string, Watch>();

function connect(w: Watch, port: number): void {
  const link = w.ports[port];
  if (link.socket || watches.get(w.id) !== w) return;
  const socket = net.createConnection({ host: w.host, port });
  link.socket = socket;
  socket.setEncoding('utf8');
  socket.setTimeout(30_000);
  let buf = '';
  socket.on('connect', () => { link.connected = true; link.error = null; });
  socket.on('data', (chunk: string) => {
    buf += chunk;
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      link.lastLineAt = Date.now();
      let ev: Record<string, unknown>;
      try { ev = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
      const name = typeof ev.Event === 'string' ? `${port}:${ev.Event}` : `${port}:(reply)`;
      w.seen.set(name, (w.seen.get(name) ?? 0) + 1);
      if (w.seen.size > EVENTS_SEEN_KEPT) w.seen.delete(w.seen.keys().next().value as string);
      if (port === GUIDER_PORT) applyGuiderEvent(w.guider, ev, Date.now());
      else applyImagerEvent(w.imager, ev, Date.now());
    }
    if (buf.length > 1_000_000) buf = '';
  });
  // A quiet socket is normal (an idle guider says nothing); only a dead one is dropped.
  socket.on('timeout', () => { /* keep */ });
  const drop = (err?: Error) => {
    if (link.socket !== socket) return;
    link.socket = null;
    link.connected = false;
    if (err) link.error = err.message;
    socket.destroy();
    // The ASIAIR closes a client that sends nothing after about 16 s (seen on firmware 45.21). Nebulis still sends nothing:
    // it comes straight back, so only a second or two of events a quarter-minute is missed. A refused connection (the
    // ASIAIR off) is tried again more slowly.
    if (watches.get(w.id) === w && !link.retryTimer) {
      link.retryTimer = setTimeout(() => { link.retryTimer = null; connect(w, port); }, err ? 10_000 : 1_000);
      link.retryTimer.unref?.();
    }
  };
  socket.on('error', drop);
  socket.on('close', () => drop());
}

function stop(telescopeId: string): void {
  const w = watches.get(telescopeId);
  if (!w) return;
  watches.delete(telescopeId);
  clearTimeout(w.idleTimer);
  for (const link of Object.values(w.ports)) {
    if (link.retryTimer) clearTimeout(link.retryTimer);
    link.socket?.destroy();
    link.socket = null;
    link.connected = false;
  }
  log.info({ telescopeId }, '[asiair-live] stopped listening');
}

function watch(profile: TelescopeProfile): Watch {
  let w = watches.get(profile.id);
  const armIdle = () => setTimeout(() => {
    const cur = watches.get(profile.id);
    if (cur && Date.now() - cur.lastAskedAt >= IDLE_MS) stop(profile.id);
    else if (cur) cur.idleTimer = armIdle();
  }, IDLE_MS);
  if (!w) {
    const port = (): PortLink => ({ socket: null, connected: false, lastLineAt: null, error: null, retryTimer: null });
    w = {
      id: profile.id, host: profile.hostname, lastAskedAt: Date.now(), imager: emptyImager(), guider: emptyGuider(),
      ports: { [IMAGER_PORT]: port(), [GUIDER_PORT]: port() }, seen: new Map(), logReadAt: 0, logReading: false,
      idleTimer: armIdle(),
    };
    w.idleTimer.unref?.();
    watches.set(profile.id, w);
    log.info({ telescope: profile.name }, '[asiair-live] listening');
    connect(w, IMAGER_PORT);
    connect(w, GUIDER_PORT);
  }
  w.lastAskedAt = Date.now();
  return w;
}

function refreshLog(w: Watch, profile: TelescopeProfile): void {
  if (w.logReading || Date.now() - w.logReadAt < LOG_EVERY_MS) return;
  w.logReading = true;
  syncAsiairLogs(profile)
    .catch(err => log.warn({ err: err instanceof Error ? err.message : String(err) }, '[asiair-live] log read failed'))
    .finally(() => { w.logReading = false; w.logReadAt = Date.now(); });
}

export interface AsiairLive {
  host: string | null;
  imager: ImagerState & { connected: boolean; error: string | null };
  guider: {
    connected: boolean;
    error: string | null;
    appState: string | null;
    settling: boolean;
    pixelScale: number | null;
    /** Over the last ten minutes. */
    recent: GuideFigures;
    /** [ms since epoch, RA, Dec (″ with a known scale, else px), star lost 0/1], the last hour. */
    steps: [number, number | null, number | null, number][];
    lastStarLostAt: number | null;
    lastSettle: GuiderState['lastSettle'];
    lastDitherAt: number | null;
    lastAlert: GuiderState['lastAlert'];
  };
  plan: PlanState;
  /** East or West at the latest guiding start (PHD2 log header). */
  pierSide: { side: string; at: string } | null;
  logReadAt: number | null;
  /** Event names heard on each port, with counts. */
  heard: Record<string, number>;
}

/** The live state of an ASIAIR, opening the connections if this is the first ask. Null for another kind of telescope. */
export function asiairLive(telescopeId: string): AsiairLive | null {
  const profile = getProfileById(telescopeId);
  if (!profile || profile.kind !== 'asiair') return null;
  const plan = readPlan(telescopeId);
  const scale = guidePixelScale(telescopeId);
  if (!profile.hostname) {
    return {
      host: null, imager: { ...emptyImager(), connected: false, error: null },
      guider: { connected: false, error: null, appState: null, settling: false, pixelScale: scale, recent: recentGuiding([], Date.now(), scale), steps: [], lastStarLostAt: null, lastSettle: null, lastDitherAt: null, lastAlert: null },
      plan, pierSide: lastPierSide(telescopeId), logReadAt: null, heard: {},
    };
  }
  const w = watch(profile);
  refreshLog(w, profile);
  const k = scale ?? 1;
  const now = Date.now();
  return {
    host: w.host,
    imager: { ...w.imager, connected: w.ports[IMAGER_PORT].connected, error: w.ports[IMAGER_PORT].error },
    guider: {
      connected: w.ports[GUIDER_PORT].connected,
      error: w.ports[GUIDER_PORT].error,
      appState: w.guider.appState,
      settling: w.guider.settling,
      pixelScale: scale,
      recent: recentGuiding(w.guider.steps, now, scale),
      steps: w.guider.steps.map(s => [s.at, s.ra === null ? null : s.ra * k, s.dec === null ? null : s.dec * k, s.starLost ? 1 : 0]),
      lastStarLostAt: w.guider.lastStarLostAt,
      lastSettle: w.guider.lastSettle,
      lastDitherAt: w.guider.lastDitherAt,
      lastAlert: w.guider.lastAlert,
    },
    plan,
    pierSide: lastPierSide(telescopeId),
    logReadAt: w.logReadAt || null,
    heard: Object.fromEntries(w.seen),
  };
}

/** Close every connection (server shutdown, tests). */
export function stopAllAsiairLive(): void {
  for (const id of [...watches.keys()]) stop(id);
}
