import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(root, 'nebulis-controlstream-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

const linkTarget = vi.hoisted(() => ({ port: 0, keyPem: null as string | null }));
vi.mock('../../server/lib/seestar/scopeLink.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../server/lib/seestar/scopeLink.js')>();
  const net = await import('node:net');
  const links = new Map<string, InstanceType<typeof actual.ScopeLink>>();
  return {
    ...actual,
    getScopeLink: (host: string) => {
      let link = links.get(host);
      if (!link) {
        link = new actual.ScopeLink(host, { port: linkTarget.port, key: () => linkTarget.keyPem, connect: port => net.connect({ port, host: '127.0.0.1' }) });
        links.set(host, link);
      }
      return link;
    },
  };
});

import fs from 'fs';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { telescopeControlRouter } from '../../server/routes/telescopeControl';
import { createProfile } from '../../server/lib/telescopes';
import { resetTelemetryCache } from '../../server/lib/seestar/telemetry';
import { markNativeDisconnected, resetNativeConnections } from '../../server/lib/seestar/native/connection';
import { saveConnectionKey } from '../../server/lib/seestar/connectionKey';
import { dropLiveStack } from '../../server/lib/liveStack/session';
import { fakeScope, newRsaKey, type FakeScope, type Frame } from './helpers/scopeFixtures';

const KEY = newRsaKey();
let server: http.Server;
let baseUrl: string;
let scope: FakeScope;
let id: string;

function handler(frame: Frame) {
  if (frame.method === 'get_device_state') return { result: { pi_status: { battery_capacity: 80 }, mount: { close: false, equ_mode: false, tracking: true }, device: {} } };
  if (frame.method === 'iscope_get_app_state') return { result: {} };
  return { result: 0 };
}

beforeAll(async () => {
  scope = await fakeScope(handler, { verifyWith: KEY });
  linkTarget.port = scope.port;
  linkTarget.keyPem = KEY;
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => { req.id = 'test-request'; req.userId = 'u'; req.username = 'u'; req.userRole = req.headers['x-test-role'] === 'viewer' ? 'viewer' : 'admin'; next(); });
  app.use('/telescopes/:id/control', telescopeControlRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  saveConnectionKey(KEY);
  id = createProfile({ name: 'Stream Seestar', kind: 'seestar-s50-pro', hostname: '127.0.0.1' }).id;
});

afterEach(() => { resetTelemetryCache(); resetNativeConnections(); });

afterAll(async () => {
  dropLiveStack(id);
  await scope.close();
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

/** Opens the stream and collects the event names (and data) that arrive in `ms`, then hangs up. */
function listen(ms: number, role = 'admin', path = `/telescopes/${id}/control/stream`): Promise<{ status: number; type: string; events: Array<{ event: string; data: unknown }> }> {
  return new Promise((resolve, reject) => {
    const req = http.get(`${baseUrl}${path}`, { headers: { 'x-test-role': role } }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      setTimeout(() => {
        req.destroy();
        const events = text.split('\n\n').flatMap(block => {
          const event = /^event: (.+)$/m.exec(block)?.[1];
          const data = /^data: (.+)$/m.exec(block)?.[1];
          return event && data ? [{ event, data: JSON.parse(data) as unknown }] : [];
        });
        resolve({ status: res.statusCode ?? 0, type: String(res.headers['content-type']), events });
      }, ms);
    });
    req.on('error', err => { if ((err as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(err); });
  });
}

describe('GET /control/stream', () => {
  it('is an event stream that sends the first read of everything the page polls, with telemetry for an admin', async () => {
    const r = await listen(1500);
    expect(r.status).toBe(200);
    expect(r.type).toContain('text/event-stream');
    const names = r.events.map(e => e.event);
    for (const name of ['status', 'native', 'live', 'guard', 'dew', 'telemetry']) expect(names, name).toContain(name);
    expect(r.events.find(e => e.event === 'status')?.data).toMatchObject({ reachable: true });
    expect(r.events.find(e => e.event === 'native')?.data).toMatchObject({ running: false });
    expect(r.events.find(e => e.event === 'telemetry')?.data).toMatchObject({ power: { batteryPercent: 80 } });
  });

  it('does not send a viewer the telemetry, which its own route keeps for admins', async () => {
    const r = await listen(1200, 'viewer');
    const names = r.events.map(e => e.event);
    expect(names).toContain('status');
    expect(names).not.toContain('telemetry');
  });

  it('sends nothing again while nothing changes', async () => {
    const r = await listen(2600);
    expect(r.events.filter(e => e.event === 'native')).toHaveLength(1);
    expect(r.events.filter(e => e.event === 'guard')).toHaveLength(1);
  });

  it('says disconnected in the status and sends no telemetry or picture state', async () => {
    markNativeDisconnected(id);
    const r = await listen(1200);
    const names = r.events.map(e => e.event);
    // The telescope answers, but Nebulis has let go of it: reachable, with nothing connected.
    expect(r.events.find(e => e.event === 'status')?.data).toMatchObject({ reachable: true, mount: { connected: false } });
    expect(names).not.toContain('telemetry');
    expect(names).not.toContain('live');
  });

  it('answers an unknown telescope with the usual error, not a stream', async () => {
    const r = await new Promise<{ status: number; type: string }>((resolve, reject) => {
      http.get(`${baseUrl}/telescopes/nope/control/stream`, res => { res.resume(); resolve({ status: res.statusCode ?? 0, type: String(res.headers['content-type']) }); }).on('error', reject);
    });
    expect(r.status).toBe(404);
    expect(r.type).not.toContain('text/event-stream');
  });
});
