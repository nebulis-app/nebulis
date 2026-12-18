export type ResampleKind = 'bilinear' | 'lanczos3';

/** Lanczos-3 weights for the six pixels around a point, in steps of 1/1024 of a pixel. Each row adds up to 1. */
const STEPS = 1024;
const TABLE = (() => {
  const kernel = (x: number): number => {
    if (x === 0) return 1;
    if (Math.abs(x) >= 3) return 0;
    const p = Math.PI * x;
    return (3 * Math.sin(p) * Math.sin(p / 3)) / (p * p);
  };
  const table = new Float64Array((STEPS + 1) * 6);
  for (let s = 0; s <= STEPS; s++) {
    let sum = 0;
    for (let k = 0; k < 6; k++) sum += table[s * 6 + k] = kernel(k - 2 - s / STEPS);
    for (let k = 0; k < 6; k++) table[s * 6 + k] /= sum;
  }
  return table;
})();

/**
 * The value of each plane at (x, y), into `out`. The point must lie inside the planes; pixels past an edge repeat it.
 *
 * Lanczos keeps stars sharper than bilinear. Next to a clipped star it overshoots and leaves a dark ring, so, as Siril does, its
 * result is held within the lowest and highest of the four pixels around the point: a ring is a value outside them, while a
 * sharp edge or core stays inside.
 */
export function sampleAll(planes: readonly Float32Array[], w: number, h: number, x: number, y: number, kind: ResampleKind, out: Float32Array): void {
  const ix = Math.min(w - 1, Math.floor(x)), iy = Math.min(h - 1, Math.floor(y));
  const x1 = Math.min(w - 1, ix + 1), y1 = Math.min(h - 1, iy + 1), fx = x - ix, fy = y - iy;
  if (kind === 'bilinear') {
    for (let c = 0; c < planes.length; c++) {
      const p = planes[c];
      const top = p[iy * w + ix] * (1 - fx) + p[iy * w + x1] * fx, bottom = p[y1 * w + ix] * (1 - fx) + p[y1 * w + x1] * fx;
      out[c] = top * (1 - fy) + bottom * fy;
    }
    return;
  }
  const tx = Math.round(fx * STEPS) * 6, ty = Math.round(fy * STEPS) * 6;
  const inside = ix >= 2 && iy >= 2 && ix + 3 < w && iy + 3 < h;
  for (let c = 0; c < planes.length; c++) {
    const p = planes[c];
    let sum = 0;
    if (inside) {
      for (let j = 0, row = (iy - 2) * w + ix - 2; j < 6; j++, row += w) {
        sum += (p[row] * TABLE[tx] + p[row + 1] * TABLE[tx + 1] + p[row + 2] * TABLE[tx + 2] + p[row + 3] * TABLE[tx + 3]
          + p[row + 4] * TABLE[tx + 4] + p[row + 5] * TABLE[tx + 5]) * TABLE[ty + j];
      }
    } else {
      for (let j = 0; j < 6; j++) {
        const row = Math.max(0, Math.min(h - 1, iy + j - 2)) * w;
        let line = 0;
        for (let i = 0; i < 6; i++) line += p[row + Math.max(0, Math.min(w - 1, ix + i - 2))] * TABLE[tx + i];
        sum += line * TABLE[ty + j];
      }
    }
    const a = p[iy * w + ix], b = p[iy * w + x1], d = p[y1 * w + ix], e = p[y1 * w + x1];
    const low = Math.min(a, b, d, e), high = Math.max(a, b, d, e);
    out[c] = sum < low ? low : sum > high ? high : sum;
  }
}
