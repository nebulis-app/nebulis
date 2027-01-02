/**
 * The sky map's view state and the small geometry around it: how the dome sits on the canvas (zoom and pan), how
 * a tap finds the object under it, how the night scrubber maps to time, and the Moon's glare as a dome circle.
 * Kept out of the component so it can be tested without a canvas, and so the render loop is plain arithmetic.
 */
import type { DomePoint } from './skyProjection';
import type { SkyDomeStatus } from './api/catalog';

export interface SkyView {
  /** 1 shows the whole dome; larger zooms in. */
  zoom: number;
  /** The dome point at the middle of the canvas, in horizon radii. (0, 0) is the zenith. */
  cx: number;
  cy: number;
}

export const SKY_VIEW_HOME: SkyView = { zoom: 1, cx: 0, cy: 0 };

/** Room taken on each side of a canvas by the panels floating over it, CSS px. */
export interface ViewInsets { top: number; right: number; bottom: number; left: number }

/** The sky map's panels that fold away to a small button, and which are folded. */
export type SkyMapPanel = 'mine' | 'card' | 'bottom' | 'minimap';
export type SkyMapFolds = Record<SkyMapPanel, boolean>;
export const SKY_MAP_FOLDS_KEY = 'nebulis-sky-map-folds';
const NONE_FOLDED: SkyMapFolds = { mine: false, card: false, bottom: false, minimap: false };

/** The saved folds, from whatever is in storage: anything that is not a true boolean counts as open. */
export function parseSkyMapFolds(raw: string | null): SkyMapFolds {
  if (!raw) return { ...NONE_FOLDED };
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { ...NONE_FOLDED };
    const o = v as Record<string, unknown>;
    return { mine: o.mine === true, card: o.card === true, bottom: o.bottom === true, minimap: o.minimap === true };
  } catch {
    return { ...NONE_FOLDED };
  }
}
export const SKY_MIN_ZOOM = 1;
export const SKY_MAX_ZOOM = 16;

/** Pixels per horizon radius at zoom 1: the dome fills the shorter side, with a margin for the compass letters. */
export function baseScale(width: number, height: number): number {
  // Room outside the horizon for the letters, which sit 14 px out, and to breathe: 18% of the side, never under 28 px.
  const half = Math.min(width, height) / 2;
  return Math.max(1, Math.min(half * 0.82, half - 28));
}

export function domeToScreen(view: SkyView, width: number, height: number, p: DomePoint): DomePoint {
  const s = baseScale(width, height) * view.zoom;
  return { x: width / 2 + (p.x - view.cx) * s, y: height / 2 + (p.y - view.cy) * s };
}

export function screenToDome(view: SkyView, width: number, height: number, p: DomePoint): DomePoint {
  const s = baseScale(width, height) * view.zoom;
  return { x: view.cx + (p.x - width / 2) / s, y: view.cy + (p.y - height / 2) / s };
}

/**
 * Keeps the zoom in range and the dome in place. At zoom 1 the whole dome shows and the view cannot move at all;
 * zoomed in, the middle can travel only as far as keeps the horizon at the edge of the fitted circle, so a drag
 * never pulls the dome off center or shows empty space past the horizon.
 */
export function clampView(view: SkyView): SkyView {
  const zoom = Math.max(SKY_MIN_ZOOM, Math.min(SKY_MAX_ZOOM, view.zoom));
  const reach = Math.max(0, 1 - 1 / zoom);
  const r = Math.hypot(view.cx, view.cy);
  if (reach === 0) return { zoom, cx: 0, cy: 0 };
  const k = r > reach ? reach / r : 1;
  return { zoom, cx: view.cx * k, cy: view.cy * k };
}

/** Minutes of the sky's turn per degree: it turns 360 degrees in a sidereal day of 23 h 56 min. */
const SIDEREAL_MINUTES_PER_DEGREE = 1436.07 / 360;

/**
 * How many minutes a sideways drag of `dx` pixels moves the night, on a dome `radiusPx` across its half. Pulling the
 * sky left moves on into the night, right goes back, wherever the drag starts (the owner's choice, 2026-12-03). One
 * radius spans 90 degrees of sky at the zenith, so a drag across it is about six hours.
 */
export function dragMinutes(dx: number, radiusPx: number): number {
  return (-dx / Math.max(1, radiusPx)) * 90 * SIDEREAL_MINUTES_PER_DEGREE;
}

/** Zooms by `factor` about a screen point, keeping the sky under that point still (wheel, pinch). */
export function zoomAbout(view: SkyView, width: number, height: number, at: DomePoint, factor: number): SkyView {
  const before = screenToDome(view, width, height, at);
  const zoom = Math.max(SKY_MIN_ZOOM, Math.min(SKY_MAX_ZOOM, view.zoom * factor));
  const s = baseScale(width, height) * zoom;
  return clampView({ zoom, cx: before.x - (at.x - width / 2) / s, cy: before.y - (at.y - height / 2) / s });
}

/** Moves the view by a screen-pixel drag. */
export function panBy(view: SkyView, width: number, height: number, dx: number, dy: number): SkyView {
  const s = baseScale(width, height) * view.zoom;
  return clampView({ zoom: view.zoom, cx: view.cx - dx / s, cy: view.cy - dy / s });
}

/**
 * The index of the object nearest a screen point, within `maxPx`, or -1. `screen` holds x, y per object as the
 * last frame drew them, and `drawn` says which ones were drawn at all (above the horizon, passing the filter).
 */
export function hitTest(screen: Float32Array, drawn: Uint8Array, at: DomePoint, maxPx: number): number {
  let best = -1;
  let bestD = maxPx * maxPx;
  for (let i = 0; i < drawn.length; i++) {
    if (!drawn[i]) continue;
    const dx = screen[i * 2] - at.x;
    const dy = screen[i * 2 + 1] - at.y;
    const d = dx * dx + dy * dy;
    if (d <= bestD) { bestD = d; best = i; }
  }
  return best;
}

/** Which statuses the filter shows. All three are on to begin with. */
export type StatusFilter = Record<SkyDomeStatus, boolean>;
export const ALL_STATUSES: readonly SkyDomeStatus[] = ['imaged', 'wishlist', 'catalog'];
export const STATUS_FILTER_ALL: StatusFilter = { imaged: true, wishlist: true, catalog: true };

/** The scrubber's resolution: five minutes is under a degree and a quarter of sky rotation, finer than a finger. */
export const SCRUB_STEP_MINUTES = 5;

const STEP_MS = SCRUB_STEP_MINUTES * 60_000;

/** Number of scrubber steps across a window, the last one landing on its end (at least one). */
export function scrubSteps(start: Date, end: Date): number {
  return Math.max(1, Math.ceil((end.getTime() - start.getTime()) / STEP_MS));
}

/** The moment at a step: whole steps from the start, so the clock reads round minutes apart, the last at the end. */
export function timeAtStep(start: Date, end: Date, step: number): Date {
  const k = Math.max(0, Math.min(scrubSteps(start, end), Math.round(step)));
  return new Date(Math.min(end.getTime(), start.getTime() + k * STEP_MS));
}

/** The step nearest a moment, clamped into the window. Opens the scrubber on "now" when now is inside the night. */
export function stepAtTime(start: Date, end: Date, at: Date): number {
  const k = Math.round((at.getTime() - start.getTime()) / STEP_MS);
  return Math.max(0, Math.min(scrubSteps(start, end), k));
}

/** The first step at or after dusk (`up`), or the last at or before dawn (`down`), so a mark for dark is on a dark step. */
export function darkStep(start: Date, end: Date, at: Date, toward: 'up' | 'down'): number {
  const k = (toward === 'up' ? Math.ceil : Math.floor)((at.getTime() - start.getTime()) / STEP_MS);
  return Math.max(0, Math.min(scrubSteps(start, end), k));
}

/** The scrubber thumb's width in pixels: `.nebulis-scrub` in index.css. */
export const SCRUB_THUMB_PX = 6;

/**
 * Where along the bar the thumb's center sits for a fraction of the night. A range input keeps its thumb inside the
 * track, so the travel is a thumb's width short of the bar, and a mark drawn at the plain percentage is not where a
 * press picks that time.
 */
export function thumbPosition(fraction: number): { percent: number; px: number } {
  return { percent: fraction * 100, px: SCRUB_THUMB_PX * (0.5 - fraction) };
}

/**
 * The Moon's glare as a circle on the dome. A stereographic projection maps circles on the sky to circles, and a
 * circle around a point is symmetric about the vertical through it, so its two crossings of that vertical give the
 * image circle exactly. Distances along the vertical are signed zenith distances: past the zenith the far
 * crossing lands on the other side. A circle reaching the nadir has no finite image and is capped just short.
 */
export function glareCircle(altDeg: number, azDeg: number, radiusDeg: number): { x: number; y: number; r: number } {
  const DEG = Math.PI / 180;
  const z = 90 - altDeg;
  const near = Math.max(-179, z - radiusDeg);
  const far = Math.min(179, z + radiusDeg);
  const rho = (zd: number) => Math.tan((zd * DEG) / 2);
  const a = rho(near), b = rho(far);
  const mid = (a + b) / 2;
  // The vertical's direction on the dome: north up, east to the left.
  const ux = -Math.sin(azDeg * DEG), uy = -Math.cos(azDeg * DEG);
  return { x: ux * mid, y: uy * mid, r: Math.abs(b - a) / 2 };
}
