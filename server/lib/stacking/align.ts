/**
 * Aligns one frame to a reference from their star lists alone, ported from `Registration.swift`.
 *
 * The mount is alt-azimuth, so frames differ by a turn and a shift and no real change of scale. Pairs of bright stars in the
 * frame are tried against reference pairs of the same separation, each guess is scored by how many other stars then land on a
 * reference star, and the best is refined by least squares over all its matches. A meridian flip is only a turn of 180 degrees.
 */
import type { Star } from './stars.js';

/** `x' = a x - b y + tx`, `y' = b x + a y + ty`: a turn, an even scale and a shift. */
export interface Similarity { a: number; b: number; tx: number; ty: number }
export const IDENTITY: Similarity = { a: 1, b: 0, tx: 0, ty: 0 };

export function apply(t: Similarity, x: number, y: number): [number, number] {
  return [t.a * x - t.b * y + t.tx, t.b * x + t.a * y + t.ty];
}

/** The transform that undoes this one; null when it collapses everything to a point. */
export function invert(t: Similarity): Similarity | null {
  const d = t.a * t.a + t.b * t.b;
  if (!(d > 1e-12)) return null;
  const a = t.a / d, b = -t.b / d;
  return { a, b, tx: -(a * t.tx - b * t.ty), ty: -(b * t.tx + a * t.ty) };
}

export interface Alignment {
  /** Maps the frame's pixels onto the reference's. */
  transform: Similarity;
  matches: number;
  /** Root mean square distance of the matched stars after the transform, in pixels. */
  rms: number;
  /** Median of reference flux over frame flux: above 1 when the frame is dimmer than the reference. */
  fluxRatio: number;
}

const HYPOTHESIS_STARS = 40;
const COARSE = 3;
const FINE = 1;
const SCALE_TOLERANCE = 0.03;
const MIN_SEPARATION = 40;

export function alignStars(frame: Star[], reference: Star[], opts: { minMatches?: number; maxRms?: number } = {}): Alignment | null {
  const minMatches = opts.minMatches ?? 8, maxRms = opts.maxRms ?? 1;
  if (frame.length < minMatches || reference.length < minMatches) return null;
  const f = [...frame].sort((p, q) => q.flux - p.flux), r = [...reference].sort((p, q) => q.flux - p.flux);
  const top = Math.min(HYPOTHESIS_STARS, f.length), topRef = Math.min(HYPOTHESIS_STARS, r.length);
  const grid = new StarGrid(r, COARSE);

  const pairs: { d: number; i: number; j: number }[] = [];
  for (let i = 0; i < topRef; i++) {
    for (let j = i + 1; j < topRef; j++) {
      const d = Math.hypot(r[i].x - r[j].x, r[i].y - r[j].y);
      if (d >= MIN_SEPARATION) pairs.push({ d, i, j });
    }
  }
  pairs.sort((p, q) => p.d - q.d);

  let best: Similarity | null = null, bestInliers = -1;
  search: for (let p = 0; p < top; p++) {
    for (let q = p + 1; q < top; q++) {
      const dx = f[q].x - f[p].x, dy = f[q].y - f[p].y, d = Math.hypot(dx, dy);
      if (d < MIN_SEPARATION) continue;
      const low = d * (1 - SCALE_TOLERANCE), high = d * (1 + SCALE_TOLERANCE), dd = dx * dx + dy * dy;
      let lo = 0, hi = pairs.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (pairs[mid].d < low) lo = mid + 1; else hi = mid; }
      for (let k = lo; k < pairs.length && pairs[k].d <= high; k++) {
        for (let way = 0; way < 2; way++) {
          const s = r[way ? pairs[k].j : pairs[k].i], e = r[way ? pairs[k].i : pairs[k].j];
          const rx = e.x - s.x, ry = e.y - s.y;
          const a = (rx * dx + ry * dy) / dd, b = (ry * dx - rx * dy) / dd;
          const tx = s.x - (a * f[p].x - b * f[p].y), ty = s.y - (b * f[p].x + a * f[p].y);
          let inliers = 0;
          for (let i = 0; i < top; i++) {
            if (grid.nearest(a * f[i].x - b * f[i].y + tx, b * f[i].x + a * f[i].y + ty, COARSE) >= 0) inliers++;
          }
          if (inliers > bestInliers) { best = { a, b, tx, ty }; bestInliers = inliers; }
          if (inliers >= Math.trunc((top * 4) / 5)) break search;
        }
      }
    }
  }
  if (!best) return null;

  // Match every star, fit all four numbers at once, tighten the tolerance, repeat.
  let t: Similarity = best, tolerance = COARSE, matches = 0, rms = Infinity;
  let ratios: number[] = [];
  for (let round = 0; round < 5; round++) {
    const src: Star[] = [], dst: Star[] = [];
    ratios = [];
    for (const s of f) {
      const [x, y] = apply(t, s.x, s.y);
      const at = grid.nearest(x, y, tolerance);
      if (at < 0) continue;
      src.push(s); dst.push(r[at]);
      if (s.flux > 0 && r[at].flux > 0) ratios.push(r[at].flux / s.flux);
    }
    const fit = src.length >= 3 ? leastSquares(src, dst) : null;
    if (!fit) return null;
    t = fit;
    matches = src.length;
    let sum = 0;
    for (let i = 0; i < src.length; i++) {
      const [x, y] = apply(t, src[i].x, src[i].y);
      sum += (x - dst[i].x) ** 2 + (y - dst[i].y) ** 2;
    }
    rms = Math.sqrt(sum / src.length);
    tolerance = Math.max(FINE, Math.min(COARSE, rms * 3));
  }
  if (matches < minMatches || rms > maxRms || Math.abs(Math.hypot(t.a, t.b) - 1) > SCALE_TOLERANCE * 2) return null;
  // The brighter two thirds of the matches: a faint star's flux is mostly noise.
  const bright = ratios.slice(0, Math.max(6, Math.trunc((ratios.length * 2) / 3))).sort((p, q) => p - q);
  return { transform: t, matches, rms, fluxRatio: bright.length >= 6 ? bright[bright.length >> 1] : 1 };
}

function leastSquares(src: Star[], dst: Star[]): Similarity | null {
  const n = src.length;
  let px = 0, py = 0, qx = 0, qy = 0;
  for (let i = 0; i < n; i++) { px += src[i].x; py += src[i].y; qx += dst[i].x; qy += dst[i].y; }
  px /= n; py /= n; qx /= n; qy /= n;
  let same = 0, cross = 0, den = 0;
  for (let i = 0; i < n; i++) {
    const x = src[i].x - px, y = src[i].y - py, X = dst[i].x - qx, Y = dst[i].y - qy;
    same += x * X + y * Y; cross += x * Y - y * X; den += x * x + y * y;
  }
  if (!(den > 1e-9)) return null;
  const a = same / den, b = cross / den;
  return { a, b, tx: qx - (a * px - b * py), ty: qy - (b * px + a * py) };
}

/** Reference stars in a grid, so "the nearest star within a few pixels" is a handful of lookups. */
class StarGrid {
  private readonly cells = new Map<number, number[]>();
  private readonly stars: Star[];
  private readonly cell: number;
  constructor(stars: Star[], cell: number) {
    this.stars = stars;
    this.cell = cell;
    stars.forEach((s, i) => {
      const key = StarGrid.key(Math.floor(s.x / cell), Math.floor(s.y / cell));
      const list = this.cells.get(key);
      if (list) list.push(i); else this.cells.set(key, [i]);
    });
  }
  private static key(cx: number, cy: number): number { return cy * 1_048_576 + cx; }

  /** Index of the nearest star within `radius` (at most one cell), or -1. */
  nearest(x: number, y: number, radius: number): number {
    const cx = Math.floor(x / this.cell), cy = Math.floor(y / this.cell);
    let best = -1, bestD = radius * radius;
    for (let gy = cy - 1; gy <= cy + 1; gy++) {
      for (let gx = cx - 1; gx <= cx + 1; gx++) {
        const list = this.cells.get(StarGrid.key(gx, gy));
        if (!list) continue;
        for (const i of list) {
          const d = (this.stars[i].x - x) ** 2 + (this.stars[i].y - y) ** 2;
          if (d <= bestD) { bestD = d; best = i; }
        }
      }
    }
    return best;
  }
}

/** The share of the reference frame a same-sized frame covers once moved by `t`, from a grid of points. */
export function overlap(t: Similarity, width: number, height: number): number {
  const back = invert(t);
  if (!back) return 0;
  const N = 40;
  let inside = 0;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const [x, y] = apply(back, ((i + 0.5) / N) * (width - 1), ((j + 0.5) / N) * (height - 1));
      if (x >= 0 && x <= width - 1 && y >= 0 && y <= height - 1) inside++;
    }
  }
  return inside / (N * N);
}
