/**
 * Reference JSON Schemas for plugin authors, served without sign-in at `GET /api/v1/plugins/schema/<name>.json`:
 *
 * - `manifest`: the manifest a plugin publishes at its manifest URL;
 * - `panel`: what a panel path answers (`{ blocks }`);
 * - `action`: what an action path answers (`{ message?, blocks? }`).
 *
 * They are generated from the Zod schemas Nebulis validates with, so they cannot drift from it. A manifest may point
 * its `$schema` at this instance's URL to get completion and checks in an editor; Nebulis ignores the key.
 *
 * What JSON Schema can't say is left to Nebulis: unique ui ids and scopes, link and image rules beyond their pattern,
 * and unknown fields (accepted and dropped).
 */
import { z } from 'zod';
import { PLUGIN_SCOPES } from './scopes.js';
import { PLUGIN_API_VERSION, pluginManifestSchema } from './manifest.js';
import { PLUGIN_EVENTS } from './events.js';
import { ACTION_SLOTS, PLUGIN_SLOTS, actionResultSchema, panelSchema } from './ui.js';

export const PLUGIN_SCHEMA_NAMES = ['manifest', 'panel', 'action'] as const;
export type PluginSchemaName = typeof PLUGIN_SCHEMA_NAMES[number];

type JsonObject = Record<string, unknown>;

const TITLES: Record<PluginSchemaName, { title: string; description: string }> = {
  manifest: {
    title: `Nebulis plugin manifest (apiVersion ${PLUGIN_API_VERSION})`,
    description: 'Published by the plugin at its manifest URL. The admin reads it on the consent screen before installing.',
  },
  panel: {
    title: 'Nebulis plugin panel',
    description: 'What a panel path answers to GET ?objectId=…&date=…, within 3 s. Anything else shows "Plugin unavailable".',
  },
  action: {
    title: 'Nebulis plugin action result',
    description: 'What an action path answers to POST { objectId, date }, within 10 s.',
  },
};

/** Field descriptions, by JSON pointer under `properties`, shown by editors as hints. */
const MANIFEST_HINTS: Record<string, JsonObject> = {
  apiVersion: { description: 'The plugin API this manifest is written for. Only 1 exists.' },
  id: { description: 'Reverse-DNS, unique and stable.', examples: ['dev.example.night-watch'] },
  name: { description: 'Shown in Settings → Plugins and next to every panel.' },
  version: { description: 'The plugin\'s own version, free form.', examples: ['1.0.0'] },
  description: { description: 'One or two sentences on the consent screen.' },
  author: { description: 'A person or an organisation.' },
  homepage: { description: 'Where to read about the plugin: an http(s) URL.' },
  baseUrl: { description: 'Where Nebulis calls the plugin (health, events posted, panels, actions): an http(s) URL. Left out by a tool that only reads Nebulis with its key; then no health, no ui, and events (if any) with eventDelivery poll.' },
  health: { description: 'Path under baseUrl that answers 2xx when the plugin is up. Needs a baseUrl.', examples: ['/health'] },
  scopes: { description: 'The read access asked for, each with a one-line reason shown to the admin. The admin may untick any. Each scope once.' },
  events: {
    description: `Event types wanted. Names this Nebulis does not know are ignored, so a plugin can list newer ones. Known: ${PLUGIN_EVENTS.join(', ')}.`,
  },
  eventDelivery: { description: '`webhook` (the default): Nebulis posts each event, signed, to baseUrl + /events. `poll`: the plugin reads GET /api/v1/plugins/me/events.' },
  ui: {
    description: `Panels and actions in the web app. Slots this Nebulis knows: ${PLUGIN_SLOTS.join(', ')}. Others are kept and skipped. Each id once.`,
  },
  config: { description: 'Reserved for a settings form in a later version; not used yet.' },
};

const UI_ENTRY_HINTS: Record<string, JsonObject> = {
  id: { description: 'Unique within the plugin.', examples: ['night-report'] },
  slot: {
    description: `Where it shows. ${ACTION_SLOTS.join(', ')} holds actions (POST); every other slot holds panels (GET).`,
    examples: [...PLUGIN_SLOTS],
  },
  title: { description: 'Tab, panel or menu label. May be written in the user\'s language.' },
  path: { description: 'Path under baseUrl.', examples: ['/panels/night-report'] },
  role: { description: 'Actions only: who may run it. Left out or null: admins only.' },
};

function obj(v: unknown): JsonObject | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as JsonObject) : null;
}

function addHints(properties: unknown, hints: Record<string, JsonObject>): void {
  const props = obj(properties);
  if (!props) return;
  for (const [key, hint] of Object.entries(hints)) {
    const prop = obj(props[key]);
    if (prop) Object.assign(prop, hint);
  }
}

/** The object schema inside `anyOf: [X, null]`, or X itself. */
function nonNull(schema: unknown): JsonObject | null {
  const s = obj(schema);
  if (!s) return null;
  const anyOf = Array.isArray(s.anyOf) ? s.anyOf.map(obj).filter((x): x is JsonObject => !!x) : null;
  return anyOf?.find(x => x.type !== 'null') ?? s;
}

function generate(name: PluginSchemaName): JsonObject {
  const zodSchema = name === 'manifest' ? pluginManifestSchema : name === 'panel' ? panelSchema : actionResultSchema;
  // `input`: what the plugin may send (defaults and transforms are Nebulis's business). Refinements that JSON Schema
  // can't express are skipped rather than failing.
  const schema = z.toJSONSchema(zodSchema, { target: 'draft-7', io: 'input', unrepresentable: 'any' }) as JsonObject;
  const out: JsonObject = { $schema: schema.$schema, ...TITLES[name], ...schema };
  if (name === 'manifest') {
    const props = obj(out.properties);
    // Lets a manifest name this schema for editors. Nebulis drops the key.
    if (props) out.properties = { $schema: { type: 'string', description: 'This schema\'s URL, for editors. Ignored by Nebulis.' }, ...props };
    addHints(out.properties, MANIFEST_HINTS);
    const scopeItem = obj(obj(obj(out.properties)?.scopes)?.items);
    addHints(scopeItem?.properties, { scope: { description: `One of ${PLUGIN_SCOPES.join(', ')}.` }, reason: { description: 'Why the plugin needs it, in one line.' } });
    const uiItem = obj(nonNull(obj(out.properties)?.ui)?.items);
    addHints(uiItem?.properties, UI_ENTRY_HINTS);
  }
  return out;
}

const cache = new Map<PluginSchemaName, JsonObject>();

export function isPluginSchemaName(v: string): v is PluginSchemaName {
  return (PLUGIN_SCHEMA_NAMES as readonly string[]).includes(v);
}

/** The JSON Schema for `name`, built once. */
export function pluginJsonSchema(name: PluginSchemaName): JsonObject {
  let s = cache.get(name);
  if (!s) { s = generate(name); cache.set(name, s); }
  return s;
}
