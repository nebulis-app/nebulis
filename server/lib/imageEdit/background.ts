/**
 * Nebulis's own background removal: a smooth surface is fitted under the sky and taken away. Used when GraXpert is not
 * installed. It follows a light-pollution slope, a glow that rises toward one corner and vignetting, and leaves the nebula
 * and the galaxy alone. Runs in the worker.
 *
 * The sky is found as the lower envelope of the picture. Each tile of a grid gives its low quantile (a star or a thread of
 * nebula barely moves it), and a thin-plate surface is fitted through the tiles, stiff enough that it cannot follow a nebula
 * but free to bend with the glow. A tile above the surface is probably nebula and counts for less on the next pass; a tile
 * must be sky in every color to count at all.
 */
import type { LinearImage } from './pipeline.js';

export interface BackgroundOptions {
  /** How many tiles the short side is cut into. */
  cells: number;
  /** Which low quantile of a tile stands for its sky. */
  quantile: number;
  /** How stiff the surface is, in tiles: it bends over about this many. Larger follows the glow less closely. */
  stiffness: number;
  /** Passes of fitting and re-weighting. */
  passes: number;
  /** How far over the surface, in tile noise, a tile may rise before it starts to count for less. */
  tolerance: number;
  /** Over that, a tile's weight falls as a bell with this width, in tile noise. Smaller drops nebula faster. */
  decay: number;
  /**
   * How far to correct a tile's quantile for its own noise: a low quantile sits further under the sky the noisier the tile,
   * and the corners of a stack, where fewer frames overlap, are noisier. The lower tail, which nebula does not touch, gives the
   * noise. 1 is the full correction for a normal spread, 0 leaves the quantile as it is.
   */
  tail: number;
  /**
   * How far under the surface, in tile noise, a tile may fall before it counts for less. A slope steeper than the surface has
   * caught up with puts tiles under it; judging those too hard keeps the surface from ever following them down. Empty edges and
   * dead patches are hundreds of tile noises under, and still go.
   */
  floor: number;
  /**
   * How many times more forgiving the first pass is of tiles over the surface. The tolerance tightens from there to its own
   * value over the first part of the passes. Starting tight lets a surface that has lagged a slope reject the tiles it is
   * lagging and run further from them; starting loose keeps it attached to the data while it is still finding the sky.
   */
  anneal: number;
}

export const BACKGROUND_DEFAULTS: BackgroundOptions = { cells: 40, quantile: 0.25, stiffness: 3, passes: 12, tolerance: 1.5, decay: 0.7, tail: 1, floor: 3, anneal: 4 };

/** Fewer tiles than this on a side cannot tell a sky from what is in it. */
const MIN_CELLS = 8;
/** A tile never counts for nothing, or the surface would be undetermined where all of them are nebula. */
const FLOOR = 1e-6;

const median = (values: ArrayLike<number>): number => {
  const sorted = Float64Array.from(values).sort();
  return sorted[sorted.length >> 1] ?? 0;
};

/** Between a quantile and the median of a normal spread, in units of the gap between that quantile and a lower one at 0.4 of it. */
const TAIL_GAIN = 1.111;

/** The quantile of a tile's samples, corrected for the tile's noise by `tail`, one number per tile and plane. */
function tileValues(image: LinearImage, nx: number, ny: number, quantile: number, tail = 0): Float64Array[] {
  const { width, height, planes } = image;
  const side = Math.min(width / nx, height / ny), stride = Math.max(1, Math.round(side / 24));
  return planes.map(plane => {
    const out = new Float64Array(nx * ny);
    const samples = new Float32Array(Math.ceil(width / nx / stride + 1) * Math.ceil(height / ny / stride + 1));
    for (let j = 0; j < ny; j++) {
      const y0 = Math.floor((j * height) / ny), y1 = Math.floor(((j + 1) * height) / ny);
      for (let i = 0; i < nx; i++) {
        const x0 = Math.floor((i * width) / nx), x1 = Math.floor(((i + 1) * width) / nx);
        let n = 0;
        for (let y = y0; y < y1; y += stride) for (let x = x0; x < x1; x += stride) samples[n++] = plane[y * width + x];
        const sorted = samples.subarray(0, n).sort();
        const at = (q: number): number => sorted[Math.min(n - 1, Math.floor(q * n))] ?? 0;
        const value = at(quantile);
        out[j * nx + i] = tail > 0 ? value + tail * TAIL_GAIN * (value - at(quantile * 0.4)) : value;
      }
    }
    return out;
  });
}

/**
 * The bending energy of a surface on the grid, the thin-plate penalty `b_xx^2 + 2 b_xy^2 + b_yy^2`, as a banded symmetric
 * matrix (lower half, `m + 1` numbers a row). A flat or sloping surface costs nothing, so it carries on in a straight line
 * across a corner where there are no tiles to hold it.
 */
function bendingMatrix(nx: number, ny: number, m: number, scale: number): Float64Array {
  const a = new Float64Array(nx * ny * (m + 1));
  // Cells are listed in rising order, so each pair lands once in the lower half.
  const stencil = (cells: number[], coefs: number[], weight: number): void => {
    for (let p = 0; p < cells.length; p++) for (let q = 0; q <= p; q++) a[cells[p] * (m + 1) + (cells[q] - cells[p] + m)] += weight * coefs[p] * coefs[q];
  };
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (i > 0 && i < nx - 1) stencil([k - 1, k, k + 1], [1, -2, 1], scale);
      if (j > 0 && j < ny - 1) stencil([k - nx, k, k + nx], [1, -2, 1], scale);
      if (i < nx - 1 && j < ny - 1) stencil([k, k + 1, k + nx, k + nx + 1], [1, -1, -1, 1], 2 * scale);
    }
  }
  return a;
}

/** Factors a banded symmetric positive definite matrix in place into `L` (`L L^T`), lower half, `m + 1` numbers a row. */
function factor(a: Float64Array, n: number, m: number): void {
  const w = m + 1;
  for (let i = 0; i < n; i++) {
    for (let j = Math.max(0, i - m); j <= i; j++) {
      let sum = a[i * w + (j - i + m)];
      for (let k = Math.max(0, i - m, j - m); k < j; k++) sum -= a[i * w + (k - i + m)] * a[j * w + (k - j + m)];
      a[i * w + (j - i + m)] = i === j ? Math.sqrt(Math.max(sum, 1e-300)) : sum / a[j * w + m];
    }
  }
}

function solve(l: Float64Array, n: number, m: number, rhs: Float64Array): Float64Array {
  const w = m + 1, x = Float64Array.from(rhs);
  for (let i = 0; i < n; i++) {
    let sum = x[i];
    for (let k = Math.max(0, i - m); k < i; k++) sum -= l[i * w + (k - i + m)] * x[k];
    x[i] = sum / l[i * w + m];
  }
  for (let i = n - 1; i >= 0; i--) {
    let sum = x[i];
    for (let k = i + 1; k <= Math.min(n - 1, i + m); k++) sum -= l[k * w + (i - k + m)] * x[k];
    x[i] = sum / l[i * w + m];
  }
  return x;
}

/** How much a tile counts when it stands `u` noise widths over the surface (negative: under it). */
function weightOf(u: number, tolerance: number, decay: number, floor: number): number {
  if (u > tolerance) { const over = (u - tolerance) / decay; return Math.max(FLOOR, Math.exp(-over * over)); }
  // Far under the surface is a dead patch or an empty edge, not sky.
  if (u < -floor) { const under = (-u - floor) / floor; return Math.max(FLOOR, Math.exp(-under * under)); }
  return 1;
}

function transpose(grid: Float64Array, nx: number, ny: number): Float64Array {
  const out = new Float64Array(grid.length);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) out[i * ny + j] = grid[j * nx + i];
  return out;
}

/** The surface under each plane's tiles, one value per tile. */
function lowerEnvelope(tiles: Float64Array[], nx: number, ny: number, o: BackgroundOptions): Float64Array[] {
  // The band is as wide as two rows, so the rows go along the shorter side.
  if (nx > ny) return lowerEnvelope(tiles.map(t => transpose(t, nx, ny)), ny, nx, o).map(t => transpose(t, ny, nx));
  const n = nx * ny, m = 2 * nx;
  const penalty = bendingMatrix(nx, ny, m, o.stiffness ** 4);
  const w = m + 1;
  const light = new Float64Array(n);
  tiles.forEach(t => { for (let i = 0; i < n; i++) light[i] += t[i] / tiles.length; });
  // The first guess: the darker half of the tiles.
  const cut = median(light);
  let weights = Float64Array.from(light, v => (v <= cut ? 1 : 0.02));
  let surfaces: Float64Array[] = [];
  for (let pass = 0; pass < o.passes; pass++) {
    const a = Float64Array.from(penalty);
    for (let i = 0; i < n; i++) a[i * w + m] += weights[i];
    factor(a, n, m);
    surfaces = tiles.map(t => solve(a, n, m, Float64Array.from(t, (v, i) => v * weights[i])));
    // Each color's tile noise comes from the tiles under its surface, which no nebula has lifted.
    const noise = tiles.map((t, c) => {
      const under: number[] = [];
      for (let i = 0; i < n; i++) { const r = t[i] - surfaces[c][i]; if (r < 0) under.push(-r); }
      return Math.max(1.4826 * median(under), 1e-12);
    });
    // The tolerance and the bell tighten together, geometrically, over the first 60% of the passes.
    const loose = o.anneal ** Math.max(0, 1 - pass / (0.6 * o.passes));
    const next = new Float64Array(n);
    const heights = tiles.map((t, c) => Float64Array.from(t, (v, i) => (v - surfaces[c][i]) / noise[c]));
    let change = 0;
    for (let i = 0; i < n; i++) {
      next[i] = heights.reduce((least, u) => Math.min(least, weightOf(u[i], o.tolerance * loose, o.decay * loose, o.floor)), 1);
      change = Math.max(change, Math.abs(next[i] - weights[i]));
    }
    weights = next;
    if (change < 0.01 && loose === 1) break;
  }
  return surfaces;
}

/** The tile surface at every pixel, by bilinear steps that carry on past the outer tile centers in a straight line. */
function paint(plane: Float32Array, surface: Float64Array, nx: number, ny: number, width: number, height: number, level: number): Float32Array {
  const out = new Float32Array(plane.length);
  const col = new Int32Array(width), colT = new Float64Array(width);
  for (let x = 0; x < width; x++) {
    const f = ((x + 0.5) * nx) / width - 0.5, i = Math.min(nx - 2, Math.max(0, Math.floor(f)));
    col[x] = i; colT[x] = f - i;
  }
  for (let y = 0; y < height; y++) {
    const f = ((y + 0.5) * ny) / height - 0.5, j = Math.min(ny - 2, Math.max(0, Math.floor(f))), t = f - j;
    const top = j * nx, bottom = top + nx;
    for (let x = 0; x < width; x++) {
      const i = col[x], s = colT[x];
      const upper = surface[top + i] + s * (surface[top + i + 1] - surface[top + i]);
      const lower = surface[bottom + i] + s * (surface[bottom + i + 1] - surface[bottom + i]);
      out[y * width + x] = plane[y * width + x] - (upper + t * (lower - upper)) + level;
    }
  }
  return out;
}

export function removeBackground(image: LinearImage, options: Partial<BackgroundOptions> = {}): LinearImage {
  const o = { ...BACKGROUND_DEFAULTS, ...options };
  const { width, height } = image;
  const side = Math.min(width, height) / o.cells;
  const nx = Math.round(width / side), ny = Math.round(height / side);
  if (nx < MIN_CELLS || ny < MIN_CELLS) return image;
  const tiles = tileValues(image, nx, ny, o.quantile, o.tail);
  const surfaces = lowerEnvelope(tiles, nx, ny, o);
  // The sky keeps its typical level: only the shape of the surface is removed.
  const planes = image.planes.map((plane, c) => paint(plane, surfaces[c], nx, ny, width, height, median(surfaces[c])));
  return { width, height, planes };
}
