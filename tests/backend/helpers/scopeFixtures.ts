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

interface Fw10Session { envelope: Record<string, unknown>; seal(text: string): string; open(line: string): string | null }

/**
 * The telescope's side of firmware 10's encrypted session, written out here on its own (not with the code under test), from a
 * recording of the Seestar 3.5.0 app talking to an S50 Pro on 10.03.
 */
function fw10Session(clientKey: crypto.KeyObject, challenge: string): Fw10Session {
  const secret = crypto.randomBytes(48);
  const derive = (direction: string) => Buffer.from(crypto.hkdfSync('sha256', secret.subarray(16), secret.subarray(0, 16), `seestar-rpc-v1/json/${direction}`, 20));
  const toScope = derive('c2s');
  const fromScope = derive('s2c');
  const sessionId = secret.subarray(0, 16);
  const context = Buffer.from([0, 4, ...Buffer.from('json'), 0, 0, 0, 0, 0, 0]);
  const aad = (direction: 0 | 1, header: Buffer) => Buffer.concat([Buffer.from('seestar-field-v1'), Buffer.from([direction]), header, context]);
  let sent = 0n;
  let seen = 0n;
  return {
    envelope: {
      version: 1, wrap: 'RSA-OAEP-SHA256', msg_fmt: 'rpc1', kdf: 'HKDF-SHA256', cipher: 'AES-128-GCM',
      data: crypto.publicEncrypt({ key: clientKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256', oaepLabel: Buffer.from(`seestar-rpc-envelope-v1:${challenge}`) }, secret).toString('base64'),
    },
    seal(text) {
      const sequence = Buffer.alloc(8);
      sequence.writeBigUInt64BE(++sent);
      const header = Buffer.concat([sessionId, sequence, fromScope.subarray(16), sequence]);
      const cipher = crypto.createCipheriv('aes-128-gcm', fromScope.subarray(0, 16), header.subarray(24));
      cipher.setAAD(aad(1, header));
      return `rpc1:${Buffer.concat([header, cipher.update(text), cipher.final(), cipher.getAuthTag()]).toString('base64')}`;
    },
    open(line) {
      const bytes = Buffer.from(line.slice(5), 'base64');
      const header = bytes.subarray(0, 36);
      const sequence = header.readBigUInt64BE(16);
      if (!header.subarray(0, 16).equals(sessionId) || !header.subarray(24, 28).equals(toScope.subarray(16)) || sequence <= seen) return null;
      try {
        const decipher = crypto.createDecipheriv('aes-128-gcm', toScope.subarray(0, 16), header.subarray(24));
        decipher.setAAD(aad(0, header));
        decipher.setAuthTag(bytes.subarray(-16));
        const text = Buffer.concat([decipher.update(bytes.subarray(36, -16)), decipher.final()]).toString('utf8');
        seen = sequence;
        return text;
      } catch {
        return null;
      }
    },
  };
}

export async function fakeScope(
  handler: (frame: Frame, scope: FakeScope) => Reply,
  options: { verifyWith?: string | null; firmware?: 'new' | 'old' | '10' | '9.75'; envelope?: Record<string, unknown> } = {},
): Promise<FakeScope> {
  const received: Frame[] = [];
  const connections: net.Socket[] = [];
  const challenge = 'c0ffee-challenge';
  const publicKey = options.verifyWith ? crypto.createPublicKey(options.verifyWith) : null;

  // Firmware 10: each socket that signs in gets its own session, and from then on speaks encrypted.
  const sessions = new Map<net.Socket, Fw10Session>();
  const writeTo = (socket: net.Socket, message: Record<string, unknown>): void => {
    const session = sessions.get(socket);
    socket.write(`${session ? session.seal(JSON.stringify(message)) : JSON.stringify(message)}\r\n`);
  };
  const respond = (socket: net.Socket, frame: Frame, reply: Reply): void => {
    if (reply === null) return;
    const message = { jsonrpc: '2.0', method: frame.method, code: 0, ...reply, id: frame.id };
    // The keep-alive stays in the clear in both directions.
    if (frame.method === 'test_connection') socket.write(`${JSON.stringify(message)}\r\n`);
    else writeTo(socket, message);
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
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const session = sessions.get(socket);
        let text = line;
        if (session && line.startsWith('rpc1:')) {
          const opened = session.open(line);
          if (opened === null) { socket.destroy(); return; }
          text = opened;
        } else if (session && (JSON.parse(line) as Frame).method !== 'test_connection') {
          // What 10.03 does with a plain command after sign-in: it hangs up.
          socket.destroy();
          return;
        }
        const frame = JSON.parse(text) as Frame;
        received.push(frame);
        // A status event arrives first, as it does on the real device, so a reply is never the first frame read.
        writeTo(socket, { Event: 'PiStatus', battery_capacity: 50 });
        if (frame.method === 'get_verify_str') {
          respond(socket, frame, options.firmware === 'old' ? { code: 103, error: 'method not found' } : { result: challenge });
        } else if (frame.method === 'verify_client') {
          const params = frame.params as { sign: string; data: string };
          const ok = publicKey !== null && params.data === challenge && crypto.verify(
            'sha1', Buffer.from(challenge), { key: publicKey, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(params.sign, 'base64'));
          if (ok && options.firmware === '10') {
            const next = fw10Session(publicKey!, challenge);
            respond(socket, frame, { result: { key_envelope: { ...next.envelope, ...options.envelope } } });
            sessions.set(socket, next);
          } else if (ok && options.firmware === '9.75') {
            respond(socket, frame, { result: { key_envelope: { version: 1, wrap: 'RSA-OAEP-SHA256', kdf: 'HKDF-SHA256', cipher: 'AES-128-GCM', data: 'd2lmaS1vbmx5' } } });
          } else {
            respond(socket, frame, ok ? { result: 0 } : { code: 1, error: 'verify failed' });
          }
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
    push: event => connections.forEach(c => writeTo(c, event)),
    dropAll: () => connections.splice(0).forEach(c => c.destroy()),
    close: () => new Promise<void>(resolve => {
      connections.forEach(c => c.destroy());
      server.close(() => resolve());
    }),
  };
  return scope;
}
