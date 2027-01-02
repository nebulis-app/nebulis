/**
 * Saved Home dashboards. The board always works on one layout (`nebulis-home-layout-v2`, as before). A dashboard is a
 * named layout to open it from, and `active` says which one the board came from, so the page can tell when it has been
 * changed. Built-in dashboards ship with the app and never change; a user's own are kept in one per-user setting.
 *
 * Layouts are stored as [type, w, h] triples to keep ten of them well inside the 20,000 characters a setting may hold.
 */
import { removeUiSetting, setUiSetting } from '../../lib/uiSettings';
import { isSeestarKind } from '../../lib/telescopePresets';
import type { TelescopeKind } from '../../lib/api/telescopes';
import {
  BUILT_IN_DASHBOARD_LAYOUTS, HOME_LAYOUT_KEY, cloneHomeLayout, hasStoredHomeLayout, loadHomeLayout, sameLayout, sanitizeHomeLayout, saveHomeLayout, storedHomeLayout,
  type BuiltInDashboardId, type PlacedHomeWidget,
} from './homeWidgets';

export const HOME_DASHBOARDS_KEY = 'nebulis-home-dashboards-v1';
export const HOME_DASHBOARDS_MAX = 10;
export const DASHBOARD_NAME_MAX = 40;

export const BUILT_IN_DASHBOARD_IDS: BuiltInDashboardId[] = ['tonight', 'photo', 'imaging'];

export interface SavedDashboard {
  id: string;
  name: string;
  layout: PlacedHomeWidget[];
}

export interface DashboardState {
  /** A built-in id, a saved dashboard's id, or null for a layout that came from neither. */
  active: string | null;
  saved: SavedDashboard[];
}

/** True when Control can drive a configured telescope: only a Seestar for now. */
export function hasControlScope(telescopes: { kind: TelescopeKind; configured: boolean }[]): boolean {
  return telescopes.some(s => s.configured && isSeestarKind(s.kind));
}

/**
 * The built-ins to offer. Telescope is built around Control, so it needs a configured Seestar. `undefined` means the telescopes
 * are not known yet, and nothing is hidden until they are.
 */
export function availableBuiltInDashboards(controlScope: boolean | undefined): BuiltInDashboardId[] {
  return controlScope === false ? BUILT_IN_DASHBOARD_IDS.filter(id => id !== 'imaging') : BUILT_IN_DASHBOARD_IDS;
}

export const isBuiltInDashboard = (id: string | null): id is BuiltInDashboardId =>
  id !== null && (BUILT_IN_DASHBOARD_IDS as string[]).includes(id);

/** The layout a dashboard opens with, or null when the id names nothing. */
export function dashboardLayout(state: DashboardState, id: string | null): PlacedHomeWidget[] | null {
  if (id === null) return null;
  if (isBuiltInDashboard(id)) return cloneHomeLayout(BUILT_IN_DASHBOARD_LAYOUTS[id]);
  const found = state.saved.find(d => d.id === id);
  return found ? cloneHomeLayout(found.layout) : null;
}

/** True when the board no longer matches the dashboard it came from. A board from no dashboard is not "modified". */
export function isModified(state: DashboardState, layout: PlacedHomeWidget[]): boolean {
  const base = dashboardLayout(state, state.active);
  return base !== null && !sameLayout(base, layout);
}

export function cleanDashboardName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, DASHBOARD_NAME_MAX);
}

/** Whether `name` is already taken by a saved dashboard (case ignored), other than the one with id `except`. */
export function nameTaken(state: DashboardState, name: string, except?: string): boolean {
  const wanted = cleanDashboardName(name).toLowerCase();
  return state.saved.some(d => d.id !== except && d.name.toLowerCase() === wanted);
}

/** `name` as it would be stored, or null when it is blank or taken. */
export function usableDashboardName(state: DashboardState, name: string, except?: string): string | null {
  const clean = cleanDashboardName(name);
  return clean && !nameTaken(state, clean, except) ? clean : null;
}

/** `name`, or `name 2`, `name 3`… when a saved dashboard already has it. */
export function unusedName(state: DashboardState, name: string): string {
  let candidate = cleanDashboardName(name);
  for (let n = 2; nameTaken(state, candidate); n += 1) {
    const suffix = ` ${n}`;
    candidate = `${cleanDashboardName(name).slice(0, DASHBOARD_NAME_MAX - suffix.length).trimEnd()}${suffix}`;
  }
  return candidate;
}

export function newDashboardId(): string {
  return `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function addDashboard(state: DashboardState, name: string, layout: PlacedHomeWidget[]): DashboardState {
  const id = newDashboardId();
  return { active: id, saved: [...state.saved, { id, name: cleanDashboardName(name), layout: cloneHomeLayout(layout) }] };
}

/** Adds a copy of `id` and opens it. Unchanged when `id` names nothing or there is no room. */
export function duplicateDashboard(state: DashboardState, id: string, name: string): DashboardState {
  const layout = dashboardLayout(state, id);
  if (!layout || state.saved.length >= HOME_DASHBOARDS_MAX) return state;
  return addDashboard(state, name, layout);
}

export function overwriteDashboard(state: DashboardState, id: string, layout: PlacedHomeWidget[]): DashboardState {
  return { ...state, saved: state.saved.map(d => (d.id === id ? { ...d, layout: cloneHomeLayout(layout) } : d)) };
}

export function renameDashboard(state: DashboardState, id: string, name: string): DashboardState {
  return { ...state, saved: state.saved.map(d => (d.id === id ? { ...d, name: cleanDashboardName(name) } : d)) };
}

/** Removes a saved dashboard. It does not choose a new active dashboard: the page does (it returns to Tonight). */
export function deleteDashboard(state: DashboardState, id: string): DashboardState {
  return { active: state.active === id ? null : state.active, saved: state.saved.filter(d => d.id !== id) };
}

/** What Done has to do: just close, save over the open dashboard, ask what to call a copy, or say there is no room for one. */
export type DoneAction = 'close' | 'save' | 'name' | 'full';

/** `start` is the board as it was when editing began. */
export function doneAction(state: DashboardState, layout: PlacedHomeWidget[], start: PlacedHomeWidget[]): DoneAction {
  if (state.saved.some(d => d.id === state.active)) return isModified(state, layout) ? 'save' : 'close';
  if (sameLayout(layout, start)) return 'close';
  if (state.active !== null && !isModified(state, layout)) return 'close';
  return state.saved.length < HOME_DASHBOARDS_MAX ? 'name' : 'full';
}

/**
 * Gives a board that differs from its dashboard a home, once, at page load: an older version left changes unsaved, and so does
 * leaving in the middle of editing. With ten saved there is nowhere to put a copy, so the board stays as it is.
 */
export function settleDashboards(
  state: DashboardState, layout: PlacedHomeWidget[], copyName: (id: BuiltInDashboardId | null) => string,
): DashboardState {
  const { active } = state;
  if (active === null) {
    const builtIn = BUILT_IN_DASHBOARD_IDS.find(id => sameLayout(BUILT_IN_DASHBOARD_LAYOUTS[id], layout));
    if (builtIn) return { ...state, active: builtIn };
  } else {
    if (!isModified(state, layout)) return state;
    if (!isBuiltInDashboard(active)) return overwriteDashboard(state, active, layout);
  }
  if (state.saved.length >= HOME_DASHBOARDS_MAX) return state;
  return addDashboard(state, unusedName(state, copyName(active)), layout);
}

type Stored = { a?: unknown; s?: unknown };

export function serializeDashboards(state: DashboardState): string {
  return JSON.stringify({
    a: state.active,
    s: state.saved.map(d => ({ i: d.id, n: d.name, l: d.layout.map(w => [w.type, w.size.w, w.size.h]) })),
  });
}

/** Reads a stored value. Anything unusable is dropped: unknown widgets, odd sizes, repeated ids, a seventeenth dashboard. */
export function parseDashboards(raw: string | null): DashboardState {
  const empty: DashboardState = { active: null, saved: [] };
  if (!raw) return empty;
  let parsed: Stored;
  try { parsed = JSON.parse(raw) as Stored; } catch { return empty; }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.s)) return empty;
  const saved: SavedDashboard[] = [];
  for (const item of parsed.s as unknown[]) {
    if (saved.length >= HOME_DASHBOARDS_MAX) break;
    if (!item || typeof item !== 'object') continue;
    const { i, n, l } = item as { i?: unknown; n?: unknown; l?: unknown };
    if (typeof i !== 'string' || !i || typeof n !== 'string' || !Array.isArray(l)) continue;
    if (saved.some(d => d.id === i) || isBuiltInDashboard(i)) continue;
    const name = cleanDashboardName(n);
    if (!name) continue;
    const layout = sanitizeHomeLayout(l.map(row => (Array.isArray(row) ? { type: row[0], size: { w: row[1], h: row[2] } } : null)));
    if (!layout) continue;
    saved.push({ id: i, name, layout });
  }
  const active = typeof parsed.a === 'string' && (isBuiltInDashboard(parsed.a) || saved.some(d => d.id === parsed.a)) ? parsed.a : null;
  return { active, saved };
}

/**
 * The state at page load. A person who arranged the board before dashboards existed has a layout but no dashboards: it is kept
 * as a dashboard of their own, named `migratedName`, unless it is one of the built-in layouts exactly.
 */
export function loadDashboardState(layout: PlacedHomeWidget[], hasStoredLayout: boolean, migratedName: string): DashboardState {
  let raw: string | null = null;
  try { raw = localStorage.getItem(HOME_DASHBOARDS_KEY); } catch { /* storage blocked */ }
  if (raw !== null) return parseDashboards(raw);
  if (!hasStoredLayout) return { active: 'tonight', saved: [] };
  const builtIn = BUILT_IN_DASHBOARD_IDS.find(id => sameLayout(BUILT_IN_DASHBOARD_LAYOUTS[id], layout));
  if (builtIn) return { active: builtIn, saved: [] };
  return addDashboard({ active: null, saved: [] }, migratedName, layout);
}

export function saveDashboardState(state: DashboardState): void {
  try { setUiSetting(HOME_DASHBOARDS_KEY, serializeDashboards(state)); } catch { /* the choice just won't persist */ }
}

/**
 * The board and its dashboards at page load, with changes nobody saved settled (`settleDashboards`). An untouched built-in has no
 * stored layout, so it opens as this version ships it.
 */
export function loadHomeBoard(
  migratedName: string, copyName: (id: BuiltInDashboardId | null) => string,
): { layout: PlacedHomeWidget[]; dashboards: DashboardState } {
  const first = loadHomeLayout();
  const stored = storedHomeLayout();
  const dashboards = loadDashboardState(first, hasStoredHomeLayout(), migratedName);
  const opened = dashboardLayout(dashboards, dashboards.active);
  // Nothing readable is stored, so `first` is only a stand-in and must not be saved over a dashboard.
  if (!stored) return { layout: opened ?? first, dashboards: opened ? dashboards : settleDashboards(dashboards, first, copyName) };
  if (opened && isBuiltInDashboard(dashboards.active)) {
    // The server keeps no board for an untouched built-in, so a second browser can still hold the one it showed last. That board is
    // another dashboard's, not a change to this one, and would come back as a copy on every switch between the two.
    const elsewhere = [...BUILT_IN_DASHBOARD_IDS.map(id => BUILT_IN_DASHBOARD_LAYOUTS[id]), ...dashboards.saved.map(d => d.layout)];
    if (elsewhere.some(other => sameLayout(other, first))) return { layout: opened, dashboards };
    return { layout: first, dashboards: settleDashboards(dashboards, first, copyName) };
  }
  // A dashboard of the user's own keeps the board exactly as stored, without the default's upgrade in loadHomeLayout.
  const board = opened ? stored : first;
  return { layout: board, dashboards: settleDashboards(dashboards, board, copyName) };
}

/** Stores the board, except while it is a built-in as shipped: a copy of that would freeze it at today's version. */
export function saveHomeBoard(layout: PlacedHomeWidget[], state: DashboardState): void {
  if (isBuiltInDashboard(state.active) && !isModified(state, layout)) {
    if (hasStoredHomeLayout()) removeUiSetting(HOME_LAYOUT_KEY);
    return;
  }
  saveHomeLayout(layout);
}
