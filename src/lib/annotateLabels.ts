import type { FrameAnnotation } from './api/annotate';

/**
 * Where each object's name goes on a picture: a short line leaves the ring and ends in a flat line that carries the
 * name (catalog number underneath). Pure geometry, shared by the on-screen overlay and the burned-in export.
 *
 * The Mac/iOS (`AnnotationGeometry.placeCallouts`) and Android (`AnnotationGeometry.placeCallouts`) apps carry the same
 * rules. `tests/fixtures/annotate-callouts.json` is what all three must answer; change them together.
 */

export interface Box { x: number; y: number; w: number; h: number }

export interface CalloutRing {
  id: string;
  x: number;
  y: number;
  r: number;
  /** Width of the label: the wider of its two lines, padding included. */
  w: number;
  /** A catalog number sits under the line. */
  twoLine: boolean;
}

export interface CalloutOptions {
  /** Labels stay inside this. */
  bounds: Box;
  /** Size of the name's text. Every distance scales with it. */
  fontSize: number;
  /** Least height of the pressable area; 0 when nothing is pressed (an export). */
  minHit?: number;
  /** The viewer's own buttons and cards. */
  keepClear?: Box[];
  /** Corner each label had last time (index into CORNERS), so labels do not jump about during a zoom. Updated. */
  sides?: Map<string, number>;
}

export interface Callout {
  id: string;
  /** From the ring to the flat line; null when the ring's edge is out of view. */
  leader: { x1: number; y1: number; x2: number; y2: number } | null;
  /** The flat line. */
  line: { x1: number; x2: number; y: number };
  /** The text: name above the line, number below. */
  box: Box;
  /** The pressable area around it. */
  hit: Box;
}

/** The text size the distances below were chosen at. */
const BASE_FONT = 12.5;
/** The number under the line, next to the name's size. */
export const DESIGNATION_SCALE = 0.88;
/** Room for the small arrow after the name, in font sizes. */
export const ARROW_SCALE = 0.95;

const CORNERS = [[1, -1], [-1, -1], [1, 1], [-1, 1]] as const;
const ANGLES = [45, 30, 62] as const;
const LENGTHS = [13, 22, 34, 50, 70, 95, 130] as const;
/** Space above the line for the name, and below it with and without a number. */
const ABOVE = 18;
const BELOW_TWO = 16;
const BELOW_ONE = 3;
const EDGE = 4;
/** A ring at least this large may hold labels inside it. */
const ROOMY_RADIUS = 90;

type Point = readonly [number, number];

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** How far a circle reaches into a box; 0 when they are apart. */
function reach(b: Box, x: number, y: number, r: number): number {
  const dx = x - Math.max(b.x, Math.min(x, b.x + b.w));
  const dy = y - Math.max(b.y, Math.min(y, b.y + b.h));
  return Math.max(0, r - Math.sqrt(dx * dx + dy * dy));
}

function insideCircle(b: Box, x: number, y: number, r: number): boolean {
  const dx = Math.max(Math.abs(b.x - x), Math.abs(b.x + b.w - x));
  const dy = Math.max(Math.abs(b.y - y), Math.abs(b.y + b.h - y));
  return dx * dx + dy * dy < r * r;
}

function crosses(a: Point, b: Point, c: Point, d: Point): boolean {
  const turn = (p: Point, q: Point, s: Point) => (q[0] - p[0]) * (s[1] - p[1]) - (q[1] - p[1]) * (s[0] - p[0]);
  return turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0;
}

function segmentInBox(p: Point, q: Point, b: Box): boolean {
  for (let i = 0; i <= 12; i++) {
    const x = p[0] + (q[0] - p[0]) * i / 12;
    const y = p[1] + (q[1] - p[1]) * i / 12;
    if (x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h) return true;
  }
  return false;
}

interface Spot { cost: number; p: Point; q: Point; box: Box; hit: Box; corner: number }

/** Places every label, in the order given (rank order: the target first). Cheapest spot wins; ties go to the first tried. */
export function placeCallouts(rings: readonly CalloutRing[], options: CalloutOptions): Callout[] {
  const { bounds, fontSize, minHit = 0, keepClear = [], sides } = options;
  const u = fontSize / BASE_FONT;
  const left = bounds.x + EDGE * u;
  const right = bounds.x + bounds.w - EDGE * u;
  const top = bounds.y + EDGE * u;
  const bottom = bounds.y + bounds.h - EDGE * u;
  const placed: { box: Box; hit: Box; p: Point | null; q: Point | null }[] = [];
  const out: Callout[] = [];
  const hitBox = (b: Box): Box => {
    const grow = Math.max(0, (minHit - b.h) / 2);
    return { x: b.x, y: b.y - grow, w: b.w, h: b.h + 2 * grow };
  };

  for (const ring of rings) {
    const above = ABOVE * u;
    const height = above + (ring.twoLine ? BELOW_TWO : BELOW_ONE) * u;
    if (ring.w > right - left || height > bottom - top) continue;
    const last = sides?.get(ring.id);
    let best: Spot | null = null;

    const consider = (corner: number, angleIndex: number, length: number, inward: boolean) => {
      const [sx, sy] = CORNERS[corner];
      const angle = ANGLES[angleIndex] * Math.PI / 180;
      const dx = sx * Math.cos(angle);
      const dy = sy * Math.sin(angle);
      const way = inward ? -1 : 1;
      const p: Point = [ring.x + dx * ring.r, ring.y + dy * ring.r];
      const q: Point = [p[0] + way * dx * length * u, p[1] + way * dy * length * u];
      if (q[0] < left || q[0] > right) return;
      const wanted = sx * way > 0 ? q[0] : q[0] - ring.w;
      const x = Math.min(Math.max(wanted, left), right - ring.w);
      const slid = Math.abs(x - wanted) / u;
      const box: Box = { x, y: q[1] - above, w: ring.w, h: height };
      if (box.y < top || box.y + box.h > bottom) return;

      let cost = length + corner * 5 + angleIndex * 3 + (inward ? 60 : 0);
      if (slid > 0) cost += 40 + slid * 0.5;
      if (last === corner) cost -= 14;
      if (p[0] < bounds.x || p[0] > bounds.x + bounds.w || p[1] < bounds.y || p[1] > bounds.y + bounds.h) cost += 200;
      if (best && cost >= best.cost) return;

      const hit = hitBox(box);
      for (const k of keepClear) if (overlaps(box, k)) cost += 4000;
      for (const o of placed) {
        if (overlaps(box, o.box)) cost += 4000;
        else if (overlaps(hit, o.hit)) cost += 1500;
        if (segmentInBox(p, q, o.box)) cost += 900;
        if (o.p && o.q) {
          if (crosses(p, q, o.p, o.q)) cost += 600;
          if (segmentInBox(o.p, o.q, box)) cost += 900;
        }
      }
      for (const o of rings) {
        if (o === ring && inward) continue;
        const depth = reach(box, o.x, o.y, o.r) / u;
        if (depth <= 0) continue;
        if (o !== ring && o.r > ROOMY_RADIUS * u) cost += insideCircle(box, o.x, o.y, o.r) ? 0 : 120;
        else cost += 250 + Math.min(depth, 40) * 10;
      }
      if (!best || cost < best.cost) best = { cost, p, q, box, hit, corner };
    };

    for (let c = 0; c < CORNERS.length; c++) {
      for (let a = 0; a < ANGLES.length; a++) {
        for (const length of LENGTHS) consider(c, a, length, false);
        if (ring.r > ROOMY_RADIUS * u) for (const length of LENGTHS) consider(c, a, length, true);
      }
    }

    const spot = best as Spot | null;
    if (spot) {
      sides?.set(ring.id, spot.corner);
      placed.push(spot);
      out.push({
        id: ring.id,
        leader: { x1: spot.p[0], y1: spot.p[1], x2: spot.q[0], y2: spot.q[1] },
        line: { x1: spot.box.x, x2: spot.box.x + ring.w, y: spot.q[1] },
        box: spot.box,
        hit: spot.hit,
      });
      continue;
    }

    // Zoomed in so far that no part of the ring's edge is near: the name alone, by the object's middle.
    const x = Math.min(Math.max(ring.x - ring.w / 2, left), right - ring.w);
    let y = Math.min(Math.max(ring.y - height / 2, top), bottom - height);
    for (let i = 0; i < 6; i++) {
      const box = { x, y, w: ring.w, h: height };
      if (![...keepClear, ...placed.map(o => o.box)].some(o => overlaps(box, o))) break;
      y = Math.min(y + height, bottom - height);
    }
    const box: Box = { x, y, w: ring.w, h: height };
    const hit = hitBox(box);
    placed.push({ box, hit, p: null, q: null });
    out.push({ id: ring.id, leader: null, line: { x1: x, x2: x + ring.w, y: y + above }, box, hit });
  }
  return out;
}

/** Width of `text` at `px`, bold or not. */
export type MeasureText = (text: string, px: number, bold: boolean) => number;

/** A close enough width where nothing can measure text. */
export const estimateText: MeasureText = (text, px) => text.length * px * 0.6;

/** The label's width: its wider line, with room for the arrow when it has one. */
export function calloutWidth(
  a: Pick<FrameAnnotation, 'label' | 'designation' | 'isTarget'>, fontSize: number, arrow: boolean, measure: MeasureText,
): number {
  const name = measure(a.label, fontSize, a.isTarget) + (arrow ? fontSize * ARROW_SCALE : 0);
  const number = a.designation ? measure(a.designation, fontSize * DESIGNATION_SCALE, false) : 0;
  return Math.max(name, number) + 4 * (fontSize / BASE_FONT);
}
