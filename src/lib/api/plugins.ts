import { fetchJSON } from './client';

/** Settings → Plugins (server/routes/plugins.ts). */

export const PLUGIN_SCOPES = ['library:read', 'files:read', 'location:read', 'planner:read', 'forecast:read', 'equipment:read'] as const;
export type PluginScope = (typeof PLUGIN_SCOPES)[number];

export interface PluginManifest {
  apiVersion: number;
  id: string;
  name: string;
  version: string;
  description?: string | null;
  author?: string | null;
  homepage?: string | null;
  /** Left out by a tool Nebulis never calls (it only reads with its key). */
  baseUrl?: string | null;
  health?: string | null;
  scopes: { scope: PluginScope; reason: string }[];
}

export interface Plugin {
  id: string;
  name: string;
  version: string;
  /** Null when the manifest was pasted. */
  manifestUrl: string | null;
  manifest: PluginManifest;
  scopes: PluginScope[];
  allowLocalNetwork: boolean;
  status: 'active' | 'paused';
  pendingManifest: PluginManifest | null;
  keyPrefix: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PluginCall { at: string; method: string; path: string; status: number }
export interface PluginHealth { ok: boolean | null; status: number | null; ms: number | null; message: string | null }

export const PLUGINS_QUERY_KEY = ['plugins'] as const;

export const listPlugins = () => fetchJSON<Plugin[]>('/plugins');
/** Where the manifest comes from: its address, or its text. */
export type ManifestSource = { manifestUrl: string } | { manifestJson: string };
export const previewPlugin = (source: ManifestSource, allowLocalNetwork: boolean) =>
  fetchJSON<{ manifest: PluginManifest; installed: boolean }>('/plugins/preview', { method: 'POST', body: JSON.stringify({ ...source, allowLocalNetwork }) });
export const installPlugin = (source: ManifestSource, allowLocalNetwork: boolean, scopes: PluginScope[]) =>
  fetchJSON<{ plugin: Plugin; apiKey: string }>('/plugins', { method: 'POST', body: JSON.stringify({ ...source, allowLocalNetwork, scopes }) });
export const updatePlugin = (id: string, body: { status?: 'active' | 'paused'; allowLocalNetwork?: boolean }) =>
  fetchJSON<Plugin>(`/plugins/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) });
export const rotatePluginKey = (id: string) =>
  fetchJSON<{ plugin: Plugin; apiKey: string }>(`/plugins/${encodeURIComponent(id)}/key`, { method: 'POST' });
/** Reads the manifest again, or takes the newer one pasted for a plugin installed that way. */
export const checkPlugin = (id: string, manifestJson?: string) =>
  fetchJSON<Plugin>(`/plugins/${encodeURIComponent(id)}/check`, { method: 'POST', body: JSON.stringify(manifestJson ? { manifestJson } : {}) });
/** The server decides what the update grants: what the plugin had, plus what it asks for the first time. */
export const approvePlugin = (id: string) =>
  fetchJSON<Plugin>(`/plugins/${encodeURIComponent(id)}/approve`, { method: 'POST', body: JSON.stringify({}) });
export const pluginHealth = (id: string) => fetchJSON<PluginHealth>(`/plugins/${encodeURIComponent(id)}/health`);
export const pluginActivity = (id: string, limit = 50) => fetchJSON<PluginCall[]>(`/plugins/${encodeURIComponent(id)}/activity?limit=${limit}`);
export const removePlugin = (id: string) => fetchJSON<{ id: string; deleted: boolean }>(`/plugins/${encodeURIComponent(id)}`, { method: 'DELETE' });
