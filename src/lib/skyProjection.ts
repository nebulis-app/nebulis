/**
 * The coordinate maths of the sky map: from a fixed RA/Dec to the local sky, and from the local sky onto a flat
 * dome. Sidereal time and the per-object alt/az come from altaz.ts, the browser's port of server/lib/astroCalc.ts,
 * so the map, the planner and the server agree on where an object is (tests/frontend/skyProjection.test.ts holds
 * all three to reference values and to each other).
 *
 * The map redraws thousands of points whenever the time scrubber moves. Calling altAz() for each would repeat the
 * same sidereal time and latitude trigonometry thousands of times, so the hot path here is linear algebra instead:
 * every object's direction is turned into a unit vector once, and a moment of time is one 3×3 rotation from the
 * equatorial frame into the observer's north/east/up frame. Projecting a point is then a multiply and a divide.
 *
 * The projection is the stereographic one centered on the zenith, the usual all-sky chart: angles are kept, so
 * a constellation keeps its shape near the horizon, and the horizon itself is the circle of radius 1. North is up
 * and east is on the left, as on a chart held overhead.
 */
import { lstHours } from './altaz';

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

export interface AltAz {
  /** Degrees above the horizon, -90 to 90. */
  alt: number;
  /** Degrees from north through east, 0 to 360. */
  az: number;
}

/** A point on the dome, in units of the horizon radius: x to the right, y down, the zenith at (0, 0). */
export interface DomePoint {
  x: number;
  y: number;
}

/** Row-major 3×3 matrix that turns an equatorial unit vector into (north, east, up). */
export type HorizonMatrix = Float64Array;

/** Unit vector of a fixed direction in the equatorial frame (x toward RA 0h, z toward the north celestial pole). */
export function equatorialVector(raHours: number, decDeg: number): [number, number, number] {
  const a = raHours * 15 * DEG;
  const d = decDeg * DEG;
  const c = Math.cos(d);
  return [c * Math.cos(a), c * Math.sin(a), Math.sin(d)];
}

/**
 * The rotation from the equatorial frame to the observer's horizon frame at one moment.
 *
 * With θ the local sidereal time and φ the latitude, the hour angle of a direction is θ − α, and the textbook
 * alt/az formulas (sin h = sin δ sin φ + cos δ cos φ cos H, and so on) written as vectors give these three rows.
 */
export function horizonMatrix(date: Date, latDeg: number, lonDeg: number): HorizonMatrix {
  const theta = lstHours(date, lonDeg) * 15 * DEG;
  const phi = latDeg * DEG;
  const st = Math.sin(theta), ct = Math.cos(theta);
  const sp = Math.sin(phi), cp = Math.cos(phi);
  return Float64Array.of(
    -sp * ct, -sp * st, cp, // north
    -st, ct, 0, //               east
    cp * ct, cp * st, sp, //     up
  );
}

/** Alt/az of an equatorial unit vector under a horizon matrix. Agrees with altAz() to rounding. */
export function altAzFromMatrix(m: HorizonMatrix, v: readonly [number, number, number]): AltAz {
  const n = m[0] * v[0] + m[1] * v[1] + m[2] * v[2];
  const e = m[3] * v[0] + m[4] * v[1] + m[5] * v[2];
  const u = m[6] * v[0] + m[7] * v[1] + m[8] * v[2];
  return altAzFromNeu(n, e, u);
}

/** Alt/az of a direction given in the horizon frame. At the zenith the azimuth is undefined and reads 0. */
export function altAzFromNeu(n: number, e: number, u: number): AltAz {
  const alt = Math.asin(Math.max(-1, Math.min(1, u))) * RAD;
  const h = Math.hypot(n, e);
  if (h < 1e-12) return { alt, az: 0 };
  const az = Math.atan2(e, n) * RAD;
  return { alt, az: az < 0 ? az + 360 : az };
}

/**
 * Where a horizon-frame direction lands on the dome. The distance from the center is tan(z / 2), z being the
 * zenith distance, which is |(n, e)| / (1 + u) without any trigonometry. The nadir has no image; a point within
 * a hair of it is pushed far off the dome rather than divided by zero.
 */
export function projectNeu(n: number, e: number, u: number): DomePoint {
  const k = 1 / Math.max(1e-9, 1 + u);
  return { x: -e * k, y: -n * k };
}

export function projectAltAz(altDeg: number, azDeg: number): DomePoint {
  const a = altDeg * DEG;
  const z = azDeg * DEG;
  const c = Math.cos(a);
  return projectNeu(c * Math.cos(z), c * Math.sin(z), Math.sin(a));
}

/** The inverse of projectAltAz: which part of the sky sits under a dome point. */
export function unprojectToAltAz(p: DomePoint): AltAz {
  const r2 = p.x * p.x + p.y * p.y;
  // Inverse stereographic: the point at distance r is the direction with tan(z/2) = r.
  const u = (1 - r2) / (1 + r2);
  const k = 2 / (1 + r2);
  return altAzFromNeu(-p.y * k, -p.x * k, u);
}

/**
 * Project many fixed directions at once. `vectors` holds x, y, z per object (from equatorialVector); `out` gets
 * the dome x, y and the altitude's sine (the "up" component) per object, which is all the renderer needs to cull
 * below the horizon and to dim near it. Allocation-free, so it can run on every scrubber step.
 */
export function projectAll(m: HorizonMatrix, vectors: Float64Array, out: Float32Array): void {
  const count = Math.min(vectors.length, out.length) / 3;
  for (let i = 0; i < count; i++) {
    const j = i * 3;
    const x = vectors[j], y = vectors[j + 1], z = vectors[j + 2];
    const n = m[0] * x + m[1] * y + m[2] * z;
    const e = m[3] * x + m[4] * y + m[5] * z;
    const u = m[6] * x + m[7] * y + m[8] * z;
    const k = 1 / Math.max(1e-9, 1 + u);
    out[j] = -e * k;
    out[j + 1] = -n * k;
    out[j + 2] = u;
  }
}

/** Pack RA (hours) and Dec (degrees) pairs into the vector buffer projectAll reads. */
export function vectorBuffer(points: ReadonlyArray<{ ra: number; dec: number }>): Float64Array {
  const buf = new Float64Array(points.length * 3);
  points.forEach((p, i) => {
    const [x, y, z] = equatorialVector(p.ra, p.dec);
    buf[i * 3] = x;
    buf[i * 3 + 1] = y;
    buf[i * 3 + 2] = z;
  });
  return buf;
}

/**
 * The RA/Dec of a point offset from a center on the tangent plane (the inverse gnomonic projection). `xi` points
 * east and `eta` north, both in degrees on the plane. Used to put the corners of a camera frame on the sky.
 */
export function offsetOnSky(raHours: number, decDeg: number, xiDeg: number, etaDeg: number): { ra: number; dec: number } {
  const a0 = raHours * 15 * DEG;
  const d0 = decDeg * DEG;
  const xi = xiDeg * DEG;
  const eta = etaDeg * DEG;
  const denom = Math.cos(d0) - eta * Math.sin(d0);
  const ra = a0 + Math.atan2(xi, denom);
  const dec = Math.atan2(Math.sin(d0) + eta * Math.cos(d0), Math.hypot(xi, denom));
  const raH = ((ra * RAD) / 15) % 24;
  return { ra: raH < 0 ? raH + 24 : raH, dec: dec * RAD };
}

export interface FrameTile {
  /** Four corners in RA (hours) and Dec (degrees), in drawing order. */
  corners: { ra: number; dec: number }[];
}

/**
 * The tiles of a camera frame or mosaic centered on a target, on the sky. `rotationDeg` is the position angle of
 * the frame's top edge, from north through east, as a framing tool states it. Tiles step by the frame size less
 * the overlap, the same grid mosaicCoverageDeg() in telescopeFov.ts measures.
 */
export function frameTiles(
  center: { ra: number; dec: number },
  fov: { widthDeg: number; heightDeg: number },
  rotationDeg: number,
  mosaic: { cols: number; rows: number; overlap: number } = { cols: 1, rows: 1, overlap: 0 },
): FrameTile[] {
  const th = rotationDeg * DEG;
  // "Up" on the frame is the position angle; "right" is west of it, as on a north-up picture with east on the left.
  const up = [Math.sin(th), Math.cos(th)];
  const right = [-Math.cos(th), Math.sin(th)];
  const stepX = fov.widthDeg * (1 - mosaic.overlap);
  const stepY = fov.heightDeg * (1 - mosaic.overlap);
  const tiles: FrameTile[] = [];
  for (let r = 0; r < mosaic.rows; r++) {
    for (let c = 0; c < mosaic.cols; c++) {
      const cx = (c - (mosaic.cols - 1) / 2) * stepX;
      const cy = ((mosaic.rows - 1) / 2 - r) * stepY;
      const corners = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([sx, sy]) => {
        const x = cx + (sx * fov.widthDeg) / 2;
        const y = cy + (sy * fov.heightDeg) / 2;
        const xi = x * right[0] + y * up[0];
        const eta = x * right[1] + y * up[1];
        return offsetOnSky(center.ra, center.dec, xi, eta);
      });
      tiles.push({ corners });
    }
  }
  return tiles;
}

/** Angular distance in degrees between two alt/az directions. */
export function separationDeg(a: AltAz, b: AltAz): number {
  const c = Math.sin(a.alt * DEG) * Math.sin(b.alt * DEG)
    + Math.cos(a.alt * DEG) * Math.cos(b.alt * DEG) * Math.cos((a.az - b.az) * DEG);
  return Math.acos(Math.max(-1, Math.min(1, c))) * RAD;
}

/** The blocked altitude a 36-bucket horizon profile gives at an azimuth (same buckets as astroCalc's horizonAltAt). */
export function horizonAltitudeAt(profile: readonly number[] | null | undefined, azDeg: number): number {
  if (!profile || profile.length !== 36) return 0;
  const idx = Math.floor((((azDeg % 360) + 360) % 360) / 10) % 36;
  return profile[idx] ?? 0;
}
