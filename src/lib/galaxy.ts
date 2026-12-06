/**
 * The Universe view's geometry (/sky, Universe): where an object sits seen from above the Milky Way, at its true
 * distance, and the Milky Way itself.
 *
 * An object's J2000 RA/Dec turns into galactic longitude and latitude (the IAU rotation), then, with its distance,
 * into a point on the galactic plane: heliocentric X toward the galactic center, Y toward longitude 90°. Its height
 * above the plane is dropped, as any map from above does. The Sun is R0 from the center (26,500 ly, the GRAVITY
 * value rounded).
 *
 * The Milky Way drawn behind is a model, not a survey: a central bar and four logarithmic spiral arms with the
 * pitch the radio surveys give (about 12°), plus the Local (Orion) arm the Sun sits in, scattered with a seeded
 * random generator so it is the same picture every time. Good enough to see which arm a nebula belongs to; not a
 * chart of the arms.
 */

export const SUN_TO_CENTER_LY = 26_500;

/** J2000 equatorial to galactic (Hipparcos, ESA 1997, vol. 1 §1.5.3). Rows give galactic x, y, z. */
const EQ_TO_GAL = [
  [-0.0548755604, -0.8734370902, -0.4838350155],
  [0.4941094279, -0.4448296300, 0.7469822445],
  [-0.8676661490, -0.1980763734, 0.4559837762],
] as const;

const RAD = Math.PI / 180;

/** Galactic longitude and latitude, degrees, for J2000 RA (hours) and Dec (degrees). */
export function galacticOf(raHours: number, decDeg: number): { l: number; b: number } {
  const ra = raHours * 15 * RAD;
  const dec = decDeg * RAD;
  const v = [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
  const [x, y, z] = EQ_TO_GAL.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
  const l = (Math.atan2(y, x) / RAD + 360) % 360;
  return { l, b: Math.asin(Math.max(-1, Math.min(1, z))) / RAD };
}

/**
 * A point on the map, in light-years, the galactic center at the origin: `x` to the right, `y` up the screen. The
 * Sun is straight below the center, so the center is "up" from here, and longitude 90° (where the Sun is heading)
 * is to the left, as on a map of the Galaxy seen from its north pole.
 */
export interface MapPoint { x: number; y: number }

export const SUN_POINT: MapPoint = { x: 0, y: -SUN_TO_CENTER_LY };

export function mapPointOf(raHours: number, decDeg: number, distanceLy: number): MapPoint {
  const { l, b } = galacticOf(raHours, decDeg);
  const inPlane = distanceLy * Math.cos(b * RAD);
  return { x: SUN_POINT.x - inPlane * Math.sin(l * RAD), y: SUN_POINT.y + inPlane * Math.cos(l * RAD) };
}

/** "444 ly", "22.2 kly", "2.49 Mly", "1.2 Gly": three significant figures at most, in the unit that keeps it short. */
export function formatDistance(ly: number, units: { ly: string; kly: string; Mly: string; Gly: string }, format: (n: number, o?: Intl.NumberFormatOptions) => string): string {
  const pick: [number, string][] = [[1e9, units.Gly], [1e6, units.Mly], [1e3, units.kly], [1, units.ly]];
  // Below 10,000 ly the whole number reads best (7,500 ly); above, a scaled unit.
  if (ly < 10_000) return `${format(Math.round(ly))} ${units.ly}`;
  const [div, unit] = pick.find(([d]) => ly >= d) ?? [1, units.ly];
  const v = ly / div;
  const digits = v >= 100 ? 0 : v >= 10 ? 1 : 2;
  return `${format(Number(v.toFixed(digits)), { maximumFractionDigits: digits })} ${unit}`;
}

// ─── The distance strip: a log axis from 10 ly to 3 Gly ─────────────────────

export const STRIP_MIN_LY = 10;
export const STRIP_MAX_LY = 3e9;

/** Where a distance falls along the strip, 0 to 1. */
export function stripPosition(ly: number): number {
  const lo = Math.log10(STRIP_MIN_LY);
  const hi = Math.log10(STRIP_MAX_LY);
  return Math.max(0, Math.min(1, (Math.log10(Math.max(ly, STRIP_MIN_LY)) - lo) / (hi - lo)));
}

export const STRIP_TICKS = [10, 100, 1_000, 10_000, 100_000, 1e6, 1e7, 1e8, 1e9];

/** Dots on the strip, stacked when they would overlap: each gets a column (its position) and a row above the line. */
export function stackDots<T>(items: { item: T; ly: number }[], width: number, gap = 7): { item: T; x: number; row: number }[] {
  const sorted = [...items].sort((a, b) => a.ly - b.ly);
  const rows: number[] = [];
  const out: { item: T; x: number; row: number }[] = [];
  for (const { item, ly } of sorted) {
    const x = stripPosition(ly) * width;
    let row = rows.findIndex(last => x - last >= gap);
    if (row < 0) row = rows.length;
    rows[row] = x;
    out.push({ item, x, row });
  }
  return out;
}

// ─── Off-screen targets: chips at the edge, pointing at them ─────────────────

export interface ViewBox { cx: number; cy: number; scale: number; w: number; h: number }

export function toScreen(v: ViewBox, p: MapPoint): { x: number; y: number } {
  return { x: v.w / 2 + (p.x - v.cx) * v.scale, y: v.h / 2 - (p.y - v.cy) * v.scale };
}

export interface EdgeChip<T> {
  x: number;
  y: number;
  /** Degrees, 0 pointing right, counterclockwise: which way the targets are. */
  angle: number;
  items: T[];
}

/**
 * The targets outside the view, as chips on its inset edge in the direction of each, merged when two would sit
 * closer than `merge` pixels. A chip lists its items nearest the view first.
 */
export interface Insets { top: number; right: number; bottom: number; left: number }

export function edgeChips<T>(v: ViewBox, targets: { item: T; at: MapPoint }[], inset: number | Insets = 40, merge = 150): EdgeChip<T>[] {
  const chips: (EdgeChip<T> & { dist: number[] })[] = [];
  const ins: Insets = typeof inset === 'number' ? { top: inset, right: inset, bottom: inset, left: inset } : inset;
  // The box the chips sit on, and its center, which the rays start from.
  const box = { x0: ins.left, x1: v.w - ins.right, y0: ins.top, y1: v.h - ins.bottom };
  if (box.x1 <= box.x0 || box.y1 <= box.y0) return [];
  const ox = (box.x0 + box.x1) / 2;
  const oy = (box.y0 + box.y1) / 2;
  for (const t of targets) {
    const s = toScreen(v, t.at);
    if (s.x >= 0 && s.x <= v.w && s.y >= 0 && s.y <= v.h) continue;
    const dx = s.x - ox;
    const dy = s.y - oy;
    const k = Math.min((box.x1 - ox) / Math.abs(dx || 1e-9), (box.y1 - oy) / Math.abs(dy || 1e-9));
    const x = ox + dx * k;
    const y = oy + dy * k;
    const dist = Math.hypot(dx, dy);
    const near = chips.find(c => Math.hypot(c.x - x, c.y - y) < merge);
    if (near) {
      const i = near.dist.findIndex(d => d > dist);
      const at = i < 0 ? near.items.length : i;
      near.items.splice(at, 0, t.item);
      near.dist.splice(at, 0, dist);
    } else {
      chips.push({ x, y, angle: (Math.atan2(-dy, dx) / RAD + 360) % 360, items: [t.item], dist: [dist] });
    }
  }
  return chips.map(c => ({ x: c.x, y: c.y, angle: c.angle, items: c.items }));
}

/** One of eight arrows for a direction (0° right, counterclockwise). */
export function arrowFor(angle: number): string {
  return ['→', '↗', '↑', '↖', '←', '↙', '↓', '↘'][Math.round(((angle % 360) + 360) % 360 / 45) % 8];
}

// ─── The Milky Way model ─────────────────────────────────────────────────────

/** A seeded generator (mulberry32), so the galaxy is the same on every visit. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(rand: () => number): number {
  return Math.sqrt(-2 * Math.log(Math.max(rand(), 1e-12))) * Math.cos(2 * Math.PI * rand());
}

export interface GalaxyArm {
  key: 'perseus' | 'sagittariusCarina' | 'scutumCentaurus' | 'norma' | 'outer' | 'local';
  /** Radius where the arm crosses the Sun's direction from the center, ly. */
  rAtSun: number;
  /** Its extent, degrees around the center from the Sun's direction, counterclockwise. The arms trail the rotation
   *  (the Sun heads left on this map), so their radius grows counterclockwise. */
  from: number;
  to: number;
  /** Width of the scatter, ly, and how many stars to draw. */
  width: number;
  stars: number;
  /** Where along the arm (0..1) its name goes. */
  labelAt: number;
}

const PITCH = 12 * RAD;

/** Four major arms, the Outer arm and the Local spur, roughly where the masers put them for a Sun 26.5 kly out. */
export const ARMS: GalaxyArm[] = [
  { key: 'perseus', rAtSun: 33_000, from: -120, to: 100, width: 1_400, stars: 4200, labelAt: 0.62 },
  { key: 'sagittariusCarina', rAtSun: 20_500, from: -120, to: 160, width: 1_300, stars: 4200, labelAt: 0.4 },
  { key: 'scutumCentaurus', rAtSun: 15_500, from: -60, to: 200, width: 1_300, stars: 3800, labelAt: 0.75 },
  { key: 'norma', rAtSun: 11_500, from: -20, to: 200, width: 1_200, stars: 3200, labelAt: 0.25 },
  { key: 'outer', rAtSun: 42_000, from: -150, to: 50, width: 1_800, stars: 2400, labelAt: 0.75 },
  { key: 'local', rAtSun: 27_400, from: -25, to: 30, width: 700, stars: 900, labelAt: 0.75 },
];

/** A point of an arm at fraction `f` of its extent. Angle 0 is straight down from the center, toward the Sun. */
export function armPoint(arm: GalaxyArm, f: number): MapPoint {
  const theta = (arm.from + f * (arm.to - arm.from)) * RAD;
  const r = arm.rAtSun * Math.exp(Math.tan(PITCH) * theta);
  return { x: r * Math.sin(theta), y: -r * Math.cos(theta) };
}

export interface GalaxyStar { x: number; y: number; size: number; warm: number; alpha: number; /** Part of an arm (drawn into the glow too). */ arm: boolean }

/** The stars that draw the Milky Way: a warm bar and bulge, the arms denser and bluer, a faint disc between them. */
export function galaxyStars(seed = 7): GalaxyStar[] {
  // Some 86,000 points: built once per seed and shared by the map, its bitmap and the minimap.
  const kept = starsBySeed.get(seed);
  if (kept) return kept;
  const built = buildGalaxyStars(seed);
  starsBySeed.set(seed, built);
  return built;
}
const starsBySeed = new Map<number, GalaxyStar[]>();

function buildGalaxyStars(seed: number): GalaxyStar[] {
  const rand = seeded(seed);
  const out: GalaxyStar[] = [];
  // Bulge and bar: elongated, its near end toward positive longitudes (left of the Sun–center line on this map).
  const barAngle = 27 * RAD;
  for (let i = 0; i < 9000; i++) {
    const a = gauss(rand) * 5_200;
    const b = gauss(rand) * 2_000;
    out.push({
      x: a * Math.cos(barAngle) - b * Math.sin(barAngle),
      y: a * Math.sin(barAngle) + b * Math.cos(barAngle),
      size: 0.5 + rand() * 0.8, warm: 0.7 + rand() * 0.3, alpha: 0.1 + rand() * 0.3, arm: false,
    });
  }
  for (const arm of ARMS) {
    const n = arm.stars * 4;
    for (let i = 0; i < n; i++) {
      const f = rand();
      const p = armPoint(arm, f);
      // Tighter on the inside edge, as dust lanes leave it; fading toward the arm's ends.
      const spread = arm.width * (0.8 + 0.5 * f);
      const fade = Math.min(1, f * 6, (1 - f) * 4);
      out.push({
        x: p.x + gauss(rand) * spread, y: p.y + gauss(rand) * spread,
        size: 0.4 + rand() * 0.8, warm: rand() * 0.25, alpha: (0.12 + rand() * 0.5) * fade, arm: true,
      });
    }
  }
  // The thin disc between the arms.
  for (let i = 0; i < 2500; i++) {
    const r = Math.min(52_000, Math.abs(gauss(rand)) * 16_000 + 3_000);
    const th = rand() * Math.PI * 2;
    out.push({ x: r * Math.cos(th), y: r * Math.sin(th), size: 0.4 + rand() * 0.5, warm: 0.3 + rand() * 0.4, alpha: 0.05 + rand() * 0.12, arm: false });
  }
  return out;
}

/**
 * The view a clear area of this size opens on: the whole disk when there is room for it, the galactic center in the
 * upper part and the Sun below it, where most of the user's objects are. `widthLy` is the width of that area.
 */
export function homeView(w: number, h: number): { cx: number; cy: number; widthLy: number } {
  // 110 kly across or 80 kly tall, whichever is tighter: the disk side to side, from beyond the Sun's far side
  // (-50 kly) to the arms past the center (+30 kly).
  const scale = Math.min(w / 110_000, h / 80_000);
  return { cx: 0, cy: -10_000, widthLy: w / scale };
}

/** Ring radii around the Sun for a view this many light-years across: round numbers, three or four in view. */
export function ringSteps(viewWidthLy: number): number[] {
  const target = viewWidthLy / 6;
  const pow = 10 ** Math.floor(Math.log10(target));
  const step = [1, 2, 5, 10].map(m => m * pow).find(s => s >= target) ?? pow * 10;
  return [1, 2, 3, 4].map(k => k * step);
}

// ─── Going somewhere ─────────────────────────────────────────────────────────

/** Where the Universe view goes: a center and how wide it shows, ly. `key` makes a repeat request a new one. */
export interface FlyRequest { cx: number; cy: number; widthLy: number; key: number }


/** The view that shows a group of objects: their box, a little wider, never narrower than a quarter of their distance. */
export function fitObjects(objects: { at: MapPoint; distanceLy: number }[], aspect: number): Omit<FlyRequest, 'key'> {
  const xs = objects.map(o => o.at.x);
  const ys = objects.map(o => o.at.y);
  const w = Math.max(...xs) - Math.min(...xs);
  const h = (Math.max(...ys) - Math.min(...ys)) * aspect;
  const nearest = Math.min(...objects.map(o => o.distanceLy));
  return {
    cx: (Math.max(...xs) + Math.min(...xs)) / 2,
    cy: (Math.max(...ys) + Math.min(...ys)) / 2,
    widthLy: Math.max(w, h, nearest * 0.25, 200) * 1.6,
  };
}
