/**
 * The demo plugin Nebulis serves itself goes through every path a real plugin does: installed from its manifest URL,
 * called over HTTP through the SSRF guard and signed, reading Nebulis back with its own scoped key.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-plugin-demo-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { apiAuth } from '../../server/middleware/auth';
import { pluginsRouter } from '../../server/routes/plugins';
import { registerUser } from '../../server/lib/auth';
import { pluginSecret } from '../../server/lib/plugins/store';
import { signPayload } from '../../server/lib/plugins/delivery';
import { DEMO_PLUGIN_ID, demoManifest, pluginDemoRouter } from '../../server/lib/plugins/demo';
import { pluginManifestSchema } from '../../server/lib/plugins/manifest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
let server: http.Server;
let base = '';
let adminToken = '';
let viewerToken = '';
const keysSeen: string[] = [];
const KEY_FILE = path.join(TEST_DATA_DIR, 'plugin-demo-key');

beforeAll(async () => {
  const app = express();
  // As in server/index.ts: the demo before the JSON parser, outside /api/v1's auth.
  app.use('/api/v1/plugin-demo', pluginDemoRouter);
  app.use(express.json());
  const v1 = express.Router();
  v1.use(apiEnvelope);
  v1.use(apiAuth);
  v1.use('/plugins', pluginsRouter);
  // What the demo reads back, with its key: two nights of M31, and a night's frames.
  v1.get('/library/objects/:id/sessions', (req, res) => {
    keysSeen.push(String(req.headers.authorization));
    res.apiSuccess([{ date: '2026-12-04', subFrameCount: 550 }, { date: '2026-11-07', subFrameCount: 70 }]);
  });
  v1.get('/library/objects/:id/sessions/:date/frame-analysis', (_req, res) => {
    res.apiSuccess({ frames: [{ kept: true }, { kept: true }, { kept: false }] });
  });
  app.use('/api/v1', v1);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  process.env.PORT = String(port);
  base = `http://127.0.0.1:${port}/api/v1`;
  adminToken = (await registerUser('admin', 'secret-password')).token;
  viewerToken = (await registerUser('viewer', 'secret-password', undefined, undefined, 'viewer')).token;
});

afterAll(() => {
  server.close();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

const call = async (method: string, p: string, token: string, body?: unknown) => {
  const res = await fetch(`${base}${p}`, {
    method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() as Any };
};

describe('the demo plugin', () => {
  it('has a manifest Nebulis accepts, and serves nothing else before it is installed', async () => {
    expect(pluginManifestSchema.safeParse(demoManifest()).success).toBe(true);
    expect((await fetch(`${base}/plugin-demo/nebulis-plugin.json`)).status).toBe(200);
    expect((await fetch(`${base}/plugin-demo/panels/recent`)).status).toBe(404);
    expect((await call('GET', '/plugins/demo', viewerToken)).status).toBe(403);
  });

  it('installs like any plugin, from its manifest URL, and keeps its key', async () => {
    const where = (await call('GET', '/plugins/demo', adminToken)).body.data;
    expect(where).toEqual({ id: DEMO_PLUGIN_ID, manifestUrl: `${base}/plugin-demo/nebulis-plugin.json` });
    // Loopback: refused unless the local network is allowed, as for any plugin.
    expect((await call('POST', '/plugins/preview', adminToken, { manifestUrl: where.manifestUrl })).body.error?.code).toBe('PLUGIN_LOCAL_NETWORK');
    const installed = await call('POST', '/plugins', adminToken, { manifestUrl: where.manifestUrl, allowLocalNetwork: true });
    expect(installed.status).toBe(201);
    expect(fs.readFileSync(KEY_FILE, 'utf8')).toBe(installed.body.data.apiKey);
    expect(fs.statSync(KEY_FILE).mode & 0o777).toBe(0o600);
    const slots = (await call('GET', '/plugins/ui', viewerToken)).body.data.map((e: Any) => e.slot);
    expect(slots).toEqual(['object.tab', 'observation.side', 'observation.actions', 'dashboard.card']);
  });

  it('answers its panels from what it reads with its own key', async () => {
    const tab = await call('GET', `/plugins/${DEMO_PLUGIN_ID}/ui/nights?objectId=M31`, viewerToken);
    expect(tab.body.data).toMatchObject({ available: true, blocks: [{ type: 'markdown' }, { type: 'table', rows: [['2026-12-04', 550, 'no'], ['2026-11-07', 70, 'no']] }] });
    expect(keysSeen.at(-1)).toBe(`Bearer ${fs.readFileSync(KEY_FILE, 'utf8')}`);
    const night = await call('GET', `/plugins/${DEMO_PLUGIN_ID}/ui/summary?objectId=M31&date=2026-12-04`, viewerToken);
    expect(night.body.data.blocks[0]).toMatchObject({ type: 'keyValue', items: [{ key: 'Frames', value: 3 }, { key: 'Kept', value: 2 }, { key: 'Reviewed', value: 'not yet' }] });
  });

  it('runs its action for a viewer, and refuses a call that is not signed', async () => {
    const run = await call('POST', `/plugins/${DEMO_PLUGIN_ID}/ui/review`, viewerToken, { objectId: 'M31', date: '2026-12-04' });
    expect(run.body.data).toMatchObject({ ok: true, message: 'Night of 2026-12-04 marked as reviewed.' });
    const tab = await call('GET', `/plugins/${DEMO_PLUGIN_ID}/ui/nights?objectId=M31`, viewerToken);
    expect(tab.body.data.blocks[1].rows[0]).toEqual(['2026-12-04', 550, 'yes']);
    expect((await fetch(`${base}/plugin-demo/panels/recent`)).status).toBe(401);
    const forged = await fetch(`${base}/plugin-demo/actions/review`, { method: 'POST', body: '{}', headers: { 'X-Nebulis-Signature': signPayload('whsec_wrong', '{}', Math.floor(Date.now() / 1000)) } });
    expect(forged.status).toBe(401);
  });

  it('logs the signed events it is posted', async () => {
    const body = JSON.stringify({ id: '5', type: 'night.ended', occurredAt: '2026-12-05T07:10:00.000Z', data: { date: '2026-12-05' } });
    const sig = signPayload(pluginSecret(DEMO_PLUGIN_ID)!, body, Math.floor(Date.now() / 1000));
    const res = await fetch(`${base}/plugin-demo/events`, { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-Nebulis-Signature': sig } });
    expect(res.status).toBe(200);
    const card = await call('GET', `/plugins/${DEMO_PLUGIN_ID}/ui/recent`, viewerToken);
    expect(card.body.data.blocks[0]).toEqual({ type: 'list', items: ['2026-12-05 07:10 · night.ended'] });
  });

  it('gets its new key when the admin makes one, and forgets everything when removed', async () => {
    const before = fs.readFileSync(KEY_FILE, 'utf8');
    const rotated = await call('POST', `/plugins/${DEMO_PLUGIN_ID}/key`, adminToken);
    expect(fs.readFileSync(KEY_FILE, 'utf8')).toBe(rotated.body.data.apiKey);
    expect(rotated.body.data.apiKey).not.toBe(before);
    expect((await call('GET', `/plugins/${DEMO_PLUGIN_ID}/ui/nights?objectId=M31`, viewerToken)).body.data.available).toBe(true);

    expect((await call('DELETE', `/plugins/${DEMO_PLUGIN_ID}`, adminToken)).status).toBe(200);
    expect(fs.existsSync(KEY_FILE)).toBe(false);
    expect((await fetch(`${base}/plugin-demo/panels/recent`)).status).toBe(404);
  });
});
