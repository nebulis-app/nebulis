import type { LinearImage } from './pipeline.js';

const STAR_RADIUS = 3, RING_IN = 6, RING_OUT = 9, MAX_STARS = 20000;

/** One measured star: where its peak is (pixels, top-down) and its light in red, green and blue less its own local sky. */
export interface StarFlux { x: number; y: number; flux: number[] }

/**
 * Aperture photometry on the compact, unclipped stars of a three-plane picture: each star's light inside `STAR_RADIUS` less its
 * own local sky, the median of a ring around it. `shifts` moves each plane to a common sky first, `sky` is the green sky level
 * after that and `floor` the height a star's peak must reach. A bright patch of nebula, which fills the ring as much as the
 * middle, is not taken for a star.
 */
export function measureStars(image: LinearImage, shifts: number[], sky: number, floor: number): StarFlux[] {
  const { width, height, planes } = image, [, g] = planes, edge = RING_OUT + 1;
  const found: StarFlux[] = [];
  const ring: number[][] = [[], [], []];
  for (let y = edge; y < height - edge && found.length < MAX_STARS; y++) {
    for (let x = edge; x < width - edge; x++) {
      const i = y * width + x, peak = g[i] + shifts[1];
      if (peak < floor) continue;
      let isPeak = true;
      for (let dy = -2; dy <= 2 && isPeak; dy++) for (let dx = -2; dx <= 2; dx++) if ((dx || dy) && g[i + dy * width + dx] > g[i]) { isPeak = false; break; }
      if (!isPeak) continue;
      ring.forEach(r => { r.length = 0; });
      const flux = [0, 0, 0];
      let clipped = false, area = 0;
      for (let dy = -RING_OUT; dy <= RING_OUT; dy++) {
        for (let dx = -RING_OUT; dx <= RING_OUT; dx++) {
          const d2 = dx * dx + dy * dy, j = i + dy * width + dx;
          if (d2 <= STAR_RADIUS * STAR_RADIUS) {
            area++;
            for (let c = 0; c < 3; c++) { const v = planes[c][j] + shifts[c]; if (v > 0.9) clipped = true; flux[c] += v; }
          } else if (d2 >= RING_IN * RING_IN && d2 <= RING_OUT * RING_OUT) {
            for (let c = 0; c < 3; c++) ring[c].push(planes[c][j] + shifts[c]);
          }
        }
      }
      if (clipped) continue;
      const local = ring.map(r => r.sort((a, b) => a - b)[r.length >> 1]);
      // Compact: the star stands as far above its own ring as the floor is above the sky, and most of its height above the
      // sky is its own.
      const rise = peak - local[1];
      if (rise < floor - sky || rise < 0.5 * (peak - sky)) continue;
      const net = flux.map((f, c) => f - area * local[c]);
      if (net.some(n => n <= 0)) continue;
      found.push({ x, y, flux: net });
    }
  }
  const missed = missedLight(image, found);
  for (const star of found) star.flux = star.flux.map((f, c) => f * missed[c]);
  return found;
}

/** The wide circle that holds nearly all of a star's light, and the ring its sky is taken from. */
const WIDE_RADIUS = 12, WIDE_RING_IN = 16, WIDE_RING_OUT = 22;
/** Stars used: the brightest with nothing over `NEIGHBOR` of their light within `ALONE` pixels. */
const WIDE_STARS = 60, MIN_WIDE_STARS = 15, ALONE = 30, NEIGHBOR = 0.04;
const MISSED_RANGE: [number, number] = [0.8, 1.25];

const middle = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1];

/**
 * How much more red and blue light than green falls outside the small circle, as `[red, 1, blue]`. A small telescope does not focus every color
 * alike: on the Seestar S50 Pro blue spreads about 12% and red 5% wider than green. Stars measured in the small circle alone then
 * look short of both, and a balance made from them turns everything larger than a star, such as the middle of a galaxy, pink.
 */
function missedLight(image: LinearImage, stars: StarFlux[]): number[] {
  const { width, height, planes } = image, edge = WIDE_RING_OUT;
  const growth: number[][] = [[], [], []];
  for (const star of [...stars].sort((a, b) => b.flux[1] - a.flux[1])) {
    if (growth[1].length >= WIDE_STARS) break;
    const { x, y, flux } = star;
    if (x < edge || y < edge || x >= width - edge || y >= height - edge) continue;
    if (stars.some(o => o !== star && Math.abs(o.x - x) < ALONE && Math.abs(o.y - y) < ALONE && o.flux[1] > NEIGHBOR * flux[1])) continue;
    const wide = planes.map(plane => {
      const ring: number[] = [];
      let sum = 0, area = 0;
      for (let dy = -edge; dy <= edge; dy++) for (let dx = -edge; dx <= edge; dx++) {
        const d2 = dx * dx + dy * dy;
        if (d2 <= WIDE_RADIUS * WIDE_RADIUS) { sum += plane[(y + dy) * width + x + dx]; area++; }
        else if (d2 >= WIDE_RING_IN * WIDE_RING_IN && d2 <= WIDE_RING_OUT * WIDE_RING_OUT) ring.push(plane[(y + dy) * width + x + dx]);
      }
      return sum - area * middle(ring);
    });
    if (wide.every(v => v > 0)) wide.forEach((v, c) => growth[c].push(v / flux[c]));
  }
  if (growth[1].length < MIN_WIDE_STARS) return [1, 1, 1];
  const [r, g, b] = growth.map(middle);
  const held = (v: number): number => Math.min(MISSED_RANGE[1], Math.max(MISSED_RANGE[0], v));
  return [held(r / g), 1, held(b / g)];
}
