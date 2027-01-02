/**
 * The Home board's layout rules, pure and free of React and settings so the Mac golden
 * generator can import them directly. `homeWidgets.ts` re-exports all of this.
 *
 * The Mac app ports `packLayout`, `fitIntoGap`, `snapSize` and `sanitizeHomeLayout` into
 * `NebulisDesktop/Features/Home/HomeGridLayout.swift`; change one, change the other, then
 * run `npx tsx scripts/gen-home-layout-golden.ts`.
 */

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

export interface PlacedHomeWidget {
  type: HomeWidgetType;
  size: WidgetSize;
}

export type BuiltInDashboardId = 'tonight' | 'photo' | 'imaging';

/** One of each. */
export const HOME_MAX_WIDGETS = 22;

/** The sizes of a widget whose body has a layout for a small tile. */
const SMALL_SIZES: WidgetSize[] = [
  { w: 2, h: 1 },
  { w: 3, h: 1 },
  { w: 2, h: 2 },
  { w: 3, h: 2 },
];

export interface HomeWidgetSizes {
  sizes: WidgetSize[];
  defaultSize: WidgetSize;
}

/** The sizes each widget offers. Titles and icons live in `homeWidgets.ts`. */
export const HOME_WIDGET_SIZES: Record<HomeWidgetType, HomeWidgetSizes> = {
  forecast: { sizes: [{ w: 4, h: 2 }, { w: 6, h: 2 }, { w: 8, h: 2 }, { w: 9, h: 2 }, { w: 12, h: 2 }], defaultSize: { w: 6, h: 2 } },
  bestWindow: { sizes: [...SMALL_SIZES, { w: 4, h: 2 }], defaultSize: { w: 3, h: 2 } },
  timeline: { sizes: [{ w: 6, h: 1 }, { w: 8, h: 1 }, { w: 12, h: 1 }], defaultSize: { w: 12, h: 1 } },
  shoot: { sizes: [{ w: 4, h: 3 }, { w: 6, h: 3 }, { w: 8, h: 3 }, { w: 4, h: 5 }, { w: 6, h: 4 }, { w: 6, h: 5 }], defaultSize: { w: 6, h: 3 } },
  weather: { sizes: [{ w: 3, h: 3 }, { w: 4, h: 3 }, { w: 6, h: 3 }], defaultSize: { w: 3, h: 3 } },
  spotlight: { sizes: [{ w: 3, h: 3 }, { w: 4, h: 3 }, { w: 6, h: 3 }], defaultSize: { w: 3, h: 3 } },
  lastNight: { sizes: [...SMALL_SIZES, { w: 4, h: 2 }, { w: 6, h: 2 }], defaultSize: { w: 4, h: 2 } },
  processing: { sizes: [...SMALL_SIZES, { w: 4, h: 2 }, { w: 6, h: 2 }], defaultSize: { w: 4, h: 2 } },
  catalog: { sizes: [...SMALL_SIZES, { w: 4, h: 2 }, { w: 6, h: 2 }], defaultSize: { w: 4, h: 2 } },
  health: { sizes: [{ w: 3, h: 2 }, { w: 4, h: 2 }, { w: 6, h: 1 }, { w: 8, h: 1 }, { w: 12, h: 1 }], defaultSize: { w: 3, h: 2 } },
  events: { sizes: [...SMALL_SIZES, { w: 4, h: 2 }, { w: 6, h: 2 }], defaultSize: { w: 4, h: 2 } },
  recent: { sizes: [{ w: 5, h: 2 }, { w: 6, h: 2 }, { w: 8, h: 2 }], defaultSize: { w: 5, h: 2 } },
  moon: { sizes: [{ w: 2, h: 2 }, { w: 3, h: 2 }, { w: 4, h: 2 }, { w: 3, h: 3 }, { w: 4, h: 3 }], defaultSize: { w: 3, h: 2 } },
  suggested: { sizes: [...SMALL_SIZES, { w: 4, h: 2 }, { w: 6, h: 2 }], defaultSize: { w: 4, h: 2 } },
  iss: { sizes: [{ w: 2, h: 1 }, { w: 3, h: 1 }, { w: 4, h: 1 }], defaultSize: { w: 3, h: 1 } },
  storage: { sizes: [{ w: 2, h: 1 }, { w: 3, h: 1 }, { w: 4, h: 1 }], defaultSize: { w: 3, h: 1 } },
  backup: { sizes: [{ w: 2, h: 1 }, { w: 3, h: 1 }, { w: 4, h: 1 }, { w: 12, h: 1 }], defaultSize: { w: 3, h: 1 } },
  lightPollution: { sizes: [{ w: 3, h: 1 }, { w: 4, h: 1 }, { w: 3, h: 2 }, { w: 4, h: 2 }], defaultSize: { w: 3, h: 2 } },
  hourly: { sizes: [{ w: 6, h: 4 }, { w: 8, h: 4 }, { w: 12, h: 4 }, { w: 12, h: 6 }], defaultSize: { w: 12, h: 4 } },
  targetGrid: { sizes: [{ w: 6, h: 5 }, { w: 8, h: 5 }, { w: 12, h: 5 }, { w: 12, h: 6 }], defaultSize: { w: 12, h: 5 } },
  control: { sizes: [{ w: 3, h: 2 }, { w: 4, h: 2 }, { w: 6, h: 2 }, { w: 4, h: 3 }, { w: 6, h: 3 }], defaultSize: { w: 4, h: 2 } },
  rigCare: { sizes: [{ w: 3, h: 2 }, { w: 4, h: 2 }, { w: 6, h: 2 }, { w: 4, h: 3 }], defaultSize: { w: 4, h: 2 } },
};

/** Drops unknown widget types and duplicate placements, and snaps every size back to one the widget offers. */
export function sanitizeHomeLayout(input: unknown): PlacedHomeWidget[] | null {
  if (!Array.isArray(input)) return null;
  const out: PlacedHomeWidget[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const type = (item as { type?: unknown }).type;
    if (typeof type !== 'string' || !(type in HOME_WIDGET_SIZES)) continue;
    const widgetType = type as HomeWidgetType;
    if (out.some(w => w.type === widgetType)) continue;
    const def = HOME_WIDGET_SIZES[widgetType];
    const raw = (item as { size?: { w?: unknown; h?: unknown } }).size;
    const w = Number(raw?.w);
    const h = Number(raw?.h);
    const size = def.sizes.find(s => s.w === w && s.h === h) ?? def.defaultSize;
    out.push({ type: widgetType, size: { ...size } });
    if (out.length >= HOME_MAX_WIDGETS) break;
  }
  return out;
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
  const size = HOME_WIDGET_SIZES[type].sizes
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
