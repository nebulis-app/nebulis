/**
 * Plugin panels and actions. A plugin shows up only in named slots of the web app, and only as
 * data: Nebulis asks it for a panel, checks the answer against a small block schema, and draws the blocks itself. No
 * plugin script, style or HTML ever reaches the page.
 *
 * - A panel: `GET baseUrl + path?objectId=…&date=…`. It has 3 s; a slow, failing or invalid answer is shown as
 *   "Plugin unavailable", and the page never waits for it.
 * - An action: `POST baseUrl + path` with `{ objectId, date }`. It has 10 s, and answers `{ message?, blocks? }`, shown
 *   as a toast or a panel. Only admins run actions, unless the manifest opens one to every signed-in user.
 *
 * Both calls go through the SSRF guard and are signed like events (`X-Nebulis-Signature`), so a plugin can tell they
 * come from its Nebulis. They carry no user: a plugin reads what it needs with its own key and scopes.
 */
import { z } from 'zod';
import type { UserRole } from '../types/userRole.js';
import { signPayload } from './delivery.js';
import type { PluginScope } from './scopes.js';
import { pluginRequest, PluginFetchError } from './ssrf.js';
import { pluginSecret, type Plugin } from './store.js';

export const PLUGIN_SLOTS = ['object.tab', 'observation.side', 'observation.actions', 'dashboard.card', 'planner.suggestions'] as const;
export type PluginSlot = (typeof PLUGIN_SLOTS)[number];

/** Slots that run something when clicked; the others show a panel. */
export const ACTION_SLOTS: readonly PluginSlot[] = ['observation.actions'];

/** What a plugin must be allowed to read to sit in a slot: the slot hands it an object or a night. */
export const SLOT_SCOPE: Readonly<Record<PluginSlot, PluginScope | null>> = {
  'object.tab': 'library:read',
  'observation.side': 'library:read',
  'observation.actions': 'library:read',
  'dashboard.card': null,
  'planner.suggestions': 'planner:read',
};

export const PANEL_TIMEOUT_MS = 3_000;
export const ACTION_TIMEOUT_MS = 10_000;
const PANEL_MAX_BYTES = 256 * 1024;
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** Raster only: an SVG can carry script. */
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;

export { uiEntrySchema, uiListSchema, type UiEntry } from './manifest.js';
import { uiListSchema, type UiEntry } from './manifest.js';

// ── Blocks ──────────────────────────────────────────────────────────────

const short = (max: number) => z.string().max(max);
const cell = z.union([z.string().max(300), z.number().finite(), z.boolean(), z.null()]);

/** A link: an http(s) address, or a page of this Nebulis (`/object/M31`). Nothing else (`javascript:`, `data:`…). */
const href = z.string().trim().max(2000).refine(
  v => /^https?:\/\/[^\s]+$/i.test(v) || /^\/(?!\/)[^\s\\]*$/.test(v),
  'A link must be an http(s) URL or a path of this Nebulis',
);

/** An image: a Nebulis API path (`/api/…`), or a path of the plugin, fetched through Nebulis (rewritten by `servePanel`). */
const imageSrc = z.string().trim().max(1000).regex(/^\/(?!\/)[^\s\\]*$/, 'An image must be a path: /api/… for Nebulis, any other for the plugin');

const leafBlocks = [
  z.object({ type: z.literal('markdown'), text: short(5000) }),
  z.object({ type: z.literal('keyValue'), items: z.array(z.object({ key: short(80), value: cell })).max(50) }),
  z.object({ type: z.literal('list'), items: z.array(short(300)).max(100), ordered: z.boolean().nullable().optional() }),
  z.object({
    type: z.literal('table'),
    columns: z.array(short(60)).min(1).max(12),
    rows: z.array(z.array(cell).max(12)).max(200),
  }),
  z.object({ type: z.literal('image'), src: imageSrc, alt: short(200), caption: short(200).nullable().optional() }),
  z.object({ type: z.literal('link'), label: short(120), href }),
] as const;

const leafBlock = z.discriminatedUnion('type', [...leafBlocks]);
/** A card groups blocks under a title; cards do not nest. */
const cardBlock = z.object({ type: z.literal('card'), title: short(120).nullable().optional(), blocks: z.array(leafBlock).max(30) });
export const blockSchema = z.discriminatedUnion('type', [...leafBlocks, cardBlock]);
export type PanelBlock = z.infer<typeof blockSchema>;

export const panelSchema = z.object({ blocks: z.array(blockSchema).max(30) });
export const actionResultSchema = z.object({
  /** Shown as a toast. */
  message: short(300).nullable().optional(),
  /** Shown as a panel under the menu, when given. */
  blocks: z.array(blockSchema).max(30).nullable().optional(),
});

// ── Entries a user sees ─────────────────────────────────────────────────

export function isPluginSlot(v: string): v is PluginSlot {
  return (PLUGIN_SLOTS as readonly string[]).includes(v);
}

/** The plugin's ui entries Nebulis can show: a known slot, and a scope that covers it. */
export function uiEntries(plugin: Pick<Plugin, 'manifest' | 'scopes'>): Array<UiEntry & { slot: PluginSlot }> {
  // Nothing to fetch panels from without a baseUrl (manifest.ts refuses ui entries then; this is the second lock).
  if (!plugin.manifest.baseUrl) return [];
  const parsed = uiListSchema.safeParse(plugin.manifest.ui ?? []);
  if (!parsed.success) return [];
  return parsed.data.filter((e): e is UiEntry & { slot: PluginSlot } => {
    if (!isPluginSlot(e.slot)) return false;
    const scope = SLOT_SCOPE[e.slot];
    return scope === null || plugin.scopes.includes(scope);
  });
}

export function canRun(entry: Pick<UiEntry, 'role'>, role: UserRole | undefined): boolean {
  if (role === 'admin') return true;
  return entry.role === 'viewer' && role === 'viewer';
}

export interface SlotEntry {
  pluginId: string;
  pluginName: string;
  id: string;
  slot: PluginSlot;
  title: string;
  kind: 'panel' | 'action';
  /** Actions: whether this user may run it. Panels: always true. */
  allowed: boolean;
}

export function slotEntries(plugins: Plugin[], role: UserRole | undefined): SlotEntry[] {
  return plugins.filter(p => p.status === 'active').flatMap(p => uiEntries(p).map(e => {
    const kind = ACTION_SLOTS.includes(e.slot) ? 'action' as const : 'panel' as const;
    return { pluginId: p.id, pluginName: p.name, id: e.id, slot: e.slot, title: e.title, kind, allowed: kind === 'panel' || canRun(e, role) };
  }));
}

// ── Calling the plugin ──────────────────────────────────────────────────

export interface PanelContext { objectId?: string | null; date?: string | null }

/** Turns the plugin's own image paths into Nebulis's proxy, so the page only ever loads images from Nebulis. */
export function rewriteImages(blocks: PanelBlock[], pluginId: string): PanelBlock[] {
  const fix = (src: string) => src.startsWith('/api/') ? src : `/api/plugins/${encodeURIComponent(pluginId)}/image?path=${encodeURIComponent(src)}`;
  return blocks.map(b => {
    if (b.type === 'image') return { ...b, src: fix(b.src) };
    if (b.type === 'card') return { ...b, blocks: b.blocks.map(c => c.type === 'image' ? { ...c, src: fix(c.src) } : c) };
    return b;
  });
}

function joinUrl(baseUrl: string, p: string, query?: URLSearchParams): string {
  const url = `${baseUrl.replace(/\/+$/, '')}${p}`;
  const q = query?.toString();
  return q ? `${url}${url.includes('?') ? '&' : '?'}${q}` : url;
}

function signed(plugin: Plugin, body: string): Record<string, string> {
  const secret = pluginSecret(plugin.id);
  return secret ? { 'X-Nebulis-Signature': signPayload(secret, body, Math.floor(Date.now() / 1000)) } : {};
}

export type PanelOutcome = { available: true; blocks: PanelBlock[] } | { available: false; reason: string };

function reasonOf(err: unknown): string {
  if (err instanceof PluginFetchError) return err.code === 'TIMEOUT' ? 'timeout' : err.code.toLowerCase();
  return 'unreachable';
}

function parseJson(buf: Buffer): unknown {
  try { return JSON.parse(buf.toString('utf8')); } catch { return undefined; }
}

/** Asks the plugin for a panel. Never throws: anything but a valid answer within 3 s is "unavailable". */
export async function fetchPanel(plugin: Plugin, entry: UiEntry, ctx: PanelContext): Promise<PanelOutcome> {
  const query = new URLSearchParams();
  if (ctx.objectId) query.set('objectId', ctx.objectId);
  if (ctx.date) query.set('date', ctx.date);
  if (!plugin.manifest.baseUrl) return { available: false, reason: 'no baseUrl' };
  const url = joinUrl(plugin.manifest.baseUrl, entry.path, query);
  try {
    const res = await pluginRequest(url, {
      allowLocalNetwork: plugin.allowLocalNetwork, timeoutMs: PANEL_TIMEOUT_MS, maxBytes: PANEL_MAX_BYTES,
      headers: signed(plugin, ''),
    });
    if (res.status < 200 || res.status >= 300) return { available: false, reason: `status ${res.status}` };
    const parsed = panelSchema.safeParse(parseJson(res.body));
    if (!parsed.success) return { available: false, reason: 'invalid' };
    return { available: true, blocks: rewriteImages(parsed.data.blocks, plugin.id) };
  } catch (err) {
    return { available: false, reason: reasonOf(err) };
  }
}

export type ActionOutcome =
  | { ok: true; message: string | null; blocks: PanelBlock[] | null }
  | { ok: false; reason: string };

/** Runs an action. Never throws. */
export async function runAction(plugin: Plugin, entry: UiEntry, ctx: PanelContext): Promise<ActionOutcome> {
  const body = JSON.stringify({ objectId: ctx.objectId ?? null, date: ctx.date ?? null });
  const baseUrl = plugin.manifest.baseUrl;
  if (!baseUrl) return { ok: false, reason: 'no baseUrl' };
  try {
    const res = await pluginRequest(joinUrl(baseUrl, entry.path), {
      allowLocalNetwork: plugin.allowLocalNetwork, timeoutMs: ACTION_TIMEOUT_MS, maxBytes: PANEL_MAX_BYTES,
      method: 'POST', body, headers: { 'Content-Type': 'application/json', ...signed(plugin, body) },
    });
    if (res.status < 200 || res.status >= 300) return { ok: false, reason: `status ${res.status}` };
    const json = res.body.length ? parseJson(res.body) : {};
    const parsed = actionResultSchema.safeParse(json);
    if (!parsed.success) return { ok: false, reason: 'invalid' };
    const blocks = parsed.data.blocks ? rewriteImages(parsed.data.blocks, plugin.id) : null;
    return { ok: true, message: parsed.data.message ?? null, blocks };
  } catch (err) {
    return { ok: false, reason: reasonOf(err) };
  }
}

export function isImageType(contentType: string): boolean {
  const base = contentType.split(';')[0].trim().toLowerCase();
  return (IMAGE_TYPES as readonly string[]).includes(base);
}

/** Fetches one image of the plugin, for the proxy. Raster types only, 5 MB at most. */
export async function fetchPluginImage(plugin: Plugin, p: string): Promise<{ type: string; body: Buffer } | null> {
  const baseUrl = plugin.manifest.baseUrl;
  if (!baseUrl || !/^\/(?!\/)[^\s\\]*$/.test(p) || p.length > 1000) return null;
  try {
    const res = await pluginRequest(joinUrl(baseUrl, p), {
      allowLocalNetwork: plugin.allowLocalNetwork, timeoutMs: ACTION_TIMEOUT_MS, maxBytes: IMAGE_MAX_BYTES,
      headers: { Accept: IMAGE_TYPES.join(', '), ...signed(plugin, '') },
    });
    if (res.status !== 200 || !isImageType(res.contentType)) return null;
    return { type: res.contentType.split(';')[0].trim().toLowerCase(), body: res.body };
  } catch {
    return null;
  }
}
