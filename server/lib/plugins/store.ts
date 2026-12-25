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
/** The most calls kept per plugin, so one calling in a loop cannot grow the database without end. */
export const MAX_ACTIVITY_PER_PLUGIN = 10_000;
/** How many calls pass between trims; a plugin's log can be this much over the cap. */
const ACTIVITY_TRIM_EVERY = 500;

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
}

interface Row {
  id: string; name: string; version: string; manifestUrl: string; manifest: string; scopes: string;
  allowLocalNetwork: number; status: string; pendingManifest: string | null; createdAt: string; updatedAt: string;
  keyPrefix: string | null; lastUsedAt: number | null;
}

const SELECT = `SELECT p.*, k.keyPrefix, k.lastUsedAt FROM plugins p LEFT JOIN plugin_keys k ON k.pluginId = p.id`;
const stmts = {
  all: db.prepare<[], Row>(`${SELECT} ORDER BY p.name COLLATE NOCASE`),
  one: db.prepare<[string], Row>(`${SELECT} WHERE p.id = ?`),
  insert: db.prepare(`INSERT INTO plugins (id, name, version, manifestUrl, manifest, scopes, allowLocalNetwork, status, createdAt, updatedAt)
    VALUES (@id, @name, @version, @manifestUrl, @manifest, @scopes, @allowLocalNetwork, 'active', @now, @now)`),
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
  trimActivity: db.prepare<[string, string, number]>(`DELETE FROM plugin_activity WHERE pluginId = ? AND id <=
    (SELECT id FROM plugin_activity WHERE pluginId = ? ORDER BY id DESC LIMIT 1 OFFSET ?)`),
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
  };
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

/**
 * What an approved update grants when the admin does not say: what the plugin already had, plus what it asks for the first
 * time. A scope unticked earlier stays unticked.
 */
export function scopesAfterUpdate(current: Plugin, next: PluginManifest): PluginScope[] {
  const askedBefore = new Set(current.manifest.scopes.map(s => s.scope));
  return next.scopes.map(s => s.scope).filter(s => current.scopes.includes(s) || !askedBefore.has(s));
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
      // The column is NOT NULL, so an empty string stands for a pasted manifest.
      manifestUrl: input.manifestUrl ?? '',
      manifest: JSON.stringify(input.manifest),
      scopes: JSON.stringify(input.scopes),
      allowLocalNetwork: input.allowLocalNetwork ? 1 : 0,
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

/** A new key; the old one stops working at once. */
export function rotatePluginKey(id: string): string {
  return db.transaction(() => issueKey(id))();
}

/** Removes the plugin, its key and its activity. What it wrote (notes) stays. */
export function removePlugin(id: string): boolean {
  return db.transaction(() => {
    stmts.deleteKeys.run(id);
    stmts.deleteActivity.run(id);
    return stmts.remove.run(id).changes > 0;
  })();
}

/**
 * What a newer manifest changes. One that asks for a scope not approved yet, or gives Nebulis a host to call that it did
 * not have, waits for the admin; anything else (version, name, fewer scopes, no host any more) applies at once.
 */
export function needsApproval(current: Plugin, next: PluginManifest): boolean {
  const known = new Set(current.manifest.scopes.map(s => s.scope));
  if (next.scopes.some(s => !known.has(s.scope))) return true;
  const host = hostOf(next.baseUrl);
  return host !== null && host !== hostOf(current.manifest.baseUrl);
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
const callsSinceStart = new Map<string, number>();
/** Logs one call made with a plugin's key. The query string is left out. */
export function logPluginCall(pluginId: string, method: string, path: string, status: number): void {
  const now = Date.now();
  try {
    stmts.logCall.run(pluginId, now, method, path.slice(0, 300), status);
    const calls = callsSinceStart.get(pluginId) ?? 0;
    callsSinceStart.set(pluginId, calls + 1);
    if (calls % ACTIVITY_TRIM_EVERY === 0) stmts.trimActivity.run(pluginId, pluginId, MAX_ACTIVITY_PER_PLUGIN);
    if (now - lastPrune > 3_600_000) {
      lastPrune = now;
      stmts.pruneActivity.run(now - ACTIVITY_DAYS * 86_400_000);
    }
  } catch { /* logging never fails a request */ }
}

export function pluginActivity(pluginId: string, limit = 100): { at: string; method: string; path: string; status: number }[] {
  return stmts.activity.all(pluginId, Math.max(1, Math.min(limit, 500))).map(a => ({ ...a, at: new Date(a.at).toISOString() }));
}
