/**
 * What the sky map draws, as flat typed arrays: built once when the data arrives, projected once per moment of
 * the time scrubber, and only transformed (pan and zoom) per frame. Nothing here allocates per object per frame,
 * which is what keeps a phone smooth with three thousand stars and fifteen hundred deep-sky objects on screen.
 *
 * The stars, constellation figures and constellation names are the bundled d3-celestial set the planner's finder
 * chart already uses (src/data/skyChartData.ts; source and license in src/data/README.md).
 */
import { SKY_STARS, SKY_CONSTELLATION_LINES, SKY_CONSTELLATION_LABELS } from '../data/skyChartData';
import { equatorialVector, projectAll, horizonAltitudeAt, type HorizonMatrix } from './skyProjection';
import { isPointVisible, type VisibleSkyMap } from './visibilityCheck';
import type { SkyDomeObject, SkyDomeStatus } from './api/catalog';
import type { StatusFilter } from './skyMapView';

export interface SkyScene {
  starVectors: Float64Array;
  starMags: Float32Array;
  /** Every vertex of every constellation figure. */
  lineVectors: Float64Array;
  /** Pairs of indices into lineVectors, one pair per segment. */
  lineSegments: Uint32Array;
  labelVectors: Float64Array;
  labels: ReadonlyArray<{ name: string; rank: number }>;
  objectVectors: Float64Array;
  objects: readonly SkyDomeObject[];
}

/** One moment's projection of a scene: dome x, y and sin(altitude) per point, as projectAll writes them. */
export interface SkyFrame {
  stars: Float32Array;
  lines: Float32Array;
  labels: Float32Array;
  objects: Float32Array;
}

function pack(points: ReadonlyArray<readonly [number, number]>): Float64Array {
  const buf = new Float64Array(points.length * 3);
  points.forEach(([raDeg, decDeg], i) => {
    const [x, y, z] = equatorialVector(raDeg / 15, decDeg);
    buf[i * 3] = x;
    buf[i * 3 + 1] = y;
    buf[i * 3 + 2] = z;
  });
  return buf;
}

// The stars and figures never change, so their vectors are worked out once per page load, not per visit.
let staticPart: Omit<SkyScene, 'objectVectors' | 'objects'> | null = null;

function buildStatic(): Omit<SkyScene, 'objectVectors' | 'objects'> {
  if (staticPart) return staticPart;
  const vertices: [number, number][] = [];
  const segments: number[] = [];
  for (const line of SKY_CONSTELLATION_LINES) {
    const first = vertices.length;
    for (let i = 0; i + 1 < line.length; i += 2) vertices.push([line[i], line[i + 1]]);
    for (let v = first; v + 1 < vertices.length; v++) segments.push(v, v + 1);
  }
  staticPart = {
    starVectors: pack(SKY_STARS.map(([ra, dec]) => [ra, dec] as const)),
    starMags: Float32Array.from(SKY_STARS, s => s[2]),
    lineVectors: pack(vertices),
    lineSegments: Uint32Array.from(segments),
    labelVectors: pack(SKY_CONSTELLATION_LABELS.map(l => [l.ra, l.dec] as const)),
    labels: SKY_CONSTELLATION_LABELS.map(l => ({ name: l.name, rank: l.rank })),
  };
  return staticPart;
}

export function buildScene(objects: readonly SkyDomeObject[]): SkyScene {
  const objectVectors = new Float64Array(objects.length * 3);
  objects.forEach((o, i) => {
    const [x, y, z] = equatorialVector(o.ra, o.dec);
    objectVectors[i * 3] = x;
    objectVectors[i * 3 + 1] = y;
    objectVectors[i * 3 + 2] = z;
  });
  return { ...buildStatic(), objectVectors, objects };
}

export function projectScene(scene: SkyScene, m: HorizonMatrix): SkyFrame {
  const frame: SkyFrame = {
    stars: new Float32Array(scene.starVectors.length),
    lines: new Float32Array(scene.lineVectors.length),
    labels: new Float32Array(scene.labelVectors.length),
    objects: new Float32Array(scene.objectVectors.length),
  };
  projectAll(m, scene.starVectors, frame.stars);
  projectAll(m, scene.lineVectors, frame.lines);
  projectAll(m, scene.labelVectors, frame.labels);
  projectAll(m, scene.objectVectors, frame.objects);
  return frame;
}

/** How an object is drawn at this moment: not at all, plainly, or dimmed behind the site's horizon or mask. */
export const OBJECT_HIDDEN = 0;
export const OBJECT_SHOWN = 1;
export const OBJECT_BLOCKED = 2;

export interface ObjectStates {
  /** One of the OBJECT_* values per object. */
  state: Uint8Array;
  /** Shown or blocked objects per status: what the filter lets through above the horizon. */
  counts: Record<SkyDomeStatus, number>;
}

/** Alt/az back from a projected point: the dome position gives the azimuth, the stored sine the altitude. */
export function frameAltAz(frame: Float32Array, i: number): { alt: number; az: number } {
  const x = frame[i * 3], y = frame[i * 3 + 1], u = frame[i * 3 + 2];
  const alt = (Math.asin(Math.max(-1, Math.min(1, u))) * 180) / Math.PI;
  if (x === 0 && y === 0) return { alt, az: 0 };
  const az = (Math.atan2(-x, -y) * 180) / Math.PI;
  return { alt, az: az < 0 ? az + 360 : az };
}

/**
 * Which objects to draw and how, for the filter and the site. An object below the geometric horizon is not drawn;
 * one above it but under the horizon profile, or in a cell the visible-sky map marks blocked, is drawn dimmed:
 * it is up, just not from where the telescope stands.
 */
export function objectStates(
  scene: SkyScene,
  frame: SkyFrame,
  filter: StatusFilter,
  horizonProfile: readonly number[] | null | undefined,
  visibleSkyMap: VisibleSkyMap | null | undefined,
): ObjectStates {
  const state = new Uint8Array(scene.objects.length);
  const counts: Record<SkyDomeStatus, number> = { imaged: 0, wishlist: 0, catalog: 0 };
  scene.objects.forEach((o, i) => {
    if (!filter[o.status]) return;
    if (frame.objects[i * 3 + 2] < 0) return;
    const { alt, az } = frameAltAz(frame.objects, i);
    const blocked = alt < horizonAltitudeAt(horizonProfile, az) || !isPointVisible(visibleSkyMap, az, alt);
    state[i] = blocked ? OBJECT_BLOCKED : OBJECT_SHOWN;
    counts[o.status]++;
  });
  return { state, counts };
}
