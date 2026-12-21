import { Router, Request, Response } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { logEvent } from '../lib/systemLog.js';
import {
  approvePluginSchema, checkPluginSchema, installPluginSchema, pluginManifestSchema, previewPluginSchema, updatePluginSchema, type PluginManifest,
} from '../lib/plugins/manifest.js';
import { fetchPluginJson, probePlugin, PluginFetchError } from '../lib/plugins/ssrf.js';
import {
  applyManifest, approvedScopes, getPlugin, installPlugin, listPlugins, needsApproval, pluginActivity, PluginExistsError,
  removePlugin, rotatePluginKey, setAllowLocalNetwork, setPendingManifest, setPluginStatus, type Plugin,
  pluginSecret,
} from '../lib/plugins/store.js';
import { breakerState, pendingDeliveries } from '../lib/plugins/delivery.js';
import { z } from 'zod';
import { ACTION_SLOTS, canRun, fetchPanel, fetchPluginImage, runAction, slotEntries, uiEntries, type PanelContext } from '../lib/plugins/ui.js';
import { DEMO_PLUGIN_ID, demoManifestUrl, forgetDemo, giveDemoKey } from '../lib/plugins/demo.js';
import { PLUGIN_SCHEMA_NAMES, isPluginSchemaName, pluginJsonSchema } from '../lib/plugins/jsonSchema.js';
import { eventsFor, postsEvents, subscribedEvents, wants, PLUGIN_EVENTS, POLL_LIMIT_MAX, EVENT_RETENTION_DAYS, EVENT_SCOPE, isPluginEvent } from '../lib/plugins/events.js';

/**
 * Settings → Plugins. Every route here is the admin's, except `GET /plugins/me`, which a plugin's own key may call to
 * read what it was granted. A plugin key never reaches the others (no scope lists them).
 */
const router = Router();

/** Fetches and checks a manifest, through the SSRF guard. */
async function readManifest(url: string, allowLocalNetwork: boolean): Promise<PluginManifest> {
  return checkManifest(await fetchPluginJson(url, { allowLocalNetwork }));
}

/** Checks a pasted manifest. */
function pastedManifest(text: string): PluginManifest {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ManifestError('The pasted manifest is not valid JSON.');
  }
  return checkManifest(json);
}

/** The manifest of an install or preview request: read from its URL, or pasted. */
function manifestOf(body: { manifestUrl?: string | null; manifestJson?: string | null }, allowLocalNetwork: boolean): Promise<PluginManifest> {
  return body.manifestUrl ? readManifest(body.manifestUrl, allowLocalNetwork) : Promise.resolve().then(() => pastedManifest(body.manifestJson ?? ''));
}

function checkManifest(json: unknown): PluginManifest {
  const parsed = pluginManifestSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ManifestError(`The manifest is not valid: ${issue?.path.join('.') || 'manifest'}: ${issue?.message ?? 'invalid'}.`);
  }
  return parsed.data;
}

class ManifestError extends Error {}

function fail(res: Response, err: unknown): void {
  if (err instanceof PluginFetchError) res.apiError(422, `PLUGIN_${err.code}`, err.message);
  else if (err instanceof ManifestError) res.apiError(422, 'PLUGIN_MANIFEST_INVALID', err.message);
  else if (err instanceof PluginExistsError) res.apiError(409, 'PLUGIN_EXISTS', err.message);
  else res.apiError(500, 'PLUGIN_FAILED', err instanceof Error ? err.message : 'Plugin request failed');
}

function audit(req: Request, event: string, plugin: Pick<Plugin, 'id' | 'name'>, message: string): void {
  logEvent({ category: 'settings', event, message, userId: req.userId, username: req.username, metadata: { pluginId: plugin.id, name: plugin.name } });
}

function found(req: Request, res: Response): Plugin | null {
  const plugin = getPlugin(String(req.params.id));
  if (!plugin) res.apiError(404, 'NOT_FOUND', 'No such plugin.');
  return plugin;
}

// GET /api/v1/plugins/me: the plugin's own key reads its name, its scopes, the events it gets and the secret they are
// signed with.
router.get('/me', (req: Request, res: Response) => {
  if (!req.plugin) {
    res.apiError(403, 'FORBIDDEN', 'Only a plugin key can call this.');
    return;
  }
  const plugin = getPlugin(req.plugin.id);
  if (!plugin) {
    res.apiError(404, 'NOT_FOUND', 'No such plugin.');
    return;
  }
  res.apiSuccess({
    id: plugin.id,
    name: plugin.name,
    scopes: req.plugin.scopes,
    events: {
      // What it asked for that its scopes allow; anything else listed is not sent.
      subscribed: subscribedEvents(plugin).filter(t => wants(plugin, t)),
      delivery: postsEvents(plugin) ? 'webhook' : 'poll',
      signingSecret: pluginSecret(plugin.id),
      retentionDays: EVENT_RETENTION_DAYS,
    },
  });
});

// GET /api/v1/plugins/me/events?after=<id>&limit=<n>: the events since `after`, oldest first, in the shape they are
// posted in. For a plugin that cannot receive webhooks, or to catch up after being down.
router.get('/me/events', (req: Request, res: Response) => {
  if (!req.plugin) {
    res.apiError(403, 'FORBIDDEN', 'Only a plugin key can call this.');
    return;
  }
  const plugin = getPlugin(req.plugin.id);
  if (!plugin) {
    res.apiError(404, 'NOT_FOUND', 'No such plugin.');
    return;
  }
  const after = Number(req.query.after ?? 0);
  const limit = Number(req.query.limit ?? 100);
  if (!Number.isInteger(after) || after < 0 || !Number.isInteger(limit) || limit < 1) {
    res.apiError(422, 'VALIDATION_ERROR', `after must be an event id (0 for the oldest kept) and limit 1 to ${POLL_LIMIT_MAX}.`);
    return;
  }
  res.apiSuccess(eventsFor(plugin, after, limit));
});

/** A plugin as the admin sees it, with its events and how their delivery stands. */
function withEvents(plugin: Plugin) {
  return {
    ...plugin,
    events: {
      subscribed: subscribedEvents(plugin).filter(t => wants(plugin, t)),
      // Listed in the manifest but not sent: unknown to this Nebulis, or outside the scopes approved.
      ignored: (plugin.manifest.events ?? []).filter(t => !isPluginEvent(t) || !wants(plugin, t)),
      delivery: postsEvents(plugin) ? 'webhook' : 'poll',
      pending: pendingDeliveries(plugin.id),
      ...breakerState(plugin.id),
    },
  };
}

// GET /api/v1/plugins
router.get('/', requireAdmin, (_req: Request, res: Response) => {
  res.apiSuccess(listPlugins().map(withEvents));
});

// GET /api/v1/plugins/schema and /schema/<name>.json: the reference JSON Schemas for plugin authors (jsonSchema.ts).
// Open without sign-in (apiAuth lets these two through): they hold nothing about this server, and editors fetch a
// manifest's `$schema` URL without credentials.
const SCHEMA_BASE = '/api/v1/plugins/schema';
router.get('/schema', (_req: Request, res: Response) => {
  res.apiSuccess(PLUGIN_SCHEMA_NAMES.map(name => ({ name, title: pluginJsonSchema(name).title, url: `${SCHEMA_BASE}/${name}.json` })));
});

router.get('/schema/:file', (req: Request, res: Response) => {
  const name = /^([a-z]+)\.json$/.exec(String(req.params.file))?.[1] ?? '';
  if (!isPluginSchemaName(name)) return res.apiError(404, 'NOT_FOUND', 'No such schema');
  res.set('Cache-Control', 'public, max-age=3600');
  res.type('application/schema+json').send(JSON.stringify(pluginJsonSchema(name), null, 2));
});

// GET /api/v1/plugins/ui: the panels and actions of active plugins, for the page to place in its slots. Every signed-in
// user sees the panels; `allowed` says whether this user may run each action.
router.get('/ui', (req: Request, res: Response) => {
  if (req.plugin) {
    res.apiError(403, 'FORBIDDEN', 'A plugin key cannot call this.');
    return;
  }
  res.apiSuccess(slotEntries(listPlugins(), req.userRole));
});

const contextSchema = z.object({
  objectId: z.string().trim().min(1).max(200).nullable().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD').nullable().optional(),
});

/** The plugin and its panel or action, if both exist and the plugin is active; answers 404 otherwise. */
function uiEntryOf(req: Request, res: Response, kind: 'panel' | 'action') {
  const plugin = getPlugin(String(req.params.id));
  const entry = plugin && plugin.status === 'active'
    ? uiEntries(plugin).find(e => e.id === String(req.params.entryId) && ACTION_SLOTS.includes(e.slot) === (kind === 'action'))
    : undefined;
  if (!plugin || !entry || req.plugin) {
    res.apiError(404, 'NOT_FOUND', 'No such plugin panel.');
    return null;
  }
  return { plugin, entry };
}

// GET /api/v1/plugins/:id/ui/:entryId?objectId=&date=: a panel, asked of the plugin and checked. Always 200: a plugin
// that fails, is slow (3 s) or answers something invalid gives { available: false }.
router.get('/:id/ui/:entryId', async (req: Request, res: Response) => {
  const found = uiEntryOf(req, res, 'panel');
  if (!found) return;
  const ctx = contextSchema.safeParse({ objectId: req.query.objectId ?? null, date: req.query.date ?? null });
  if (!ctx.success) {
    res.apiError(422, 'VALIDATION_ERROR', ctx.error.issues[0]?.message ?? 'Invalid context');
    return;
  }
  res.apiSuccess(await fetchPanel(found.plugin, found.entry, ctx.data as PanelContext));
});

// POST /api/v1/plugins/:id/ui/:entryId: run an action. Admins only, unless the manifest opens it to viewers.
router.post('/:id/ui/:entryId', async (req: Request, res: Response) => {
  const found = uiEntryOf(req, res, 'action');
  if (!found) return;
  if (!canRun(found.entry, req.userRole)) {
    res.apiError(403, 'FORBIDDEN', 'Only an admin can run this.');
    return;
  }
  const ctx = contextSchema.safeParse(req.body ?? {});
  if (!ctx.success) {
    res.apiError(422, 'VALIDATION_ERROR', ctx.error.issues[0]?.message ?? 'Invalid context');
    return;
  }
  const outcome = await runAction(found.plugin, found.entry, ctx.data as PanelContext);
  logEvent({
    category: 'settings', event: 'plugin_action', message: `Ran "${found.entry.title}" of the plugin "${found.plugin.name}".`,
    userId: req.userId, username: req.username,
    metadata: { pluginId: found.plugin.id, action: found.entry.id, ok: outcome.ok, ...ctx.data },
  });
  res.apiSuccess(outcome);
});

// GET /api/v1/plugins/:id/image?path=/…: an image of the plugin, fetched through the SSRF guard so the page only loads
// images from Nebulis. Raster only (no SVG), 5 MB at most.
router.get('/:id/image', async (req: Request, res: Response) => {
  const plugin = getPlugin(String(req.params.id));
  const p = typeof req.query.path === 'string' ? req.query.path : '';
  if (!plugin || plugin.status !== 'active' || req.plugin || uiEntries(plugin).length === 0) {
    res.apiError(404, 'NOT_FOUND', 'No such plugin.');
    return;
  }
  const image = await fetchPluginImage(plugin, p);
  if (!image) {
    res.apiError(404, 'NOT_FOUND', 'The plugin has no such image.');
    return;
  }
  res.setHeader('Content-Type', image.type);
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  res.end(image.body);
});

// GET /api/v1/plugins/events: the events a plugin can ask for, with the scope each needs.
router.get('/events', requireAdmin, (_req: Request, res: Response) => {
  res.apiSuccess(PLUGIN_EVENTS.map(type => ({ type, scope: EVENT_SCOPE[type] })));
});

// GET /api/v1/plugins/demo: where the demo plugin Nebulis serves itself (lib/plugins/demo.ts) has its manifest. The page
// installs it like any plugin, from that URL, with the local network allowed.
router.get('/demo', requireAdmin, (_req: Request, res: Response) => {
  res.apiSuccess({ id: DEMO_PLUGIN_ID, manifestUrl: demoManifestUrl() });
});

// POST /api/v1/plugins/preview: read a manifest for the consent screen. Nothing is saved.
router.post('/preview', requireAdmin, async (req: Request, res: Response) => {
  const parsed = previewPluginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  try {
    const manifest = await manifestOf(parsed.data, parsed.data.allowLocalNetwork ?? false);
    res.apiSuccess({ manifest, installed: getPlugin(manifest.id) !== null });
  } catch (err) { fail(res, err); }
});

// POST /api/v1/plugins: install. A manifest URL is read again, so what is installed is what the server sees now.
router.post('/', requireAdmin, async (req: Request, res: Response) => {
  const parsed = installPluginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const allowLocalNetwork = parsed.data.allowLocalNetwork ?? false;
  try {
    const manifest = await manifestOf(parsed.data, allowLocalNetwork);
    const scopes = approvedScopes(manifest, parsed.data.scopes);
    if (!scopes.length) {
      res.apiError(422, 'VALIDATION_ERROR', 'Approve at least one scope.');
      return;
    }
    const { plugin, apiKey } = installPlugin({ manifest, manifestUrl: parsed.data.manifestUrl ?? null, scopes, allowLocalNetwork });
    if (plugin.id === DEMO_PLUGIN_ID) giveDemoKey(apiKey);
    audit(req, 'plugin_installed', plugin, `Installed the plugin "${plugin.name}".`);
    res.status(201).apiSuccess({ plugin, apiKey });
  } catch (err) { fail(res, err); }
});

// PATCH /api/v1/plugins/:id: pause or resume, allow the local network or not.
router.patch('/:id', requireAdmin, (req: Request, res: Response) => {
  const parsed = updatePluginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const plugin = found(req, res);
  if (!plugin) return;
  if (parsed.data.status && parsed.data.status !== plugin.status) {
    setPluginStatus(plugin.id, parsed.data.status);
    audit(req, parsed.data.status === 'paused' ? 'plugin_paused' : 'plugin_resumed', plugin,
      `${parsed.data.status === 'paused' ? 'Paused' : 'Resumed'} the plugin "${plugin.name}".`);
  }
  if (parsed.data.allowLocalNetwork != null && parsed.data.allowLocalNetwork !== plugin.allowLocalNetwork) {
    setAllowLocalNetwork(plugin.id, parsed.data.allowLocalNetwork);
  }
  res.apiSuccess(getPlugin(plugin.id));
});

// POST /api/v1/plugins/:id/key: a new key, shown once; the old one stops working at once.
router.post('/:id/key', requireAdmin, (req: Request, res: Response) => {
  const plugin = found(req, res);
  if (!plugin) return;
  const apiKey = rotatePluginKey(plugin.id);
  if (plugin.id === DEMO_PLUGIN_ID) giveDemoKey(apiKey);
  audit(req, 'plugin_key_rotated', plugin, `Made a new key for the plugin "${plugin.name}".`);
  res.apiSuccess({ plugin: getPlugin(plugin.id), apiKey });
});

// POST /api/v1/plugins/:id/check: read the manifest again, or take the newer one pasted ({ manifestJson }) for a plugin
// installed that way. A version that asks for more waits for approval.
router.post('/:id/check', requireAdmin, async (req: Request, res: Response) => {
  const plugin = found(req, res);
  if (!plugin) return;
  const body = checkPluginSchema.safeParse(req.body ?? {});
  if (!body.success) {
    res.apiError(422, 'VALIDATION_ERROR', body.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const pasted = body.data.manifestJson?.trim();
  if (!pasted && !plugin.manifestUrl) {
    res.apiError(422, 'VALIDATION_ERROR', 'This plugin was installed from a pasted manifest: paste the newer one.');
    return;
  }
  try {
    const next = pasted ? pastedManifest(pasted) : await readManifest(plugin.manifestUrl!, plugin.allowLocalNetwork);
    if (next.id !== plugin.id) {
      res.apiError(422, 'PLUGIN_MANIFEST_INVALID', `The manifest now describes another plugin (${next.id}).`);
      return;
    }
    if (needsApproval(plugin, next)) {
      setPendingManifest(plugin.id, next);
    } else {
      applyManifest(plugin.id, next, plugin.scopes.filter(s => next.scopes.some(n => n.scope === s)));
      setPendingManifest(plugin.id, null);
    }
    res.apiSuccess(getPlugin(plugin.id));
  } catch (err) { fail(res, err); }
});

// POST /api/v1/plugins/:id/approve: take the waiting manifest, with the scopes ticked (all it asks for by default).
router.post('/:id/approve', requireAdmin, (req: Request, res: Response) => {
  const parsed = approvePluginSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const plugin = found(req, res);
  if (!plugin) return;
  if (!plugin.pendingManifest) {
    res.apiError(409, 'NOTHING_PENDING', 'No update is waiting for approval.');
    return;
  }
  const scopes = approvedScopes(plugin.pendingManifest, parsed.data.scopes);
  applyManifest(plugin.id, plugin.pendingManifest, scopes);
  audit(req, 'plugin_update_approved', plugin, `Approved the update of the plugin "${plugin.name}".`);
  res.apiSuccess(getPlugin(plugin.id));
});

// GET /api/v1/plugins/:id/health: call the plugin's health path, through the SSRF guard.
router.get('/:id/health', requireAdmin, async (req: Request, res: Response) => {
  const plugin = found(req, res);
  if (!plugin) return;
  const path = plugin.manifest.health;
  if (!path) {
    res.apiSuccess({ ok: null, status: null, ms: null, message: 'The plugin has no health path.' });
    return;
  }
  try {
    const base = plugin.manifest.baseUrl!; // a health path needs a baseUrl (manifest.ts)
    const url = new URL(path, base.endsWith('/') ? base : base + '/');
    const probe = await probePlugin(url.toString(), { allowLocalNetwork: plugin.allowLocalNetwork, timeoutMs: 3000 });
    res.apiSuccess({ ...probe, message: null });
  } catch (err) {
    res.apiSuccess({ ok: false, status: null, ms: null, message: err instanceof Error ? err.message : 'Unreachable' });
  }
});

// GET /api/v1/plugins/:id/activity: the calls made with its key, newest first (kept 7 days).
router.get('/:id/activity', requireAdmin, (req: Request, res: Response) => {
  const plugin = found(req, res);
  if (!plugin) return;
  const limit = Number(req.query.limit) || 100;
  res.apiSuccess(pluginActivity(plugin.id, limit));
});

// DELETE /api/v1/plugins/:id: remove the plugin, its key and its activity.
router.delete('/:id', requireAdmin, (req: Request, res: Response) => {
  const plugin = found(req, res);
  if (!plugin) return;
  removePlugin(plugin.id);
  if (plugin.id === DEMO_PLUGIN_ID) forgetDemo();
  audit(req, 'plugin_removed', plugin, `Removed the plugin "${plugin.name}".`);
  res.apiSuccess({ id: plugin.id, deleted: true });
});

export { router as pluginsRouter };
