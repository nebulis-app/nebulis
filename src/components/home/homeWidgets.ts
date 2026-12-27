import {
  Activity,
  BookOpen,
  CalendarRange,
  Clock,
  CloudMoon,
  Crosshair,
  Database,
  Gamepad2,
  HardDrive,
  Images,
  Layers,
  Image,
  LayoutGrid,
  Lightbulb,
  Table2,
  MoonStar,
  Satellite,
  Sparkles,
  Telescope,
  Wand2,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { setUiSetting } from '../../lib/uiSettings';

export type HomeWidgetType =
  | 'forecast'
  | 'bestWindow'
  | 'timeline'
  | 'shoot'
  | 'weather'
  | 'spotlight'
  | 'lastNight'
  | 'processing'
  | 'catalog'
  | 'health'
  | 'events'
  | 'recent'
  | 'moon'
  | 'suggested'
  | 'iss'
  | 'storage'
  | 'backup'
  | 'lightPollution'
  | 'hourly'
  | 'targetGrid'
  | 'control'
  | 'rigCare';

export interface WidgetSize {
  w: number;
  h: number;
}

export interface HomeWidgetDef {
  type: HomeWidgetType;
  /** i18n key under the `home` namespace. */
  titleKey: string;
  icon: LucideIcon;
  sizes: WidgetSize[];
  defaultSize: WidgetSize;
}

export interface PlacedHomeWidget {
  type: HomeWidgetType;
  size: WidgetSize;
}

/** Persisted through the existing per-user UI settings (`PATCH /preferences/ui`). */
export const HOME_LAYOUT_KEY = 'nebulis-home-layout-v2';
/** One of each. */
export const HOME_MAX_WIDGETS = 22;

/** The sizes of a widget whose body has a layout for a small tile. */
const SMALL_SIZES: WidgetSize[] = [
  { w: 2, h: 1 },
  { w: 3, h: 1 },
  { w: 2, h: 2 },
  { w: 3, h: 2 },
];

export const HOME_WIDGETS: Record<HomeWidgetType, HomeWidgetDef> = {
  forecast: {
    type: 'forecast',
    titleKey: 'widgets.forecast.title',
    icon: Telescope,
    sizes: [
      { w: 4, h: 2 },
      { w: 6, h: 2 },
      { w: 8, h: 2 },
      { w: 9, h: 2 },
      { w: 12, h: 2 },
    ],
    defaultSize: { w: 6, h: 2 },
  },
  bestWindow: {
    type: 'bestWindow',
    titleKey: 'widgets.bestWindow.title',
    icon: Clock,
    sizes: [...SMALL_SIZES, { w: 4, h: 2 }],
    defaultSize: { w: 3, h: 2 },
  },
  timeline: {
    type: 'timeline',
    titleKey: 'widgets.timeline.title',
    icon: CalendarRange,
    sizes: [
      { w: 6, h: 1 },
      { w: 8, h: 1 },
      { w: 12, h: 1 },
    ],
    defaultSize: { w: 12, h: 1 },
  },
  shoot: {
    type: 'shoot',
    titleKey: 'widgets.shoot.title',
    icon: Crosshair,
    sizes: [
      { w: 4, h: 3 },
      { w: 6, h: 3 },
      { w: 8, h: 3 },
      { w: 4, h: 5 },
      { w: 6, h: 4 },
      { w: 6, h: 5 },
    ],
    defaultSize: { w: 6, h: 3 },
  },
  weather: {
    type: 'weather',
    titleKey: 'widgets.weather.title',
    icon: CloudMoon,
    sizes: [
      { w: 3, h: 3 },
      { w: 4, h: 3 },
      { w: 6, h: 3 },
    ],
    defaultSize: { w: 3, h: 3 },
  },
  spotlight: {
    type: 'spotlight',
    titleKey: 'widgets.spotlight.title',
    icon: Image,
    sizes: [
      { w: 3, h: 3 },
      { w: 4, h: 3 },
      { w: 6, h: 3 },
    ],
    defaultSize: { w: 3, h: 3 },
  },
  lastNight: {
    type: 'lastNight',
    titleKey: 'widgets.lastNight.title',
    icon: MoonStar,
    sizes: [...SMALL_SIZES, { w: 4, h: 2 }, { w: 6, h: 2 }],
    defaultSize: { w: 4, h: 2 },
  },
  processing: {
    type: 'processing',
    titleKey: 'widgets.processing.title',
    icon: Layers,
    sizes: [...SMALL_SIZES, { w: 4, h: 2 }, { w: 6, h: 2 }],
    defaultSize: { w: 4, h: 2 },
  },
  catalog: {
    type: 'catalog',
    titleKey: 'widgets.catalog.title',
    icon: BookOpen,
    sizes: [...SMALL_SIZES, { w: 4, h: 2 }, { w: 6, h: 2 }],
    defaultSize: { w: 4, h: 2 },
  },
  health: {
    type: 'health',
    titleKey: 'widgets.health.title',
    icon: Activity,
    sizes: [
      { w: 3, h: 2 },
      { w: 4, h: 2 },
      { w: 6, h: 1 },
      { w: 8, h: 1 },
      { w: 12, h: 1 },
    ],
    defaultSize: { w: 3, h: 2 },
  },
  events: {
    type: 'events',
    titleKey: 'widgets.events.title',
    icon: Sparkles,
    sizes: [...SMALL_SIZES, { w: 4, h: 2 }, { w: 6, h: 2 }],
    defaultSize: { w: 4, h: 2 },
  },
  recent: {
    type: 'recent',
    titleKey: 'widgets.recent.title',
    icon: Images,
    sizes: [
      { w: 5, h: 2 },
      { w: 6, h: 2 },
      { w: 8, h: 2 },
    ],
    defaultSize: { w: 5, h: 2 },
  },
  moon: {
    type: 'moon',
    titleKey: 'widgets.moon.title',
    icon: MoonStar,
    sizes: [
      { w: 2, h: 2 },
      { w: 3, h: 2 },
      { w: 4, h: 2 },
      { w: 3, h: 3 },
      { w: 4, h: 3 },
    ],
    defaultSize: { w: 3, h: 2 },
  },
  suggested: {
    type: 'suggested',
    titleKey: 'widgets.suggested.title',
    icon: Wand2,
    sizes: [...SMALL_SIZES, { w: 4, h: 2 }, { w: 6, h: 2 }],
    defaultSize: { w: 4, h: 2 },
  },
  iss: {
    type: 'iss',
    titleKey: 'widgets.iss.title',
    icon: Satellite,
    sizes: [
      { w: 2, h: 1 },
      { w: 3, h: 1 },
      { w: 4, h: 1 },
    ],
    defaultSize: { w: 3, h: 1 },
  },
  storage: {
    type: 'storage',
    titleKey: 'widgets.storage.title',
    icon: HardDrive,
    sizes: [
      { w: 2, h: 1 },
      { w: 3, h: 1 },
      { w: 4, h: 1 },
    ],
    defaultSize: { w: 3, h: 1 },
  },
  backup: {
    type: 'backup',
    titleKey: 'widgets.backup.title',
    icon: Database,
    sizes: [
      { w: 2, h: 1 },
      { w: 3, h: 1 },
      { w: 4, h: 1 },
      { w: 12, h: 1 },
    ],
    defaultSize: { w: 3, h: 1 },
  },
  lightPollution: {
    type: 'lightPollution',
    titleKey: 'widgets.lightPollution.title',
    icon: Lightbulb,
    sizes: [
      { w: 3, h: 1 },
      { w: 4, h: 1 },
      { w: 3, h: 2 },
      { w: 4, h: 2 },
    ],
    defaultSize: { w: 3, h: 2 },
  },
  hourly: {
    type: 'hourly',
    titleKey: 'widgets.hourly.title',
    icon: Table2,
    sizes: [
      { w: 6, h: 4 },
      { w: 8, h: 4 },
      { w: 12, h: 4 },
      { w: 12, h: 6 },
    ],
    defaultSize: { w: 12, h: 4 },
  },
  targetGrid: {
    type: 'targetGrid',
    titleKey: 'widgets.targetGrid.title',
    icon: LayoutGrid,
    sizes: [
      { w: 6, h: 5 },
      { w: 8, h: 5 },
      { w: 12, h: 5 },
      { w: 12, h: 6 },
    ],
    defaultSize: { w: 12, h: 5 },
  },
  control: {
    type: 'control',
    titleKey: 'widgets.control.title',
    icon: Gamepad2,
    sizes: [
      { w: 3, h: 2 },
      { w: 4, h: 2 },
      { w: 6, h: 2 },
      { w: 4, h: 3 },
      { w: 6, h: 3 },
    ],
    defaultSize: { w: 4, h: 2 },
  },
  rigCare: {
    type: 'rigCare',
    titleKey: 'widgets.rigCare.title',
    icon: Wrench,
    sizes: [
      { w: 3, h: 2 },
      { w: 4, h: 2 },
      { w: 6, h: 2 },
      { w: 4, h: 3 },
    ],
    defaultSize: { w: 4, h: 2 },
  },
};

export const HOME_WIDGET_LIST = Object.values(HOME_WIDGETS);

const place = (type: HomeWidgetType, w: number, h: number): PlacedHomeWidget => ({
  type,
  size: { w, h },
});

export type BuiltInDashboardId = 'tonight' | 'photo' | 'imaging';

/** The dashboards every install ships with. They cannot be edited; a change is saved as a dashboard of the user's own. */
export const BUILT_IN_DASHBOARD_LAYOUTS: Record<BuiltInDashboardId, PlacedHomeWidget[]> = {
  // Tonight: is tonight worth it and what to shoot. Sky and planning only, so it needs no telescope and no library.
  tonight: [
    // Says when the next clear night is itself, so Next clear night is not placed beside it.
    place('forecast', 9, 2),
    place('moon', 3, 2),
    place('timeline', 12, 1),
    place('shoot', 6, 3),
    place('weather', 3, 3),
    place('lightPollution', 3, 2),
    place('iss', 3, 1),
    place('events', 6, 2),
    place('suggested', 6, 2),
  ],
  // Gallery: the pictures and what is waiting to become one. Library only: no sky, and no telescope beyond the health strip.
  photo: [
    place('spotlight', 6, 3),
    place('processing', 6, 2),
    place('health', 6, 1),
    place('recent', 8, 2),
    place('catalog', 4, 2),
  ],
  // Telescope: the scope now, how the rig is holding up, and what is worth pointing it at. Offered with a configured Seestar.
  imaging: [
    place('control', 6, 2),
    place('rigCare', 6, 2),
    place('timeline', 12, 1),
    place('shoot', 6, 3),
    place('moon', 3, 3),
    place('weather', 3, 3),
    place('lastNight', 4, 2),
    place('recent', 8, 2),
    place('health', 12, 1),
  ],
};

/** Tonight as it first shipped, with Next clear night in a card of its own. A board that still is exactly this follows the
 *  built-in dashboard; one that anybody arranged is left alone. */
const FIRST_TONIGHT_LAYOUT: PlacedHomeWidget[] = [
  place('forecast', 6, 2),
  place('bestWindow', 3, 2),
  ...BUILT_IN_DASHBOARD_LAYOUTS.tonight.slice(1),
];

export function sameLayout(a: PlacedHomeWidget[], b: PlacedHomeWidget[]): boolean {
  return a.length === b.length && a.every((w, i) => w.type === b[i].type && w.size.w === b[i].size.w && w.size.h === b[i].size.h);
}

export const HOME_DEFAULT_LAYOUT: PlacedHomeWidget[] = BUILT_IN_DASHBOARD_LAYOUTS.tonight;

/** Widgets worked out for the observing location. Without one, Home shows a single panel in their place. */
const NEEDS_LOCATION: ReadonlySet<HomeWidgetType> = new Set<HomeWidgetType>([
  'forecast', 'bestWindow', 'timeline', 'shoot', 'weather', 'events', 'moon', 'suggested', 'iss', 'lightPollution', 'hourly', 'targetGrid',
]);

export function needsLocation(type: HomeWidgetType): boolean {
  return NEEDS_LOCATION.has(type);
}

export function widgetsWithoutLocation(layout: PlacedHomeWidget[]): PlacedHomeWidget[] {
  return layout.filter(w => !NEEDS_LOCATION.has(w.type));
}

export function cloneHomeLayout(layout: PlacedHomeWidget[]): PlacedHomeWidget[] {
  return layout.map(w => ({ ...w, size: { ...w.size } }));
}

/** Drops unknown widget types and duplicate placements, and snaps every size back to one the widget offers. */
export function sanitizeHomeLayout(input: unknown): PlacedHomeWidget[] | null {
  if (!Array.isArray(input)) return null;
  const out: PlacedHomeWidget[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const type = (item as { type?: unknown }).type;
    if (typeof type !== 'string' || !(type in HOME_WIDGETS)) continue;
    const widgetType = type as HomeWidgetType;
    if (out.some(w => w.type === widgetType)) continue;
    const def = HOME_WIDGETS[widgetType];
    const raw = (item as { size?: { w?: unknown; h?: unknown } }).size;
    const w = Number(raw?.w);
    const h = Number(raw?.h);
    const size = def.sizes.find(s => s.w === w && s.h === h) ?? def.defaultSize;
    out.push({ type: widgetType, size: { ...size } });
    if (out.length >= HOME_MAX_WIDGETS) break;
  }
  return out;
}

export function loadHomeLayout(): PlacedHomeWidget[] {
  if (typeof window === 'undefined') return cloneHomeLayout(HOME_DEFAULT_LAYOUT);
  try {
    const raw = localStorage.getItem(HOME_LAYOUT_KEY);
    if (!raw) return cloneHomeLayout(HOME_DEFAULT_LAYOUT);
    const parsed: unknown = JSON.parse(raw);
    const layout = sanitizeHomeLayout(parsed);
    return layout && !sameLayout(layout, FIRST_TONIGHT_LAYOUT) ? layout : cloneHomeLayout(HOME_DEFAULT_LAYOUT);
  } catch {
    return cloneHomeLayout(HOME_DEFAULT_LAYOUT);
  }
}

/** Whether this browser holds a layout the person arranged (or the server's copy of one), as opposed to the shipped default. */
export function hasStoredHomeLayout(): boolean {
  try { return localStorage.getItem(HOME_LAYOUT_KEY) !== null; } catch { return false; }
}

export function saveHomeLayout(layout: PlacedHomeWidget[]): void {
  try {
    setUiSetting(HOME_LAYOUT_KEY, JSON.stringify(layout));
  } catch {
    /* storage unavailable: the board still works for this visit */
  }
}

/** Tonight's seeing on 7Timer's 1 (best) to 5 scale, or null with no readings. */
export function averageSeeing(hours: { seeing?: number | null }[]): number | null {
  const values = hours.map(h => h.seeing).filter((v): v is number => v != null);
  if (!values.length) return null;
  return Math.min(5, Math.max(1, Math.round(values.reduce((a, b) => a + b, 0) / values.length)));
}

/** Frames in a telescope stack, from the device's `Stacked_240_…` naming; 0 for any other name. */
const stackedFrames = (name = '') => Number(/Stacked_(\d+)_/.exec(name)?.[1] ?? 0);

/** The newest picture of an object or one of its variants. Within a date, a processed one wins, then the deepest stack. */
export function imageForObject<T extends { objectId: string; date: string; isProcessed: boolean; name?: string }>(
  images: T[],
  object: { id: string; variants?: { objectId: string }[] },
): T | null {
  const ids = new Set([object.id, ...(object.variants ?? []).map(v => v.objectId)]);
  return images
    .filter(i => ids.has(i.objectId))
    .sort((a, b) => b.date.localeCompare(a.date) || Number(b.isProcessed) - Number(a.isProcessed) || stackedFrames(b.name) - stackedFrames(a.name))[0] ?? null;
}

/** The night score from which a night is worth setting up for: the bottom of the "Good" band. */
export const CLEAR_NIGHT_SCORE = 55;

export type NextClearNight<T> =
  | { kind: 'tonight' }
  | { kind: 'later'; night: T }
  | { kind: 'none'; best: T | null; count: number };

/** The first night worth setting up for: tonight, else a later one, else the least bad of what the forecast covers. */
export function nextClearNight<T extends { date: string; score: number }>(tonightScore: number, tonightKey: string, ratings: T[]): NextClearNight<T> {
  if (tonightScore >= CLEAR_NIGHT_SCORE) return { kind: 'tonight' };
  const later = ratings.filter(r => r.date > tonightKey).sort((a, b) => a.date.localeCompare(b.date));
  const clear = later.find(r => r.score >= CLEAR_NIGHT_SCORE);
  if (clear) return { kind: 'later', night: clear };
  const best = later.reduce<T | null>((top, r) => (!top || r.score > top.score ? r : top), null);
  return { kind: 'none', best, count: later.length };
}

/** A target with less time than this before it sets, or before dawn, is not worth setting up for. */
const MIN_TIME_LEFT_MS = 60 * 60_000;

/**
 * Tonight's targets from here on. Before dark that is all of them. Once it is dark, what has set or is about to drops out,
 * so after midnight the list is not led by what was best eight hours ago.
 */
export function targetsStillUp<T extends { setsAt: string | null }>(targets: T[], now: number, dark: { start: number; end: number } | null): T[] {
  if (!dark || now < dark.start || now >= dark.end) return targets;
  const need = Math.min(MIN_TIME_LEFT_MS, dark.end - now);
  return targets.filter(target => !target.setsAt || Date.parse(target.setsAt) - now >= need);
}

/** When a target past its highest point stops being up, to say in place of a peak that is over. Null before the peak. */
export function upUntil(target: { maxAltTime: string | null; setsAt: string | null }, now: number): Date | null {
  if (!target.maxAltTime || !target.setsAt || Date.parse(target.maxAltTime) >= now) return null;
  const sets = new Date(target.setsAt);
  return sets.getTime() > now ? sets : null;
}

export type MoonInWindow = { kind: 'down' | 'up' } | { kind: 'rises' | 'sets'; at: number };

/** What the Moon does while the sky is dark, from its altitude every few minutes. It rises or sets at most once a night. */
export function moonInWindow(altitudeAt: (ms: number) => number, start: number, end: number): MoonInWindow {
  const step = 5 * 60_000;
  const startsUp = altitudeAt(start) > 0;
  for (let at = start + step; at <= end; at += step) {
    if (altitudeAt(at) > 0 !== startsUp) return { kind: startsUp ? 'sets' : 'rises', at };
  }
  return { kind: startsUp ? 'up' : 'down' };
}

export function isFlushWidget(type: HomeWidgetType): boolean {
  return type === 'spotlight';
}

export interface GridCell {
  x: number;
  y: number;
}

/** Where the dense grid draws each widget: the first spot, reading across then down, that holds it. */
export function packLayout(layout: PlacedHomeWidget[], breakpoint: 'lg' | 'md'): (GridCell & WidgetSize & { type: HomeWidgetType })[] {
  const columns = breakpoint === 'lg' ? 12 : 8;
  const placed: (GridCell & WidgetSize & { type: HomeWidgetType })[] = [];
  const free = (x: number, y: number, w: number, h: number) =>
    !placed.some(p => x < p.x + p.w && x + w > p.x && y < p.y + p.h && y + h > p.y);
  for (const { type, size } of layout) {
    const w = widgetSpan(size.w, breakpoint);
    let x = 0, y = 0;
    while (!free(x, y, w, size.h)) {
      x += 1;
      if (x + w > columns) { x = 0; y += 1; }
    }
    placed.push({ type, x, y, w, h: size.h });
  }
  return placed;
}

/**
 * The order and size that drop the dragged widget into the empty space at `cell`, shrinking it as
 * little as that space requires. Null where `cell` is not empty, or nothing the widget offers fits.
 */
export function fitIntoGap(
  order: PlacedHomeWidget[], type: HomeWidgetType, fullSize: WidgetSize, cell: GridCell, breakpoint: 'lg' | 'md',
): PlacedHomeWidget[] | null {
  const columns = breakpoint === 'lg' ? 12 : 8;
  const placed = packLayout(order, breakpoint);
  const rows = Math.max(0, ...placed.map(p => p.y + p.h));
  const others = placed.filter(p => p.type !== type);
  const empty = (x: number, y: number) =>
    x >= 0 && x < columns && y >= 0 && y < rows && !others.some(p => x >= p.x && x < p.x + p.w && y >= p.y && y < p.y + p.h);
  if (!empty(cell.x, cell.y)) return null;

  const fits = ({ w, h }: WidgetSize) => {
    const span = widgetSpan(w, breakpoint);
    for (let x = cell.x - span + 1; x <= cell.x; x++) {
      for (let y = cell.y - h + 1; y <= cell.y; y++) {
        let clear = true;
        for (let i = 0; i < span && clear; i++) for (let j = 0; j < h && clear; j++) clear = empty(x + i, y + j);
        if (clear) return true;
      }
    }
    return false;
  };
  const size = HOME_WIDGETS[type].sizes
    .filter(s => s.w <= fullSize.w && s.h <= fullSize.h && fits(s))
    .sort((a, b) => b.w * b.h - a.w * a.h)[0];
  if (!size) return null;

  // The grid places by order, so try every position and keep the one that lands nearest the pointer.
  const rest = order.filter(w => w.type !== type);
  let best: { order: PlacedHomeWidget[]; distance: number } | null = null;
  for (let i = 0; i <= rest.length; i++) {
    const trial = [...rest.slice(0, i), { type, size: { ...size } }, ...rest.slice(i)];
    const at = packLayout(trial, breakpoint)[i];
    const distance =
      Math.max(at.x - cell.x, 0, cell.x - (at.x + at.w - 1)) + Math.max(at.y - cell.y, 0, cell.y - (at.y + at.h - 1));
    if (!best || distance < best.distance) best = { order: trial, distance };
  }
  return best?.order ?? null;
}

/** Columns occupied at the current breakpoint. Tablets clamp to an 8-column grid. */
export function widgetSpan(w: number, breakpoint: 'lg' | 'md' | 'sm'): number {
  if (breakpoint === 'lg') return w;
  if (breakpoint === 'sm') return 1;
  return w >= 5 ? 8 : w >= 3 ? 4 : 2;
}

export type ResizeAxis = 'x' | 'y' | 'both';

/**
 * The offered size nearest to where the pointer is, `dw` columns and `dh` rows from where the resize
 * started. An edge handle (`x` or `y`) holds the other direction still.
 */
export function snapSize(sizes: WidgetSize[], from: WidgetSize, dw: number, dh: number, axis: ResizeAxis, breakpoint: 'lg' | 'md' | 'sm'): WidgetSize {
  const span = widgetSpan(from.w, breakpoint) + (axis === 'y' ? 0 : dw);
  const rows = from.h + (axis === 'x' ? 0 : dh);
  const cost = (s: WidgetSize) =>
    Math.abs(widgetSpan(s.w, breakpoint) - span) * (axis === 'y' ? 100 : 1) +
    Math.abs(s.h - rows) * (axis === 'x' ? 100 : 1);
  return sizes.reduce((best, s) => (cost(s) < cost(best) ? s : best), sizes.find(s => s.w === from.w && s.h === from.h) ?? sizes[0]);
}
