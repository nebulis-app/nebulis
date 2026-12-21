import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

// Redirect DATA_DIR to a temp dir before any server module loads (db.ts captures it at import time).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-plugin-ui-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { apiAuth } from '../../server/middleware/auth';
import { pluginsRouter } from '../../server/routes/plugins';
import { registerUser } from '../../server/lib/auth';
import db from '../../server/lib/db';
import { pluginManifestSchema, type PluginManifest } from '../../server/lib/plugins/manifest';
import { installPlugin, pluginSecret, setPluginStatus } from '../../server/lib/plugins/store';
import { verifySignature } from '../../server/lib/plugins/delivery';
import { blockSchema, canRun, panelSchema, rewriteImages, uiEntries, slotEntries, actionResultSchema } from '../../server/lib/plugins/ui';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

// ── A plugin on this machine ──────────────────────────────────────────
let pluginServer: http.Server;
let pluginBase: string;
const seen: Array<{ method: string; url: string; body: string; signature: string | undefined }> = [];
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const routes: Record<string, (res: http.ServerResponse, body: string) => void> = {
  '/panel/report': res => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ blocks: [
    { type: 'markdown', text: 'A **good** night' },
    { type: 'keyValue', items: [{ key: 'Frames', value: 120 }, { key: 'HFR', value: 2.1 }] },
    { type: 'image', src: '/charts/hfr.png', alt: 'HFR over the night' },
    { type: 'card', title: 'Links', blocks: [{ type: 'link', label: 'Object', href: '/object/M31' }] },
  ] })); },
  '/panel/slow': res => { setTimeout(() => { res.end(JSON.stringify({ blocks: [] })); }, 4000); },
  '/panel/html': res => { res.end(JSON.stringify({ blocks: [{ type: 'html', html: '<script>alert(1)</script>' }] })); },
  '/panel/broken': res => { res.statusCode = 500; res.end(); },
  '/panel/notjson': res => { res.end('<html>hi</html>'); },
  '/action/analyse': (res, body) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ message: `Queued ${JSON.parse(body).date}` })); },
  '/charts/hfr.png': res => { res.setHeader('Content-Type', 'image/png'); res.end(PNG); },
  '/charts/evil.svg': res => { res.setHeader('Content-Type', 'image/svg+xml'); res.end('<svg onload="alert(1)"/>'); },
};

const manifest = (ui: unknown[], over: Partial<PluginManifest> = {}): PluginManifest => pluginManifestSchema.parse({
  apiVersion: 1, id: 'dev.example.agent', name: 'Agent', version: '1.0.0', baseUrl: pluginBase,
  scopes: [{ scope: 'library:read', reason: 'Read nights' }], ui, ...over,
});

const UI = [
  { id: 'report', slot: 'observation.side', title: 'Night report', path: '/panel/report' },
  { id: 'slow', slot: 'object.tab', title: 'Slow', path: '/panel/slow' },
  { id: 'html', slot: 'object.tab', title: 'Hostile', path: '/panel/html' },
  { id: 'broken', slot: 'dashboard.card', title: 'Broken', path: '/panel/broken' },
  { id: 'notjson', slot: 'dashboard.card', title: 'Not JSON', path: '/panel/notjson' },
  { id: 'analyse', slot: 'observation.actions', title: 'Analyse', path: '/action/analyse' },
  { id: 'peek', slot: 'observation.actions', title: 'Peek', path: '/action/analyse', role: 'viewer' },
  { id: 'plan', slot: 'planner.suggestions', title: 'Targets', path: '/panel/report' },
  { id: 'future', slot: 'image.timeline', title: 'Later', path: '/x' },
];

// ── Nebulis ───────────────────────────────────────────────────────────
let server: http.Server;
let base: string;
let adminToken: string;
let viewerToken: string;

beforeAll(async () => {
  pluginServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      seen.push({ method: req.method ?? '', url: req.url ?? '', body, signature: req.headers['x-nebulis-signature'] as string | undefined });
      const handler = routes[url.pathname];
      if (handler) handler(res, body); else { res.statusCode = 404; res.end(); }
    });
  });
  await new Promise<void>(resolve => pluginServer.listen(0, '127.0.0.1', resolve));
  pluginBase = `http://127.0.0.1:${(pluginServer.address() as AddressInfo).port}/`;

  const app = express();
  app.use(express.json());
  const v1 = express.Router();
  v1.use(apiEnvelope);
  v1.use((req, _res, next) => { req.id = 'test'; next(); });
  v1.use(apiAuth);
  v1.use('/plugins', pluginsRouter);
  app.use('/api/v1', v1);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  adminToken = (await registerUser('admin', 'secret-password')).token;
  viewerToken = (await registerUser('viewer', 'secret-password', undefined, undefined, 'viewer')).token;
});

afterAll(() => {
  server.close();
  pluginServer.closeAllConnections();
  pluginServer.close();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  for (const t of ['plugins', 'plugin_keys', 'plugin_activity']) db.prepare(`DELETE FROM ${t}`).run();
  seen.length = 0;
});

function install(ui = UI, scopes: string[] = ['library:read']) {
  return installPlugin({ manifest: manifest(ui), manifestUrl: `${pluginBase}m.json`, scopes: scopes as Any, allowLocalNetwork: true });
}

const call = async (method: string, path: string, token: string, body?: unknown) => {
  const res = await fetch(`${base}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, type, body: type.includes('json') ? await res.json() as Any : Buffer.from(await res.arrayBuffer()) };
};

describe('a plugin with no baseUrl', () => {
  it('cannot list panels or actions, and has none to show', () => {
    const m = manifest(UI);
    const { baseUrl: _omit, health: _health, ...noBase } = m;
    void _omit; void _health;
    expect(pluginManifestSchema.safeParse(noBase).success).toBe(false);
    expect(pluginManifestSchema.safeParse({ ...noBase, ui: null }).success).toBe(true);
    expect(pluginManifestSchema.safeParse({ ...noBase, ui: [] }).success).toBe(true);
    expect(uiEntries({ manifest: { ...m, baseUrl: null }, scopes: ['library:read', 'planner:read'] })).toEqual([]);
  });
});

describe('manifest ui', () => {
  it('takes panels and actions, and refuses bad ids, paths that leave the plugin and twins', () => {
    expect(() => manifest(UI)).not.toThrow();
    expect(() => manifest([{ id: 'A b', slot: 'object.tab', title: 'x', path: '/x' }])).toThrow();
    expect(() => manifest([{ id: 'a', slot: 'object.tab', title: 'x', path: '//evil.example/x' }])).toThrow();
    expect(() => manifest([{ id: 'a', slot: 'object.tab', title: 'x', path: 'https://evil.example/x' }])).toThrow();
    expect(() => manifest([{ id: 'a', slot: 'object.tab', title: 'x', path: '/x' }, { id: 'a', slot: 'dashboard.card', title: 'y', path: '/y' }])).toThrow();
  });

  it('keeps entries for slots it does not know, and slots the scopes do not cover, out of the page', () => {
    const p = { manifest: manifest(UI), scopes: ['library:read'] as Any };
    const ids = uiEntries(p).map(e => e.id);
    expect(ids).not.toContain('future');           // unknown slot
    expect(ids).not.toContain('plan');             // planner:read not granted
    expect(ids).toContain('report');
    expect(uiEntries({ ...p, scopes: [] as Any }).map(e => e.slot)).toEqual(['dashboard.card', 'dashboard.card']);
  });

  it('lets admins run every action, viewers only those opened to them', () => {
    expect(canRun({ role: null }, 'admin')).toBe(true);
    expect(canRun({ role: null }, 'viewer')).toBe(false);
    expect(canRun({ role: 'admin' }, 'viewer')).toBe(false);
    expect(canRun({ role: 'viewer' }, 'viewer')).toBe(true);
    expect(canRun({ role: 'viewer' }, undefined)).toBe(false);
  });
});

describe('blocks', () => {
  it('accepts the seven block types', () => {
    const ok = panelSchema.safeParse({ blocks: [
      { type: 'markdown', text: 'x' },
      { type: 'keyValue', items: [{ key: 'a', value: 1 }, { key: 'b', value: null }] },
      { type: 'list', items: ['a'], ordered: true },
      { type: 'table', columns: ['a', 'b'], rows: [['x', 2]] },
      { type: 'image', src: '/api/library/objects/M31/thumbnail', alt: 'M31' },
      { type: 'link', label: 'Docs', href: 'https://example.dev/docs' },
      { type: 'card', title: 'c', blocks: [{ type: 'link', label: 'In app', href: '/planner' }] },
    ] });
    expect(ok.success).toBe(true);
  });

  it.each([
    ['raw HTML', { type: 'html', html: '<img src=x onerror=alert(1)>' }],
    ['a script link', { type: 'link', label: 'x', href: 'javascript:alert(1)' }],
    ['a script link in capitals', { type: 'link', label: 'x', href: 'JAVASCRIPT:alert(1)' }],
    ['a protocol-relative link', { type: 'link', label: 'x', href: '//evil.example' }],
    ['a data link', { type: 'link', label: 'x', href: 'data:text/html,<script>alert(1)</script>' }],
    ['a data image', { type: 'image', src: 'data:image/svg+xml,<svg onload=alert(1)>', alt: 'x' }],
    ['an image from elsewhere', { type: 'image', src: 'https://evil.example/x.png', alt: 'x' }],
    ['a nested card', { type: 'card', blocks: [{ type: 'card', blocks: [] }] }],
    ['an object as a value', { type: 'keyValue', items: [{ key: 'a', value: { __html: '<b>' } }] }],
    ['a block without a type', { text: 'x' }],
  ])('refuses %s', (_name, block) => {
    expect(blockSchema.safeParse(block).success).toBe(false);
  });

  it('drops any field it does not know, so nothing extra reaches the page', () => {
    const parsed = blockSchema.parse({ type: 'markdown', text: 'x', html: '<script>', style: 'position:fixed', dangerouslySetInnerHTML: { __html: '<b>' } });
    expect(parsed).toEqual({ type: 'markdown', text: 'x' });
  });

  it('caps sizes', () => {
    expect(panelSchema.safeParse({ blocks: Array(31).fill({ type: 'markdown', text: 'x' }) }).success).toBe(false);
    expect(blockSchema.safeParse({ type: 'markdown', text: 'x'.repeat(5001) }).success).toBe(false);
    expect(actionResultSchema.safeParse({ message: 'x'.repeat(301) }).success).toBe(false);
  });

  it('sends the plugin\'s own images through Nebulis, and leaves Nebulis images alone', () => {
    const out = rewriteImages([
      { type: 'image', src: '/charts/a.png', alt: 'a' },
      { type: 'image', src: '/api/library/objects/M31/thumbnail', alt: 'b' },
      { type: 'card', blocks: [{ type: 'image', src: '/c.png?x=1', alt: 'c' }] },
    ], 'dev.example.agent');
    expect(out[0]).toMatchObject({ src: '/api/plugins/dev.example.agent/image?path=%2Fcharts%2Fa.png' });
    expect(out[1]).toMatchObject({ src: '/api/library/objects/M31/thumbnail' });
    expect((out[2] as Any).blocks[0].src).toBe('/api/plugins/dev.example.agent/image?path=%2Fc.png%3Fx%3D1');
  });
});

describe('routes', () => {
  it('lists the slots for any signed-in user, with whether each action may be run', async () => {
    install();
    const admin = await call('GET', '/plugins/ui', adminToken);
    const viewer = await call('GET', '/plugins/ui', viewerToken);
    const pick = (list: Any[]) => Object.fromEntries(list.map((e: Any) => [e.id, `${e.slot} ${e.kind} ${e.allowed}`]));
    expect(pick(admin.body.data)).toMatchObject({ report: 'observation.side panel true', analyse: 'observation.actions action true', peek: 'observation.actions action true' });
    expect(pick(viewer.body.data)).toMatchObject({ report: 'observation.side panel true', analyse: 'observation.actions action false', peek: 'observation.actions action true' });
  });

  it('shows nothing of a paused plugin', async () => {
    const { plugin } = install();
    setPluginStatus(plugin.id, 'paused');
    expect((await call('GET', '/plugins/ui', adminToken)).body.data).toEqual([]);
    expect((await call('GET', `/plugins/${plugin.id}/ui/report`, adminToken)).status).toBe(404);
  });

  it('asks the plugin for a panel with the context, signed, and passes on the checked blocks', async () => {
    const { plugin } = install();
    const res = await call('GET', `/plugins/${plugin.id}/ui/report?objectId=M31&date=2026-12-20`, viewerToken);
    expect(res.body.data.available).toBe(true);
    expect(res.body.data.blocks.map((b: Any) => b.type)).toEqual(['markdown', 'keyValue', 'image', 'card']);
    expect(res.body.data.blocks[2].src).toBe(`/api/plugins/${plugin.id}/image?path=%2Fcharts%2Fhfr.png`);
    const req = seen.find(s => s.url.startsWith('/panel/report'))!;
    expect(req.url).toBe('/panel/report?objectId=M31&date=2026-12-20');
    expect(verifySignature(pluginSecret(plugin.id)!, '', req.signature)).toBe(true);
  });

  it('gives up on a panel after 3 s', async () => {
    const { plugin } = install();
    const t0 = Date.now();
    const res = await call('GET', `/plugins/${plugin.id}/ui/slow`, adminToken);
    expect(res.body.data).toEqual({ available: false, reason: 'timeout' });
    expect(Date.now() - t0).toBeLessThan(3800);
  });

  it.each([['html', 'invalid'], ['broken', 'status 500'], ['notjson', 'invalid']])('shows the %s panel as unavailable (%s)', async (id, reason) => {
    const { plugin } = install();
    const res = await call('GET', `/plugins/${plugin.id}/ui/${id}`, adminToken);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ available: false, reason });
    expect(JSON.stringify(res.body)).not.toContain('<script>');
  });

  it('refuses a context that is not an id and a date', async () => {
    const { plugin } = install();
    expect((await call('GET', `/plugins/${plugin.id}/ui/report?date=tonight`, adminToken)).status).toBe(422);
  });

  it('runs an action for an admin, posting the context signed', async () => {
    const { plugin } = install();
    const res = await call('POST', `/plugins/${plugin.id}/ui/analyse`, adminToken, { objectId: 'M31', date: '2026-12-20' });
    expect(res.body.data).toEqual({ ok: true, message: 'Queued 2026-12-20', blocks: null });
    const req = seen.find(s => s.method === 'POST')!;
    expect(JSON.parse(req.body)).toEqual({ objectId: 'M31', date: '2026-12-20' });
    expect(verifySignature(pluginSecret(plugin.id)!, req.body, req.signature)).toBe(true);
  });

  it('refuses an admin action to a viewer, and runs one opened to viewers', async () => {
    const { plugin } = install();
    expect((await call('POST', `/plugins/${plugin.id}/ui/analyse`, viewerToken, { date: '2026-12-20' })).status).toBe(403);
    expect(seen.filter(s => s.method === 'POST')).toHaveLength(0);
    expect((await call('POST', `/plugins/${plugin.id}/ui/peek`, viewerToken, { date: '2026-12-20' })).body.data.ok).toBe(true);
  });

  it('will not run a panel as an action, nor show an action as a panel', async () => {
    const { plugin } = install();
    expect((await call('POST', `/plugins/${plugin.id}/ui/report`, adminToken, {})).status).toBe(404);
    expect((await call('GET', `/plugins/${plugin.id}/ui/analyse`, adminToken)).status).toBe(404);
    expect(seen).toHaveLength(0);
  });

  it('proxies the plugin\'s raster images, never an SVG', async () => {
    const { plugin } = install();
    const png = await call('GET', `/plugins/${plugin.id}/image?path=${encodeURIComponent('/charts/hfr.png')}`, viewerToken);
    expect(png.status).toBe(200);
    expect(png.type).toBe('image/png');
    expect((png.body as Buffer).equals(PNG)).toBe(true);
    expect((await call('GET', `/plugins/${plugin.id}/image?path=${encodeURIComponent('/charts/evil.svg')}`, viewerToken)).status).toBe(404);
    expect((await call('GET', `/plugins/${plugin.id}/image?path=${encodeURIComponent('//evil.example/x.png')}`, viewerToken)).status).toBe(404);
  });

  it('keeps every ui route away from plugin keys', async () => {
    const { plugin, apiKey } = install();
    expect((await call('GET', '/plugins/ui', apiKey)).status).toBe(403);
    expect((await call('GET', `/plugins/${plugin.id}/ui/report`, apiKey)).status).toBe(403);
    expect((await call('POST', `/plugins/${plugin.id}/ui/analyse`, apiKey, {})).status).toBe(403);
  });

  it('builds slot entries only from active plugins', () => {
    const p = { ...(install().plugin), status: 'paused' as const };
    expect(slotEntries([p], 'admin')).toEqual([]);
  });
});
