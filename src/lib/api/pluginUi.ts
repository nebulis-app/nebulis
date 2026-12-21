import { fetchJSON } from './client';

/** Plugin panels and actions (server/lib/plugins/ui.ts). The blocks are checked on the server; the page draws them. */

export type PluginSlot = 'object.tab' | 'observation.side' | 'observation.actions' | 'dashboard.card' | 'planner.suggestions';

export interface PluginSlotEntry {
  pluginId: string;
  pluginName: string;
  id: string;
  slot: PluginSlot;
  title: string;
  kind: 'panel' | 'action';
  allowed: boolean;
}

export type PluginCell = string | number | boolean | null;
type Leaf =
  | { type: 'markdown'; text: string }
  | { type: 'keyValue'; items: { key: string; value: PluginCell }[] }
  | { type: 'list'; items: string[]; ordered?: boolean | null }
  | { type: 'table'; columns: string[]; rows: PluginCell[][] }
  | { type: 'image'; src: string; alt: string; caption?: string | null }
  | { type: 'link'; label: string; href: string };
export type PluginBlock = Leaf | { type: 'card'; title?: string | null; blocks: Leaf[] };

export type PluginPanel = { available: true; blocks: PluginBlock[] } | { available: false; reason: string };
export type PluginActionResult = { ok: true; message: string | null; blocks: PluginBlock[] | null } | { ok: false; reason: string };

export interface PluginContext { objectId?: string | null; date?: string | null }

export const PLUGIN_UI_QUERY_KEY = ['plugins', 'ui'] as const;

export const getPluginSlots = () => fetchJSON<PluginSlotEntry[]>('/plugins/ui');

const entryPath = (e: Pick<PluginSlotEntry, 'pluginId' | 'id'>) => `/plugins/${encodeURIComponent(e.pluginId)}/ui/${encodeURIComponent(e.id)}`;

export function getPluginPanel(e: Pick<PluginSlotEntry, 'pluginId' | 'id'>, ctx: PluginContext): Promise<PluginPanel> {
  const q = new URLSearchParams();
  if (ctx.objectId) q.set('objectId', ctx.objectId);
  if (ctx.date) q.set('date', ctx.date);
  const qs = q.toString();
  return fetchJSON<PluginPanel>(`${entryPath(e)}${qs ? `?${qs}` : ''}`);
}

export const runPluginAction = (e: Pick<PluginSlotEntry, 'pluginId' | 'id'>, ctx: PluginContext) =>
  fetchJSON<PluginActionResult>(entryPath(e), { method: 'POST', body: JSON.stringify({ objectId: ctx.objectId ?? null, date: ctx.date ?? null }) });
