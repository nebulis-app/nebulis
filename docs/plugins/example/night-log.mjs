#!/usr/bin/env node
/**
 * Night log: an example Nebulis plugin, in one file with no dependencies (Node 20 or later).
 *
 * It shows every part of the plugin API:
 * - the manifest, with `$schema` pointing at the reference schema of your Nebulis;
 * - a health path;
 * - events: posted to `/events` and checked against `X-Nebulis-Signature` (or read with
 *   `GET /api/v1/plugins/me/events` when EVENT_DELIVERY=poll);
 * - reading Nebulis with its own key (`library:read` only);
 * - panels: a tab on object pages, a panel on night pages, a card on the Library page;
 * - an action in a night's … menu, open to viewers.
 *
 * It keeps everything in memory: restart it and the log is empty. A real plugin would store it.
 *
 * Environment:
 *   NEBULIS_URL     how the plugin reaches Nebulis, e.g. http://nebulis:5050 (no /api/v1)
 *   NEBULIS_KEY     the plugin key Nebulis showed once at install (nebp_…); the plugin starts without it
 *   PUBLIC_URL      how Nebulis reaches the plugin, e.g. http://night-log:8787 (the manifest's baseUrl)
 *   PORT            port to listen on (8787)
 *   EVENT_DELIVERY  webhook (default) or poll
 */
import http from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const SIGNATURE_TOLERANCE_S = 300;
const LOG_SIZE = 20;

/**
 * Checks `X-Nebulis-Signature: t=<unix seconds>,v1=<hex>`: an HMAC-SHA256 of `<t>.<raw body>` with the plugin's
 * signing secret, at most five minutes old. Panel GETs are signed over an empty body.
 */
export function verifySignature(secret, body, header, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(String(header).split(',').map(p => p.trim().split('=', 2)));
  const t = Number(parts.t);
  if (!Number.isInteger(t) || !parts.v1 || Math.abs(nowSeconds - t) > SIGNATURE_TOLERANCE_S) return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(`${t}.${body}`).digest('hex'), 'hex');
  const given = Buffer.from(parts.v1, 'hex');
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** The manifest Nebulis reads at install. Every field is described in the schema `$schema` points at. */
export function manifest({ nebulisUrl, publicUrl, eventDelivery }) {
  return {
    $schema: `${nebulisUrl}/api/v1/plugins/schema/manifest.json`,
    apiVersion: 1,
    id: 'dev.example.night-log',
    name: 'Night log',
    version: '1.0.0',
    description: 'An example plugin: logs imported nights and lets you mark them reviewed.',
    author: 'Nebulis example',
    baseUrl: publicUrl,
    health: '/health',
    scopes: [{ scope: 'library:read', reason: 'Read nights and frames for the panels' }],
    events: ['session.imported', 'night.ended'],
    eventDelivery,
    ui: [
      { id: 'nights', slot: 'object.tab', title: 'Night log', path: '/panels/object' },
      { id: 'summary', slot: 'observation.side', title: 'Night log', path: '/panels/night' },
      { id: 'review', slot: 'observation.actions', title: 'Mark as reviewed', path: '/actions/review', role: 'viewer' },
      { id: 'recent', slot: 'dashboard.card', title: 'Night log', path: '/panels/recent' },
    ],
  };
}

/**
 * Builds the plugin's HTTP server. Exported so it can be tested without a real Nebulis: pass `fetch` to stub the
 * calls it makes.
 */
export function createPlugin(options = {}) {
  const env = {
    nebulisUrl: (options.nebulisUrl ?? 'http://localhost:5050').replace(/\/+$/, ''),
    publicUrl: (options.publicUrl ?? 'http://localhost:8787').replace(/\/+$/, ''),
    eventDelivery: options.eventDelivery === 'poll' ? 'poll' : 'webhook',
  };
  const doFetch = options.fetch ?? fetch;
  let key = options.key ?? null;
  let secret = null;
  const events = [];           // last LOG_SIZE events, newest first
  const reviewed = new Map();  // "objectId/date" -> ISO time

  /** GET a Nebulis API path with the plugin key; returns the envelope's `data`. */
  async function api(path) {
    if (!key) throw new Error('No plugin key yet');
    const res = await doFetch(`${env.nebulisUrl}/api/v1${path}`, { headers: { Authorization: `Bearer ${key}` } });
    if (!res.ok) throw new Error(`Nebulis answered ${res.status} for ${path}`);
    return (await res.json()).data;
  }

  /** The signing secret comes from GET /plugins/me. It changes when the admin makes a new key, so refresh on a miss. */
  async function signingSecret(refresh = false) {
    if (!secret || refresh) secret = (await api('/plugins/me')).events.signingSecret;
    return secret;
  }

  async function isSigned(body, header) {
    try {
      if (verifySignature(await signingSecret(), body, header)) return true;
      return verifySignature(await signingSecret(true), body, header);
    } catch {
      return false;
    }
  }

  function remember(event) {
    if (events.some(e => e.id === event.id)) return;
    events.unshift(event);
    events.length = Math.min(events.length, LOG_SIZE);
  }

  // ── Panels and actions: each returns blocks Nebulis draws itself ──

  async function objectPanel(q) {
    const objectId = q.get('objectId');
    const sessions = await api(`/library/objects/${encodeURIComponent(objectId)}/sessions`);
    const rows = sessions.slice(0, 20).map(s => [
      s.date,
      s.subFrameCount ?? null,
      reviewed.has(`${objectId}/${s.date}`) ? 'yes' : 'no',
    ]);
    return {
      blocks: [
        { type: 'markdown', text: `**${sessions.length}** ${sessions.length === 1 ? 'night' : 'nights'} of this object, newest first.` },
        { type: 'table', columns: ['Night', 'Frames', 'Reviewed'], rows },
      ],
    };
  }

  async function nightPanel(q) {
    const objectId = q.get('objectId');
    const date = q.get('date');
    const fa = await api(`/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/frame-analysis`);
    const frames = fa.frames ?? [];
    const kept = frames.filter(f => f.kept).length;
    const when = reviewed.get(`${objectId}/${date}`);
    return {
      blocks: [
        { type: 'keyValue', items: [
          { key: 'Frames', value: frames.length },
          { key: 'Kept', value: kept },
          { key: 'Reviewed', value: when ? when.slice(0, 16).replace('T', ' ') : 'not yet' },
        ] },
        { type: 'link', label: 'Open the night planner', href: '/planner' },
      ],
    };
  }

  function recentPanel() {
    if (!events.length) return { blocks: [{ type: 'markdown', text: 'No event yet. Import a night to see one here.' }] };
    return {
      blocks: [{
        type: 'list',
        items: events.slice(0, 8).map(e => `${e.occurredAt.slice(0, 16).replace('T', ' ')} · ${e.type}${e.data?.objectId ? ` · ${e.data.objectId}` : ''}`),
      }],
    };
  }

  function review(body) {
    const { objectId, date } = body;
    if (!objectId || !date) return { message: 'Open a night to mark it reviewed.' };
    const at = new Date().toISOString();
    reviewed.set(`${objectId}/${date}`, at);
    return {
      message: `Night of ${date} marked as reviewed.`,
      blocks: [{ type: 'keyValue', items: [{ key: 'Object', value: objectId }, { key: 'Night', value: date }] }],
    };
  }

  // ── Polling, for a plugin Nebulis cannot reach with posts ──

  // `next` is where to read from next time, even when no event in between was for this plugin. A real plugin keeps it.
  let after = '0';
  async function pollOnce() {
    let count = 0;
    for (;;) {
      const page = await api(`/plugins/me/events?after=${after}&limit=100`);
      for (const e of page.events) remember(e);
      count += page.events.length;
      after = page.next;
      if (!page.more) return count;
    }
  }

  // ── HTTP ──

  const send = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://plugin');
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');
    try {
      if (req.method === 'GET' && url.pathname === '/nebulis-plugin.json') return send(res, 200, manifest(env));
      if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true });

      // Nebulis is the only caller of everything below, and it signs every call.
      if (!(await isSigned(raw, req.headers['x-nebulis-signature']))) return send(res, 401, { error: 'bad signature' });

      if (req.method === 'POST' && url.pathname === '/events') {
        remember(JSON.parse(raw));
        return send(res, 200, { ok: true });
      }
      if (req.method === 'GET' && url.pathname === '/panels/object') return send(res, 200, await objectPanel(url.searchParams));
      if (req.method === 'GET' && url.pathname === '/panels/night') return send(res, 200, await nightPanel(url.searchParams));
      if (req.method === 'GET' && url.pathname === '/panels/recent') return send(res, 200, recentPanel());
      if (req.method === 'POST' && url.pathname === '/actions/review') return send(res, 200, review(JSON.parse(raw || '{}')));
      return send(res, 404, { error: 'not found' });
    } catch (err) {
      // Any error makes Nebulis show "Plugin unavailable" for a panel; it never breaks the page.
      return send(res, 500, { error: err instanceof Error ? err.message : 'error' });
    }
  });

  return {
    server,
    pollOnce,
    setKey(k) { key = k; secret = null; },
    get events() { return events; },
  };
}

// Run directly: `node night-log.mjs`.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const plugin = createPlugin({
    nebulisUrl: process.env.NEBULIS_URL,
    key: process.env.NEBULIS_KEY || null,
    publicUrl: process.env.PUBLIC_URL,
    eventDelivery: process.env.EVENT_DELIVERY,
  });
  const port = Number(process.env.PORT || 8787);
  plugin.server.listen(port, () => console.log(`Night log listening on ${port}; manifest at /nebulis-plugin.json`));
  if (process.env.EVENT_DELIVERY === 'poll') {
    setInterval(() => { plugin.pollOnce().catch(err => console.error(err.message)); }, 30_000);
  }
}
