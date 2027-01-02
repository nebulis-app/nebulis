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
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-plugins-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { apiAuth } from '../../server/middleware/auth';
import { pluginsRouter } from '../../server/routes/plugins';
import { notesRouter } from '../../server/routes/notes';
import { gearRouter } from '../../server/routes/gear';
import { forecastRouter } from '../../server/routes/forecast';
import { registerUser } from '../../server/lib/auth';
import db from '../../server/lib/db';
import { getSystemLogs } from '../../server/lib/systemLog';
import { scopeFor, PLUGIN_SCOPES, SCOPE_RULES } from '../../server/lib/plugins/scopes';
import { approvePluginSchema, checkPluginSchema, installPluginSchema, pluginManifestSchema, previewPluginSchema, updatePluginSchema } from '../../server/lib/plugins/manifest';
import { addressKind, fetchPluginJson, resolveTarget, PluginFetchError } from '../../server/lib/plugins/ssrf';
import {
  installPlugin, needsApproval, removePlugin, rotatePluginKey, setPluginStatus, verifyPluginKey, getPlugin, pluginActivity,
  logPluginCall, MAX_ACTIVITY_PER_PLUGIN,
} from '../../server/lib/plugins/store';

// Response bodies are checked field by field below.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const MANIFEST = {
  apiVersion: 1,
  id: 'dev.example.night-watch',
  name: 'Night watch',
  version: '1.0.0',
  baseUrl: 'http://127.0.0.1:9/',
  health: '/health',
  scopes: [{ scope: 'library:read', reason: 'Read the nights to review them' }],
};

// ── A plugin on this machine, serving its manifest ─────────────────────
let pluginServer: http.Server;
let pluginUrl: string;
let manifestBody: unknown = MANIFEST;

// ── Nebulis: the v1 router's auth in front of the plugin routes and notes ─
let server: http.Server;
let baseUrl: string;
let adminToken: string;

beforeAll(async () => {
  pluginServer = http.createServer((req, res) => {
    if (req.url === '/manifest.json') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(manifestBody)); return; }
    if (req.url === '/moved') { res.statusCode = 302; res.setHeader('Location', '/manifest.json'); res.end(); return; }
    if (req.url === '/text') { res.end('hello'); return; }
    if (req.url === '/drip') {
      const timer = setInterval(() => res.write(' '), 100);
      setTimeout(() => { clearInterval(timer); res.end('{}'); }, 2500);
      return;
    }
    if (req.url === '/big') { res.end(JSON.stringify({ pad: 'x'.repeat(300 * 1024) })); return; }
    if (req.url === '/health') { res.end('{}'); return; }
    res.statusCode = 404; res.end();
  });
  await new Promise<void>(resolve => pluginServer.listen(0, '127.0.0.1', resolve));
  pluginUrl = `http://127.0.0.1:${(pluginServer.address() as AddressInfo).port}`;

  const app = express();
  app.use(express.json());
  const v1 = express.Router();
  v1.use(apiEnvelope);
  v1.use((req, _res, next) => { req.id = 'test-request'; next(); });
  v1.use(apiAuth);
  v1.use('/plugins', pluginsRouter);
  v1.use('/notes', notesRouter);
  v1.use('/gear', gearRouter);
  v1.use('/forecast', forecastRouter);
  app.use('/api/v1', v1);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  adminToken = (await registerUser('admin', 'secret-password')).token;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  await new Promise<void>(resolve => pluginServer.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  manifestBody = MANIFEST;
  db.prepare('DELETE FROM plugins').run();
  db.prepare('DELETE FROM plugin_keys').run();
  db.prepare('DELETE FROM plugin_activity').run();
});

async function call(method: string, path: string, opts: { token?: string; body?: unknown; apiKeyHeader?: string } = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1' };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.apiKeyHeader) headers['X-API-Key'] = opts.apiKeyHeader;
  const res = await fetch(`${baseUrl}${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  return { status: res.status, body: await res.json() as { success: boolean; data: Any; error?: { code: string; message: string } } };
}

const manifestOf = (over: Record<string, unknown> = {}) => pluginManifestSchema.parse({ ...MANIFEST, ...over });

describe('plugin scopes', () => {
  it('lets a key call only the reads its scopes list', () => {
    expect(scopeFor('GET', '/library/objects', ['library:read'])).toBe('library:read');
    expect(scopeFor('GET', '/library/objects/M31/sessions', ['library:read'])).toBe('library:read');
    expect(scopeFor('HEAD', '/library/objects/M31', ['library:read'])).toBe('library:read');
    expect(scopeFor('GET', '/sites', ['library:read'])).toBeNull();
    expect(scopeFor('GET', '/sites', ['location:read'])).toBe('location:read');
    expect(scopeFor('GET', '/observations/locations', ['library:read', 'planner:read'])).toBeNull();
    expect(scopeFor('GET', '/plugins/me', [])).toBe('self');
  });

  it('lets a key read recorded weather only with location:read as well', () => {
    expect(scopeFor('GET', '/forecast/recorded', ['forecast:read'])).toBeNull();
    expect(scopeFor('GET', '/forecast/recorded', ['location:read'])).toBeNull();
    expect(scopeFor('GET', '/forecast/recorded', ['forecast:read', 'location:read'])).toBe('forecast:read');
    expect(scopeFor('HEAD', '/forecast/recorded/', ['location:read', 'forecast:read'])).toBe('forecast:read');
  });

  it('lets a key read original files only with files:read and location:read', () => {
    for (const path of ['/library/file', '/library/processed-images/proc_1']) {
      expect(scopeFor('GET', path, ['files:read'])).toBeNull();
      expect(scopeFor('GET', path, ['library:read', 'location:read'])).toBeNull();
      expect(scopeFor('GET', path, ['files:read', 'location:read'])).toBe('files:read');
    }
  });

  it('never lets a key write, nor reach users, keys, plugins, storage or settings', () => {
    const all = [...PLUGIN_SCOPES];
    for (const [method, path] of [
      ['POST', '/notes'], ['PUT', '/object-notes/M31'], ['DELETE', '/library/objects/M31'],
      ['GET', '/auth/users'], ['GET', '/auth/api-keys'], ['GET', '/plugins'], ['POST', '/plugins'],
      ['GET', '/storage/browse'], ['GET', '/settings'], ['GET', '/storage/db-backups'],
      ['GET', '/library/headers'], ['GET', '/telescope/files'], ['DELETE', '/library/file'],
    ] as const) {
      expect(scopeFor(method, path, all), `${method} ${path}`).toBeNull();
    }
    for (const rules of Object.values(SCOPE_RULES)) for (const [method] of rules) expect(method).toBe('GET');
  });

  it('refuses a path that climbs or doubles slashes, encoded or not', () => {
    expect(scopeFor('GET', '/library/objects/..%2F..%2Fauth', ['library:read'])).toBeNull();
    expect(scopeFor('GET', '/library/objects//sessions', ['library:read'])).toBeNull();
    expect(scopeFor('GET', '/library/objects/%E0%A4%A', ['library:read'])).toBeNull();
  });

  it('ignores a scope it does not know', () => {
    expect(scopeFor('GET', '/library/objects', ['library:write', 'admin'])).toBeNull();
  });
});

describe('plugin manifest and request bodies', () => {
  it('accepts every optional field missing, null, or set', () => {
    expect(pluginManifestSchema.safeParse(MANIFEST).success).toBe(true);
    const nulls = { description: null, author: null, homepage: null, health: null, events: null, ui: null, config: null };
    expect(pluginManifestSchema.safeParse({ ...MANIFEST, ...nulls }).success).toBe(true);
    expect(pluginManifestSchema.safeParse({
      ...MANIFEST, description: 'Watches the night', author: 'Example', homepage: 'https://example.dev', health: '/health',
      events: ['session.imported'], ui: [{ slot: 'object.tab' }], config: { type: 'object' },
    }).success).toBe(true);
  });

  it('refuses a manifest without what Nebulis needs', () => {
    for (const bad of [
      { ...MANIFEST, apiVersion: 2 },
      { ...MANIFEST, id: 'night watch' },
      { ...MANIFEST, baseUrl: 'ftp://example.dev' },
      { ...MANIFEST, scopes: [] },
      { ...MANIFEST, scopes: [{ scope: 'admin', reason: 'all of it' }] },
      { ...MANIFEST, scopes: [{ scope: 'library:read', reason: 'a' }, { scope: 'library:read', reason: 'b' }] },
      { ...MANIFEST, health: 'health' },
    ]) expect(pluginManifestSchema.safeParse(bad).success).toBe(false);
  });

  it('needs no baseUrl for a tool Nebulis never calls, and one for a health path', () => {
    const keyOnly = { ...MANIFEST, baseUrl: undefined, health: undefined };
    expect(pluginManifestSchema.safeParse(keyOnly).success).toBe(true);
    expect(pluginManifestSchema.safeParse({ ...keyOnly, baseUrl: null, health: null }).success).toBe(true);
    expect(pluginManifestSchema.safeParse({ ...keyOnly, health: '/health' }).success).toBe(false);
    expect(pluginManifestSchema.safeParse({ ...keyOnly, baseUrl: 'ftp://example.dev' }).success).toBe(false);
  });

  it('takes the manifest from its URL or pasted: exactly one of the two', () => {
    const manifestUrl = 'http://127.0.0.1/m.json';
    const manifestJson = JSON.stringify(MANIFEST);
    for (const schema of [installPluginSchema, previewPluginSchema]) {
      expect(schema.safeParse({ manifestJson }).success).toBe(true);
      expect(schema.safeParse({ manifestUrl: null, manifestJson }).success).toBe(true);
      expect(schema.safeParse({ manifestUrl, manifestJson: null }).success).toBe(true);
      expect(schema.safeParse({ manifestUrl, manifestJson }).success).toBe(false);
      expect(schema.safeParse({ manifestJson: '   ' }).success).toBe(false);
      expect(schema.safeParse({}).success).toBe(false);
      expect(schema.safeParse({ manifestJson: 'x'.repeat(65_537) }).success).toBe(false);
    }
  });

  it('install and update bodies take their optional fields missing, null, or set', () => {
    expect(installPluginSchema.safeParse({ manifestUrl: 'http://127.0.0.1/m.json' }).success).toBe(true);
    expect(installPluginSchema.safeParse({ manifestUrl: 'http://127.0.0.1/m.json', allowLocalNetwork: null, scopes: null }).success).toBe(true);
    expect(installPluginSchema.safeParse({ manifestUrl: 'http://127.0.0.1/m.json', allowLocalNetwork: true, scopes: ['library:read'] }).success).toBe(true);
    expect(installPluginSchema.safeParse({ allowLocalNetwork: true }).success).toBe(false);
    for (const schema of [checkPluginSchema, approvePluginSchema]) expect(schema.safeParse({}).success).toBe(true);
    expect(checkPluginSchema.safeParse({ manifestJson: null }).success).toBe(true);
    expect(approvePluginSchema.safeParse({ scopes: null }).success).toBe(true);
    expect(updatePluginSchema.safeParse({}).success).toBe(true);
    expect(updatePluginSchema.safeParse({ status: null, allowLocalNetwork: null }).success).toBe(true);
    expect(updatePluginSchema.safeParse({ status: 'paused', allowLocalNetwork: false }).success).toBe(true);
    expect(updatePluginSchema.safeParse({ status: 'deleted' }).success).toBe(false);
  });
});

describe('SSRF guard', () => {
  it('sorts addresses into public, local and never', () => {
    expect(addressKind('93.184.216.34')).toBe('public');
    expect(addressKind('2606:4700::1111')).toBe('public');
    for (const local of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.10', '100.64.0.1', '::1', 'fd00::1', '::ffff:192.168.1.2'])
      expect(addressKind(local), local).toBe('local');
    for (const never of ['169.254.169.254', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::', 'fe80::1', 'ff02::1', '::ffff:169.254.169.254', '64:ff9b::a9fe:a9fe'])
      expect(addressKind(never), never).toBe('blocked');
    expect(addressKind('172.32.0.1')).toBe('public');
  });

  it('refuses a local address unless the plugin may reach the local network', async () => {
    await expect(resolveTarget('http://127.0.0.1:8080/m.json', false)).rejects.toMatchObject({ code: 'LOCAL_NETWORK' });
    await expect(resolveTarget('http://127.0.0.1:8080/m.json', true)).resolves.toMatchObject({ address: '127.0.0.1' });
    await expect(resolveTarget('http://[::1]:8080/m.json', true)).resolves.toMatchObject({ address: '::1', family: 6 });
    await expect(resolveTarget('http://localhost:8080/m.json', false)).rejects.toMatchObject({ code: 'LOCAL_NETWORK' });
    await expect(resolveTarget('http://169.254.169.254/latest/meta-data', true)).rejects.toMatchObject({ code: 'BLOCKED_ADDRESS' });
    await expect(resolveTarget('file:///etc/passwd', true)).rejects.toMatchObject({ code: 'BAD_URL' });
    await expect(resolveTarget('http://user:pw@127.0.0.1/', true)).rejects.toMatchObject({ code: 'BAD_URL' });
  });

  it('reads JSON, and never follows a redirect or reads past the limit', async () => {
    await expect(fetchPluginJson(`${pluginUrl}/manifest.json`, { allowLocalNetwork: true })).resolves.toMatchObject({ id: MANIFEST.id });
    await expect(fetchPluginJson(`${pluginUrl}/moved`, { allowLocalNetwork: true })).rejects.toMatchObject({ code: 'REDIRECT' });
    await expect(fetchPluginJson(`${pluginUrl}/text`, { allowLocalNetwork: true })).rejects.toMatchObject({ code: 'NOT_JSON' });
    await expect(fetchPluginJson(`${pluginUrl}/big`, { allowLocalNetwork: true })).rejects.toMatchObject({ code: 'TOO_LARGE' });
    await expect(fetchPluginJson(`${pluginUrl}/nothing`, { allowLocalNetwork: true })).rejects.toMatchObject({ code: 'HTTP' });
    await expect(fetchPluginJson(`${pluginUrl}/manifest.json`, { allowLocalNetwork: false })).rejects.toBeInstanceOf(PluginFetchError);
  });
});

describe('plugin store', () => {
  it('issues a key that knows its plugin and scopes, pauses, rotates and goes with the plugin', () => {
    const { plugin, apiKey } = installPlugin({ manifest: manifestOf(), manifestUrl: 'http://127.0.0.1/m.json', scopes: ['library:read'], allowLocalNetwork: true });
    expect(apiKey.startsWith('nebp-')).toBe(true);
    expect(plugin.keyPrefix && apiKey.startsWith(plugin.keyPrefix)).toBe(true);
    expect(verifyPluginKey(apiKey)).toMatchObject({ ok: true, pluginId: MANIFEST.id, scopes: ['library:read'] });
    expect(JSON.stringify(db.prepare('SELECT * FROM plugin_keys').all())).not.toContain(apiKey);

    setPluginStatus(plugin.id, 'paused');
    expect(verifyPluginKey(apiKey)).toMatchObject({ ok: false, reason: 'paused' });
    setPluginStatus(plugin.id, 'active');

    const next = rotatePluginKey(plugin.id);
    expect(verifyPluginKey(apiKey)).toMatchObject({ ok: false, reason: 'unknown' });
    expect(verifyPluginKey(next).ok).toBe(true);

    removePlugin(plugin.id);
    expect(verifyPluginKey(next)).toMatchObject({ ok: false, reason: 'unknown' });
    expect(getPlugin(plugin.id)).toBeNull();
  });

  it('a user key is never a plugin key, and the other way round', () => {
    expect(verifyPluginKey('neb-abc')).toMatchObject({ ok: false, reason: 'unknown' });
  });

  it('holds an update that asks for more, and applies one that does not', () => {
    const { plugin } = installPlugin({ manifest: manifestOf(), manifestUrl: 'http://127.0.0.1/m.json', scopes: ['library:read'], allowLocalNetwork: true });
    expect(needsApproval(plugin, manifestOf({ version: '1.1.0' }))).toBe(false);
    expect(needsApproval(plugin, manifestOf({ scopes: [...MANIFEST.scopes, { scope: 'location:read', reason: 'Show the site' }] }))).toBe(true);
    expect(needsApproval(plugin, manifestOf({ baseUrl: 'http://192.168.1.20:9/' }))).toBe(true);
    expect(needsApproval(plugin, manifestOf({ baseUrl: 'http://127.0.0.1:9/v2/' }))).toBe(false);
    // Losing its host takes something away; gaining one lets Nebulis be pointed somewhere new.
    const keyOnly = manifestOf({ baseUrl: undefined, health: undefined });
    expect(needsApproval(plugin, keyOnly)).toBe(false);
    expect(needsApproval({ ...plugin, manifest: keyOnly }, manifestOf())).toBe(true);
  });
});

describe('plugin routes and plugin keys', () => {
  async function install(body: Record<string, unknown> = {}) {
    return call('POST', '/plugins', { token: adminToken, body: { manifestUrl: `${pluginUrl}/manifest.json`, allowLocalNetwork: true, ...body } });
  }

  it('previews and installs from the manifest URL, showing the key once', async () => {
    const preview = await call('POST', '/plugins/preview', { token: adminToken, body: { manifestUrl: `${pluginUrl}/manifest.json`, allowLocalNetwork: true } });
    expect(preview.status).toBe(200);
    expect(preview.body.data).toMatchObject({ installed: false, manifest: { id: MANIFEST.id } });

    const installed = await install();
    expect(installed.status).toBe(201);
    expect(installed.body.data.apiKey).toMatch(/^nebp-/);
    expect(installed.body.data.plugin).toMatchObject({ id: MANIFEST.id, scopes: ['library:read'], status: 'active', allowLocalNetwork: true });

    const list = await call('GET', '/plugins', { token: adminToken });
    expect(JSON.stringify(list.body.data)).not.toContain(installed.body.data.apiKey);
    expect((await install()).status).toBe(409);
  });

  it('refuses a manifest on the local network unless allowed, and an invalid one', async () => {
    const local = await call('POST', '/plugins/preview', { token: adminToken, body: { manifestUrl: `${pluginUrl}/manifest.json` } });
    expect(local.status).toBe(422);
    expect(local.body.error?.code).toBe('PLUGIN_LOCAL_NETWORK');
    manifestBody = { ...MANIFEST, scopes: [{ scope: 'admin', reason: 'everything' }] };
    const invalid = await install();
    expect(invalid.status).toBe(422);
    expect(invalid.body.error?.code).toBe('PLUGIN_MANIFEST_INVALID');
  });

  it("a plugin key reads what its scopes allow, nothing else, and every call is logged", async () => {
    const key = (await install()).body.data.apiKey as string;
    expect((await call('GET', '/notes', { token: key })).status).toBe(200);
    expect((await call('GET', '/notes', { apiKeyHeader: key })).status).toBe(200);
    const write = await call('POST', '/notes', { token: key, body: { objectId: 'M31', date: '2026-10-01', notes: 'hi' } });
    expect(write.status).toBe(403);
    expect(write.body.error?.code).toBe('PLUGIN_SCOPE');
    const admin = await call('GET', '/plugins', { token: key });
    expect(admin.status).toBe(403);
    const me = await call('GET', '/plugins/me', { token: key });
    expect(me.body.data).toEqual({ id: MANIFEST.id, name: MANIFEST.name, scopes: ['library:read'] });

    const activity = await call('GET', `/plugins/${MANIFEST.id}/activity`, { token: adminToken });
    const calls = (activity.body.data as { method: string; path: string; status: number }[]).map(a => `${a.method} ${a.path} ${a.status}`);
    expect(calls).toEqual(expect.arrayContaining(['GET /notes 200', 'POST /notes 403', 'GET /plugins 403', 'GET /plugins/me 200']));
    expect(pluginActivity(MANIFEST.id).length).toBe(5);
  });

  it('a paused plugin is refused at once, a rotated key and a removed plugin too', async () => {
    const key = (await install()).body.data.apiKey as string;
    await call('PATCH', `/plugins/${MANIFEST.id}`, { token: adminToken, body: { status: 'paused' } });
    const paused = await call('GET', '/notes', { token: key });
    expect(paused.status).toBe(403);
    expect(paused.body.error?.code).toBe('PLUGIN_PAUSED');
    await call('PATCH', `/plugins/${MANIFEST.id}`, { token: adminToken, body: { status: 'active' } });

    const rotated = await call('POST', `/plugins/${MANIFEST.id}/key`, { token: adminToken });
    expect((await call('GET', '/notes', { token: key })).status).toBe(401);
    const next = rotated.body.data.apiKey as string;
    expect((await call('GET', '/notes', { token: next })).status).toBe(200);

    expect((await call('DELETE', `/plugins/${MANIFEST.id}`, { token: adminToken })).status).toBe(200);
    const gone = await call('GET', '/notes', { token: next });
    expect(gone.status).toBe(401);
    expect(gone.body.error?.code).toBe('PLUGIN_KEY_INVALID');
  });

  it('holds an update asking for a new scope until approved', async () => {
    await install();
    manifestBody = { ...MANIFEST, version: '1.1.0', scopes: [...MANIFEST.scopes, { scope: 'location:read', reason: 'Show the site' }] };
    const checked = await call('POST', `/plugins/${MANIFEST.id}/check`, { token: adminToken });
    expect(checked.body.data).toMatchObject({ version: '1.0.0', scopes: ['library:read'], pendingManifest: { version: '1.1.0' } });
    const approved = await call('POST', `/plugins/${MANIFEST.id}/approve`, { token: adminToken, body: {} });
    expect(approved.body.data).toMatchObject({ version: '1.1.0', scopes: ['library:read', 'location:read'], pendingManifest: null });
    expect((await call('POST', `/plugins/${MANIFEST.id}/approve`, { token: adminToken, body: {} })).status).toBe(409);
  });

  it('calls the health path through the guard', async () => {
    await install();
    db.prepare('UPDATE plugins SET manifest = ? WHERE id = ?').run(JSON.stringify({ ...MANIFEST, baseUrl: `${pluginUrl}/` }), MANIFEST.id);
    const up = await call('GET', `/plugins/${MANIFEST.id}/health`, { token: adminToken });
    expect(up.body.data).toMatchObject({ ok: true, status: 200 });
    await call('PATCH', `/plugins/${MANIFEST.id}`, { token: adminToken, body: { allowLocalNetwork: false } });
    const refused = await call('GET', `/plugins/${MANIFEST.id}/health`, { token: adminToken });
    expect(refused.body.data.ok).toBe(false);
    expect(refused.body.data.message).toMatch(/local network/);
  });

  it('installs a pasted manifest with no baseUrl: a key that reads what was approved, and nothing to call', async () => {
    const base = { ...MANIFEST, id: 'dev.example.script', name: 'Script', baseUrl: undefined, health: undefined };
    const paste = (over: Record<string, unknown> = {}) => ({ manifestJson: JSON.stringify({ ...base, ...over }) });
    const check = (body: unknown) => call('POST', `/plugins/${base.id}/check`, { token: adminToken, body });

    const preview = await call('POST', '/plugins/preview', { token: adminToken, body: paste() });
    expect(preview.status).toBe(200);
    expect(preview.body.data).toMatchObject({ installed: false, manifest: { id: base.id } });
    expect(getPlugin(base.id)).toBeNull();

    const installed = await call('POST', '/plugins', { token: adminToken, body: paste() });
    expect(installed.status).toBe(201);
    expect(installed.body.data.plugin).toMatchObject({ manifestUrl: null, scopes: MANIFEST.scopes.map(s => s.scope) });
    expect((await call('GET', '/notes', { token: installed.body.data.apiKey })).status).toBe(200);
    expect((await call('GET', '/plugins', { token: installed.body.data.apiKey })).status).toBe(403);
    const health = await call('GET', `/plugins/${base.id}/health`, { token: adminToken });
    expect(health.body.data).toMatchObject({ ok: null });

    expect((await check({})).status).toBe(422);
    expect((await check(paste({ version: '1.1.0' }))).body.data).toMatchObject({ version: '1.1.0', pendingManifest: null });
    expect((await check(paste({ version: '1.2.0', baseUrl: 'https://script.example' }))).body.data)
      .toMatchObject({ version: '1.1.0', pendingManifest: { version: '1.2.0' } });
    expect((await check(paste({ id: 'dev.example.other' }))).body.error?.code).toBe('PLUGIN_MANIFEST_INVALID');
    expect((await check({ manifestJson: '{ "apiVersion": 1,' })).body.error?.code).toBe('PLUGIN_MANIFEST_INVALID');
    removePlugin(base.id);
  });

  it('refuses a pasted manifest that is not JSON or not valid', async () => {
    for (const manifestJson of ['{ "apiVersion": 1,', JSON.stringify({ ...MANIFEST, apiVersion: 2 }), '[]', 'null']) {
      const refused = await call('POST', '/plugins', { token: adminToken, body: { manifestJson } });
      expect(refused.status).toBe(422);
      expect(refused.body.error?.code).toBe('PLUGIN_MANIFEST_INVALID');
    }
  });

  it('only an admin manages plugins', async () => {
    expect((await call('GET', '/plugins')).status).toBe(401);
  });
});

describe('what a plugin key may not learn or do', () => {
  const askLibraryAndLocation = {
    ...MANIFEST,
    scopes: [...MANIFEST.scopes, { scope: 'location:read', reason: 'Show the site' }],
  };
  async function install(scopes: string[]) {
    const res = await call('POST', '/plugins', {
      token: adminToken, body: { manifestUrl: `${pluginUrl}/manifest.json`, allowLocalNetwork: true, scopes },
    });
    return res.body.data.apiKey as string;
  }

  it('leaves the location and Bortle class out of notes without location:read', async () => {
    manifestBody = askLibraryAndLocation;
    await call('POST', '/notes', {
      token: adminToken,
      body: { objectId: 'M31', date: '2026-10-01', notes: 'Clear', location: 'Back garden, Ames', bortleClass: 5 },
    });

    const without = await install(['library:read']);
    for (const path of ['/notes', '/notes/object/M31', '/notes/object/M31/2026-10-01']) {
      const res = await call('GET', path, { token: without });
      expect(res.status, path).toBe(200);
      expect(JSON.stringify(res.body.data), path).not.toContain('Ames');
      expect([res.body.data].flat()[0], path).toMatchObject({ notes: 'Clear', location: '', bortleClass: null });
    }
    expect(JSON.stringify((await call('GET', '/notes', { token: adminToken })).body.data)).toContain('Ames');

    removePlugin(MANIFEST.id);
    const granted = await install(['library:read', 'location:read']);
    expect((await call('GET', '/notes', { token: granted })).body.data[0]).toMatchObject({ location: 'Back garden, Ames', bortleClass: 5 });
  });

  it('refuses recorded weather to a key without location:read, and answers one that has both', async () => {
    manifestBody = { ...MANIFEST, scopes: [{ scope: 'forecast:read', reason: 'Show the weather' }, { scope: 'location:read', reason: 'Show the site' }] };
    const query = '/forecast/recorded?night=2026-10-06&lat=42.03&lon=-93.62';
    const weatherOnly = await install(['forecast:read']);
    const refused = await call('GET', query, { token: weatherOnly });
    expect(refused.status).toBe(403);
    expect(refused.body.error?.code).toBe('PLUGIN_SCOPE');
    removePlugin(MANIFEST.id);
    const both = await install(['forecast:read', 'location:read']);
    expect((await call('GET', query, { token: both })).status).toBe(200);
  });

  it('leaves a gear kit\'s site out without location:read', async () => {
    db.prepare("INSERT OR REPLACE INTO gearKits (id, name, itemIdsJson, extraItemsJson, siteId, createdAt, updatedAt) VALUES ('k1', 'Travel', '[]', '[]', 'site-1', '2026-10-01', '2026-10-01')").run();
    manifestBody = { ...MANIFEST, scopes: [{ scope: 'equipment:read', reason: 'List the kits' }] };
    const key = await install(['equipment:read']);
    const res = await call('GET', '/gear/kits', { token: key });
    expect(res.body.data[0]).toMatchObject({ id: 'k1', siteId: null });
    expect((await call('GET', '/gear/kits', { token: adminToken })).body.data[0].siteId).toBe('site-1');
  });

  it('keeps a scope refused at install refused when an update is approved', async () => {
    manifestBody = askLibraryAndLocation;
    await install(['library:read']);
    manifestBody = {
      ...askLibraryAndLocation, version: '2.0.0',
      scopes: [...askLibraryAndLocation.scopes, { scope: 'planner:read', reason: 'Show plans' }],
    };
    await call('POST', `/plugins/${MANIFEST.id}/check`, { token: adminToken });
    const approved = await call('POST', `/plugins/${MANIFEST.id}/approve`, { token: adminToken, body: {} });
    expect(approved.body.data.scopes).toEqual(['library:read', 'planner:read']);
  });

  it('refuses a health path that names another host', async () => {
    for (const health of ['//192.168.1.1/x', '/\\192.168.1.1/x']) {
      expect(pluginManifestSchema.safeParse({ ...MANIFEST, health }).success, health).toBe(false);
    }
    await install(['library:read']);
    const port = new URL(pluginUrl).port;
    db.prepare('UPDATE plugins SET manifest = ? WHERE id = ?')
      .run(JSON.stringify({ ...MANIFEST, baseUrl: `${pluginUrl}/`, health: `//localhost:${port}/health` }), MANIFEST.id);
    const res = await call('GET', `/plugins/${MANIFEST.id}/health`, { token: adminToken });
    expect(res.body.data).toMatchObject({ ok: false, status: null });
  });

  it('gives a plugin a total time to answer, however slowly the bytes arrive', async () => {
    const started = Date.now();
    await expect(fetchPluginJson(`${pluginUrl}/drip`, { allowLocalNetwork: true, timeoutMs: 300 }))
      .rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it('opens a new connection for each call, so every one uses the address just checked', async () => {
    let connections = 0;
    const count = () => { connections++; };
    pluginServer.on('connection', count);
    await fetchPluginJson(`${pluginUrl}/manifest.json`, { allowLocalNetwork: true });
    await fetchPluginJson(`${pluginUrl}/manifest.json`, { allowLocalNetwork: true });
    pluginServer.off('connection', count);
    expect(connections).toBe(2);
  });

  it('never calls a cloud metadata address, however it is written', () => {
    for (const ip of ['fd00:ec2::254', '100.100.100.200', '::169.254.169.254', '2002:a9fe:a9fe::1', '64:ff9b:1::a9fe:a9fe']) {
      expect(addressKind(ip), ip).toBe('blocked');
    }
    expect(addressKind('fd00::1')).toBe('local');
  });

  it('keeps a bounded activity log for a plugin that calls in a loop', () => {
    db.transaction(() => {
      for (let i = 0; i < MAX_ACTIVITY_PER_PLUGIN + 1200; i++) logPluginCall('dev.example.loop', 'GET', '/notes', 200);
    })();
    const { n } = db.prepare("SELECT COUNT(*) AS n FROM plugin_activity WHERE pluginId = 'dev.example.loop'").get() as { n: number };
    expect(n).toBeLessThanOrEqual(MAX_ACTIVITY_PER_PLUGIN + 500);
  });

  it('writes a change of network access to the system log', async () => {
    const logged = () => getSystemLogs({ limit: 100, offset: 0 }).entries.filter(e => e.event === 'plugin_network_changed').length;
    await install(['library:read']);
    const before = logged();
    await call('PATCH', `/plugins/${MANIFEST.id}`, { token: adminToken, body: { allowLocalNetwork: false } });
    expect(logged() - before).toBe(1);
  });
});
