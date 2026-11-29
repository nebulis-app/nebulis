import archiver from 'archiver';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

/** Fixtures for the Seestar port 4700 tests: a real RSA key, APK and XAPK zips, and a fake scope on a real socket. */

export function newRsaKey(): string {
  return crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
}

/** A native library: noise, the PEM split the way a compiler might store it, more noise. */
export function fakeLibrary(pem: string): Buffer {
  return Buffer.concat([crypto.randomBytes(5000), Buffer.from('\0\0libssl\0'), Buffer.from(pem), crypto.randomBytes(3000)]);
}

export async function zipFile(dir: string, name: string, files: Record<string, Buffer>, store: boolean): Promise<string> {
  const dest = path.join(dir, name);
  const output = fs.createWriteStream(dest);
  const archive = archiver('zip', { store, zlib: { level: 6 } });
  const done = new Promise<void>((resolve, reject) => {
    output.on('close', resolve);
    archive.on('error', reject);
  });
  archive.pipe(output);
  for (const [entry, data] of Object.entries(files)) archive.append(data, { name: entry });
  await archive.finalize();
  await done;
  return dest;
}

export interface Frame { id: number; method: string; params?: unknown; verify?: boolean }

export interface FakeScope {
  port: number;
  /** Every request the scope received, handshake included. */
  received: Frame[];
  connections: net.Socket[];
  push(event: Record<string, unknown>): void;
  dropAll(): void;
  close(): Promise<void>;
}

export type Reply = { code?: number; result?: unknown; error?: string } | null;

export async function fakeScope(
  handler: (frame: Frame, scope: FakeScope) => Reply,
  options: { verifyWith?: string | null; firmware?: 'new' | 'old' } = {},
): Promise<FakeScope> {
  const received: Frame[] = [];
  const connections: net.Socket[] = [];
  const challenge = 'c0ffee-challenge';
  const publicKey = options.verifyWith ? crypto.createPublicKey(options.verifyWith) : null;

  const respond = (socket: net.Socket, frame: Frame, reply: Reply): void => {
    if (reply === null) return;
    socket.write(`${JSON.stringify({ jsonrpc: '2.0', method: frame.method, code: 0, ...reply, id: frame.id })}\r\n`);
  };

  const server = net.createServer(socket => {
    connections.push(socket);
    // An event and a reply are two small writes. Linux holds the second until the first is acknowledged (about 40 ms each
    // time), which macOS loopback does not, so tests with fixed waits passed on a Mac and failed in CI.
    socket.setNoDelay(true);
    let buffer = '';
    socket.on('error', () => undefined);
    socket.on('data', chunk => {
      buffer += chunk.toString('utf8');
      for (;;) {
        const end = buffer.indexOf('\r\n');
        if (end < 0) return;
        const frame = JSON.parse(buffer.slice(0, end)) as Frame;
        buffer = buffer.slice(end + 2);
        received.push(frame);
        // A status event arrives first, as it does on the real device, so a reply is never the first frame read.
        socket.write(`${JSON.stringify({ Event: 'PiStatus', battery_capacity: 50 })}\r\n`);
        if (frame.method === 'get_verify_str') {
          respond(socket, frame, options.firmware === 'old' ? { code: 103, error: 'method not found' } : { result: challenge });
        } else if (frame.method === 'verify_client') {
          const params = frame.params as { sign: string; data: string };
          const ok = publicKey !== null && params.data === challenge && crypto.verify(
            'sha1', Buffer.from(challenge), { key: publicKey, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(params.sign, 'base64'));
          respond(socket, frame, ok ? { result: 0 } : { code: 1, error: 'verify failed' });
        } else if (frame.method === 'pi_is_verified') {
          respond(socket, frame, { result: 'ok' });
        } else {
          respond(socket, frame, handler(frame, scope));
        }
      }
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const scope: FakeScope = {
    port: (server.address() as net.AddressInfo).port,
    received,
    connections,
    push: event => connections.forEach(c => c.write(`${JSON.stringify(event)}\r\n`)),
    dropAll: () => connections.splice(0).forEach(c => c.destroy()),
    close: () => new Promise<void>(resolve => {
      connections.forEach(c => c.destroy());
      server.close(() => resolve());
    }),
  };
  return scope;
}
