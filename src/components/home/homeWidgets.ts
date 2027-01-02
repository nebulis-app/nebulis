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
import { moonUpSpans } from '../../lib/forecastScore';
import { contradiction, GOOD_NIGHT_SCORE } from '../../lib/nightRows';
import type { OutlookNight } from '../../lib/api/planner';
import { setUiSetting } from '../../lib/uiSettings';
import {
  HOME_WIDGET_SIZES,
  sanitizeHomeLayout,
  type BuiltInDashboardId,
  type HomeWidgetType,
  type PlacedHomeWidget,
  type WidgetSize,
} from './homeLayout';

export * from './homeLayout';

export interface HomeWidgetDef {
  type: HomeWidgetType;
  /** i18n key under the `home` namespace. */
  titleKey: string;
  icon: LucideIcon;
  sizes: WidgetSize[];
  defaultSize: WidgetSize;
}

/** Persisted through the existing per-user UI settings (`PATCH /preferences/ui`). */
export const HOME_LAYOUT_KEY = 'nebulis-home-layout-v2';

export const HOME_WIDGETS: Record<HomeWidgetType, HomeWidgetDef> = {
  forecast: { type: 'forecast', titleKey: 'widgets.forecast.title', icon: Telescope, ...HOME_WIDGET_SIZES.forecast },
  bestWindow: { type: 'bestWindow', titleKey: 'widgets.bestWindow.title', icon: Clock, ...HOME_WIDGET_SIZES.bestWindow },
  timeline: { type: 'timeline', titleKey: 'widgets.timeline.title', icon: CalendarRange, ...HOME_WIDGET_SIZES.timeline },
  shoot: { type: 'shoot', titleKey: 'widgets.shoot.title', icon: Crosshair, ...HOME_WIDGET_SIZES.shoot },
  weather: { type: 'weather', titleKey: 'widgets.weather.title', icon: CloudMoon, ...HOME_WIDGET_SIZES.weather },
  spotlight: { type: 'spotlight', titleKey: 'widgets.spotlight.title', icon: Image, ...HOME_WIDGET_SIZES.spotlight },
  lastNight: { type: 'lastNight', titleKey: 'widgets.lastNight.title', icon: MoonStar, ...HOME_WIDGET_SIZES.lastNight },
  processing: { type: 'processing', titleKey: 'widgets.processing.title', icon: Layers, ...HOME_WIDGET_SIZES.processing },
  catalog: { type: 'catalog', titleKey: 'widgets.catalog.title', icon: BookOpen, ...HOME_WIDGET_SIZES.catalog },
  health: { type: 'health', titleKey: 'widgets.health.title', icon: Activity, ...HOME_WIDGET_SIZES.health },
  events: { type: 'events', titleKey: 'widgets.events.title', icon: Sparkles, ...HOME_WIDGET_SIZES.events },
  recent: { type: 'recent', titleKey: 'widgets.recent.title', icon: Images, ...HOME_WIDGET_SIZES.recent },
  moon: { type: 'moon', titleKey: 'widgets.moon.title', icon: MoonStar, ...HOME_WIDGET_SIZES.moon },
  suggested: { type: 'suggested', titleKey: 'widgets.suggested.title', icon: Wand2, ...HOME_WIDGET_SIZES.suggested },
  iss: { type: 'iss', titleKey: 'widgets.iss.title', icon: Satellite, ...HOME_WIDGET_SIZES.iss },
  storage: { type: 'storage', titleKey: 'widgets.storage.title', icon: HardDrive, ...HOME_WIDGET_SIZES.storage },
  backup: { type: 'backup', titleKey: 'widgets.backup.title', icon: Database, ...HOME_WIDGET_SIZES.backup },
  lightPollution: { type: 'lightPollution', titleKey: 'widgets.lightPollution.title', icon: Lightbulb, ...HOME_WIDGET_SIZES.lightPollution },
  hourly: { type: 'hourly', titleKey: 'widgets.hourly.title', icon: Table2, ...HOME_WIDGET_SIZES.hourly },
  targetGrid: { type: 'targetGrid', titleKey: 'widgets.targetGrid.title', icon: LayoutGrid, ...HOME_WIDGET_SIZES.targetGrid },
  control: { type: 'control', titleKey: 'widgets.control.title', icon: Gamepad2, ...HOME_WIDGET_SIZES.control },
  rigCare: { type: 'rigCare', titleKey: 'widgets.rigCare.title', icon: Wrench, ...HOME_WIDGET_SIZES.rigCare },
};

export const HOME_WIDGET_LIST = Object.values(HOME_WIDGETS);

const place = (type: HomeWidgetType, w: number, h: number): PlacedHomeWidget => ({
  type,
  size: { w, h },
});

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
/** The board as this browser stored it, or null when there is none or it cannot be read. */
export function storedHomeLayout(): PlacedHomeWidget[] | null {
  try {
    const raw = localStorage.getItem(HOME_LAYOUT_KEY);
    return raw ? sanitizeHomeLayout(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function loadHomeLayout(): PlacedHomeWidget[] {
  const layout = storedHomeLayout();
  return layout && !sameLayout(layout, FIRST_TONIGHT_LAYOUT) ? layout : cloneHomeLayout(HOME_DEFAULT_LAYOUT);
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

export type NextClearNight<T> =
  | { kind: 'tonight' }
  | { kind: 'later'; night: T }
  | { kind: 'none'; best: T | null; count: number };

/** The first night worth setting up for: tonight, else a later one, else the least bad of what the forecast covers.
 *  A later night the outlook contradicts is neither, as on the Forecast page. */
export function nextClearNight<T extends { date: string; score: number; clearHours?: number }>(
  tonightScore: number, tonightKey: string, ratings: T[], outlook: OutlookNight[] = [],
): NextClearNight<T> {
  if (tonightScore >= GOOD_NIGHT_SCORE) return { kind: 'tonight' };
  const later = ratings.filter(r => r.date > tonightKey).sort((a, b) => a.date.localeCompare(b.date));
  const sure = later.filter(r => !contradiction(r, outlook.find(n => n.date === r.date) ?? null));
  const clear = sure.find(r => r.score >= GOOD_NIGHT_SCORE);
  if (clear) return { kind: 'later', night: clear };
  const best = sure.reduce<T | null>((top, r) => (!top || r.score > top.score ? r : top), null);
  return { kind: 'none', best, count: later.length };
}

export type MoonInWindow = { kind: 'down' | 'up' } | { kind: 'rises' | 'sets'; at: number };

/**
 * What the Moon does while the sky is dark, from the forecast's moonrise and moonset. Far north it can do neither for
 * days and both are null; `upAtStart` then says which side of the horizon it is on. Null when nothing says.
 */
export function moonInWindow(
  tonight: { moonRise: string | null; moonSet: string | null }, start: number, end: number, upAtStart?: boolean,
): MoonInWindow | null {
  const first = [{ kind: 'rises' as const, iso: tonight.moonRise }, { kind: 'sets' as const, iso: tonight.moonSet }]
    .flatMap(e => (e.iso ? [{ kind: e.kind, at: Date.parse(e.iso) }] : []))
    .filter(e => e.at > start && e.at < end)
    .sort((a, b) => a.at - b.at)[0];
  if (first) return first;
  const up = tonight.moonRise || tonight.moonSet ? moonUpSpans(start, end, tonight.moonRise, tonight.moonSet).length > 0 : upAtStart;
  return up === undefined ? null : { kind: up ? 'up' : 'down' };
}

export function isFlushWidget(type: HomeWidgetType): boolean {
  return type === 'spotlight';
}

