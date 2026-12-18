/**
 * The Seestar's own control channel: line-delimited JSON on TCP 4700.
 *
 * It carries everything the app does with the telescope: the arm, go to, imaging, polar alignment, battery and power, the scope's own settings. Facts it is built around,
 * all measured on the device by the open-source seestarpy project:
 *   - One JSON object per line, each ended with CRLF. A request is `{id, verify: true, method, params}`; the reply carries the same
 *     `id` and a `code` (0 is success).
 *   - The scope pushes unsolicited events (`PiStatus`, `3PPA`, `AutoFocus` and others) on the same socket, between replies. They have
 *     an `Event` field and no matching `id`.
 *   - Firmware 7.18 and later opens with a challenge: `get_verify_str` returns a string, the client signs it (RSA, SHA-1, PKCS#1 v1.5)
 *     with the connection key and answers `verify_client`. Older firmware answers code 103 (no such method) and needs nothing.
 *   - Firmware 10 answers `verify_client` with a key for an encrypted session, and hangs up on any later command sent in the clear
 *     (`sessionCrypto.ts`).
 *   - An idle socket is dropped after about 15.5 s. Some jobs, polar alignment above all, are tied to the connection that started
 *     them and are canceled when it drops, so a job holds the link and a ping goes out every few seconds meanwhile.
 */
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { StringDecoder } from 'node:string_decoder';
import { log } from '../logger.js';
import { loadConnectionKey, onConnectionKeyChange, signChallenge } from './connectionKey.js';
import { isKnownEnvelope, openSession, SEALED_PREFIX, type ScopeSession, type SessionEnvelope } from './sessionCrypto.js';

export const CONTROL_PORT = 4700;
const CONNECT_TIMEOUT_MS = 10_000;
const REQUEST_TIMEOUT_MS = 10_000;
const SILENT_TIMEOUTS_BEFORE_DROP = 2;
const KEEPALIVE_INITIAL_DELAY_MS = 5_000;
/** Well inside the firmware's idle limit. */
const KEEPALIVE_MS = 5_000;
/** The scope's answer for a method it does not have, which is how old firmware says it wants no sign-in. */
const NO_SUCH_METHOD = 103;
/** The code of the Alert the scope sends, just before hanging up, when it already holds as many connections as it allows. */
const TOO_MANY_CONNECTIONS = 429;

export type ScopeLinkErrorKind = 'unreachable' | 'timeout' | 'no-key' | 'rejected-key' | 'closed' | 'protocol' | 'command' | 'released' | 'full';

export class ScopeLinkError extends Error {
  constructor(
    public readonly kind: ScopeLinkErrorKind,
    message: string,
    /** The scope's own result code when kind is 'command'. */
    public readonly code?: number,
  ) {
    super(message);
    this.name = 'ScopeLinkError';
  }
}

export interface ScopeReply {
  id: number;
  method?: string;
  code: number;
  result?: unknown;
  error?: string;
}

export interface ScopeEvent {
  Event: string;
  [field: string]: unknown;
}

/** An event as the page shows it: when it arrived and the few fields worth reading. */
export interface RecentEvent {
  at: string;
  event: string;
  state: string | null;
  detail: string | null;
}

/** Events the scope sends constantly, which say nothing a person needs to read. */
const QUIET_EVENTS = new Set(['PiStatus', 'Temp', 'BalanceSensor', 'GSensorMove', 'DiskSpace', 'Exposure', 'ContinuousExposure', 'Setting', 'SelectCamera', 'AIProcess']);
const RECENT_LIMIT = 40;

export interface ScopeLinkOptions {
  port?: number;
  /** PEM of the connection key, asked for each time a sign-in is needed. */
  key?: () => string | null;
  /** Opens the socket. Tests pass a fake scope here. */
  connect?: (port: number, host: string) => net.Socket;
  requestTimeoutMs?: number;
  keepaliveMs?: number;
}

export interface RequestOptions {
  timeoutMs?: number;
  /** Safe to send again once if the socket turns out to be dead. Reads are; a slew or a reboot is not. */
  idempotent?: boolean;
}

interface Pending {
  resolve: (reply: ScopeReply) => void;
  reject: (err: ScopeLinkError) => void;
  timer: NodeJS.Timeout;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Says whether Nebulis has let go of the telescope at an address (Disconnect on the Control page). Asked before every command, so no
 * page, job or background check can reach a released telescope, whichever of them is asking.
 */
let isReleasedHost: (host: string) => boolean = () => false;
export function setScopeLinkGate(gate: (host: string) => boolean): void {
  isReleasedHost = gate;
}

export class ScopeLink extends EventEmitter {
  private socket: net.Socket | null = null;
  private authenticated = false;
  /** Set once a firmware 10 sign-in hands out a session. Belongs to one socket. */
  private session: ScopeSession | null = null;
  /** Requests sent in the clear during a session (the keep-alive): the only ones a clear reply may answer. */
  private readonly clearIds = new Set<number>();
  private connecting: Promise<void> | null = null;
  private nextId = 100;
  private readonly pending = new Map<number, Pending>();
  private readonly decoder = new StringDecoder('utf8');
  private buffer = '';
  private holders = 0;
  /** Counts the closes, so a hold taken before one cannot release a hold taken after it. */
  private closes = 0;
  /** Requests that timed out in a row with nothing heard from the telescope between them. */
  private silentTimeouts = 0;
  private keepaliveTimer: NodeJS.Timeout | null = null;
  /** The newest event of each kind, so a status page can read the last PiStatus without waiting for the next one. */
  private readonly latest = new Map<string, ScopeEvent>();
  private readonly recent: RecentEvent[] = [];

  private readonly port: number;
  private readonly key: () => string | null;
  private readonly openSocket: (port: number, host: string) => net.Socket;
  private readonly requestTimeoutMs: number;
  private readonly keepaliveMs: number;

  constructor(public readonly host: string, options: ScopeLinkOptions = {}) {
    super();
    this.port = options.port ?? CONTROL_PORT;
    this.key = options.key ?? loadConnectionKey;
    this.openSocket = options.connect ?? ((port, address) => net.connect({ port, host: address }));
    this.requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
    this.keepaliveMs = options.keepaliveMs ?? KEEPALIVE_MS;
  }

  get connected(): boolean {
    return this.authenticated && this.socket !== null && !this.socket.destroyed;
  }

  latestEvent(name: string): ScopeEvent | null {
    return this.latest.get(name) ?? null;
  }

  /** The scope's own progress and error events, newest first. The constant status chatter is left out. */
  recentEvents(limit = RECENT_LIMIT): RecentEvent[] {
    return this.recent.slice(0, limit);
  }

  /** Sends one command and resolves with the scope's reply. Rejects with kind 'command' when the scope answers with a non-zero code. */
  async request(method: string, params?: unknown, options: RequestOptions = {}): Promise<ScopeReply> {
    const timeoutMs = options.timeoutMs ?? this.requestTimeoutMs;
    const send = async (): Promise<ScopeReply> => {
      await this.ensureReady();
      return this.sendFrame({ verify: true, method, ...(params === undefined ? {} : { params }) }, timeoutMs);
    };
    let reply: ScopeReply;
    try {
      reply = await send();
    } catch (err) {
      if (!(options.idempotent && err instanceof ScopeLinkError && err.kind === 'closed')) throw err;
      reply = await send();
    }
    if (reply.code !== 0) {
      throw new ScopeLinkError('command', reply.error ? `The telescope refused ${method}: ${reply.error}` : `The telescope refused ${method} (code ${reply.code}).`, reply.code);
    }
    return reply;
  }

  /**
   * Keeps the connection alive until the returned function is called. Hold it for a job the scope ties to this connection.
   * A dropped connection while held is reported with a 'closed' event, because the scope has canceled the job by then.
   */
  hold(): () => void {
    this.holders++;
    if (this.holders === 1) {
      this.keepaliveTimer = setInterval(() => void this.ping(), this.keepaliveMs);
      this.keepaliveTimer.unref();
    }
    let released = false;
    const takenAt = this.closes;
    return () => {
      if (released || takenAt !== this.closes) return;
      released = true;
      this.holders--;
      if (this.holders === 0 && this.keepaliveTimer) {
        clearInterval(this.keepaliveTimer);
        this.keepaliveTimer = null;
      }
    };
  }

  close(): void {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
    this.holders = 0;
    this.closes++;
    this.socket?.destroy();
  }

  private async ping(): Promise<void> {
    if (!this.connected) return;
    try {
      await this.sendFrame({ verify: true, method: 'test_connection' }, this.requestTimeoutMs);
    } catch (err) {
      log.warn({ host: this.host, err: err instanceof Error ? err.message : err }, '[scope-link] keepalive failed');
    }
  }

  private ensureReady(): Promise<void> {
    if (isReleasedHost(this.host)) return Promise.reject(new ScopeLinkError('released', 'Nebulis is disconnected from this telescope. Connect to control it.'));
    if (this.connected) return Promise.resolve();
    this.connecting ??= this.open().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async open(): Promise<void> {
    this.socket?.destroy();
    const socket = this.openSocket(this.port, this.host);
    this.socket = socket;
    this.buffer = '';
    this.session = null;
    this.clearIds.clear();

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new ScopeLinkError('unreachable', `The telescope at ${this.host} did not answer on port ${this.port}.`));
      }, CONNECT_TIMEOUT_MS);
      socket.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      socket.once('error', err => {
        clearTimeout(timer);
        reject(new ScopeLinkError('unreachable', `Could not reach the telescope at ${this.host}: ${err.message}`));
      });
    });

    socket.setNoDelay(true);
    // Lets the operating system notice a telescope that is gone within seconds rather than minutes.
    socket.setKeepAlive(true, KEEPALIVE_INITIAL_DELAY_MS);
    this.silentTimeouts = 0;
    socket.on('data', chunk => this.onData(socket, chunk));
    socket.on('error', () => undefined);
    socket.on('close', () => this.onClose(socket));

    try {
      await this.signIn();
    } catch (err) {
      socket.destroy();
      throw err;
    }
    if (isReleasedHost(this.host)) {
      socket.destroy();
      throw new ScopeLinkError('released', 'Nebulis is disconnected from this telescope. Connect to control it.');
    }
    this.authenticated = true;
  }

  /** The firmware 7.18+ challenge. Resolves without signing when the firmware does not ask for one. */
  private async signIn(): Promise<void> {
    const first = await this.sendFrame({ method: 'get_verify_str', params: 'verify' }, this.requestTimeoutMs);
    const challenge = isRecord(first.result) ? first.result.str : first.result;
    if (first.code === NO_SUCH_METHOD || typeof challenge !== 'string' || challenge === '') return;

    const pem = this.key();
    if (!pem) {
      throw new ScopeLinkError('no-key', 'This telescope needs the Seestar connection key. Import the Seestar app file first.');
    }
    const verified = await this.sendFrame(
      { method: 'verify_client', params: { sign: signChallenge(pem, challenge), data: challenge } },
      this.requestTimeoutMs,
    );
    if (verified.code !== 0) {
      throw new ScopeLinkError(
        'rejected-key',
        'The telescope did not accept the connection key. Import the Seestar app file again, from the newest version of the app.',
        verified.code,
      );
    }
    const envelope = isRecord(verified.result) ? verified.result.key_envelope : undefined;
    // 9.75 sends an envelope with no msg_fmt: it covers only the Wi-Fi password fields, and the messages stay in the clear as before.
    if (isRecord(envelope) && envelope.msg_fmt !== undefined) {
      // Firmware 10: everything from here on is encrypted. The app no longer sends the confirmation below, and the scope hangs up on it.
      this.session = this.startSession(pem, challenge, envelope as unknown as SessionEnvelope);
      return;
    }
    try {
      await this.sendFrame({ method: 'pi_is_verified', params: 'verify' }, this.requestTimeoutMs);
    } catch {
      // The official app carries on when this confirmation fails.
    }
  }

  private startSession(pem: string, challenge: string, envelope: SessionEnvelope): ScopeSession {
    if (!isKnownEnvelope(envelope)) {
      throw new ScopeLinkError('protocol', 'This telescope firmware uses an encryption this version of Nebulis does not know. Update Nebulis.');
    }
    try {
      return openSession(pem, challenge, envelope.data);
    } catch {
      throw new ScopeLinkError('rejected-key', 'The connection key cannot open the telescope\'s session. Import the Seestar app file again, from the newest version of the app.');
    }
  }

  private sendFrame(message: Record<string, unknown>, timeoutMs: number): Promise<ScopeReply> {
    const socket = this.socket;
    if (!socket || socket.destroyed) return Promise.reject(new ScopeLinkError('closed', 'The connection to the telescope closed.'));
    const id = this.nextId++;
    if (this.nextId > 1_000_000_000) this.nextId = 100;
    return new Promise<ScopeReply>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new ScopeLinkError('timeout', 'The telescope did not answer in time.'));
        // A telescope that vanishes (battery out, Wi-Fi gone) never closes the socket. Two timeouts with nothing heard between them is the
        // sign: drop the connection so the next command reconnects and says "unreachable" at once, not "no answer" after 10 s each time.
        this.silentTimeouts += 1;
        if (this.silentTimeouts >= SILENT_TIMEOUTS_BEFORE_DROP && this.socket === socket) {
          log.warn({ host: this.host }, '[scope-link] no answer twice in a row: dropping the connection');
          socket.destroy();
        }
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      const text = JSON.stringify({ id, ...message });
      // The keep-alive stays in the clear, as the app sends it.
      const clear = message.method === 'test_connection';
      if (this.session && clear) this.clearIds.add(id);
      const line = this.session && !clear ? this.session.seal(text) : text;
      socket.write(`${line}\r\n`, err => {
        if (!err) return;
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new ScopeLinkError('closed', 'The connection to the telescope closed.'));
      });
    });
  }

  private onData(socket: net.Socket, chunk: Buffer): void {
    if (socket !== this.socket) return;
    this.silentTimeouts = 0;
    this.buffer += this.decoder.write(chunk);
    for (;;) {
      const end = this.buffer.indexOf('\n');
      if (end < 0) return;
      const line = this.buffer.slice(0, end).trim();
      this.buffer = this.buffer.slice(end + 1);
      if (line) this.onFrame(line);
    }
  }

  private onFrame(line: string): void {
    let text: string = line;
    if (line.startsWith(SEALED_PREFIX)) {
      const opened = this.session?.open(line) ?? null;
      if (opened === null) {
        log.warn({ host: this.host }, '[scope-link] dropped a message that is not part of this session');
        return;
      }
      text = opened;
    }
    let frame: unknown;
    try {
      frame = JSON.parse(text);
    } catch {
      return;
    }
    if (!isRecord(frame)) return;
    // Once there is a session, a clear line proves nothing about who sent it: only the keep-alive's reply is taken.
    if (this.session && !line.startsWith(SEALED_PREFIX) && !(typeof frame.id === 'number' && this.clearIds.delete(frame.id))) return;

    if (frame.Event === 'Alert' && frame.code === TOO_MANY_CONNECTIONS) {
      this.rejectPending(new ScopeLinkError('full', 'The telescope has too many connections. Close the Seestar app and other apps connected to it, or restart the telescope.'));
    }

    if (typeof frame.Event === 'string' && !(this.session && !line.startsWith(SEALED_PREFIX))) {
      const event = frame as ScopeEvent;
      this.latest.set(event.Event, event);
      if (!QUIET_EVENTS.has(event.Event)) {
        const error = typeof event.error === 'string' ? event.error : null;
        this.recent.unshift({
          at: new Date().toISOString(),
          event: event.Event,
          state: typeof event.state === 'string' ? event.state : null,
          detail: error,
        });
        if (this.recent.length > RECENT_LIMIT) this.recent.length = RECENT_LIMIT;
      }
      this.emit('event', event);
      return;
    }
    const id = frame.id;
    if (typeof id !== 'number') return;
    const waiting = this.pending.get(id);
    if (!waiting) return;
    this.pending.delete(id);
    clearTimeout(waiting.timer);
    waiting.resolve({
      id,
      method: typeof frame.method === 'string' ? frame.method : undefined,
      code: typeof frame.code === 'number' ? frame.code : -1,
      result: frame.result,
      error: typeof frame.error === 'string' ? frame.error : undefined,
    });
  }

  private onClose(socket: net.Socket): void {
    if (socket !== this.socket) return;
    this.authenticated = false;
    this.socket = null;
    this.rejectPending(new ScopeLinkError('closed', 'The connection to the telescope closed.'));
    this.emit('closed');
  }

  private rejectPending(error: ScopeLinkError): void {
    for (const [id, waiting] of this.pending) {
      clearTimeout(waiting.timer);
      waiting.reject(error);
      this.pending.delete(id);
    }
  }
}

const links = new Map<string, ScopeLink>();

/** One link per telescope address, shared by every request and job. */
export function getScopeLink(host: string): ScopeLink {
  let link = links.get(host);
  if (!link) {
    link = new ScopeLink(host);
    links.set(host, link);
  }
  return link;
}

/** Drops one address's link, for a telescope whose hostname changed or that was removed. */
export function forgetScopeLink(host: string): void {
  const link = links.get(host);
  if (!link) return;
  link.close();
  links.delete(host);
}

/** Drops every link. They sign in again, with whatever key is stored then, on the next command. */
export function resetScopeLinks(): void {
  for (const link of links.values()) link.close();
  links.clear();
}

onConnectionKeyChange(resetScopeLinks);
