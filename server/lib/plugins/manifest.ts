import { z } from 'zod';
import { PLUGIN_SCOPES } from './scopes.js';

/**
 * A plugin's manifest: one JSON document, served at a URL the admin pastes in Settings → Plugins or pasted there as is.
 * Nebulis reads it, shows what it asks for, and issues a key limited to the scopes the admin approved. A tool that only
 * reads Nebulis with its key (a script, an app on another machine) needs no `baseUrl`: Nebulis never calls it. `events`
 * lists the events it wants (events.ts), sent to `baseUrl + /events` or read with `GET /plugins/me/events`
 * (`eventDelivery`); `ui` and `config` are kept for the later phases (panels, settings form) and not used yet.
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
  baseUrl: httpUrl.nullable().optional(),
  /** Path under baseUrl that answers 2xx when the plugin is up. */
  health: z.string().trim().max(200).regex(/^\/[^\s]*$/, 'Must be a path starting with /').nullable().optional(),
  /** The access asked for, each with a one-line reason shown to the admin. */
  scopes: z.array(z.object({ scope: z.enum(PLUGIN_SCOPES), reason: text(200) })).min(1).max(PLUGIN_SCOPES.length)
    .refine(list => new Set(list.map(s => s.scope)).size === list.length, 'A scope is listed twice'),
  /** Event types wanted; names Nebulis does not know are ignored, so a plugin can list newer ones. */
  events: z.array(z.string().max(80)).max(50).nullable().optional(),
  /** `webhook` (the default): Nebulis posts each event to baseUrl + /events. `poll`: the plugin reads them itself. */
  eventDelivery: z.enum(['webhook', 'poll']).nullable().optional(),
  ui: z.array(z.unknown()).max(50).nullable().optional(),
  config: z.record(z.string(), z.unknown()).nullable().optional(),
}).refine(m => m.baseUrl || !m.health, { path: ['health'], message: 'A health path needs a baseUrl' })
  .refine(m => m.baseUrl || !m.events?.length || m.eventDelivery === 'poll', {
    path: ['eventDelivery'], message: 'Events are posted to baseUrl: give one, or set eventDelivery to poll',
  });
export type PluginManifest = z.infer<typeof pluginManifestSchema>;

/** A pasted manifest: the JSON text, at most 64 KB. */
export const MANIFEST_JSON_MAX = 65_536;
const manifestJson = z.string().max(MANIFEST_JSON_MAX, 'The manifest is too long (64 KB at most)');
const oneSource = (v: { manifestUrl?: string | null; manifestJson?: string | null }) => !!v.manifestUrl !== !!v.manifestJson?.trim();
const ONE_SOURCE = 'Give the manifest\'s URL or paste the manifest, not both';

/**
 * Install request: the manifest's URL or the manifest itself (pasted), whether calls may reach the local network, and
 * the scopes approved (all by default).
 */
export const installPluginSchema = z.object({
  manifestUrl: httpUrl.nullable().optional(),
  manifestJson: manifestJson.nullable().optional(),
  allowLocalNetwork: z.boolean().nullable().optional(),
  scopes: z.array(z.enum(PLUGIN_SCOPES)).max(PLUGIN_SCOPES.length).nullable().optional(),
}).refine(oneSource, ONE_SOURCE);

export const previewPluginSchema = z.object({
  manifestUrl: httpUrl.nullable().optional(),
  manifestJson: manifestJson.nullable().optional(),
  allowLocalNetwork: z.boolean().nullable().optional(),
}).refine(oneSource, ONE_SOURCE);

/** Approving a waiting manifest: the scopes ticked (all it asks for by default). */
export const approvePluginSchema = z.object({
  scopes: z.array(z.enum(PLUGIN_SCOPES)).max(PLUGIN_SCOPES.length).nullable().optional(),
});

/** Check for an update: a plugin installed from a URL reads it again; one pasted gets its newer manifest pasted. */
export const checkPluginSchema = z.object({ manifestJson: manifestJson.nullable().optional() });

export const updatePluginSchema = z.object({
  status: z.enum(['active', 'paused']).nullable().optional(),
  allowLocalNetwork: z.boolean().nullable().optional(),
});

/** The host Nebulis calls; a manifest update that moves it needs the admin's approval again. */
export function hostOf(url: string | null | undefined): string | null {
  return url ? new URL(url).host.toLowerCase() : null;
}
