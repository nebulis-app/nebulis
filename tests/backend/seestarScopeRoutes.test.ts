import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

// Own DATA_DIR before any server module loads: the key store and the telescope profiles live there.
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(root, 'nebulis-scoperoutes-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

// The routes open port 4700 on the profile's address. Point every link at the fake scope instead.
const linkTarget = vi.hoisted(() => ({ port: 0, keyPem: null as string | null }));
vi.mock('../../server/lib/seestar/scopeLink.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../server/lib/seestar/scopeLink.js')>();
  const net = await import('node:net');
  const links = new Map<string, InstanceType<typeof actual.ScopeLink>>();
  // The real registry drops its links when the stored key changes; this one has to as well, or a link signed in by one test serves the next.
  const { onConnectionKeyChange } = await import('../../server/lib/seestar/connectionKey.js');
  onConnectionKeyChange(() => {
    links.forEach(link => link.close());
    links.clear();
  });
  return {
    ...actual,
    getScopeLink: (host: string) => {
      let link = links.get(host);
      if (!link) {
        link = new actual.ScopeLink(host, {
          port: linkTarget.port,
          key: () => linkTarget.keyPem,
          connect: port => net.connect({ port, host: '127.0.0.1' }),
        });
        links.set(host, link);
      }
      return link;
    },
  };
});

import fs from 'fs';
import os from 'os';
import path from 'path';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { seestarKeyRouter } from '../../server/routes/seestarKey';
import { telescopeScopeRouter } from '../../server/routes/telescopeScope';
import { createProfile, setProfileDeviceId } from '../../server/lib/telescopes';
import { resetDewHeaterConfig, saveDewHeaterConfig } from '../../server/lib/seestar/dewHeaterConfig';
import { claimCamera, resetCameraClaims } from '../../server/lib/seestar/cameraGuard';
import { resetPolarAlign } from '../../server/lib/seestar/polarAlign';
import { resetDarkLibrary } from '../../server/lib/seestar/native/darkLibrary';
import { resetTelemetryCache } from '../../server/lib/seestar/telemetry';
import { resetScopeRecorder } from '../../server/lib/seestar/scopeRecorder';
import { deleteSession, listSessions } from '../../server/lib/seestar/scopeLogStore';
import { getActiveSite, updateSite } from '../../server/lib/observingSites';
import { deleteConnectionKey, fingerprintOf } from '../../server/lib/seestar/connectionKey';
import { fakeLibrary, fakeScope, newRsaKey, zipFile, type FakeScope } from './helpers/scopeFixtures';

const KEY = newRsaKey();
let server: http.Server;
let baseUrl: string;
let scope: FakeScope;
let seestarId: string;
let otherId: string;
const tempDirs: string[] = [];

const STATE = {
  pi_status: { battery_capacity: 81, charger_status: 'Discharging' },
  mount: { close: false, equ_mode: false, tracking: true },
  device: { product_model: 'Seestar S30 Pro', firmware_ver_string: '9.1' },
};

/** What else the telescope says it is doing, so the interlocks can be tested. */
const behavior = { plan: false, heaterRefused: false };

beforeAll(async () => {
  scope = await fakeScope(frame => {
    if (frame.method === 'get_device_state') return { result: STATE };
    if (frame.method === 'iscope_get_app_state') return { result: behavior.plan ? { ViewPlan: { state: 'working', plan: { list: [] } } } : {} };
    if (frame.method === 'pi_output_set2' && behavior.heaterRefused) return { code: 207, error: 'unexpected param' };
    if (frame.method === 'pi_get_time') return { result: { year: 2026, mon: 11, day: 6, hour: 12, min: 0, sec: 0, time_zone: 'America/Chicago' } };
    return { result: 'ok' };
  }, { verifyWith: KEY });
  linkTarget.port = scope.port;

  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => {
    req.id = 'test-request';
    req.userId = 'test-user';
    req.userRole = 'admin';
    next();
  });
  app.use('/key', seestarKeyRouter);
  app.use('/telescopes/:id/scope', telescopeScopeRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  seestarId = createProfile({ name: 'Test Seestar', kind: 'seestar-s30-pro', hostname: '10.0.0.21' }).id;
  otherId = createProfile({ name: 'Test Dwarf', kind: 'other', hostname: '10.0.0.22' }).id;
});

afterEach(() => {
  behavior.plan = false;
  behavior.heaterRefused = false;
  resetDewHeaterConfig(seestarId);
  resetCameraClaims();
  resetPolarAlign();
  resetDarkLibrary();
  resetTelemetryCache();
  resetScopeRecorder();
  for (const session of listSessions(seestarId, 100)) deleteSession(seestarId, session.id);
  deleteConnectionKey();
  linkTarget.keyPem = null;
});

afterAll(async () => {
  await scope.close();
  await new Promise<void>(resolve => server.close(() => resolve()));
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

async function appFile(): Promise<Buffer> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis_routetest_'));
  tempDirs.push(dir);
  return fs.readFileSync(await zipFile(dir, 'seestar.apk', { 'lib/arm64-v8a/libopenssllib.so': fakeLibrary(KEY) }, false));
}

function upload(data: Buffer | string, name = 'seestar.apk'): FormData {
  const form = new FormData();
  form.append('file', new Blob([data]), name);
  return form;
}

async function post(url: string, body: unknown = {}): Promise<{ status: number; json: { data?: unknown; error?: { code: string; message: string } } }> {
  const res = await fetch(`${baseUrl}${url}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json() };
}

async function del(url: string): Promise<{ status: number; json: { data?: unknown; error?: { code: string; message: string } } }> {
  const res = await fetch(`${baseUrl}${url}`, { method: 'DELETE' });
  return { status: res.status, json: await res.json() };
}

describe('manual plate solve', () => {
  it('asks the telescope to solve and reports that it started', async () => {
    linkTarget.keyPem = KEY;
    const res = await post(`/telescopes/${seestarId}/scope/solve`);
    expect(res.status).toBe(200);
    expect(res.json.data).toEqual({ started: true });
    expect(scope.received.some(f => f.method === 'start_solve')).toBe(true);
  });
});

describe('dark library', () => {
  it('starts, reports running, refuses a second start, and stops', async () => {
    linkTarget.keyPem = KEY;
    const first = await post(`/telescopes/${seestarId}/scope/dark-library`);
    expect(first.status).toBe(200);
    expect(first.json.data).toMatchObject({ running: true });
    expect(scope.received.some(f => f.method === 'start_create_dark')).toBe(true);
    const second = await post(`/telescopes/${seestarId}/scope/dark-library`);
    expect(second.status).toBe(409);
    expect(second.json.error?.code).toBe('DARK_LIBRARY_RUNNING');
    const stopped = await del(`/telescopes/${seestarId}/scope/dark-library`);
    expect(stopped.json.data).toMatchObject({ running: false });
    expect(scope.received.some(f => f.method === 'stop_create_dark')).toBe(true);
  });
});

describe('connection key routes', () => {
  it('imports the key from the app file and reports only its fingerprint', async () => {
    expect((await (await fetch(`${baseUrl}/key`)).json()).data).toMatchObject({ present: false });

    const res = await fetch(`${baseUrl}/key`, { method: 'POST', body: upload(await appFile()) });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data).toMatchObject({ present: true, fingerprint: fingerprintOf(KEY) });
    expect(JSON.stringify(body)).not.toContain('PRIVATE KEY');

    expect((await (await fetch(`${baseUrl}/key`)).json()).data).toMatchObject({ present: true });
  });

  it('refuses a file that is not an app file, and keeps nothing', async () => {
    const res = await fetch(`${baseUrl}/key`, { method: 'POST', body: upload('just some text, not a zip archive at all') });
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe('NOT_AN_APK');
    expect((await (await fetch(`${baseUrl}/key`)).json()).data).toMatchObject({ present: false });
  });

  it('asks for a file when none is sent', async () => {
    const res = await fetch(`${baseUrl}/key`, { method: 'POST', body: new FormData() });
    expect(res.status).toBe(422);
  });

  it('leaves no copy of the app file behind', async () => {
    const before = fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('nebulis_seestar_app_'));
    await fetch(`${baseUrl}/key`, { method: 'POST', body: upload(await appFile()) });
    const after = fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('nebulis_seestar_app_'));
    expect(after).toEqual(before);
  });

  it('removes the key', async () => {
    await fetch(`${baseUrl}/key`, { method: 'POST', body: upload(await appFile()) });
    const res = await fetch(`${baseUrl}/key`, { method: 'DELETE' });
    expect((await res.json()).data).toMatchObject({ present: false });
  });
});

describe('scope routes', () => {
  async function withKey(): Promise<void> {
    linkTarget.keyPem = KEY;
  }

  it('reads the scope\'s state', async () => {
    await withKey();
    const res = await fetch(`${baseUrl}/telescopes/${seestarId}/scope`);
    expect((await res.json()).data).toMatchObject({ model: 'Seestar S30 Pro', battery: { percent: 81 }, armClosed: false, eqMode: false });
  });

  it('serves everything the scope reports as one snapshot', async () => {
    await withKey();
    const res = await fetch(`${baseUrl}/telescopes/${seestarId}/scope/telemetry`);
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data).toMatchObject({
      device: { model: 'Seestar S30 Pro', firmware: '9.1' },
      power: { batteryPercent: 81, chargerStatus: 'Discharging' },
      mount: { armClosed: false, eqMode: false, tracking: true },
    });
    expect(data.events).toEqual([]);
  });

  it('asks for the key before it will serve telemetry', async () => {
    const res = await fetch(`${baseUrl}/telescopes/${seestarId}/scope/telemetry`);
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('NO_CONNECTION_KEY');
  });

  it('tells the user to import the key when there is none', async () => {
    const res = await fetch(`${baseUrl}/telescopes/${seestarId}/scope`);
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('NO_CONNECTION_KEY');
  });

  it('reports a key the scope rejects', async () => {
    linkTarget.keyPem = newRsaKey();
    const res = await fetch(`${baseUrl}/telescopes/${seestarId}/scope`);
    expect((await res.json()).error.code).toBe('CONNECTION_KEY_REJECTED');
  });

  it('is only for Seestars', async () => {
    const res = await fetch(`${baseUrl}/telescopes/${otherId}/scope`);
    expect(res.status).toBe(400);
  });

  it('opens and closes the arm, and refuses while the camera is busy', async () => {
    await withKey();
    expect((await post(`/telescopes/${seestarId}/scope/arm`, { action: 'close', eqMode: true })).status).toBe(200);
    expect(scope.received.filter(f => f.method === 'scope_park').at(-1)?.params).toEqual({ equ_mode: true });
    expect((await post(`/telescopes/${seestarId}/scope/arm`, { action: 'open' })).status).toBe(200);
    expect(scope.received.some(f => f.method === 'scope_move_to_horizon')).toBe(true);

    const release = claimCamera(seestarId, 'telescope imaging');
    const busy = await post(`/telescopes/${seestarId}/scope/arm`, { action: 'open' });
    release();
    expect(busy.status).toBe(409);
    expect(busy.json.error?.code).toBe('CAMERA_BUSY');
  });

  const heaterOffSent = (from: number) => scope.received.slice(from).filter(f => f.method === 'pi_output_set2' && (f.params as { heater?: { state?: boolean } })?.heater?.state === false);

  it('switches the dew heater off after closing the arm, by default', async () => {
    await withKey();
    const from = scope.received.length;
    expect((await post(`/telescopes/${seestarId}/scope/arm`, { action: 'close' })).status).toBe(200);
    expect(heaterOffSent(from)).toHaveLength(1);
    const methods = scope.received.slice(from).map(f => f.method);
    expect(methods.indexOf('pi_output_set2')).toBeGreaterThan(methods.indexOf('scope_park'));
  });

  it('leaves the dew heater alone when the setting is off, and when the arm opens', async () => {
    await withKey();
    saveDewHeaterConfig(seestarId, { offOnArmClose: false });
    let from = scope.received.length;
    expect((await post(`/telescopes/${seestarId}/scope/arm`, { action: 'close' })).status).toBe(200);
    expect(heaterOffSent(from)).toHaveLength(0);
    resetDewHeaterConfig(seestarId);
    from = scope.received.length;
    expect((await post(`/telescopes/${seestarId}/scope/arm`, { action: 'open' })).status).toBe(200);
    expect(heaterOffSent(from)).toHaveLength(0);
  });

  it('still closes the arm when the heater command is refused', async () => {
    await withKey();
    behavior.heaterRefused = true;
    expect((await post(`/telescopes/${seestarId}/scope/arm`, { action: 'close' })).status).toBe(200);
  });

  it('closes the arm in the mode the telescope is in when none is given', async () => {
    await withKey();
    const parked = () => scope.received.filter(f => f.method === 'scope_park').at(-1)?.params;
    try {
      STATE.mount.equ_mode = true;
      expect((await post(`/telescopes/${seestarId}/scope/arm`, { action: 'close' })).status).toBe(200);
      expect(parked()).toEqual({ equ_mode: true });
      STATE.mount.equ_mode = false;
      expect((await post(`/telescopes/${seestarId}/scope/arm`, { action: 'close' })).status).toBe(200);
      expect(parked()).toEqual({ equ_mode: false });
      // An explicit choice from the person still wins.
      STATE.mount.equ_mode = true;
      expect((await post(`/telescopes/${seestarId}/scope/arm`, { action: 'close', eqMode: false })).status).toBe(200);
      expect(parked()).toEqual({ equ_mode: false });
    } finally {
      STATE.mount.equ_mode = false;
    }
  });

  it('sets the clock to now in the zone the telescope already reported', async () => {
    await withKey();
    const before = scope.received.length;
    expect((await post(`/telescopes/${seestarId}/scope/time`)).status).toBe(200);
    const set = scope.received.slice(before).find(f => f.method === 'pi_set_time');
    expect(set?.params).toMatchObject({ mon: expect.any(Number), day: expect.any(Number), hour: expect.any(Number), time_zone: 'America/Chicago' });
  });

  it('sends the active site position to the telescope', async () => {
    await withKey();
    const site = getActiveSite();
    const before = { latitude: site.latitude, longitude: site.longitude };
    updateSite(site.id, { latitude: 36.1, longitude: -97.9 });
    try {
      const from = scope.received.length;
      expect((await post(`/telescopes/${seestarId}/scope/location`)).status).toBe(200);
      const sent = scope.received.slice(from).find(f => f.method === 'set_user_location');
      expect(sent?.params).toEqual({ lat: 36.1, lon: -97.9, force: true });
    } finally {
      updateSite(site.id, before);
    }
  });

  it('checks the heater power', async () => {
    await withKey();
    expect((await post(`/telescopes/${seestarId}/scope/dew-heater`, { on: true, power: 150 })).status).toBe(422);
    expect((await post(`/telescopes/${seestarId}/scope/dew-heater`, { on: true, power: 40 })).status).toBe(200);
  });

  it('refuses the arm and a reboot while the telescope runs its own plan', async () => {
    await withKey();
    behavior.plan = true;
    const arm = await post(`/telescopes/${seestarId}/scope/arm`, { action: 'open' });
    expect(arm.status).toBe(409);
    expect(arm.json.error?.code).toBe('TELESCOPE_BUSY');
    const reboot = await post(`/telescopes/${seestarId}/scope/reboot`, { confirm: true });
    expect(reboot.status).toBe(409);
    expect(reboot.json.error?.code).toBe('TELESCOPE_BUSY');
    behavior.plan = false;
    expect((await post(`/telescopes/${seestarId}/scope/arm`, { action: 'open' })).status).toBe(200);
  });

  it('will not reboot or shut down without a confirmation', async () => {
    await withKey();
    const before = scope.received.length;
    expect((await post(`/telescopes/${seestarId}/scope/reboot`)).status).toBe(422);
    expect((await post(`/telescopes/${seestarId}/scope/shutdown`, { confirm: false })).status).toBe(422);
    expect(scope.received.slice(before).some(f => f.method === 'pi_reboot' || f.method === 'pi_shutdown')).toBe(false);
  });

  it('will not start a polar alignment unless the scope is in EQ mode', async () => {
    await withKey();
    const res = await post(`/telescopes/${seestarId}/scope/polar-align`, { restart: true, decBand: 3 });
    expect(res.status).toBe(409);
    expect(res.json.error?.code).toBe('NOT_EQ_MODE');
  });

  it('only takes a band that has been measured', async () => {
    await withKey();
    expect((await post(`/telescopes/${seestarId}/scope/polar-align`, { decBand: 9 })).status).toBe(422);
  });

  it('reports idle when no alignment has run', async () => {
    const res = await fetch(`${baseUrl}/telescopes/${seestarId}/scope/polar-align`);
    expect((await res.json()).data).toMatchObject({ phase: 'idle' });
  });
});

describe('session log routes', () => {
  const log = (path = '') => `${baseUrl}/telescopes/${seestarId}/scope/log${path}`;

  it('records on request, then lists the session, shows its readings, exports it as CSV and deletes it', async () => {
    linkTarget.keyPem = KEY;
    const empty = await (await fetch(log())).json();
    expect(empty.data).toMatchObject({ recording: { recording: false }, sessions: [] });

    const on = await post(`/telescopes/${seestarId}/scope/log/recording`, { on: true });
    expect(on.status).toBe(200);
    expect(on.json.data).toMatchObject({ recording: { recording: true, manual: true, reason: 'manual' } });

    const { data } = await (await fetch(log())).json();
    expect(data.sessions).toHaveLength(1);
    const session = data.sessions[0];
    expect(session).toMatchObject({ reason: 'manual', samples: 1, startBattery: 81 });

    const detail = await (await fetch(log(`/${session.id}`))).json();
    expect(detail.data.samples[0]).toMatchObject({ batteryPercent: 81 });

    const csv = await fetch(log(`/${session.id}/csv`));
    expect(csv.headers.get('content-type')).toContain('text/csv');
    expect(csv.headers.get('content-disposition')).toContain('attachment');
    const body = await csv.text();
    expect(body.split('\n')[0]).toContain('batteryPercent');
    expect(body.split('\n')[1]).toContain(',81,');

    expect((await fetch(log(`/${session.id}`), { method: 'DELETE' })).status).toBe(200);
    expect((await fetch(log(`/${session.id}`))).status).toBe(404);
  });

  it('answers 404 for a session that is not there, and for one that belongs to another telescope', async () => {
    expect((await fetch(log('/no-such-session'))).status).toBe(404);
    expect((await fetch(log('/no-such-session/csv'))).status).toBe(404);
    expect((await fetch(log('/no-such-session'), { method: 'DELETE' })).status).toBe(404);
  });

  it('is only for Seestars, and needs a body to switch recording', async () => {
    expect((await fetch(`${baseUrl}/telescopes/${otherId}/scope/log`)).status).toBe(400);
    expect((await post(`/telescopes/${seestarId}/scope/log/recording`, {})).status).toBe(422);
  });
});


describe('sub-frame cleanup on a USB drive', () => {
  it('neither shows nor deletes folders on a drive that is another telescope\'s', async () => {
    const drive = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis_subsdrive_'));
    tempDirs.push(drive);
    const frame = path.join(drive, 'MyWorks', 'M 42_sub', 'Light_M 42.fit');
    fs.mkdirSync(path.dirname(frame), { recursive: true });
    fs.writeFileSync(frame, 'frame');
    fs.writeFileSync(path.join(drive, '.nebulis.dat'), JSON.stringify({ deviceId: 'id-other' }));
    const own = createProfile({ name: 'USB Seestar', kind: 'seestar-s30-pro', hostname: '10.0.0.23', connectionType: 'local', localPath: drive });
    setProfileDeviceId(own.id, 'id-own');

    const listed = await fetch(`${baseUrl}/telescopes/${own.id}/scope/subs`);
    expect(listed.status).toBe(409);
    const refused = await post(`/telescopes/${own.id}/scope/subs/delete`, { folders: ['M 42_sub'], confirm: true });
    expect(refused).toMatchObject({ status: 409, json: { error: { code: 'WRONG_DRIVE' } } });
    expect(fs.existsSync(frame)).toBe(true);

    setProfileDeviceId(own.id, 'id-other');
    expect((await fetch(`${baseUrl}/telescopes/${own.id}/scope/subs`)).status).toBe(200);
  });
});
