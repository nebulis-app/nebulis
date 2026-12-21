/**
 * Installed plugins, their keys and what they called. Plugin keys live in their own table and are never resolved as a
 * user's key: they carry no user and no role, only the scopes the admin approved (see scopes.ts). Only the SHA-256 of a
 * key is stored; the key is shown once, at install or rotation.
 */
import { createHash, randomBytes, randomUUID } from 'crypto';
import db from '../db.js';
import { hostOf, type PluginManifest } from './manifest.js';
import { isPluginScope, type PluginScope } from './scopes.js';

export const PLUGIN_KEY_PREFIX = 'nebp-';
/** How long the calls a plugin made are kept. */
export const ACTIVITY_DAYS = 7;

db.exec(`
  CREATE TABLE IF NOT EXISTS plugins (
    id                TEXT PRIMARY KEY,
    name              TEXT NOT NULL,
    version           TEXT NOT NULL,
    manifestUrl       TEXT NOT NULL,
    manifest          TEXT NOT NULL,
    scopes            TEXT NOT NULL DEFAULT '[]',
    allowLocalNetwork INTEGER NOT NULL DEFAULT 0,
    status            TEXT NOT NULL DEFAULT 'active',
    pendingManifest   TEXT,
    createdAt         TEXT NOT NULL,
    updatedAt         TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS plugin_keys (
    id         TEXT PRIMARY KEY,
    pluginId   TEXT NOT NULL,
    keyHash    TEXT NOT NULL UNIQUE,
    keyPrefix  TEXT NOT NULL,
    createdAt  INTEGER NOT NULL,
    lastUsedAt INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_plugin_keys_plugin ON plugin_keys(pluginId);
  CREATE TABLE IF NOT EXISTS plugin_activity (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    pluginId TEXT NOT NULL,
    at       INTEGER NOT NULL,
    method   TEXT NOT NULL,
    path     TEXT NOT NULL,
    status   INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_plugin_activity_plugin ON plugin_activity(pluginId, at);
`);

// Phase 2 (events): each plugin's signing secret and how its deliveries went. Added to a table that may already exist.
{
  const have = new Set((db.prepare('PRAGMA table_info(plugins)').all() as { name: string }[]).map(c => c.name));
  const add = (name: string, type: string) => { if (!have.has(name)) db.exec(`ALTER TABLE plugins ADD COLUMN ${name} ${type}`); };
  add('webhookSecret', 'TEXT');
  add('delivered', 'INTEGER NOT NULL DEFAULT 0');
  add('dropped', 'INTEGER NOT NULL DEFAULT 0');
  add('lastDeliveryAt', 'TEXT');
  add('lastDeliveryError', 'TEXT');
}
// The posts waiting for each plugin (delivery.ts). Here, so removing a plugin can clear them without loading events.ts.
db.exec(`
  CREATE TABLE IF NOT EXISTS plugin_deliveries (
    eventId   INTEGER NOT NULL,
    pluginId  TEXT NOT NULL,
    attempts  INTEGER NOT NULL DEFAULT 0,
    nextAt    INTEGER NOT NULL,
    PRIMARY KEY (eventId, pluginId)
  );
  CREATE INDEX IF NOT EXISTS idx_plugin_deliveries_next ON plugin_deliveries(nextAt);
`);

export type PluginStatus = 'active' | 'paused';

export interface Plugin {
  id: string;
  name: string;
  version: string;
  /** Null when the admin pasted the manifest. */
  manifestUrl: string | null;
  manifest: PluginManifest;
  /** The scopes approved; never more than the manifest asks for. */
  scopes: PluginScope[];
  allowLocalNetwork: boolean;
  status: PluginStatus;
  /** A newer manifest that asks for more (new scopes or another host), waiting for the admin. */
  pendingManifest: PluginManifest | null;
  keyPrefix: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** How its events went: posted and answered 2xx, given up after every retry, the last attempt. */
  deliveries: { delivered: number; dropped: number; lastAt: string | null; lastError: string | null };
}

interface Row {
  id: string; name: string; version: string; manifestUrl: string; manifest: string; scopes: string;
  allowLocalNetwork: number; status: string; pendingManifest: string | null; createdAt: string; updatedAt: string;
  keyPrefix: string | null; lastUsedAt: number | null;
  delivered: number; dropped: number; lastDeliveryAt: string | null; lastDeliveryError: string | null;
}

const SELECT = `SELECT p.*, k.keyPrefix, k.lastUsedAt FROM plugins p LEFT JOIN plugin_keys k ON k.pluginId = p.id`;
const stmts = {
  all: db.prepare<[], Row>(`${SELECT} ORDER BY p.name COLLATE NOCASE`),
  one: db.prepare<[string], Row>(`${SELECT} WHERE p.id = ?`),
  insert: db.prepare(`INSERT INTO plugins (id, name, version, manifestUrl, manifest, scopes, allowLocalNetwork, status, webhookSecret, createdAt, updatedAt)
    VALUES (@id, @name, @version, @manifestUrl, @manifest, @scopes, @allowLocalNetwork, 'active', @secret, @now, @now)`),
  setSecret: db.prepare<[string, string]>('UPDATE plugins SET webhookSecret = ? WHERE id = ?'),
  secret: db.prepare<[string], { webhookSecret: string | null }>('SELECT webhookSecret FROM plugins WHERE id = ?'),
  delivered: db.prepare<[string, string]>('UPDATE plugins SET delivered = delivered + 1, lastDeliveryAt = ?, lastDeliveryError = NULL WHERE id = ?'),
  failedAttempt: db.prepare<[string, string, string]>('UPDATE plugins SET lastDeliveryAt = ?, lastDeliveryError = ? WHERE id = ?'),
  dropped: db.prepare<[string]>('UPDATE plugins SET dropped = dropped + 1 WHERE id = ?'),
  setStatus: db.prepare<[string, string, string]>('UPDATE plugins SET status = ?, updatedAt = ? WHERE id = ?'),
  setLocal: db.prepare<[number, string, string]>('UPDATE plugins SET allowLocalNetwork = ?, updatedAt = ? WHERE id = ?'),
  setManifest: db.prepare(`UPDATE plugins SET name = @name, version = @version, manifest = @manifest, scopes = @scopes,
    pendingManifest = NULL, updatedAt = @now WHERE id = @id`),
  setPending: db.prepare<[string | null, string, string]>('UPDATE plugins SET pendingManifest = ?, updatedAt = ? WHERE id = ?'),
  remove: db.prepare<[string]>('DELETE FROM plugins WHERE id = ?'),
  deleteKeys: db.prepare<[string]>('DELETE FROM plugin_keys WHERE pluginId = ?'),
  insertKey: db.prepare<[string, string, string, string, number]>('INSERT INTO plugin_keys (id, pluginId, keyHash, keyPrefix, createdAt) VALUES (?, ?, ?, ?, ?)'),
  keyByHash: db.prepare<[string], { keyId: string; lastUsedAt: number | null; id: string; name: string; scopes: string; status: string }>(
    `SELECT k.id AS keyId, k.lastUsedAt, p.id, p.name, p.scopes, p.status FROM plugin_keys k JOIN plugins p ON p.id = k.pluginId WHERE k.keyHash = ?`),
  touchKey: db.prepare<[number, string]>('UPDATE plugin_keys SET lastUsedAt = ? WHERE id = ?'),
  logCall: db.prepare<[string, number, string, string, number]>('INSERT INTO plugin_activity (pluginId, at, method, path, status) VALUES (?, ?, ?, ?, ?)'),
  pruneActivity: db.prepare<[number]>('DELETE FROM plugin_activity WHERE at < ?'),
  deleteActivity: db.prepare<[string]>('DELETE FROM plugin_activity WHERE pluginId = ?'),
  activity: db.prepare<[string, number], { at: number; method: string; path: string; status: number }>(
    'SELECT at, method, path, status FROM plugin_activity WHERE pluginId = ? ORDER BY at DESC, id DESC LIMIT ?'),
};

function parseScopes(json: string): PluginScope[] {
  try {
    const list: unknown = JSON.parse(json);
    return Array.isArray(list) ? list.filter((s): s is PluginScope => typeof s === 'string' && isPluginScope(s)) : [];
  } catch { return []; }
}

function toPlugin(row: Row): Plugin {
  return {
    id: row.id,
    name: row.name,
    version: row.version,
    manifestUrl: row.manifestUrl || null,
    manifest: JSON.parse(row.manifest) as PluginManifest,
    scopes: parseScopes(row.scopes),
    allowLocalNetwork: row.allowLocalNetwork === 1,
    status: row.status === 'paused' ? 'paused' : 'active',
    pendingManifest: row.pendingManifest ? JSON.parse(row.pendingManifest) as PluginManifest : null,
    keyPrefix: row.keyPrefix,
    lastUsedAt: row.lastUsedAt ? new Date(row.lastUsedAt).toISOString() : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deliveries: { delivered: row.delivered ?? 0, dropped: row.dropped ?? 0, lastAt: row.lastDeliveryAt ?? null, lastError: row.lastDeliveryError ?? null },
  };
}

const newSecret = () => 'whsec_' + randomBytes(32).toString('base64url');

/**
 * The secret Nebulis signs this plugin's events with. Plugins installed before events existed get one the first time
 * it is asked for. The plugin reads it with its own key (`GET /plugins/me`); a new key also brings a new secret.
 */
export function pluginSecret(id: string): string | null {
  const row = stmts.secret.get(id);
  if (!row) return null;
  if (row.webhookSecret) return row.webhookSecret;
  const secret = newSecret();
  stmts.setSecret.run(secret, id);
  return secret;
}

export function recordDelivered(id: string): void {
  stmts.delivered.run(new Date().toISOString(), id);
}

/** One failed attempt; `gaveUp` when it was the last one. */
export function recordDeliveryFailure(id: string, error: string, gaveUp: boolean): void {
  stmts.failedAttempt.run(new Date().toISOString(), error.slice(0, 300), id);
  if (gaveUp) stmts.dropped.run(id);
}

const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

function issueKey(pluginId: string): string {
  const key = PLUGIN_KEY_PREFIX + randomBytes(32).toString('base64url');
  stmts.deleteKeys.run(pluginId);
  stmts.insertKey.run(randomUUID(), pluginId, hashKey(key), key.slice(0, PLUGIN_KEY_PREFIX.length + 6), Date.now());
  return key;
}

export function listPlugins(): Plugin[] {
  return stmts.all.all().map(toPlugin);
}

export function getPlugin(id: string): Plugin | null {
  const row = stmts.one.get(id);
  return row ? toPlugin(row) : null;
}

/** The scopes approved: those asked for and ticked, in the manifest's order. */
export function approvedScopes(manifest: PluginManifest, ticked?: readonly string[] | null): PluginScope[] {
  const asked = manifest.scopes.map(s => s.scope);
  return ticked ? asked.filter(s => ticked.includes(s)) : asked;
}

export class PluginExistsError extends Error {}

/** Installs a plugin and returns its key, shown once. */
export function installPlugin(input: { manifest: PluginManifest; manifestUrl: string | null; scopes: PluginScope[]; allowLocalNetwork: boolean }): { plugin: Plugin; apiKey: string } {
  const install = db.transaction(() => {
    if (stmts.one.get(input.manifest.id)) throw new PluginExistsError(`${input.manifest.name} is already installed.`);
    stmts.insert.run({
      id: input.manifest.id,
      name: input.manifest.name,
      version: input.manifest.version,
      // The column is NOT NULL (kept as created); empty means pasted.
      manifestUrl: input.manifestUrl ?? '',
      manifest: JSON.stringify(input.manifest),
      scopes: JSON.stringify(input.scopes),
      allowLocalNetwork: input.allowLocalNetwork ? 1 : 0,
      secret: newSecret(),
      now: new Date().toISOString(),
    });
    return issueKey(input.manifest.id);
  });
  const apiKey = install();
  return { plugin: getPlugin(input.manifest.id)!, apiKey };
}

export function setPluginStatus(id: string, status: PluginStatus): void {
  stmts.setStatus.run(status, new Date().toISOString(), id);
}

export function setAllowLocalNetwork(id: string, allow: boolean): void {
  stmts.setLocal.run(allow ? 1 : 0, new Date().toISOString(), id);
}

/** A new key, and a new signing secret; the old ones stop working at once. */
export function rotatePluginKey(id: string): string {
  return db.transaction(() => {
    stmts.setSecret.run(newSecret(), id);
    return issueKey(id);
  })();
}

/** Removes the plugin, its key, its activity and the events still waiting for it. What it wrote (notes) stays. */
export function removePlugin(id: string): boolean {
  return db.transaction(() => {
    db.prepare('DELETE FROM plugin_deliveries WHERE pluginId = ?').run(id);
    stmts.deleteKeys.run(id);
    stmts.deleteActivity.run(id);
    return stmts.remove.run(id).changes > 0;
  })();
}

/**
 * What a newer manifest changes. One that asks for a scope not approved yet, or moves to another host, waits for the
 * admin; anything else (version, name, description, fewer scopes) applies at once.
 */
export function needsApproval(current: Plugin, next: PluginManifest): boolean {
  const known = new Set(current.manifest.scopes.map(s => s.scope));
  if (next.scopes.some(s => !known.has(s.scope))) return true;
  return hostOf(next.baseUrl) !== hostOf(current.manifest.baseUrl);
}

/** Applies a newer manifest, keeping only scopes that were approved and are still asked for. */
export function applyManifest(id: string, next: PluginManifest, scopes: PluginScope[]): void {
  stmts.setManifest.run({ id, name: next.name, version: next.version, manifest: JSON.stringify(next), scopes: JSON.stringify(scopes), now: new Date().toISOString() });
}

export function setPendingManifest(id: string, next: PluginManifest | null): void {
  stmts.setPending.run(next ? JSON.stringify(next) : null, new Date().toISOString(), id);
}

export type PluginKeyCheck =
  | { ok: true; pluginId: string; name: string; scopes: PluginScope[] }
  | { ok: false; reason: 'unknown' | 'paused'; pluginId?: string; name?: string };

const LAST_USED_GRANULARITY_MS = 60_000;

export function verifyPluginKey(key: string): PluginKeyCheck {
  if (typeof key !== 'string' || !key.startsWith(PLUGIN_KEY_PREFIX)) return { ok: false, reason: 'unknown' };
  const match = stmts.keyByHash.get(hashKey(key));
  if (!match) return { ok: false, reason: 'unknown' };
  if (match.status === 'paused') return { ok: false, reason: 'paused', pluginId: match.id, name: match.name };
  const now = Date.now();
  if (match.lastUsedAt === null || now - match.lastUsedAt > LAST_USED_GRANULARITY_MS) {
    try { stmts.touchKey.run(now, match.keyId); } catch { /* best effort */ }
  }
  return { ok: true, pluginId: match.id, name: match.name, scopes: parseScopes(match.scopes) };
}

let lastPrune = 0;
/** Logs one call made with a plugin's key. The query string is left out. */
export function logPluginCall(pluginId: string, method: string, path: string, status: number): void {
  const now = Date.now();
  try {
    stmts.logCall.run(pluginId, now, method, path.slice(0, 300), status);
    if (now - lastPrune > 3_600_000) {
      lastPrune = now;
      stmts.pruneActivity.run(now - ACTIVITY_DAYS * 86_400_000);
    }
  } catch { /* logging never fails a request */ }
}

export function pluginActivity(pluginId: string, limit = 100): { at: string; method: string; path: string; status: number }[] {
  return stmts.activity.all(pluginId, Math.max(1, Math.min(limit, 500))).map(a => ({ ...a, at: new Date(a.at).toISOString() }));
}
