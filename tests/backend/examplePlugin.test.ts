/**
 * The example plugin in docs/plugins/example must keep matching what Nebulis accepts: its manifest, panels and action
 * answers are checked with the same schemas Nebulis validates with, and its calls are signed the way Nebulis signs.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'net';
import { pluginManifestSchema } from '../../server/lib/plugins/manifest';
import { actionResultSchema, panelSchema, uiEntries } from '../../server/lib/plugins/ui';
import { signPayload } from '../../server/lib/plugins/delivery';
// @ts-expect-error: plain JavaScript example, no type declarations.
import { createPlugin, manifest, verifySignature } from '../../docs/plugins/example/night-log.mjs';

let secret = 'whsec_first';
const calls: string[] = [];
const DATA: Record<string, unknown> = {
  '/plugins/me': { events: { get signingSecret() { return secret; } } },
  '/library/objects/NGC869/sessions': [{ date: '2026-12-04', subFrameCount: 550 }, { date: '2026-11-07', subFrameCount: 120 }],
  '/library/objects/NGC869/sessions/2026-12-04/frame-analysis': { frames: [{ kept: true }, { kept: true }, { kept: false }] },
  '/plugins/me/events?after=0&limit=100': { events: [{ id: '7', type: 'night.ended', occurredAt: '2026-12-05T07:10:00.000Z', data: { date: '2026-12-05' } }], next: '9', more: true },
  '/plugins/me/events?after=9&limit=100': { events: [], next: '12', more: false },
};
const fakeFetch = async (url: string, init: { headers: Record<string, string> }) => {
  const path = url.replace('http://nebulis:5050/api/v1', '');
  calls.push(path);
  expect(init.headers.Authorization).toBe('Bearer nebp_test');
  if (!(path in DATA)) return new Response('{}', { status: 404 });
  return new Response(JSON.stringify({ ok: true, data: DATA[path] }), { status: 200 });
};

const plugin = createPlugin({ nebulisUrl: 'http://nebulis:5050', publicUrl: 'http://night-log:8787', key: 'nebp_test', fetch: fakeFetch });
let base = '';

beforeAll(async () => {
  await new Promise<void>(resolve => plugin.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(plugin.server.address() as AddressInfo).port}`;
});
afterAll(() => { plugin.server.close(); });

const sig = (body: string, s = secret) => signPayload(s, body, Math.floor(Date.now() / 1000));
const get = (path: string, signed = true) => fetch(`${base}${path}`, { headers: signed ? { 'X-Nebulis-Signature': sig('') } : {} });
const post = (path: string, body: unknown, s?: string) => {
  const raw = JSON.stringify(body);
  return fetch(`${base}${path}`, { method: 'POST', body: raw, headers: { 'Content-Type': 'application/json', 'X-Nebulis-Signature': sig(raw, s) } });
};

describe('the example plugin', () => {
  it('serves a manifest Nebulis accepts, with every ui entry usable under its scope', async () => {
    const res = await fetch(`${base}/nebulis-plugin.json`);
    const json = await res.json();
    expect(json.$schema).toBe('http://nebulis:5050/api/v1/plugins/schema/manifest.json');
    const parsed = pluginManifestSchema.parse(json);
    expect(parsed.baseUrl).toBe('http://night-log:8787');
    const entries = uiEntries({ manifest: parsed, scopes: parsed.scopes.map(s => s.scope) });
    expect(entries.map(e => e.slot)).toEqual(['object.tab', 'observation.side', 'observation.actions', 'dashboard.card']);
    expect(pluginManifestSchema.parse(manifest({ nebulisUrl: 'http://n', publicUrl: 'http://p', eventDelivery: 'poll' })).eventDelivery).toBe('poll');
    expect((await fetch(`${base}/health`)).status).toBe(200);
  });

  it('refuses unsigned or badly signed calls', async () => {
    expect((await get('/panels/recent', false)).status).toBe(401);
    expect((await post('/events', { id: '1' }, 'whsec_wrong')).status).toBe(401);
    expect(verifySignature('s', 'b', signPayload('s', 'b', 1000), 1000 + 301)).toBe(false);
    expect(verifySignature('s', 'b', signPayload('s', 'b', 1000), 1000 + 10)).toBe(true);
  });

  it('answers panels Nebulis accepts, from what it reads with its key', async () => {
    const object = panelSchema.parse(await (await get('/panels/object?objectId=NGC869')).json());
    expect(object.blocks[1]).toMatchObject({ type: 'table', rows: [['2026-12-04', 550, 'no'], ['2026-11-07', 120, 'no']] });
    const night = panelSchema.parse(await (await get('/panels/night?objectId=NGC869&date=2026-12-04')).json());
    expect(night.blocks[0]).toMatchObject({ type: 'keyValue', items: [{ key: 'Frames', value: 3 }, { key: 'Kept', value: 2 }, { key: 'Reviewed', value: 'not yet' }] });
    panelSchema.parse(await (await get('/panels/recent')).json());
  });

  it('runs its action, and the panels show it', async () => {
    const result = actionResultSchema.parse(await (await post('/actions/review', { objectId: 'NGC869', date: '2026-12-04' })).json());
    expect(result.message).toBe('Night of 2026-12-04 marked as reviewed.');
    const object = panelSchema.parse(await (await get('/panels/object?objectId=NGC869')).json());
    expect(object.blocks[1]).toMatchObject({ rows: [['2026-12-04', 550, 'yes'], ['2026-11-07', 120, 'no']] });
    expect(actionResultSchema.parse(await (await post('/actions/review', { objectId: null, date: null })).json()).message).toMatch(/Open a night/);
  });

  it('logs signed events once, and picks up a new secret after the key is renewed', async () => {
    const event = { id: '3', type: 'session.imported', occurredAt: '2026-12-04T20:00:00.000Z', data: { objectId: 'NGC869', date: '2026-12-04', firstFiles: true } };
    expect((await post('/events', event)).status).toBe(200);
    expect((await post('/events', event)).status).toBe(200);
    expect(plugin.events.filter((e: { id: string }) => e.id === '3')).toHaveLength(1);
    secret = 'whsec_second';
    expect((await post('/events', { ...event, id: '4' })).status).toBe(200);
    const recent = panelSchema.parse(await (await get('/panels/recent')).json());
    expect(recent.blocks[0]).toMatchObject({ type: 'list' });
  });

  it('can poll instead', async () => {
    expect(await plugin.pollOnce()).toBe(1);
    expect(plugin.events[0]).toMatchObject({ id: '7', type: 'night.ended' });
    expect(calls).toEqual(expect.arrayContaining(['/plugins/me/events?after=0&limit=100', '/plugins/me/events?after=9&limit=100']));
  });
});
