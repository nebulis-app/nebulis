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
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-plugin-events-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { apiAuth } from '../../server/middleware/auth';
import { pluginsRouter } from '../../server/routes/plugins';
import db from '../../server/lib/db';
import { pluginManifestSchema, type PluginManifest } from '../../server/lib/plugins/manifest';
import { getPlugin, installPlugin, pluginSecret, removePlugin, rotatePluginKey, setPluginStatus } from '../../server/lib/plugins/store';
import { emitPluginEvent, eventsFor, postsEvents, wants, EVENT_SCOPE, PLUGIN_EVENTS } from '../../server/lib/plugins/events';
import {
  buildDelivery, deliverDue, signPayload, verifySignature, pendingDeliveries, breakerState, _resetPluginDeliveryForTests,
  RETRY_DELAYS_MS, BREAKER_FAILURES, BREAKER_OPEN_MS, type Poster,
} from '../../server/lib/plugins/delivery';
import { lastEndedNight, nightEnd, runNightEnded, type NightSite } from '../../server/lib/plugins/nightEnded';
import '../../server/lib/alerts/store';
import { DEFAULT_WINDOW_PREFS } from '../../server/lib/imagingWindow';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const manifest = (over: Partial<PluginManifest> = {}): PluginManifest => pluginManifestSchema.parse({
  apiVersion: 1,
  id: 'dev.example.watch',
  name: 'Watch',
  version: '1.0.0',
  baseUrl: 'http://127.0.0.1:9/',
  scopes: [{ scope: 'library:read', reason: 'Read the nights' }],
  events: ['session.imported', 'plan.completed', 'night.ended', 'frame.added'],
  ...over,
});

function install(over: Partial<PluginManifest> = {}, scopes = ['library:read'] as const) {
  return installPlugin({ manifest: manifest(over), manifestUrl: 'http://127.0.0.1:9/m.json', scopes: [...scopes], allowLocalNetwork: true });
}

beforeEach(() => {
  for (const t of ['plugins', 'plugin_keys', 'plugin_events', 'plugin_deliveries', 'plugin_activity']) db.prepare(`DELETE FROM ${t}`).run();
  _resetPluginDeliveryForTests();
});

afterAll(() => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

describe('signature', () => {
  it('signs "t.body" with the plugin secret, and a plugin checks it within five minutes', () => {
    const body = '{"id":"1"}';
    const header = signPayload('whsec_a', body, 1_800_000_000);
    expect(header).toMatch(/^t=1800000000,v1=[0-9a-f]{64}$/);
    expect(verifySignature('whsec_a', body, header, 1_800_000_000 + 299)).toBe(true);
    expect(verifySignature('whsec_a', body, header, 1_800_000_000 + 301)).toBe(false);
    expect(verifySignature('whsec_a', body, header, 1_800_000_000 - 301)).toBe(false);
    expect(verifySignature('whsec_b', body, header, 1_800_000_000)).toBe(false);
    expect(verifySignature('whsec_a', body + ' ', header, 1_800_000_000)).toBe(false);
    expect(verifySignature('whsec_a', body, null)).toBe(false);
    expect(verifySignature('whsec_a', body, 't=abc,v1=00')).toBe(false);
  });

  it('posts the event as is, with its type, its id and the signature', () => {
    const event = { id: '7', type: 'night.ended' as const, occurredAt: '2026-12-21T06:00:00.000Z', data: { date: '2026-12-20' } };
    const { body, headers } = buildDelivery(event, 'whsec_x', 1_800_000_000);
    expect(JSON.parse(body)).toEqual(event);
    expect(headers['X-Nebulis-Event']).toBe('night.ended');
    expect(headers['X-Nebulis-Delivery']).toBe('7');
    expect(verifySignature('whsec_x', body, headers['X-Nebulis-Signature'], 1_800_000_000)).toBe(true);
  });

  it('gives each plugin its own secret, renewed with its key', () => {
    const { plugin } = install();
    const first = pluginSecret(plugin.id);
    expect(first).toMatch(/^whsec_/);
    rotatePluginKey(plugin.id);
    expect(pluginSecret(plugin.id)).not.toBe(first);
  });
});

describe('a tool with no baseUrl', () => {
  it('must read its events: a manifest asking for posts without a baseUrl is refused', () => {
    const base = manifest();
    const { baseUrl: _omit, ...noBase } = base;
    void _omit;
    expect(pluginManifestSchema.safeParse(noBase).success).toBe(false);
    expect(pluginManifestSchema.safeParse({ ...noBase, eventDelivery: null }).success).toBe(false);
    expect(pluginManifestSchema.safeParse({ ...noBase, eventDelivery: 'poll' }).success).toBe(true);
    expect(pluginManifestSchema.safeParse({ ...noBase, events: null }).success).toBe(true);
    expect(pluginManifestSchema.safeParse({ ...noBase, events: [] }).success).toBe(true);
  });

  it('is never posted to, and polls what it gets', () => {
    const { plugin } = install({ baseUrl: null, eventDelivery: 'poll' });
    const p = getPlugin(plugin.id)!;
    expect(postsEvents(p)).toBe(false);
    emitPluginEvent('night.ended', { date: '2026-12-05' });
    expect(eventsFor(p, 0, 10).events.map(e => e.type)).toEqual(['night.ended']);
    expect(db.prepare('SELECT COUNT(*) AS n FROM plugin_deliveries').get()).toEqual({ n: 0 });
  });
});

describe('who gets what', () => {
  it('sends an event only to plugins that asked for it and whose scopes cover it', () => {
    const { plugin } = install();
    const p = getPlugin(plugin.id)!;
    expect(wants(p, 'session.imported')).toBe(true);
    expect(wants(p, 'night.ended')).toBe(true);           // needs no scope
    expect(wants(p, 'plan.completed')).toBe(false);        // planner:read not granted
    expect(wants(p, 'image.processed')).toBe(false);       // not asked for
    expect(Object.keys(EVENT_SCOPE).sort()).toEqual([...PLUGIN_EVENTS].sort());
  });

  it('stores nothing when no plugin wants the event', () => {
    expect(emitPluginEvent('image.processed', { imageId: 'proc_1', objectId: 'M31', date: null })).toBeNull();
    expect((db.prepare('SELECT COUNT(*) AS n FROM plugin_events').get() as Any).n).toBe(0);
  });

  it('queues a post for a webhook plugin, none for a polling one, and none for a paused one', () => {
    const hook = install();
    const poll = install({ id: 'dev.example.poller', eventDelivery: 'poll' });
    const paused = install({ id: 'dev.example.paused' });
    setPluginStatus(paused.plugin.id, 'paused');
    const event = emitPluginEvent('session.imported', { objectId: 'M31', date: '2026-12-20', firstFiles: true });
    expect(event?.id).toMatch(/^\d+$/);
    expect(pendingDeliveries(hook.plugin.id)).toBe(1);
    expect(pendingDeliveries(poll.plugin.id)).toBe(0);
    expect(pendingDeliveries(paused.plugin.id)).toBe(0);
    // The poller reads it.
    expect(eventsFor(getPlugin(poll.plugin.id)!, 0, 10).events.map(e => e.type)).toEqual(['session.imported']);
  });

  it('polls the events in order, only those the plugin may read, and pages through them', () => {
    const { plugin } = install();
    install({ id: 'dev.example.planner' }, ['library:read', 'planner:read'] as Any);
    emitPluginEvent('session.imported', { objectId: 'M31', date: '2026-12-20', firstFiles: false });
    emitPluginEvent('plan.completed', { planId: 3, objectId: 'M31', date: '2026-12-20', skipped: false });
    emitPluginEvent('night.ended', { date: '2026-12-20' });
    const p = getPlugin(plugin.id)!;
    const all = eventsFor(p, 0, 10);
    expect(all.events.map(e => e.type)).toEqual(['session.imported', 'night.ended']);
    expect(all.more).toBe(false);
    const first = eventsFor(p, 0, 1);
    expect(first.events.map(e => e.type)).toEqual(['session.imported']);
    expect(eventsFor(p, Number(first.next), 10).events.map(e => e.type)).toEqual(['night.ended']);
  });

  it("drops a plugin's waiting posts when it is removed", () => {
    const { plugin } = install();
    emitPluginEvent('night.ended', { date: '2026-12-20' });
    expect(pendingDeliveries(plugin.id)).toBe(1);
    removePlugin(plugin.id);
    expect(pendingDeliveries(plugin.id)).toBe(0);
  });
});

describe('delivery', () => {
  const recorder = (statuses: number[]) => {
    const calls: Array<{ url: string; body: string; headers: Record<string, string> }> = [];
    const post: Poster = async (url, body, headers) => { calls.push({ url, body, headers }); return { status: statuses.shift() ?? 200 }; };
    return { calls, post };
  };

  it('posts to baseUrl/events, signed, and counts it delivered', async () => {
    const { plugin } = install();
    emitPluginEvent('night.ended', { date: '2026-12-20' });
    const { calls, post } = recorder([204]);
    expect(await deliverDue(Date.now() + 1, post)).toBe(1);
    expect(calls[0].url).toBe('http://127.0.0.1:9/events');
    expect(verifySignature(pluginSecret(plugin.id)!, calls[0].body, calls[0].headers['X-Nebulis-Signature'])).toBe(true);
    expect(pendingDeliveries(plugin.id)).toBe(0);
    expect(getPlugin(plugin.id)!.deliveries).toMatchObject({ delivered: 1, dropped: 0, lastError: null });
  });

  it('retries after 1 min, 5 min, 30 min, 2 h and 12 h, then gives up and counts it', async () => {
    const { plugin } = install();
    const t0 = Date.now();
    emitPluginEvent('night.ended', { date: '2026-12-20' }, new Date(t0));
    const { calls, post } = recorder(Array(10).fill(500));
    let now = t0;
    expect(await deliverDue(now, post)).toBe(1);
    for (const wait of RETRY_DELAYS_MS) {
      _resetPluginDeliveryForTests();                     // keep the breaker out of this test
      expect(await deliverDue(now + wait - 1, post)).toBe(0);
      now += wait;
      expect(await deliverDue(now, post)).toBe(1);
    }
    expect(calls).toHaveLength(1 + RETRY_DELAYS_MS.length);
    expect(pendingDeliveries(plugin.id)).toBe(0);
    expect(getPlugin(plugin.id)!.deliveries).toMatchObject({ delivered: 0, dropped: 1, lastError: 'The plugin answered 500' });
  });

  it('leaves a plugin that keeps failing alone for a while, then tries again', async () => {
    const { plugin } = install();
    const t0 = Date.now();
    for (let i = 0; i < BREAKER_FAILURES + 2; i++) emitPluginEvent('night.ended', { date: `2026-12-${10 + i}` }, new Date(t0));
    const { calls, post } = recorder(Array(20).fill(503));
    // One attempt per tick after a failure: five ticks open the circuit.
    for (let i = 0; i < BREAKER_FAILURES; i++) await deliverDue(t0 + i * 3_600_000 * 24, post);
    expect(breakerState(plugin.id, t0 + 4 * 86_400_000).openUntil).not.toBeNull();
    const before = calls.length;
    expect(await deliverDue(t0 + 4 * 86_400_000 + 1000, post)).toBe(0);
    expect(calls.length).toBe(before);
    // Once it has been left alone long enough, one more try.
    expect(await deliverDue(t0 + 4 * 86_400_000 + BREAKER_OPEN_MS + 1, post)).toBe(1);
  });

  it('posts for real through the SSRF guard to a plugin on this machine, which checks the signature', async () => {
    const got: Array<{ url: string; ok: boolean; body: Any }> = [];
    let secret = '';
    const plugin = http.createServer((req, res) => {
      let raw = '';
      req.on('data', c => { raw += c; });
      req.on('end', () => {
        got.push({ url: req.url ?? '', ok: verifySignature(secret, raw, req.headers['x-nebulis-signature'] as string), body: JSON.parse(raw) });
        res.statusCode = 202; res.end();
      });
    });
    await new Promise<void>(resolve => plugin.listen(0, '127.0.0.1', resolve));
    const port = (plugin.address() as AddressInfo).port;
    try {
      const { plugin: p } = install({ baseUrl: `http://127.0.0.1:${port}/hooks/` });
      secret = pluginSecret(p.id)!;
      emitPluginEvent('session.imported', { objectId: 'M31', date: '2026-12-20', firstFiles: true });
      expect(await deliverDue(Date.now() + 1)).toBe(1);
      expect(got).toEqual([{ url: '/hooks/events', ok: true, body: expect.objectContaining({ type: 'session.imported', data: { objectId: 'M31', date: '2026-12-20', firstFiles: true } }) }]);
      expect(getPlugin(p.id)!.deliveries.delivered).toBe(1);
    } finally {
      plugin.close();
    }
  });

  it('does not post what a plugin no longer may read', async () => {
    const { plugin } = install();
    emitPluginEvent('session.imported', { objectId: 'M31', date: '2026-12-20', firstFiles: true });
    db.prepare("UPDATE plugins SET scopes = '[]' WHERE id = ?").run(plugin.id);
    const { calls, post } = recorder([200]);
    await deliverDue(Date.now() + 1, post);
    expect(calls).toHaveLength(0);
    expect(pendingDeliveries(plugin.id)).toBe(0);
  });
});

describe('night end', () => {
  const site: NightSite = { latitude: 46.5, longitude: 2.5, timeZone: 'Europe/Paris', window: DEFAULT_WINDOW_PREFS };
  const nowhere: NightSite = { latitude: null, longitude: null, timeZone: 'Europe/Paris', window: DEFAULT_WINDOW_PREFS };

  it('ends a night at the end of its dark window, or at 06:00 local time without a position', () => {
    const end = nightEnd('2026-12-20', site);
    expect(end.getTime()).toBeGreaterThan(Date.parse('2026-12-21T04:00:00Z'));
    expect(end.getTime()).toBeLessThan(Date.parse('2026-12-21T07:00:00Z'));
    expect(nightEnd('2026-12-20', nowhere).toISOString()).toBe('2026-12-21T05:00:00.000Z');
  });

  it('takes the night before until dawn, then last night', () => {
    expect(lastEndedNight(new Date('2026-12-21T04:00:00Z'), nowhere)).toBe('2026-12-19');
    expect(lastEndedNight(new Date('2026-12-21T05:30:00Z'), nowhere)).toBe('2026-12-20');
    expect(lastEndedNight(new Date('2026-12-21T22:00:00Z'), nowhere)).toBe('2026-12-20');
  });

  it('announces each night once, the first run only taking note', () => {
    install();
    db.prepare("DELETE FROM alertState WHERE key = 'plugins.nightEnded.last'").run();
    expect(runNightEnded(new Date('2026-12-21T08:00:00Z'), nowhere)).toBeNull();
    expect(runNightEnded(new Date('2026-12-21T09:00:00Z'), nowhere)).toBeNull();
    expect(runNightEnded(new Date('2026-12-22T08:00:00Z'), nowhere)).toBe('2026-12-21');
    expect(runNightEnded(new Date('2026-12-22T09:00:00Z'), nowhere)).toBeNull();
    const types = (db.prepare('SELECT type, data FROM plugin_events').all() as Any[]).map(r => `${r.type} ${r.data}`);
    expect(types).toEqual(['night.ended {"date":"2026-12-21"}']);
  });
});

describe('routes', () => {
  let server: http.Server;
  let base: string;
  beforeAll(async () => {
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
  });
  afterAll(() => { server.close(); });

  it('lets a plugin read its events, its secret, and poll with its own key', async () => {
    const { plugin, apiKey } = install();
    emitPluginEvent('night.ended', { date: '2026-12-20' });
    const auth = { Authorization: `Bearer ${apiKey}` };
    const me = await (await fetch(`${base}/plugins/me`, { headers: auth })).json() as Any;
    expect(me.data.events).toMatchObject({ subscribed: ['session.imported', 'night.ended'], delivery: 'webhook', signingSecret: pluginSecret(plugin.id) });
    const polled = await (await fetch(`${base}/plugins/me/events?after=0`, { headers: auth })).json() as Any;
    expect(polled.data.events).toEqual([expect.objectContaining({ type: 'night.ended', data: { date: '2026-12-20' } })]);
    const bad = await fetch(`${base}/plugins/me/events?after=-1`, { headers: auth });
    expect(bad.status).toBe(422);
    // Still nothing else for a plugin key.
    expect((await fetch(`${base}/plugins`, { headers: auth })).status).toBe(403);
  });
});
