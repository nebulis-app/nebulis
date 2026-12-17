/**
 * A short-lived control connection to a DWARF: ws://<host>:9900, protobuf
 * `WsPacket` frames (messages.ts). Opened for one export, closed right after.
 *
 * Uses the WebSocket built into Node 22+, so there is no `ws` dependency. The
 * constructor can be swapped for tests (a fake telescope), see `WebSocketLike`.
 *
 * Only one client controls a DWARF at a time: with the DWARFLAB app connected
 * the device may answer "busy" (-11501 / -16309), which the service reports.
 */
import crypto from 'crypto';
import { decodeWsPacket, encodeWsPacket, MessageType, type WsPacket } from './messages.js';

export const DWARF_WS_PORT = 9900;

/** The subset of the WHATWG WebSocket this client uses. */
export interface WebSocketLike {
  binaryType: string;
  readyState: number;
  send(data: Uint8Array | string): void;
  close(): void;
  addEventListener(type: 'open' | 'close' | 'error' | 'message', listener: (ev: { data?: unknown; code?: number }) => void): void;
}
export type WebSocketCtor = new (url: string) => WebSocketLike;

export type DwarfConnectionErrorCode = 'unreachable' | 'timeout' | 'closed' | 'occupied';

/** WebSocket close code the DWARF sends, right after accepting, while another
 *  client (the DWARFLAB app on any device, dwarfAlp, …) holds it; reason
 *  "DEVICE_OCCUPIED" (field-observed, DWARF 3 V1.5.5.1). */
export const DWARF_CLOSE_OCCUPIED = 4409;

export class DwarfConnectionError extends Error {
  constructor(readonly code: DwarfConnectionErrorCode, message: string) {
    super(message);
    this.name = 'DwarfConnectionError';
  }
}

const OPEN = 1;

/** One id per Nebulis process, like an app install. */
const PROCESS_CLIENT_ID = crypto.randomUUID();

interface Waiter {
  cmd: number;
  resolve: (p: WsPacket) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class DwarfClient {
  private waiters: Waiter[] = [];
  private notifyHandlers: Array<(p: WsPacket) => void> = [];
  private closed = false;
  private closeError: Error | null = null;

  private constructor(private ws: WebSocketLike, readonly host: string, readonly clientId: string) {
    ws.addEventListener('message', ev => this.onMessage(ev.data));
    ws.addEventListener('close', ev => this.failAll(ev.code === DWARF_CLOSE_OCCUPIED
      ? new DwarfConnectionError('occupied', `The DWARF at ${host} is in use by another client`)
      : new DwarfConnectionError('closed', `The DWARF at ${host} closed the connection`)));
    ws.addEventListener('error', () => this.failAll(new DwarfConnectionError('closed', `Connection to the DWARF at ${host} failed`)));
  }

  static connect(
    host: string,
    opts: { timeoutMs?: number; WebSocketImpl?: WebSocketCtor; clientId?: string } = {},
  ): Promise<DwarfClient> {
    const Impl: WebSocketCtor | undefined = opts.WebSocketImpl ?? (globalThis as { WebSocket?: WebSocketCtor }).WebSocket;
    if (!Impl) return Promise.reject(new Error('This Node.js has no WebSocket client (Node 22 or later is required)'));
    const url = `ws://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${DWARF_WS_PORT}`;
    return new Promise((resolve, reject) => {
      let settled = false;
      let ws: WebSocketLike;
      try {
        ws = new Impl(url);
      } catch (err) {
        reject(new DwarfConnectionError('unreachable', err instanceof Error ? err.message : String(err)));
        return;
      }
      ws.binaryType = 'arraybuffer';
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { ws.close(); } catch { /* ignore */ }
        reject(new DwarfConnectionError('timeout', `No answer from a DWARF at ${host}:${DWARF_WS_PORT}`));
      }, opts.timeoutMs ?? 8000);
      ws.addEventListener('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(new DwarfClient(ws, host, opts.clientId ?? PROCESS_CLIENT_ID));
      });
      const fail = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new DwarfConnectionError('unreachable', `Could not connect to a DWARF at ${host}:${DWARF_WS_PORT}`));
      };
      ws.addEventListener('error', fail);
      ws.addEventListener('close', fail);
    });
  }

  private onMessage(data: unknown): void {
    let buf: Buffer;
    if (data instanceof ArrayBuffer) buf = Buffer.from(data);
    else if (ArrayBuffer.isView(data)) buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    else return; // text frames ("pong" and the like) carry nothing for us
    let packet: WsPacket;
    try {
      packet = decodeWsPacket(buf);
    } catch {
      return;
    }
    if (packet.type === MessageType.NOTIFY) {
      for (const h of this.notifyHandlers) h(packet);
      return;
    }
    if (packet.type === MessageType.REQUEST) return;
    const i = this.waiters.findIndex(w => w.cmd === packet.cmd);
    if (i === -1) return;
    const [w] = this.waiters.splice(i, 1);
    clearTimeout(w.timer);
    w.resolve(packet);
  }

  private failAll(err: Error): void {
    this.closed = true;
    // The first reason wins: a close with a code says more than the error after it.
    this.closeError ??= err;
    for (const w of this.waiters.splice(0)) {
      clearTimeout(w.timer);
      w.reject(err);
    }
  }

  /** Send one request and wait for the device's answer to the same command. */
  request(moduleId: number, cmd: number, data: Buffer, timeoutMs = 10_000): Promise<Buffer> {
    if (this.closed || this.ws.readyState !== OPEN) {
      return Promise.reject(this.closeError ?? new DwarfConnectionError('closed', `The connection to the DWARF at ${this.host} is closed`));
    }
    return new Promise<Buffer>((resolve, reject) => {
      const timer = setTimeout(() => {
        const i = this.waiters.findIndex(w => w.timer === timer);
        if (i !== -1) this.waiters.splice(i, 1);
        reject(new DwarfConnectionError('timeout', `The DWARF did not answer command ${cmd}`));
      }, timeoutMs);
      this.waiters.push({ cmd, resolve: p => resolve(p.data), reject, timer });
      this.ws.send(encodeWsPacket({ moduleId, cmd, type: MessageType.REQUEST, data, clientId: this.clientId }));
    });
  }

  /** Listen for notifications (type 2) while the connection is open. */
  onNotify(handler: (p: WsPacket) => void): void {
    this.notifyHandlers.push(handler);
  }

  close(): void {
    this.closed = true;
    try { this.ws.close(); } catch { /* ignore */ }
    this.failAll(new DwarfConnectionError('closed', 'closed'));
  }
}
