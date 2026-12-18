/**
 * Nebulis's own background removal: a smooth surface is fitted to the sky and taken away. Used when GraXpert is not
 * installed. It handles vignetting and a light-pollution slope, not sharp-edged glow. Runs in the worker.
 */
import type { LinearImage } from './pipeline.js';

/** The powers of x and y of a surface of degree three. */
const TERMS: [number, number][] = [[0, 0], [1, 0], [0, 1], [2, 0], [1, 1], [0, 2], [3, 0], [2, 1], [1, 2], [0, 3]];

const median = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;

/** Solves a small symmetric system by elimination with pivoting. */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    [b[col], b[pivot]] = [b[pivot], b[col]];
    if (Math.abs(a[col][col]) < 1e-12) continue;
    for (let r = col + 1; r < n; r++) {
      const f = a[r][col] / a[col][col];
      for (let c = col; c < n; c++) a[r][c] -= f * a[col][c];
      b[r] -= f * b[col];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = b[r];
    for (let c = r + 1; c < n; c++) sum -= a[r][c] * x[c];
    x[r] = Math.abs(a[r][r]) < 1e-12 ? 0 : sum / a[r][r];
  }
  return x;
}

interface Tile { x: number; y: number; value: number }

function fit(tiles: Tile[]): number[] {
  const rows = tiles.map(t => TERMS.map(([i, j]) => t.x ** i * t.y ** j));
  const a = TERMS.map((_, i) => TERMS.map((__, j) => rows.reduce((s, r) => s + r[i] * r[j], 0)));
  const b = TERMS.map((_, i) => rows.reduce((s, r, k) => s + r[i] * tiles[k].value, 0));
  return solve(a, b);
}

const at = (c: number[], x: number, y: number): number => TERMS.reduce((s, [i, j], k) => s + c[k] * x ** i * y ** j, 0);

export function removeBackground(image: LinearImage): LinearImage {
  const { width, height } = image;
  const side = Math.max(4, Math.floor(Math.min(width, height) / 16));
  const cols = Math.floor(width / side), rows = Math.floor(height / side);
  // Too few patches to tell a sky from what is in it.
  if (cols * rows < 4 * TERMS.length) return image;
  const nx = (x: number) => (2 * x) / (width - 1) - 1, ny = (y: number) => (2 * y) / (height - 1) - 1;

  const planes = image.planes.map(plane => {
    const tiles: Tile[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x0 = Math.floor((c * width) / cols), x1 = Math.floor(((c + 1) * width) / cols);
        const y0 = Math.floor((r * height) / rows), y1 = Math.floor(((r + 1) * height) / rows);
        const values: number[] = [];
        for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) values.push(plane[y * width + x]);
        tiles.push({ x: nx((x0 + x1) / 2), y: ny((y0 + y1) / 2), value: median(values) });
      }
    }
    // Fit, then drop the patches that stand out (a galaxy or nebula is brighter than the sky around it) and fit again.
    let kept = tiles, surface = fit(kept);
    for (let pass = 0; pass < 4; pass++) {
      const residuals = tiles.map(t => t.value - at(surface, t.x, t.y));
      const centre = median([...residuals]);
      const spread = 1.4826 * median(residuals.map(v => Math.abs(v - centre))) || 1e-6;
      const next = tiles.filter((_, i) => residuals[i] - centre < 1.5 * spread && residuals[i] - centre > -3 * spread);
      if (next.length < 2 * TERMS.length) break;
      kept = next;
      surface = fit(kept);
    }
    // The sky keeps its typical level: only the shape of the surface is removed.
    const level = median(kept.map(t => t.value));
    const out = new Float32Array(plane.length);
    for (let y = 0; y < height; y++) {
      const v = ny(y);
      // Along one row the surface is a cubic in x, so its four numbers are worked out once.
      const k = [0, 0, 0, 0];
      TERMS.forEach(([i, j], t) => { k[i] += surface[t] * v ** j; });
      for (let x = 0; x < width; x++) {
        const u = nx(x);
        out[y * width + x] = plane[y * width + x] - (k[0] + u * (k[1] + u * (k[2] + u * k[3]))) + level;
      }
    }
    return out;
  });
  return { width, height, planes };
}
