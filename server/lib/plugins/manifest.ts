import { z } from 'zod';
import { PLUGIN_SCOPES } from './scopes.js';
import type { Plugin } from './store.js';

/**
 * A plugin's manifest: one JSON document, served at a URL the admin gives in Settings → Plugins or pasted there as is.
 * Nebulis reads it, shows what it asks for, and issues a key limited to the scopes the admin approved. A tool that only
 * reads Nebulis with its key (a script, an app on another computer) needs no `baseUrl`, and Nebulis never calls it.
 * `events`, `ui` and `config` are kept for the later phases (webhooks, panels, settings form) and not used yet.
 */

export const PLUGIN_API_VERSION = 1;

const text = (max: number) => z.string().trim().min(1).max(max);
const httpUrl = z.string().trim().max(2000).url().refine(u => /^https?:\/\//i.test(u), 'Must be an http or https URL');

export const pluginManifestSchema = z.object({
  /** The plugin API this manifest is written for. Only 1 exists. */
  apiVersion: z.literal(PLUGIN_API_VERSION),
  /** Reverse-DNS, unique and stable: `dev.example.night-watch`. */
  id: z.string().trim().min(3).max(120).regex(/^[a-z0-9]+(?:[.-][a-z0-9]+)*\.[a-z0-9]+(?:[.-][a-z0-9]+)*$/, 'Must be a reverse-DNS id such as dev.example.tool'),
  name: text(80),
  version: text(40),
  description: z.string().trim().max(500).nullable().optional(),
  author: z.string().trim().max(120).nullable().optional(),
  homepage: httpUrl.nullable().optional(),
  /** Where Nebulis calls the plugin (health now, events and panels later). Left out by a tool Nebulis never calls. */
  baseUrl: httpUrl.nullable().optional()
    .describe('Where Nebulis calls the plugin. Left out by a tool Nebulis never calls (it only reads with its key).'),
  /** Path under baseUrl that answers 2xx when the plugin is up. */
  health: z.string().trim().max(200).regex(/^\/(?![/\\])[^\s]*$/, 'Must be a path starting with a single /').nullable().optional(),
  /** The access asked for, each with a one-line reason shown to the admin. */
  scopes: z.array(z.object({ scope: z.enum(PLUGIN_SCOPES), reason: text(200) })).min(1).max(PLUGIN_SCOPES.length)
    .refine(list => new Set(list.map(s => s.scope)).size === list.length, 'A scope is listed twice'),
  events: z.array(z.string().max(80)).max(50).nullable().optional(),
  ui: z.array(z.unknown()).max(50).nullable().optional(),
  config: z.record(z.string(), z.unknown()).nullable().optional(),
}).refine(m => m.baseUrl || !m.health, { path: ['health'], message: 'A health path needs a baseUrl' });
export type PluginManifest = z.infer<typeof pluginManifestSchema>;

/** The longest manifest that can be pasted, in characters. */
export const MANIFEST_JSON_MAX = 65_536;
const manifestJson = z.string().max(MANIFEST_JSON_MAX, 'The manifest is too long (65,536 characters at most)').nullable().optional()
  .describe('The manifest itself, pasted (JSON text).');
const scopesTicked = z.array(z.enum(PLUGIN_SCOPES)).max(PLUGIN_SCOPES.length).nullable().optional();

const manifestSource = {
  manifestUrl: httpUrl.nullable().optional().describe('Where Nebulis reads the manifest.'),
  manifestJson,
  allowLocalNetwork: z.boolean().nullable().optional(),
};
const oneSource = (v: { manifestUrl?: string | null; manifestJson?: string | null }) => !!v.manifestUrl !== !!v.manifestJson?.trim();
const ONE_SOURCE = "Give the manifest's URL or paste the manifest: one of the two";

/** Install request: where the manifest comes from, whether calls may reach the local network, and the scopes approved (all by default). */
export const installPluginSchema = z.object({ ...manifestSource, scopes: scopesTicked }).refine(oneSource, ONE_SOURCE);

export const previewPluginSchema = z.object(manifestSource).refine(oneSource, ONE_SOURCE);

export const approvePluginSchema = z.object({ scopes: scopesTicked });

/** A plugin installed from a URL is read again; one that was pasted gets its newer manifest pasted. */
export const checkPluginSchema = z.object({ manifestJson });

export const updatePluginSchema = z.object({
  status: z.enum(['active', 'paused']).nullable().optional(),
  allowLocalNetwork: z.boolean().nullable().optional(),
});

// ─── What the routes answer with ────────────────────────────────

const PluginResponseSchema = z.object({
  id: z.string(),
  name: z.string(),
  version: z.string(),
  manifestUrl: z.string().nullable().describe('Null when the manifest was pasted.'),
  manifest: pluginManifestSchema,
  scopes: z.array(z.enum(PLUGIN_SCOPES)).describe('The scopes approved.'),
  allowLocalNetwork: z.boolean().describe('Calls to the plugin may reach private and loopback addresses.'),
  status: z.enum(['active', 'paused']),
  pendingManifest: pluginManifestSchema.nullable(),
  keyPrefix: z.string().nullable(),
  lastUsedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const pluginSchemas = {
  manifest: pluginManifestSchema,
  plugin: PluginResponseSchema,
  withKey: z.object({
    plugin: PluginResponseSchema,
    apiKey: z.string().describe('Shown once. Send it as Authorization: Bearer or X-API-Key.'),
  }),
};

type Missing<Type, Schema extends z.ZodType> = Exclude<keyof Type, keyof z.infer<Schema>>;
const pluginFieldsDocumented: [Missing<Plugin, typeof PluginResponseSchema>] extends [never] ? true : never = true;
void pluginFieldsDocumented;

/** The host Nebulis calls; a manifest update that moves it needs the admin's approval again. */
export function hostOf(url: string | null | undefined): string | null {
  return url ? new URL(url).host.toLowerCase() : null;
}
