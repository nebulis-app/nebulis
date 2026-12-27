import { Router, Request, Response } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { logEvent } from '../lib/systemLog.js';
import {
  approvePluginSchema, checkPluginSchema, installPluginSchema, pluginManifestSchema, previewPluginSchema, updatePluginSchema, type PluginManifest,
} from '../lib/plugins/manifest.js';
import { fetchPluginJson, probePlugin, PluginFetchError } from '../lib/plugins/ssrf.js';
import {
  applyManifest, approvedScopes, getPlugin, installPlugin, listPlugins, needsApproval, pluginActivity, PluginExistsError,
  scopesAfterUpdate,
  removePlugin, rotatePluginKey, setAllowLocalNetwork, setPendingManifest, setPluginStatus, type Plugin,
} from '../lib/plugins/store.js';

/**
 * Settings → Plugins. Every route here is the admin's, except `GET /plugins/me`, which a plugin's own key may call to
 * read what it was granted. A plugin key never reaches the others (no scope lists them).
 */
const router = Router();

/** Fetches and checks a manifest, through the SSRF guard. */
async function readManifest(url: string, allowLocalNetwork: boolean): Promise<PluginManifest> {
  return checkManifest(await fetchPluginJson(url, { allowLocalNetwork }));
}

function pastedManifest(text: string): PluginManifest {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ManifestError('The pasted manifest is not valid JSON.');
  }
  return checkManifest(json);
}

/** The manifest of an install or preview request. The schemas make sure it has exactly one source. */
async function manifestOf(body: { manifestUrl?: string | null; manifestJson?: string | null }, allowLocalNetwork: boolean): Promise<PluginManifest> {
  return body.manifestUrl ? readManifest(body.manifestUrl, allowLocalNetwork) : pastedManifest(body.manifestJson ?? '');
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

// GET /api/v1/plugins/me: the plugin's own key reads its name and scopes.
router.get('/me', (req: Request, res: Response) => {
  if (!req.plugin) {
    res.apiError(403, 'FORBIDDEN', 'Only a plugin key can call this.');
    return;
  }
  res.apiSuccess({ id: req.plugin.id, name: req.plugin.name, scopes: req.plugin.scopes });
});

// GET /api/v1/plugins
router.get('/', requireAdmin, (_req: Request, res: Response) => {
  res.apiSuccess(listPlugins());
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
    audit(req, 'plugin_network_changed', plugin,
      `${parsed.data.allowLocalNetwork ? 'Allowed' : 'Stopped'} the plugin "${plugin.name}" ${parsed.data.allowLocalNetwork ? 'to use' : 'using'} the local network.`);
  }
  res.apiSuccess(getPlugin(plugin.id));
});

// POST /api/v1/plugins/:id/key: a new key, shown once; the old one stops working at once.
router.post('/:id/key', requireAdmin, (req: Request, res: Response) => {
  const plugin = found(req, res);
  if (!plugin) return;
  const apiKey = rotatePluginKey(plugin.id);
  audit(req, 'plugin_key_rotated', plugin, `Made a new key for the plugin "${plugin.name}".`);
  res.apiSuccess({ plugin: getPlugin(plugin.id), apiKey });
});

// POST /api/v1/plugins/:id/check: read the manifest again, or take the newer one pasted. A version that asks for more waits
// for approval either way.
router.post('/:id/check', requireAdmin, async (req: Request, res: Response) => {
  const parsed = checkPluginSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const plugin = found(req, res);
  if (!plugin) return;
  const pasted = parsed.data.manifestJson?.trim();
  try {
    let next: PluginManifest;
    if (pasted) next = pastedManifest(pasted);
    else if (plugin.manifestUrl) next = await readManifest(plugin.manifestUrl, plugin.allowLocalNetwork);
    else {
      res.apiError(422, 'VALIDATION_ERROR', 'This plugin was installed from a pasted manifest. Paste the newer one.');
      return;
    }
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

// POST /api/v1/plugins/:id/approve: take the waiting manifest, with the scopes ticked. By default what it had plus what
// it asks for the first time, so a scope refused earlier stays refused.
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
  const scopes = parsed.data.scopes
    ? approvedScopes(plugin.pendingManifest, parsed.data.scopes)
    : scopesAfterUpdate(plugin, plugin.pendingManifest);
  applyManifest(plugin.id, plugin.pendingManifest, scopes);
  audit(req, 'plugin_update_approved', plugin, `Approved the update of the plugin "${plugin.name}".`);
  res.apiSuccess(getPlugin(plugin.id));
});

// GET /api/v1/plugins/:id/health: call the plugin's health path, through the SSRF guard.
router.get('/:id/health', requireAdmin, async (req: Request, res: Response) => {
  const plugin = found(req, res);
  if (!plugin) return;
  const { health: path, baseUrl } = plugin.manifest;
  if (!path || !baseUrl) {
    res.apiSuccess({ ok: null, status: null, ms: null, message: 'The plugin has no health path.' });
    return;
  }
  try {
    const url = new URL(path, baseUrl.endsWith('/') ? baseUrl : baseUrl + '/');
    // A path such as //other-host/x names another machine. Only the host the admin approved is called.
    if (url.origin !== new URL(baseUrl).origin) {
      res.apiSuccess({ ok: false, status: null, ms: null, message: 'The health path names another host.' });
      return;
    }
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
  audit(req, 'plugin_removed', plugin, `Removed the plugin "${plugin.name}".`);
  res.apiSuccess({ id: plugin.id, deleted: true });
});

export { router as pluginsRouter };
