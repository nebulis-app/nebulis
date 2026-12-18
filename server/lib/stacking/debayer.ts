import type { BayerPattern, Rect } from './types.js';

export type DebayerKind = 'bilinear' | 'gradient' | 'rcd';

/** The color of each cell of a pattern's 2 x 2 block: 0 red, 1 green, 2 blue. */
export function patternColors(pattern: BayerPattern): [number, number, number, number] {
  const color = (c: string): number => 'RGB'.indexOf(c);
  return [color(pattern[0]), color(pattern[1]), color(pattern[2]), color(pattern[3])];
}

/**
 * Bilinear debayer of a rectangle cut from a larger frame. `rect` says where it starts in the whole frame, which fixes each
 * pixel's color. Callers keep a margin of one pixel they do not use, so how the edges are handled only shows at the edge of the
 * frame: the last pixel is repeated, as in the Swift engine, or with `mirror` the rectangle is reflected, which gives the
 * outermost ring neighbors of the right color.
 */
export function debayerBilinear(m: Float32Array, rect: Rect, pattern: BayerPattern, out: [Float32Array, Float32Array, Float32Array], mirror = false): void {
  const { width: w, height: h } = rect, edge = mirror && w > 1 && h > 1 ? 1 : 0, colors = patternColors(pattern), [r, g, b] = out;
  for (let y = 0; y < h; y++) {
    const row = y * w, up = (y > 0 ? y - 1 : edge) * w, down = (y < h - 1 ? y + 1 : y - edge) * w, py = ((y + rect.y) & 1) << 1;
    for (let x = 0; x < w; x++) {
      const i = row + x, v = m[i], left = x > 0 ? x - 1 : edge, right = x < w - 1 ? x + 1 : x - edge;
      const c = colors[py | ((x + rect.x) & 1)];
      if (c === 1) {
        g[i] = v;
        const across = (m[row + left] + m[row + right]) * 0.5, along = (m[up + x] + m[down + x]) * 0.5;
        // Red sits beside this green on the same row in half the cells, above and below it in the others.
        if (colors[py | ((x + rect.x + 1) & 1)] === 0) { r[i] = across; b[i] = along; } else { b[i] = across; r[i] = along; }
      } else {
        g[i] = (m[row + left] + m[row + right] + m[up + x] + m[down + x]) * 0.25;
        const corners = (m[up + left] + m[up + right] + m[down + left] + m[down + right]) * 0.25;
        if (c === 0) { r[i] = v; b[i] = corners; } else { b[i] = v; r[i] = corners; }
      }
    }
  }
}

/**
 * Debayer that keeps stars narrow and color noise low, in two steps. Green comes first, with the gradient correction of
 * Malvar, He and Cutler, "High-quality linear interpolation for demosaicing of Bayer-patterned color images" (ICASSP 2004):
 * the plain average, corrected by how sharply the pixel's own color changes there. Red and blue then come from their
 * difference to green, averaged over the neighbors: that difference changes slowly, so the detail is taken from green, which
 * has twice the pixels. Next to a clipped star both steps leave dark and bright spots, so a pixel with anything over
 * `clampAbove` around it keeps the plain average.
 *
 * Needs a margin of three pixels and, in `over`, room for as many values as `m` has; the outermost ring of the rectangle keeps the plain average of red and blue.
 */
export function debayerGradient(
  m: Float32Array, rect: Rect, pattern: BayerPattern, clampAbove: number, out: [Float32Array, Float32Array, Float32Array], over: Float32Array = new Float32Array(m.length),
): void {
  debayerBilinear(m, rect, pattern, out, true);
  const { width: w, height: h } = rect;
  if (w < 5 || h < 5) return;
  const colors = patternColors(pattern), [r, g, b] = out;
  for (let y = 2; y < h - 2; y++) {
    const py = ((y + rect.y) & 1) << 1;
    const first = colors[py | (rect.x & 1)] === 1 ? 3 : 2;
    for (let i = y * w + first, end = y * w + w - 2; i < end; i += 2) {
      g[i] = (4 * m[i] + 2 * (m[i - 1] + m[i + 1] + m[i - w] + m[i + w]) - m[i - 2] - m[i + 2] - m[i - 2 * w] - m[i + 2 * w]) / 8;
    }
  }
  // What the pixel's own color has over green.
  for (let i = 0, n = w * h; i < n; i++) over[i] = m[i] - g[i];
  const clipped = clampAbove < Infinity ? nearBright(m, w, h, clampAbove) : null;
  for (let y = 1; y < h - 1; y++) {
    const py = ((y + rect.y) & 1) << 1;
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, c = colors[py | ((x + rect.x) & 1)];
      if (clipped && clipped[i] === 1) {
        // `g` was corrected above; put the plain average back.
        if (c !== 1) g[i] = (m[i - 1] + m[i + 1] + m[i - w] + m[i + w]) / 4;
        continue;
      }
      if (c === 1) {
        const across = g[i] + (over[i - 1] + over[i + 1]) / 2, along = g[i] + (over[i - w] + over[i + w]) / 2;
        if (colors[py | ((x + rect.x + 1) & 1)] === 0) { r[i] = across; b[i] = along; } else { b[i] = across; r[i] = along; }
      } else {
        (c === 0 ? b : r)[i] = g[i] + (over[i - w - 1] + over[i - w + 1] + over[i + w - 1] + over[i + w + 1]) / 4;
      }
    }
  }
}

/** Marks the pixels within `reach` of one brighter than `limit`: all that a debayered pixel is made from. Null when there are none. */
function nearBright(m: Float32Array, w: number, h: number, limit: number, reach = 3): Uint8Array | null {
  let marked: Uint8Array | null = null;
  for (let i = 0, n = w * h; i < n; i++) {
    if (m[i] <= limit) continue;
    marked ??= new Uint8Array(n);
    const x = i % w, y = (i - x) / w, x0 = Math.max(0, x - reach), x1 = Math.min(w, x + reach + 1);
    for (let j = Math.max(0, y - reach); j <= Math.min(h - 1, y + reach); j++) marked.fill(1, j * w + x0, j * w + x1);
  }
  return marked;
}

/** Working arrays for `debayerRcd`, kept between calls: a stack debayers every frame once per tile. */
const rcdKept = { length: 0, vh: new Float32Array(0), pq: new Float32Array(0), lpf: new Float32Array(0), a: new Float32Array(0), b: new Float32Array(0) };
function rcdBuffers(n: number): typeof rcdKept {
  if (rcdKept.length < n) {
    Object.assign(rcdKept, { length: n, vh: new Float32Array(n), pq: new Float32Array(n), lpf: new Float32Array(n), a: new Float32Array(n), b: new Float32Array(n) });
  }
  return rcdKept;
}

const EPS = 1e-9;
/** The ratio correction of RCD: how much brighter the low-passed picture is here than two pixels away. 1 where it means nothing. */
const ratio = (here: number, there: number): number => (here > 0 && there > 0 ? (2 * here) / (here + there) : 1);
/** The direction weight of a pixel, or its four diagonal neighbors' when they are surer of theirs. */
function discOf(dir: Float32Array, i: number, w: number): number {
  const central = dir[i], around = 0.25 * (dir[i - w - 1] + dir[i - w + 1] + dir[i + w - 1] + dir[i + w + 1]);
  return Math.abs(0.5 - central) < Math.abs(0.5 - around) ? around : central;
}

/**
 * Ratio Corrected Demosaicing (Luis Sanz Rodríguez, 2017), Siril's and RawTherapee's default: each missing value is taken along
 * the direction the picture changes least in, so a star keeps its round core in red and blue too, and green is corrected by the
 * ratio of a low-passed copy of the mosaic rather than a difference, which suits light that is mostly star on dark sky.
 *
 * Closer than seven pixels to the rectangle's edge the plain average is kept, and values are only exactly those of a larger
 * rectangle ten pixels in. Next to anything over `clampAbove` the plain average is kept too, as in `debayerGradient`.
 */
export function debayerRcd(m: Float32Array, rect: Rect, pattern: BayerPattern, clampAbove: number, out: [Float32Array, Float32Array, Float32Array]): void {
  debayerBilinear(m, rect, pattern, out, true);
  const { width: w, height: h } = rect;
  if (w < 16 || h < 16) return;
  const n = w * h, w2 = 2 * w, w3 = 3 * w, w4 = 4 * w;
  const colors = patternColors(pattern), g = out[1];
  const colorAt = (x: number, y: number): number => colors[(((y + rect.y) & 1) << 1) | ((x + rect.x) & 1)];
  const { vh, pq, lpf, a, b } = rcdBuffers(n);
  const clipped = clampAbove < Infinity ? nearBright(m, w, h, clampAbove, 4) : null;

  // 1. How sharply the mosaic changes up and down, and across: squared high-pass filters, summed over three pixels.
  for (let y = 3; y < h - 3; y++) {
    for (let x = 3, i = y * w + 3; x < w - 3; x++, i++) {
      const v = m[i - w3] - m[i - w] - m[i + w] + m[i + w3] - 3 * (m[i - w2] + m[i + w2]) + 6 * m[i];
      const hz = m[i - 3] - m[i - 1] - m[i + 1] + m[i + 3] - 3 * (m[i - 2] + m[i + 2]) + 6 * m[i];
      a[i] = v * v; b[i] = hz * hz;
    }
  }
  for (let y = 4; y < h - 4; y++) {
    for (let x = 4, i = y * w + 4; x < w - 4; x++, i++) {
      const vs = EPS + a[i - w] + a[i] + a[i + w], hs = EPS + b[i - 1] + b[i] + b[i + 1];
      vh[i] = vs / (vs + hs);
    }
  }
  // Green and another color alternate along every row of a Bayer mosaic, so each pass steps two pixels from the first of its kind.
  const firstOf = (green: boolean, x: number, y: number): number => ((colorAt(x, y) === 1) === green ? x : x + 1);
  // 2. A low-passed copy, the same whatever the color of the pixel. Only read at red and blue sites, and at the same color two away.
  for (let y = 1; y < h - 1; y++) {
    for (let x = firstOf(false, 1, y), i = y * w + x; x < w - 1; x += 2, i += 2) {
      lpf[i] = m[i] + 0.5 * (m[i - w] + m[i + w] + m[i - 1] + m[i + 1]) + 0.25 * (m[i - w - 1] + m[i - w + 1] + m[i + w - 1] + m[i + w + 1]);
    }
  }
  // 3. Green where the sensor has red or blue.
  for (let y = 5; y < h - 5; y++) {
    for (let x = firstOf(false, 5, y), i = y * w + x; x < w - 5; x += 2, i += 2) {
      if (clipped?.[i]) continue;
      const c = m[i];
      const nG = EPS + Math.abs(m[i - w] - m[i + w]) + Math.abs(c - m[i - w2]) + Math.abs(m[i - w] - m[i - w3]) + Math.abs(m[i - w2] - m[i - w4]);
      const sG = EPS + Math.abs(m[i + w] - m[i - w]) + Math.abs(c - m[i + w2]) + Math.abs(m[i + w] - m[i + w3]) + Math.abs(m[i + w2] - m[i + w4]);
      const wG = EPS + Math.abs(m[i - 1] - m[i + 1]) + Math.abs(c - m[i - 2]) + Math.abs(m[i - 1] - m[i - 3]) + Math.abs(m[i - 2] - m[i - 4]);
      const eG = EPS + Math.abs(m[i + 1] - m[i - 1]) + Math.abs(c - m[i + 2]) + Math.abs(m[i + 1] - m[i + 3]) + Math.abs(m[i + 2] - m[i + 4]);
      const nE = m[i - w] * ratio(lpf[i], lpf[i - w2]), sE = m[i + w] * ratio(lpf[i], lpf[i + w2]);
      const wE = m[i - 1] * ratio(lpf[i], lpf[i - 2]), eE = m[i + 1] * ratio(lpf[i], lpf[i + 2]);
      const vE = (sG * nE + nG * sE) / (nG + sG), hE = (wG * eE + eG * wE) / (eG + wG);
      const disc = discOf(vh, i, w);
      g[i] = disc * hE + (1 - disc) * vE;
    }
  }
  // 4. The same along the diagonals, for red at blue and blue at red. Only read at red and blue sites, whose diagonal
  // neighbors are red and blue too.
  for (let y = 3; y < h - 3; y++) {
    for (let x = firstOf(false, 3, y), i = y * w + x; x < w - 3; x += 2, i += 2) {
      const p = m[i - w3 - 3] - m[i - w - 1] - m[i + w + 1] + m[i + w3 + 3] - 3 * (m[i - w2 - 2] + m[i + w2 + 2]) + 6 * m[i];
      const q = m[i - w3 + 3] - m[i - w + 1] - m[i + w - 1] + m[i + w3 - 3] - 3 * (m[i - w2 + 2] + m[i + w2 - 2]) + 6 * m[i];
      a[i] = p * p; b[i] = q * q;
    }
  }
  for (let y = 4; y < h - 4; y++) {
    for (let x = firstOf(false, 4, y), i = y * w + x; x < w - 4; x += 2, i += 2) {
      const ps = EPS + a[i - w - 1] + a[i] + a[i + w + 1], qs = EPS + b[i - w + 1] + b[i] + b[i + w - 1];
      pq[i] = ps / (ps + qs);
    }
  }
  for (let y = 6; y < h - 6; y++) {
    const start = firstOf(false, 6, y), P = out[colorAt(start, y) === 0 ? 2 : 0];
    for (let x = start, i = y * w + x; x < w - 6; x += 2, i += 2) {
      if (clipped?.[i]) continue;
      const nw = EPS + Math.abs(P[i - w - 1] - P[i + w + 1]) + Math.abs(P[i - w - 1] - P[i - w3 - 3]) + Math.abs(g[i] - g[i - w2 - 2]);
      const ne = EPS + Math.abs(P[i - w + 1] - P[i + w - 1]) + Math.abs(P[i - w + 1] - P[i - w3 + 3]) + Math.abs(g[i] - g[i - w2 + 2]);
      const sw = EPS + Math.abs(P[i + w - 1] - P[i - w + 1]) + Math.abs(P[i + w - 1] - P[i + w3 - 3]) + Math.abs(g[i] - g[i + w2 - 2]);
      const se = EPS + Math.abs(P[i + w + 1] - P[i - w - 1]) + Math.abs(P[i + w + 1] - P[i + w3 + 3]) + Math.abs(g[i] - g[i + w2 + 2]);
      const nwE = P[i - w - 1] - g[i - w - 1], neE = P[i - w + 1] - g[i - w + 1], swE = P[i + w - 1] - g[i + w - 1], seE = P[i + w + 1] - g[i + w + 1];
      const pE = (nw * seE + se * nwE) / (nw + se), qE = (ne * swE + sw * neE) / (ne + sw);
      const disc = discOf(pq, i, w);
      P[i] = g[i] + (1 - disc) * pE + disc * qE;
    }
  }
  // 5. Red and blue where the sensor has green, up and down or across like green was.
  const [red, , blue] = out;
  for (let y = 7; y < h - 7; y++) {
    for (let x = firstOf(true, 7, y), i = y * w + x; x < w - 7; x += 2, i += 2) {
      if (clipped?.[i]) continue;
      const disc = discOf(vh, i, w);
      for (let k = 0; k < 2; k++) {
        const P = k === 0 ? red : blue;
        const nG = EPS + Math.abs(g[i] - g[i - w2]) + Math.abs(P[i - w] - P[i + w]) + Math.abs(P[i - w] - P[i - w3]);
        const sG = EPS + Math.abs(g[i] - g[i + w2]) + Math.abs(P[i + w] - P[i - w]) + Math.abs(P[i + w] - P[i + w3]);
        const wG = EPS + Math.abs(g[i] - g[i - 2]) + Math.abs(P[i - 1] - P[i + 1]) + Math.abs(P[i - 1] - P[i - 3]);
        const eG = EPS + Math.abs(g[i] - g[i + 2]) + Math.abs(P[i + 1] - P[i - 1]) + Math.abs(P[i + 1] - P[i + 3]);
        const nE = P[i - w] - g[i - w], sE = P[i + w] - g[i + w], wE = P[i - 1] - g[i - 1], eE = P[i + 1] - g[i + 1];
        const vE = (nG * sE + sG * nE) / (nG + sG), hE = (eG * wE + wG * eE) / (eG + wG);
        P[i] = g[i] + (1 - disc) * vE + disc * hE;
      }
    }
  }
}
