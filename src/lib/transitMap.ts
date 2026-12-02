/**
 * A transit band drawn around the site, for a small map with no tiles (it works offline): positions become kilometers
 * east and north of the site (an equirectangular projection, exact enough over a hundred kilometers).
 */
const KM_PER_DEG_LAT = 110.574;
const KM_PER_DEG_LON_AT_EQUATOR = 111.32;

export interface LocalPoint { x: number; y: number }

/** Kilometers east (x) and north (y) of the origin. */
export function toLocalKm(origin: { lat: number; lon: number }, p: { lat: number; lon: number }): LocalPoint {
  return {
    x: (p.lon - origin.lon) * KM_PER_DEG_LON_AT_EQUATOR * Math.cos((origin.lat * Math.PI) / 180),
    y: (p.lat - origin.lat) * KM_PER_DEG_LAT,
  };
}

/** A round scale-bar length (1, 2, 5, 10, 20, 50… km) about a quarter of the map's width. */
export function scaleBarKm(spanKm: number): number {
  const target = spanKm / 4;
  const pow = 10 ** Math.floor(Math.log10(Math.max(target, 0.1)));
  for (const step of [1, 2, 5, 10]) if (step * pow >= target) return step * pow;
  return 10 * pow;
}

/** The inverse of `toLocalKm`: a point back from kilometers east and north of the origin. */
export function fromLocalKm(origin: { lat: number; lon: number }, p: LocalPoint): { lat: number; lon: number } {
  return {
    lat: origin.lat + p.y / KM_PER_DEG_LAT,
    lon: origin.lon + p.x / (KM_PER_DEG_LON_AT_EQUATOR * Math.cos((origin.lat * Math.PI) / 180)),
  };
}

/**
 * The outline of the band around a center line: each point moved `halfWidthKm` to either side, square to the line
 * there. Returned as one ring (down one side and back along the other), empty for a line of fewer than two points.
 */
export function bandOutline(line: readonly { lat: number; lon: number }[], halfWidthKm: number): { lat: number; lon: number }[] {
  if (line.length < 2) return [];
  const origin = line[Math.floor(line.length / 2)]!;
  const pts = line.map(p => toLocalKm(origin, p));
  const sides = pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)]!;
    const b = pts[Math.min(pts.length - 1, i + 1)]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = (-(b.y - a.y) / length) * halfWidthKm;
    const ny = ((b.x - a.x) / length) * halfWidthKm;
    return [fromLocalKm(origin, { x: p.x + nx, y: p.y + ny }), fromLocalKm(origin, { x: p.x - nx, y: p.y - ny })] as const;
  });
  return [...sides.map(s => s[0]), ...sides.map(s => s[1]).reverse()];
}
