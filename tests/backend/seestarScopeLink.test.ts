import { vi, afterEach, beforeEach, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { extractConnectionKey, ApkKeyError, pemKeysInBinary } from '../../server/lib/seestar/apkKey.js';
import {
  connectionKeyStatus,
  deleteConnectionKey,
  fingerprintOf,
  loadConnectionKey,
  saveConnectionKey,
  signChallenge,
} from '../../server/lib/seestar/connectionKey.js';
import { ScopeLink, ScopeLinkError, type ScopeEvent } from '../../server/lib/seestar/scopeLink.js';
import { closeArm, readScopeState, setDewHeater } from '../../server/lib/seestar/scopeControl.js';
import { cancelPolarAlign, polarAlignState, resetPolarAlign, startPolarAlign } from '../../server/lib/seestar/polarAlign.js';
import { cameraOwner, resetCameraClaims } from '../../server/lib/seestar/cameraGuard.js';
import { fakeLibrary, fakeScope, newRsaKey, zipFile, type FakeScope } from './helpers/scopeFixtures.js';

const KEY_A = newRsaKey();
const KEY_B = newRsaKey();

// ─── APK key extraction ─────────────────────────────────────────────────────

describe('connection key from the Seestar app file', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis_apktest_'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('reads the key from an APK, whether its entries are deflated or stored', async () => {
    for (const store of [false, true]) {
      const apk = await zipFile(dir, `app-${store}.apk`, {
        'AndroidManifest.xml': crypto.randomBytes(2000),
        'lib/arm64-v8a/libopenssllib.so': fakeLibrary(KEY_A),
      }, store);
      const pem = await extractConnectionKey(apk);
      expect(fingerprintOf(pem)).toBe(fingerprintOf(KEY_A));
      expect(crypto.createPrivateKey(pem).asymmetricKeyType).toBe('rsa');
    }
  });

  it('reads the key from an XAPK, where the native library sits in a split APK', async () => {
    const base = await zipFile(dir, 'base.apk', { 'classes.dex': crypto.randomBytes(4000) }, false);
    const split = await zipFile(dir, 'config.arm64_v8a.apk', { 'lib/arm64-v8a/libopenssllib.so': fakeLibrary(KEY_A) }, false);
    const xapk = await zipFile(dir, 'seestar.xapk', {
      'manifest.json': Buffer.from('{}'),
      'com.zwo.seestar.apk': fs.readFileSync(base),
      'config.arm64_v8a.apk': fs.readFileSync(split),
    }, true);
    expect(fingerprintOf(await extractConnectionKey(xapk))).toBe(fingerprintOf(KEY_A));
  });

  it('survives a key stored with its line breaks mangled', () => {
    const squashed = KEY_A.replace(/\n/g, '\r\n  ');
    expect(pemKeysInBinary(Buffer.from(squashed)).map(fingerprintOf)).toEqual([fingerprintOf(KEY_A)]);
  });

  it('ignores a PEM block that is not a usable RSA key', () => {
    const junk = `-----BEGIN PRIVATE KEY-----\n${'QUJD'.repeat(60)}\n-----END PRIVATE KEY-----`;
    expect(pemKeysInBinary(Buffer.from(junk))).toEqual([]);
  });

  it('refuses to guess when the file holds more than one key, and takes the named one', async () => {
    const two = Buffer.concat([fakeLibrary(KEY_A), Buffer.from('----'), fakeLibrary(KEY_B)]);
    const apk = await zipFile(dir, 'two-keys.apk', { 'lib/arm64-v8a/libopenssllib.so': two }, false);
    const err = await extractConnectionKey(apk).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApkKeyError);
    expect(err).toMatchObject({ code: 'AMBIGUOUS_KEY' });
    expect(String((err as Error).message)).toContain(fingerprintOf(KEY_A));
    expect(String((err as Error).message)).toContain(fingerprintOf(KEY_B));
    expect(fingerprintOf(await extractConnectionKey(apk, { preferFingerprint: fingerprintOf(KEY_B) }))).toBe(fingerprintOf(KEY_B));
  });

  it('says so when the file is not a zip', async () => {
    const file = path.join(dir, 'not.apk');
    fs.writeFileSync(file, 'this is not a zip file at all, just some text that is long enough');
    await expect(extractConnectionKey(file)).rejects.toMatchObject({ name: 'ApkKeyError', code: 'NOT_AN_APK' });
  });

  it('says so when the app file holds no key', async () => {
    const apk = await zipFile(dir, 'other.apk', { 'lib/arm64-v8a/libopenssllib.so': crypto.randomBytes(6000) }, false);
    const err = await extractConnectionKey(apk).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApkKeyError);
    expect(err).toMatchObject({ code: 'NO_KEY_FOUND' });
  });
});

// ─── Stored key ─────────────────────────────────────────────────────────────

describe('connection key store', () => {
  afterEach(() => deleteConnectionKey());

  it('keeps the key sealed on disk and reports only a fingerprint', () => {
    expect(connectionKeyStatus().present).toBe(false);
    const status = saveConnectionKey(KEY_A);
    expect(status).toMatchObject({ present: true, fingerprint: fingerprintOf(KEY_A) });
    expect(JSON.stringify(status)).not.toContain('PRIVATE KEY');
    expect(loadConnectionKey()).toBe(KEY_A);
  });

  it('refuses something that is not an RSA key', () => {
    expect(() => saveConnectionKey('not a key')).toThrow();
    expect(connectionKeyStatus().present).toBe(false);
  });

  it('removes the key', () => {
    saveConnectionKey(KEY_A);
    deleteConnectionKey();
    expect(loadConnectionKey()).toBeNull();
  });

  it('signs with RSA PKCS#1 v1.5 over SHA-1, which the public key verifies', () => {
    const signature = signChallenge(KEY_A, 'challenge-123');
    const publicKey = crypto.createPublicKey(KEY_A);
    expect(crypto.verify('sha1', Buffer.from('challenge-123'), { key: publicKey, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(signature, 'base64'))).toBe(true);
    expect(crypto.verify('sha1', Buffer.from('another'), { key: publicKey, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(signature, 'base64'))).toBe(false);
  });
});

// ─── A fake scope on a real socket ──────────────────────────────────────────

const open: ScopeLink[] = [];
const scopes: FakeScope[] = [];

async function linkTo(scope: FakeScope, key: string | null = KEY_A, extra: { keepaliveMs?: number } = {}): Promise<ScopeLink> {
  const link = new ScopeLink('127.0.0.1', { port: scope.port, key: () => key, ...extra });
  open.push(link);
  return link;
}

async function scopeWith(handler: Parameters<typeof fakeScope>[0], options?: Parameters<typeof fakeScope>[1]): Promise<FakeScope> {
  const scope = await fakeScope(handler, { verifyWith: KEY_A, ...options });
  scopes.push(scope);
  return scope;
}

afterEach(async () => {
  resetPolarAlign();
  resetCameraClaims();
  open.splice(0).forEach(l => l.close());
  await Promise.all(scopes.splice(0).map(s => s.close()));
});

describe('ScopeLink', () => {
  it('signs in with the key, then sends commands in the firmware envelope', async () => {
    const scope = await scopeWith(() => ({ result: { ok: true } }));
    const link = await linkTo(scope);
    const reply = await link.request('get_setting');
    expect(reply.result).toEqual({ ok: true });

    expect(scope.received.map(f => f.method)).toEqual(['get_verify_str', 'verify_client', 'pi_is_verified', 'get_setting']);
    expect(scope.received[0]).toMatchObject({ params: 'verify' });
    expect(scope.received[3]).toMatchObject({ verify: true });
  });

  it('reads past interleaved events to find its own reply, and passes the events on', async () => {
    const scope = await scopeWith(() => ({ result: 7 }));
    const link = await linkTo(scope);
    const seen: ScopeEvent[] = [];
    link.on('event', e => seen.push(e));
    expect((await link.request('anything')).result).toBe(7);
    expect(seen.length).toBeGreaterThan(0);
    expect(link.latestEvent('PiStatus')).toMatchObject({ battery_capacity: 50 });
  });

  it('turns a non-zero code into a command error carrying the scope\'s words', async () => {
    const scope = await scopeWith(() => ({ code: 207, error: 'fail to operate' }));
    const link = await linkTo(scope);
    const err = await link.request('scope_park').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ScopeLinkError);
    expect(err).toMatchObject({ kind: 'command', code: 207 });
    expect((err as Error).message).toContain('fail to operate');
  });

  it('needs the key when the firmware asks for one', async () => {
    const scope = await scopeWith(() => ({ result: 1 }));
    const link = await linkTo(scope, null);
    await expect(link.request('x')).rejects.toMatchObject({ kind: 'no-key' });
  });

  it('reports a key the scope does not accept', async () => {
    const scope = await scopeWith(() => ({ result: 1 }));
    const link = await linkTo(scope, KEY_B);
    await expect(link.request('x')).rejects.toMatchObject({ kind: 'rejected-key' });
  });

  it('needs no key on old firmware that has no sign-in', async () => {
    const scope = await scopeWith(() => ({ result: 1 }), { firmware: 'old' });
    const link = await linkTo(scope, null);
    await expect(link.request('x')).resolves.toMatchObject({ code: 0 });
    expect(scope.received.map(f => f.method)).toEqual(['get_verify_str', 'x']);
  });

  it('reconnects and signs in again after the scope drops it', async () => {
    const scope = await scopeWith(() => ({ result: 1 }));
    const link = await linkTo(scope);
    await link.request('a');
    const closed = new Promise<void>(resolve => link.once('closed', () => resolve()));
    scope.dropAll();
    await closed;
    await link.request('b');
    expect(scope.received.filter(f => f.method === 'verify_client')).toHaveLength(2);
  });

  it('pings while held so the scope does not drop it, and stops after release', async () => {
    const scope = await scopeWith(() => ({ result: 1 }));
    const link = await linkTo(scope, KEY_A, { keepaliveMs: 30 });
    await link.request('a');
    const release = link.hold();
    // Waited for, not counted after a fixed time: a busy machine runs the timer late.
    await vi.waitFor(() => expect(scope.received.filter(f => f.method === 'test_connection').length).toBeGreaterThanOrEqual(3), { timeout: 5_000 });
    release();
    // One ping may already be on the wire; let it arrive before counting.
    await new Promise(resolve => setTimeout(resolve, 50));
    const pings = scope.received.filter(f => f.method === 'test_connection').length;
    await new Promise(resolve => setTimeout(resolve, 150));
    expect(scope.received.filter(f => f.method === 'test_connection')).toHaveLength(pings);
  });

  it('says the telescope is unreachable when nothing listens', async () => {
    const closed = await fakeScope(() => null);
    const port = closed.port;
    await closed.close();
    const link = new ScopeLink('127.0.0.1', { port, key: () => KEY_A });
    open.push(link);
    await expect(link.request('x')).rejects.toMatchObject({ kind: 'unreachable' });
  });

  it('times out a command the scope never answers', async () => {
    const scope = await scopeWith(() => null);
    const link = await linkTo(scope);
    await expect(link.request('x', undefined, { timeoutMs: 60 })).rejects.toMatchObject({ kind: 'timeout' });
  });

  it('drops the connection after two timeouts in a row with nothing heard, so the next command reconnects', async () => {
    const scope = await scopeWith(() => ({ result: 1 }));
    const link = await linkTo(scope);
    await link.request('warm-up');
    // A telescope that lost power: the socket stays open, but nothing is read and nothing is sent.
    scope.connections.forEach(c => c.removeAllListeners('data'));
    await expect(link.request('x', undefined, { timeoutMs: 40 })).rejects.toMatchObject({ kind: 'timeout' });
    expect(link.connected).toBe(true);
    await expect(link.request('x', undefined, { timeoutMs: 40 })).rejects.toMatchObject({ kind: 'timeout' });
    expect(link.connected).toBe(false);
    // Back again: a new connection answers.
    expect((await link.request('x')).result).toBe(1);
  });

  it('keeps the connection after one slow answer', async () => {
    const scope = await scopeWith(() => null);
    const link = await linkTo(scope);
    await expect(link.request('x', undefined, { timeoutMs: 40 })).rejects.toMatchObject({ kind: 'timeout' });
    expect(link.connected).toBe(true);
  });
});

describe('scope commands', () => {
  it('reads battery, arm and EQ state in one call', async () => {
    const scope = await scopeWith(frame => {
      expect(frame.params).toEqual({ keys: ['pi_status', 'mount', 'device'] });
      return {
        result: {
          pi_status: { battery_capacity: 48, charger_status: 'Discharging', charge_online: false, battery_temp: 23, battery_overtemp: false },
          mount: { close: true, equ_mode: true, tracking: false },
          device: { product_model: 'Seestar S50', firmware_ver_string: '8.89', sn: 'a3497936' },
        },
      };
    });
    const state = await readScopeState(await linkTo(scope));
    expect(state).toEqual({
      model: 'Seestar S50',
      firmware: '8.89',
      serial: 'a3497936',
      battery: { percent: 48, chargerStatus: 'Discharging', charging: false, temperatureC: 23, overTemperature: false },
      armClosed: true,
      eqMode: true,
      tracking: false,
    });
  });

  it('sends the park and dew heater shapes the firmware expects', async () => {
    const scope = await scopeWith(() => ({ result: 'ok' }));
    const link = await linkTo(scope);
    await closeArm(link, true);
    await setDewHeater(link, true, 60);
    await setDewHeater(link, false, 60);
    const sent = scope.received.filter(f => ['scope_park', 'set_setting', 'pi_output_set2'].includes(f.method));
    // Only the power output: the firmware refuses heater_enable through set_setting ("unexpected param").
    expect(sent.map(f => [f.method, f.params])).toEqual([
      ['scope_park', { equ_mode: true }],
      ['pi_output_set2', { heater: { state: true, value: 60 } }],
      ['pi_output_set2', { heater: { state: false, value: 0 } }],
    ]);
  });
});

describe('polar alignment', () => {
  const EQ = { result: { mount: { close: false, equ_mode: true, tracking: true } } };

  it('refuses when the scope is not in EQ mode', async () => {
    const scope = await scopeWith(() => ({ result: { mount: { equ_mode: false } } }));
    const link = await linkTo(scope);
    await expect(startPolarAlign({ profileId: 'p1', link, restart: true, decBand: 3 })).rejects.toMatchObject({ code: 'NOT_EQ_MODE' });
    expect(cameraOwner('p1')).toBeNull();
    expect(scope.received.some(f => f.method === 'start_polar_align')).toBe(false);
  });

  it('runs to a result, following the steps, and gives back the camera and the connection', async () => {
    const scope = await scopeWith(frame => (frame.method === 'get_device_state' ? EQ : { result: 'ok' }));
    const link = await linkTo(scope, KEY_A, { keepaliveMs: 30 });

    const started = await startPolarAlign({ profileId: 'p1', link, restart: true, decBand: 3 });
    expect(started).toMatchObject({ phase: 'running', step: 'starting' });
    expect(scope.received.find(f => f.method === 'start_polar_align')?.params).toEqual({ restart: true, dec_pos_index: 3 });
    expect(cameraOwner('p1')).toBe('polar alignment');

    scope.push({ Event: '3PPA', state_code: 10 });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(polarAlignState('p1')).toMatchObject({ phase: 'running', step: 'moving-second' });

    scope.push({ Event: '3PPA', state_code: 14, pa_error: { total: 1.2, x: 0.9, y: -0.8, total_arcsec: 4320 } });
    scope.push({ Event: 'EqModePA', state: 'complete', total: 0.42, x: 0.3, y: -0.29 });
    await new Promise(resolve => setTimeout(resolve, 20));

    expect(polarAlignState('p1')).toMatchObject({ phase: 'done', error: { totalDeg: 0.42, azimuthDeg: 0.3, altitudeDeg: -0.29 } });
    expect(cameraOwner('p1')).toBeNull();
    const pingsAtEnd = scope.received.filter(f => f.method === 'test_connection').length;
    await new Promise(resolve => setTimeout(resolve, 120));
    expect(scope.received.filter(f => f.method === 'test_connection')).toHaveLength(pingsAtEnd);
  });

  it('re-measures without moving the arm when asked to continue', async () => {
    const scope = await scopeWith(frame => (frame.method === 'get_device_state' ? EQ : { result: 'ok' }));
    const link = await linkTo(scope);
    await startPolarAlign({ profileId: 'p1', link, restart: false, decBand: 3 });
    expect(scope.received.find(f => f.method === 'start_polar_align')?.params).toEqual({ restart: false });
  });

  it('fails when the connection drops, because the scope cancels the run', async () => {
    const scope = await scopeWith(frame => (frame.method === 'get_device_state' ? EQ : { result: 'ok' }));
    const link = await linkTo(scope);
    await startPolarAlign({ profileId: 'p1', link, restart: true, decBand: 3 });
    scope.dropAll();
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(polarAlignState('p1')).toMatchObject({ phase: 'failed' });
    expect(cameraOwner('p1')).toBeNull();
  });

  it('reports the scope\'s reason when the run fails', async () => {
    const scope = await scopeWith(frame => (frame.method === 'get_device_state' ? EQ : { result: 'ok' }));
    const link = await linkTo(scope);
    await startPolarAlign({ profileId: 'p1', link, restart: true, decBand: 3 });
    scope.push({ Event: 'EqModePA', state: 'fail', error: 'no star is detected', code: 279 });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(polarAlignState('p1')).toMatchObject({ phase: 'failed', message: 'no star is detected' });
  });

  it('will not start a second run, and stop ends the first', async () => {
    const scope = await scopeWith(frame => (frame.method === 'get_device_state' ? EQ : { result: 'ok' }));
    const link = await linkTo(scope);
    await startPolarAlign({ profileId: 'p1', link, restart: true, decBand: 3 });
    await expect(startPolarAlign({ profileId: 'p1', link, restart: true, decBand: 3 })).rejects.toMatchObject({ code: 'ALIGN_RUNNING' });

    const stopped = await cancelPolarAlign('p1', link);
    expect(stopped.phase).toBe('cancelled');
    expect(scope.received.some(f => f.method === 'stop_polar_align')).toBe(true);
    expect(cameraOwner('p1')).toBeNull();
  });
});

// ─── Firmware 10: the encrypted session ─────────────────────────────────────

describe('a telescope on firmware 10', () => {
  let scope: FakeScope;
  let link: ScopeLink;
  const connect = async () => {
    scope = await fakeScope(frame => ({ result: frame.method === 'get_device_state' ? { device: { firmware_ver_string: '10.03' } } : 0 }), { verifyWith: KEY_A, firmware: '10' });
    link = new ScopeLink('127.0.0.1', { port: scope.port, key: () => KEY_A, requestTimeoutMs: 2000 });
  };
  afterEach(async () => {
    link.close();
    await scope.close();
  });

  it('sends commands and reads replies through the session the sign-in set up', async () => {
    await connect();
    await expect(link.request('get_device_state')).resolves.toMatchObject({ result: { device: { firmware_ver_string: '10.03' } } });
    await expect(link.request('pi_output_set2', { heater: { state: true, value: 90 } })).resolves.toMatchObject({ code: 0 });
    expect(scope.received.find(f => f.method === 'pi_output_set2')?.params).toEqual({ heater: { state: true, value: 90 } });
  });

  it('does not send pi_is_verified, which 10.03 answers by hanging up', async () => {
    await connect();
    await link.request('get_device_state');
    expect(scope.received.map(f => f.method)).toEqual(['get_verify_str', 'verify_client', 'get_device_state']);
  });

  it('keeps the keep-alive in the clear', async () => {
    await connect();
    await expect(link.request('test_connection')).resolves.toMatchObject({ code: 0 });
  });

  it('reads the events the telescope sends encrypted', async () => {
    await connect();
    await link.request('get_device_state');
    const heard = new Promise<ScopeEvent>(resolve => link.once('event', resolve));
    scope.push({ Event: 'Stack', state: 'frame_complete' });
    await expect(heard).resolves.toMatchObject({ Event: 'Stack', state: 'frame_complete' });
  });

  it('ignores plain messages once the session is up, except the keep-alive reply', async () => {
    await connect();
    await link.request('get_device_state');
    const heard: string[] = [];
    link.on('event', (event: ScopeEvent) => heard.push(event.Event));
    // What someone who can write into the connection, without the session key, could send.
    scope.connections.forEach(c => c.write(`${JSON.stringify({ Event: 'Forged' })}\r\n`));
    const asked = link.request('pi_get_time');
    // The next request's id is one more than the last one the scope saw.
    const nextId = scope.received.at(-1)!.id + 1;
    scope.connections.forEach(c => c.write(`${JSON.stringify({ id: nextId, code: 0, result: 'forged' })}\r\n`));
    await expect(asked).resolves.not.toMatchObject({ result: 'forged' });
    await expect(link.request('test_connection')).resolves.toMatchObject({ code: 0 });
    expect(heard).not.toContain('Forged');
  });

  it('starts a new session when it has to connect again', async () => {
    await connect();
    await link.request('get_device_state');
    const closed = new Promise(resolve => link.once('closed', resolve));
    scope.dropAll();
    await closed;
    await expect(link.request('get_device_state')).resolves.toMatchObject({ code: 0 });
  });

  // 9.75 sends an envelope too, without msg_fmt: it protects only the Wi-Fi password fields, and the messages stay in the clear.
  it('keeps talking in the clear to 9.75, whose envelope names no message format', async () => {
    scope = await fakeScope(() => ({ result: 0 }), { verifyWith: KEY_A, firmware: '9.75' });
    link = new ScopeLink('127.0.0.1', { port: scope.port, key: () => KEY_A, requestTimeoutMs: 2000 });
    await expect(link.request('get_device_state')).resolves.toMatchObject({ code: 0 });
    expect(scope.received.map(f => f.method)).toEqual(['get_verify_str', 'verify_client', 'pi_is_verified', 'get_device_state']);
  });

  it('says so when the telescope asks for an encryption it does not know', async () => {
    scope = await fakeScope(frame => ({ result: frame.method }), { verifyWith: KEY_A, firmware: '10', envelope: { msg_fmt: 'rpc2' } });
    link = new ScopeLink('127.0.0.1', { port: scope.port, key: () => KEY_A, requestTimeoutMs: 2000 });
    await expect(link.request('get_device_state')).rejects.toMatchObject({ kind: 'protocol', message: expect.stringContaining('Update Nebulis') });
  });
});

describe('a telescope with no room for another connection', () => {
  it('says so, rather than only that the connection closed', async () => {
    // What an S50 Pro sends when it already holds as many connections as it allows, then it resets.
    const server = net.createServer(socket => {
      socket.on('error', () => undefined);
      socket.once('data', () => {
        socket.end(`${JSON.stringify({ Event: 'Alert', Msg: 'Exceed the maximum number of connections', Type: 'error', code: 429 })}\r\n`);
      });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const link = new ScopeLink('127.0.0.1', { port: (server.address() as net.AddressInfo).port });
    try {
      await expect(link.request('get_device_state')).rejects.toMatchObject({ kind: 'full', message: expect.stringContaining('too many connections') });
    } finally {
      link.close();
      server.close();
    }
  });
});
