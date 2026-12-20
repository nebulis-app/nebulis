/**
 * Star alignment for the stacked preview (jjmartres/nebulis#105): the stars of a reduced frame, and the rotation,
 * scale and shift that lay one frame's stars on another's.
 *
 * Frames of one night move by a few pixels and turn a little (field rotation, a meridian flip turns them half a
 * turn), so a similarity (rotation, scale near 1, shift) is enough. The match tries every pair of bright stars in
 * the frame against the pairs of the reference that are as far apart, and keeps the transform that lays the most
 * stars on stars; a least-squares fit on those stars then refines it.
 */

export interface Star { x: number; y: number; flux: number }

/** cur → ref: xr = a·x − b·y + tx, yr = b·x + a·y + ty (a = s·cos θ, b = s·sin θ). */
export interface Similarity { a: number; b: number; tx: number; ty: number }

export interface Match { transform: Similarity; inliers: number }

const BLOCK = 32;
const BORDER = 4;
const MIN_PAIR_PX = 20;
const SCALE_TOLERANCE = 0.03;
const INLIER_PX = 2.5;
const MIN_INLIERS = 8;
/** Stars used to form pairs; more stars are used to count inliers. */
const HYPOTHESIS_STARS = 30;

/**
 * The brightest stars of a brightness plane: local peaks 5 noise levels above a background read from 32-pixel
 * blocks, located by their light-weighted centroid. Brightest first, at most `max`.
 */
export function findStars(lum: Float32Array, width: number, height: number, max = 80): Star[] {
  const bx = Math.ceil(width / BLOCK), by = Math.ceil(height / BLOCK);
  const bg = new Float32Array(bx * by);
  const mads = new Float32Array(bx * by);
  const scratch = new Float32Array((BLOCK / 2) * (BLOCK / 2));
  for (let j = 0; j < by; j++) {
    for (let i = 0; i < bx; i++) {
      let k = 0;
      for (let y = j * BLOCK; y < Math.min(height, (j + 1) * BLOCK); y += 2) {
        for (let x = i * BLOCK; x < Math.min(width, (i + 1) * BLOCK); x += 2) scratch[k++] = lum[y * width + x];
      }
      const vals = scratch.subarray(0, k).sort();
      const m = vals[k >> 1] ?? 0;
      for (let q = 0; q < k; q++) vals[q] = Math.abs(vals[q] - m);
      vals.sort();
      bg[j * bx + i] = m;
      mads[j * bx + i] = vals[k >> 1] ?? 0;
    }
  }
  const noise = Math.max(1e-6, 1.4826 * (mads.slice().sort()[mads.length >> 1] ?? 0));
  const back = (x: number, y: number) => bg[Math.min(by - 1, (y / BLOCK) | 0) * bx + Math.min(bx - 1, (x / BLOCK) | 0)];

  const found: Star[] = [];
  for (let y = BORDER; y < height - BORDER; y++) {
    for (let x = BORDER; x < width - BORDER; x++) {
      const i = y * width + x;
      const v = lum[i];
      const b = back(x, y);
      if (v < b + 5 * noise) continue;
      let peak = true;
      for (let dy = -1; dy <= 1 && peak; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const w = lum[i + dy * width + dx];
          // Ties go to the first pixel in scan order, so a flat-topped star is found once.
          if (w > v || (w === v && (dy < 0 || (dy === 0 && dx < 0)))) { peak = false; break; }
        }
      }
      if (!peak) continue;
      let sx = 0, sy = 0, sw = 0;
      for (let dy = -3; dy <= 3; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -3; dx <= 3; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          const w = lum[yy * width + xx] - b;
          if (w <= 0) continue;
          sx += w * xx; sy += w * yy; sw += w;
        }
      }
      if (sw > 0) found.push({ x: sx / sw, y: sy / sw, flux: sw });
    }
  }
  found.sort((p, q) => q.flux - p.flux);
  const kept: Star[] = [];
  for (const s of found) {
    if (kept.some(k => (k.x - s.x) ** 2 + (k.y - s.y) ** 2 < 16)) continue;
    kept.push(s);
    if (kept.length >= max) break;
  }
  return kept;
}

export function applySimilarity(t: Similarity, x: number, y: number): [number, number] {
  return [t.a * x - t.b * y + t.tx, t.b * x + t.a * y + t.ty];
}

/** A grid of the reference stars, to find the one nearest a point in constant time. */
function starIndex(stars: Star[]): (x: number, y: number) => number {
  const cell = 8;
  const grid = new Map<string, number[]>();
  stars.forEach((s, i) => {
    const k = `${Math.floor(s.x / cell)},${Math.floor(s.y / cell)}`;
    const list = grid.get(k);
    if (list) list.push(i); else grid.set(k, [i]);
  });
  return (x, y) => {
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
    let best = -1, bestD = INLIER_PX * INLIER_PX;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const i of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          const d = (stars[i].x - x) ** 2 + (stars[i].y - y) ** 2;
          if (d <= bestD) { bestD = d; best = i; }
        }
      }
    }
    return best;
  };
}

function pairsOf(cur: Star[], t: Similarity, nearest: (x: number, y: number) => number): Array<[number, number]> {
  const pairs: Array<[number, number]> = [];
  const used = new Set<number>();
  cur.forEach((s, i) => {
    const [x, y] = applySimilarity(t, s.x, s.y);
    const j = nearest(x, y);
    if (j >= 0 && !used.has(j)) { used.add(j); pairs.push([i, j]); }
  });
  return pairs;
}

/** Least-squares similarity laying `cur[i]` on `ref[j]` for each pair. */
function fitSimilarity(cur: Star[], ref: Star[], pairs: Array<[number, number]>): Similarity {
  let cx = 0, cy = 0, rx = 0, ry = 0;
  for (const [i, j] of pairs) { cx += cur[i].x; cy += cur[i].y; rx += ref[j].x; ry += ref[j].y; }
  const n = pairs.length;
  cx /= n; cy /= n; rx /= n; ry /= n;
  let num1 = 0, num2 = 0, den = 0;
  for (const [i, j] of pairs) {
    const x = cur[i].x - cx, y = cur[i].y - cy, X = ref[j].x - rx, Y = ref[j].y - ry;
    num1 += x * X + y * Y;
    num2 += x * Y - y * X;
    den += x * x + y * y;
  }
  const a = num1 / den, b = num2 / den;
  return { a, b, tx: rx - (a * cx - b * cy), ty: ry - (b * cx + a * cy) };
}

/** The transform that lays `cur` on `ref`, or null when too few stars agree. */
export function matchStars(ref: Star[], cur: Star[]): Match | null {
  if (ref.length < MIN_INLIERS || cur.length < MIN_INLIERS) return null;
  const nearest = starIndex(ref);
  const hr = ref.slice(0, HYPOTHESIS_STARS), hc = cur.slice(0, HYPOTHESIS_STARS);
  const refPairs: Array<{ i: number; j: number; d: number }> = [];
  for (let i = 0; i < hr.length; i++) {
    for (let j = i + 1; j < hr.length; j++) {
      const d = Math.hypot(hr[j].x - hr[i].x, hr[j].y - hr[i].y);
      if (d >= MIN_PAIR_PX) refPairs.push({ i, j, d });
    }
  }
  refPairs.sort((p, q) => p.d - q.d);
  const lowerBound = (d: number) => {
    let lo = 0, hi = refPairs.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (refPairs[mid].d < d) lo = mid + 1; else hi = mid; }
    return lo;
  };

  let best: { t: Similarity; count: number } | null = null;
  const enough = Math.ceil(0.8 * Math.min(ref.length, cur.length));
  outer:
  for (let k = 0; k < hc.length; k++) {
    for (let l = k + 1; l < hc.length; l++) {
      const vx = hc[l].x - hc[k].x, vy = hc[l].y - hc[k].y;
      const d = Math.hypot(vx, vy);
      if (d < MIN_PAIR_PX) continue;
      for (let p = lowerBound(d * (1 - SCALE_TOLERANCE)); p < refPairs.length && refPairs[p].d <= d * (1 + SCALE_TOLERANCE); p++) {
        const rp = refPairs[p];
        for (const [i, j] of [[rp.i, rp.j], [rp.j, rp.i]]) {
          const ux = hr[j].x - hr[i].x, uy = hr[j].y - hr[i].y;
          const s = rp.d / d;
          const theta = Math.atan2(uy, ux) - Math.atan2(vy, vx);
          const a = s * Math.cos(theta), b = s * Math.sin(theta);
          const t = { a, b, tx: hr[i].x - (a * hc[k].x - b * hc[k].y), ty: hr[i].y - (b * hc[k].x + a * hc[k].y) };
          const count = pairsOf(cur, t, nearest).length;
          if (!best || count > best.count) {
            best = { t, count };
            if (count >= enough) break outer;
          }
        }
      }
    }
  }
  if (!best || best.count < MIN_INLIERS) return null;
  let t = best.t;
  let pairs = pairsOf(cur, t, nearest);
  for (let round = 0; round < 2 && pairs.length >= 3; round++) {
    t = fitSimilarity(cur, ref, pairs);
    pairs = pairsOf(cur, t, nearest);
  }
  const scale = Math.hypot(t.a, t.b);
  if (pairs.length < MIN_INLIERS || Math.abs(scale - 1) > SCALE_TOLERANCE) return null;
  return { transform: t, inliers: pairs.length };
}
