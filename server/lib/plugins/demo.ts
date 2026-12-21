/**
 * The demo plugin, Night log: a plugin Nebulis serves itself, so an admin can see what a plugin does without running
 * anything. It is Nebulis's own code, not a third party's, and it goes through every path a real plugin does:
 *
 * - the admin installs it from its manifest URL, on the same consent screen, and may untick its scope;
 * - Nebulis calls it over HTTP at `/api/v1/plugin-demo`, through the SSRF guard (loopback, so "Allow the local
 *   network" is on), signed like any plugin; it refuses a call that isn't;
 * - it reads Nebulis back over HTTP with its own key, so it sees only what that key may read.
 *
 * Nothing runs until it is installed: before that, every route but its manifest and health answers 404. It keeps its
 * log in memory (restart Nebulis and it is empty) and its key in `DATA_DIR/plugin-demo-key` (0600), so it keeps
 * working across restarts. It does what `docs/plugins/example/night-log.mjs` does; that file is the one to copy.
 */
import fs from 'fs';
import path from 'path';
import { Router, type Request, type Response } from 'express';
import express from 'express';
import { DATA_DIR } from '../paths.js';
import { getPlugin, pluginSecret } from './store.js';
import { verifySignature } from './delivery.js';
import type { PluginManifest } from './manifest.js';
import type { PluginEvent } from './events.js';

export const DEMO_PLUGIN_ID = 'app.nebulis.night-log-demo';
const MOUNT = '/api/v1/plugin-demo';
const LOG_SIZE = 20;
const KEY_FILE = () => path.join(DATA_DIR, 'plugin-demo-key');

/** Where Nebulis reaches itself: the port it listens on, on loopback. */
function selfUrl(): string {
  return `http://127.0.0.1:${process.env.PORT || 3002}`;
}

export function demoManifestUrl(): string {
  return `${selfUrl()}${MOUNT}/nebulis-plugin.json`;
}

export function demoManifest(): PluginManifest {
  return {
    apiVersion: 1,
    id: DEMO_PLUGIN_ID,
    name: 'Night log (demo)',
    version: '1.0.0',
    description: 'A demo plugin served by Nebulis itself: a tab on object pages, a panel and an action on night pages, a card on the Library page. Remove it when you are done.',
    author: 'Nebulis',
    baseUrl: `${selfUrl()}${MOUNT}`,
    health: '/health',
    scopes: [{ scope: 'library:read', reason: 'Read nights and frames for its panels' }],
    events: ['session.imported', 'night.ended'],
    eventDelivery: 'webhook',
    ui: [
      { id: 'nights', slot: 'object.tab', title: 'Night log', path: '/panels/object' },
      { id: 'summary', slot: 'observation.side', title: 'Night log', path: '/panels/night' },
      { id: 'review', slot: 'observation.actions', title: 'Mark as reviewed', path: '/actions/review', role: 'viewer' },
      { id: 'recent', slot: 'dashboard.card', title: 'Night log', path: '/panels/recent' },
    ],
  };
}

// ── State ──

let key: string | null | undefined; // undefined: not read from disk yet
const events: PluginEvent[] = [];
const reviewed = new Map<string, string>();

function currentKey(): string | null {
  if (key === undefined) {
    try { key = fs.readFileSync(KEY_FILE(), 'utf8').trim() || null; } catch { key = null; }
  }
  return key;
}

/** Called when the admin installs the demo or makes it a new key: the demo keeps the key Nebulis showed. */
export function giveDemoKey(apiKey: string): void {
  key = apiKey;
  try { fs.writeFileSync(KEY_FILE(), apiKey, { mode: 0o600 }); } catch { /* kept in memory only */ }
}

/** Called when the demo is removed: it forgets its key and its log. */
export function forgetDemo(): void {
  key = null;
  events.length = 0;
  reviewed.clear();
  try { fs.rmSync(KEY_FILE(), { force: true }); } catch { /* nothing to remove */ }
}

/** Reads Nebulis back over HTTP with the demo's own key, like any plugin. */
async function api<T>(p: string): Promise<T> {
  const k = currentKey();
  if (!k) throw new Error('The demo has no key yet');
  const res = await fetch(`${selfUrl()}/api/v1${p}`, { headers: { Authorization: `Bearer ${k}` }, signal: AbortSignal.timeout(2_500) });
  if (!res.ok) throw new Error(`Nebulis answered ${res.status} for ${p}`);
  return ((await res.json()) as { data: T }).data;
}

// ── Panels and action ──

async function objectPanel(objectId: string) {
  const sessions = await api<Array<{ date: string; subFrameCount?: number | null }>>(`/library/objects/${encodeURIComponent(objectId)}/sessions`);
  return {
    blocks: [
      { type: 'markdown', text: `**${sessions.length}** ${sessions.length === 1 ? 'night' : 'nights'} of this object, newest first.` },
      {
        type: 'table',
        columns: ['Night', 'Frames', 'Reviewed'],
        rows: sessions.slice(0, 20).map(s => [s.date, s.subFrameCount ?? null, reviewed.has(`${objectId}/${s.date}`) ? 'yes' : 'no']),
      },
    ],
  };
}

async function nightPanel(objectId: string, date: string) {
  const fa = await api<{ frames?: Array<{ kept?: boolean }> }>(
    `/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/frame-analysis`);
  const frames = fa.frames ?? [];
  const when = reviewed.get(`${objectId}/${date}`);
  return {
    blocks: [
      { type: 'keyValue', items: [
        { key: 'Frames', value: frames.length },
        { key: 'Kept', value: frames.filter(f => f.kept).length },
        { key: 'Reviewed', value: when ? when.slice(0, 16).replace('T', ' ') : 'not yet' },
      ] },
      { type: 'markdown', text: 'This panel comes from the **demo plugin**. Remove it in Settings → Plugins.' },
    ],
  };
}

function recentPanel() {
  if (!events.length) return { blocks: [{ type: 'markdown', text: 'No event yet: the next night imported or ended shows up here.' }] };
  return {
    blocks: [{
      type: 'list',
      items: events.slice(0, 8).map(e => {
        const objectId = (e.data as { objectId?: string }).objectId;
        return `${e.occurredAt.slice(0, 16).replace('T', ' ')} · ${e.type}${objectId ? ` · ${objectId}` : ''}`;
      }),
    }],
  };
}

function review(objectId: unknown, date: unknown) {
  if (typeof objectId !== 'string' || typeof date !== 'string') return { message: 'Open a night to mark it reviewed.' };
  reviewed.set(`${objectId}/${date}`, new Date().toISOString());
  return {
    message: `Night of ${date} marked as reviewed.`,
    blocks: [{ type: 'keyValue', items: [{ key: 'Object', value: objectId }, { key: 'Night', value: date }] }],
  };
}

// ── HTTP ──

/** Installed and active: otherwise the demo serves nothing but its manifest and health. */
function installed(): boolean {
  return getPlugin(DEMO_PLUGIN_ID)?.status === 'active';
}

function signed(req: Request & { rawBody?: string }): boolean {
  const secret = pluginSecret(DEMO_PLUGIN_ID);
  return !!secret && verifySignature(secret, req.rawBody ?? '', req.get('X-Nebulis-Signature'));
}

export const pluginDemoRouter = Router();

// The raw body is what is signed: read it as text before parsing.
pluginDemoRouter.use(express.text({ type: '*/*', limit: '64kb' }), (req: Request & { rawBody?: string }, _res, next) => {
  req.rawBody = typeof req.body === 'string' ? req.body : '';
  next();
});

pluginDemoRouter.get('/nebulis-plugin.json', (_req: Request, res: Response) => { res.json(demoManifest()); });
pluginDemoRouter.get('/health', (_req: Request, res: Response) => { res.json({ ok: true }); });

pluginDemoRouter.use((req: Request & { rawBody?: string }, res: Response, next) => {
  if (!installed()) { res.status(404).json({ error: 'The demo plugin is not installed' }); return; }
  if (!signed(req)) { res.status(401).json({ error: 'Bad signature' }); return; }
  next();
});

const q = (req: Request, name: string) => (typeof req.query[name] === 'string' ? (req.query[name] as string) : '');
const body = (req: Request & { rawBody?: string }): Record<string, unknown> => {
  try { return JSON.parse(req.rawBody || '{}') as Record<string, unknown>; } catch { return {}; }
};

pluginDemoRouter.post('/events', (req: Request & { rawBody?: string }, res: Response) => {
  const event = body(req) as unknown as PluginEvent;
  if (event?.id && !events.some(e => e.id === event.id)) {
    events.unshift(event);
    events.length = Math.min(events.length, LOG_SIZE);
  }
  res.json({ ok: true });
});

// A failure answers 500: Nebulis then shows "Plugin unavailable", as for any plugin.
pluginDemoRouter.get('/panels/object', async (req: Request, res: Response) => {
  try { res.json(await objectPanel(q(req, 'objectId'))); } catch (err) { res.status(500).json({ error: String(err) }); }
});
pluginDemoRouter.get('/panels/night', async (req: Request, res: Response) => {
  try { res.json(await nightPanel(q(req, 'objectId'), q(req, 'date'))); } catch (err) { res.status(500).json({ error: String(err) }); }
});
pluginDemoRouter.get('/panels/recent', (_req: Request, res: Response) => { res.json(recentPanel()); });
pluginDemoRouter.post('/actions/review', (req: Request & { rawBody?: string }, res: Response) => {
  const b = body(req);
  res.json(review(b.objectId, b.date));
});

/** For tests. */
export function _resetDemoForTests(): void {
  key = undefined;
  events.length = 0;
  reviewed.clear();
}
