/**
 * The Milky Way picture behind the Universe view: a painting, not a survey, in the style of the familiar top-down
 * artist's views. It follows the same arm geometry the objects are placed against (`ARMS` in lib/galaxy.ts), so a
 * nebula sits in the arm it belongs to, and builds the look from layers:
 *
 *   1. the disk, a broad lavender glow that fills the space between the arms and fades at the rim;
 *   2. the arms: a wide soft band, then a speckle of blue-white young stars and star clouds, clumpy along the length;
 *   3. a glow over everything bright, from a blurred copy;
 *   4. the bar, a faint warm haze fading into the disk, with a small soft core;
 *   5. thin brown dust threads along the arms and the bar's leading edges;
 *   6. red-pink star-forming knots beside the dust, and blue young clusters;
 *   7. a grain of single stars.
 *
 * It is drawn once per size and theme and cached. Night mode is the same picture with its light turned red.
 */
import { ARMS, armPoint, galaxyStars, seeded, type GalaxyArm, type MapPoint } from '../../lib/galaxy';

/** The picture covers this many light-years either side of the galactic center. */
export const GALAXY_HALF_LY = 60_000;

type Rgb = [number, number, number];

const ARM_LOOK: Record<GalaxyArm['key'], { glow: number; dust: number; knots: number }> = {
  // The two major arms carry most of the old stars; Sagittarius-Carina is rich in star-forming regions.
  perseus: { glow: 1, dust: 1, knots: 0.9 },
  scutumCentaurus: { glow: 1, dust: 1, knots: 1 },
  sagittariusCarina: { glow: 0.85, dust: 0.85, knots: 1.3 },
  norma: { glow: 0.75, dust: 0.75, knots: 0.7 },
  outer: { glow: 0.6, dust: 0.45, knots: 0.45 },
  local: { glow: 0.6, dust: 0.4, knots: 0.8 },
};

const BAR_ANGLE = 27 * (Math.PI / 180);
/** Half the bar's length and half its width, ly. */
const BAR_HALF = 10_500;
const BAR_THICK = 4_200;

const DISK: Rgb = [138, 148, 214];
const BAND: Rgb = [150, 168, 236];
const SPECKLE: Rgb = [188, 220, 255];
const WHITE: Rgb = [236, 244, 255];
const GOLD: Rgb = [236, 206, 150];
const CREAM: Rgb = [255, 240, 205];
const CORE: Rgb = [255, 250, 240];
const DUST: Rgb = [96, 44, 34];
const DEEP_DUST: Rgb = [52, 22, 22];
const HII: Rgb = [255, 84, 128];
const CLUSTER: Rgb = [170, 210, 255];

const pictures = new Map<string, HTMLCanvasElement>();

/**
 * The Milky Way at `px` pixels square, for the day or the night theme. 2048 suits most screens; a large one asks for
 * 4096 so the arms stay sharp across the window.
 */
export function galaxyPicture(isNight: boolean, px = 2048): HTMLCanvasElement {
  const key = `${isNight ? 'night' : 'day'}:${px}`;
  const kept = pictures.get(key);
  if (kept) return kept;
  const built = isNight ? redden(galaxyPicture(false, px)) : paint(px);
  pictures.set(key, built);
  return built;
}

/** The picture if it is already drawn, else null: lets a view show a smaller one while a large one is painted. */
export function galaxyPictureIfReady(isNight: boolean, px: number): HTMLCanvasElement | null {
  return pictures.get(`${isNight ? 'night' : 'day'}:${px}`) ?? null;
}

/** The size a view this many device pixels across should ask for. */
export function galaxyPictureSize(deviceWidth: number): number {
  return deviceWidth > 1800 ? 4096 : 2048;
}

function paint(px: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const k = px / (2 * GALAXY_HALF_LY);
  const c = px / 2;
  const at = (p: MapPoint) => ({ x: c + p.x * k, y: c - p.y * k });
  const rand = seeded(11);
  const gauss = () => Math.sqrt(-2 * Math.log(Math.max(rand(), 1e-12))) * Math.cos(2 * Math.PI * rand());
  // A soft round blob of light (or of dark, for dust), `r` light-years across its half.
  const blob = (rgb: Rgb, p: MapPoint, r: number, alpha: number) => {
    if (alpha <= 0.002) return;
    const s = at(p);
    const rp = Math.max(0.6, r * k);
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.drawImage(sprite(rgb), s.x - rp, s.y - rp, 2 * rp, 2 * rp);
  };
  // One bright point, `size` device pixels at 2048 px.
  const pr = Math.max(0.6, px / 2048);
  const dot = (rgb: Rgb, p: MapPoint, size: number, alpha: number) => {
    const q = at(p);
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.fillStyle = rgba(rgb, 1);
    ctx.fillRect(q.x, q.y, size * pr, size * pr);
  };
  // A point on the bar's own axes: `a` along it, `b` across.
  const onBar = (a: number, b: number): MapPoint => ({
    x: a * Math.cos(BAR_ANGLE) - b * Math.sin(BAR_ANGLE),
    y: a * Math.sin(BAR_ANGLE) + b * Math.cos(BAR_ANGLE),
  });

  // 1. The disk: lavender, brightest inside, fading at the rim, with soft mottling so it is not airbrushed.
  ctx.globalCompositeOperation = 'lighter';
  const disk = ctx.createRadialGradient(c, c, 0, c, c, 54_000 * k);
  disk.addColorStop(0, rgba(DISK, 0.4));
  disk.addColorStop(0.2, rgba(DISK, 0.42));
  disk.addColorStop(0.45, rgba(DISK, 0.32));
  disk.addColorStop(0.7, rgba(DISK, 0.17));
  disk.addColorStop(0.86, rgba(DISK, 0.07));
  disk.addColorStop(1, rgba(DISK, 0));
  ctx.fillStyle = disk;
  ctx.fillRect(0, 0, px, px);
  for (let i = 0; i < 1800; i++) {
    const r = 7_000 + Math.abs(gauss()) * 16_000;
    if (r > 50_000) continue;
    const th = rand() * Math.PI * 2;
    blob(DISK, { x: r * Math.cos(th), y: r * Math.sin(th) }, 1_500 + rand() * 3_000, 0.03 * Math.exp(-r / 32_000));
  }

  // 2. The arms. Each is walked in steps of about 160 ly; the light rises and falls with a few slow waves, so an arm
  // reads as clumps of star clouds rather than a tube.
  const walks = ARMS.map(arm => ({ arm, look: ARM_LOOK[arm.key], steps: walk(arm, 160), phase: [rand(), rand(), rand()].map(x => x * Math.PI * 2) }));
  const clump = (f: number, phase: number[]) => Math.max(0.15, Math.min(1,
    0.6 + 0.22 * Math.sin(f * 2 * Math.PI * 5 + phase[0]) + 0.15 * Math.sin(f * 2 * Math.PI * 13 + phase[1]) + 0.12 * Math.sin(f * 2 * Math.PI * 37 + phase[2])));
  const fadeOf = (f: number) => Math.min(1, f * 4, (1 - f) * 3);
  // The broad band first, so the arm is lighter than the disk well beyond its bright edge.
  for (const { arm, look, steps } of walks) {
    for (const { p, f, out } of steps) {
      const w = arm.width;
      blob(BAND, offset(p, out, gauss() * w * 0.5, 0), w * 2.4, 0.009 * fadeOf(f) * look.glow);
    }
  }
  bloom(ctx, px, 0.25);
  // Then the speckle: star clouds and many small points, densest on the outer side of the dust.
  for (const { arm, look, steps, phase } of walks) {
    for (const { p, f, out } of steps) {
      const light = fadeOf(f) * clump(f, phase) * look.glow;
      const w = arm.width;
      for (let j = 0; j < 3; j++) {
        blob(SPECKLE, offset(p, out, gauss() * w * 0.55 + w * 0.15, gauss() * w * 0.3), w * (0.25 + rand() * 0.35), 0.045 * light);
      }
      for (let j = 0; j < 10; j++) {
        const q = offset(p, out, gauss() * w * 0.6 + w * 0.1, gauss() * w * 0.5);
        dot(rand() < 0.25 ? WHITE : SPECKLE, q, 0.6 + rand() * 1.0, (0.12 + rand() * 0.4) * light);
      }
    }
  }

  // 3. A glow over all of it: the picture so far, blurred by drawing it small and stretching it back.
  bloom(ctx, px, 0.22);

  // 4. The bar: a faint warm haze that fades into the disk with no edge, then a cream inner bar and a small core.
  // The blobs and dots above leave globalAlpha at their own value; the fills below need it whole.
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.save();
  ctx.translate(c, c);
  ctx.rotate(-BAR_ANGLE);
  ctx.scale(1, BAR_THICK / BAR_HALF);
  const bar = ctx.createRadialGradient(0, 0, 0, 0, 0, BAR_HALF * k);
  bar.addColorStop(0, rgba(GOLD, 0.5));
  bar.addColorStop(0.3, rgba(GOLD, 0.32));
  bar.addColorStop(0.6, rgba(GOLD, 0.14));
  bar.addColorStop(0.85, rgba(GOLD, 0.04));
  bar.addColorStop(1, rgba(GOLD, 0));
  ctx.fillStyle = bar;
  ctx.fillRect(-BAR_HALF * k, -BAR_HALF * k, 2 * BAR_HALF * k, 2 * BAR_HALF * k);
  ctx.restore();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = 1;
  ctx.save();
  ctx.translate(c, c);
  ctx.rotate(-BAR_ANGLE);
  ctx.scale(1, 0.5);
  const inner = ctx.createRadialGradient(0, 0, 0, 0, 0, 6_500 * k);
  inner.addColorStop(0, rgba(CREAM, 0.14));
  inner.addColorStop(0.5, rgba(CREAM, 0.05));
  inner.addColorStop(1, rgba(CREAM, 0));
  ctx.fillStyle = inner;
  ctx.fillRect(-6_500 * k, -6_500 * k, 13_000 * k, 13_000 * k);
  ctx.restore();
  const core = ctx.createRadialGradient(c, c, 0, c, c, 900 * k);
  core.addColorStop(0, rgba(CORE, 0.28));
  core.addColorStop(0.4, rgba(CORE, 0.1));
  core.addColorStop(1, rgba(CORE, 0));
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, px, px);
  // Old stars over the bar, so it has grain too.
  for (let i = 0; i < 2600; i++) {
    const a = gauss() * BAR_HALF * 0.42;
    const b = gauss() * BAR_THICK * 0.4;
    dot(CREAM, onBar(a, b), 0.5 + rand() * 0.8, 0.04 + rand() * 0.1);
  }

  // 5. Dust: thin brown threads that wander along each arm just inside its bright edge, broken so light shows
  // through, and two curved lanes on the bar's leading edges.
  ctx.globalCompositeOperation = 'source-over';
  for (const { arm, look, steps, phase } of walks) {
    if (look.dust <= 0.2) continue;
    const w = arm.width;
    let wander = 0;
    for (const { p, f, out } of steps) {
      wander = wander * 0.9 + gauss() * w * 0.06;
      const broken = clump(f + 0.13, [phase[2], phase[0], phase[1]]);
      if (broken < 0.35) continue;
      const fade = fadeOf(f) * broken * look.dust;
      const q = offset(p, out, -w * 0.25 + wander, 0);
      blob(DUST, q, w * (0.12 + rand() * 0.1), 0.5 * fade);
      if (rand() < 0.5) blob(DEEP_DUST, offset(q, out, gauss() * w * 0.05, 0), w * 0.07, 0.4 * fade);
      // A side thread now and then, so the lane looks filamentary.
      if (rand() < 0.25) blob(DUST, offset(q, out, gauss() * w * 0.35, gauss() * w * 0.2), w * 0.08, 0.3 * fade);
    }
  }
  for (const side of [1, -1]) {
    for (let i = 0; i < 420; i++) {
      const t = rand() * 2 - 1;
      // Each lane hugs one long side of the bar, bowed outward in the middle, and is faint at its ends.
      const a = t * BAR_HALF * 0.8;
      const b = side * BAR_THICK * (0.5 - 0.15 * t * t) + gauss() * 140;
      blob(DUST, onBar(a, b), 180 + rand() * 200, 0.045 * (1 - t * t * 0.7));
    }
  }

  // 6. Star-forming knots (red-pink, with a white heart) beside the dust, and young clusters (blue).
  ctx.globalCompositeOperation = 'lighter';
  for (const { arm, look, steps, phase } of walks) {
    for (const { p, f, out } of steps) {
      const light = fadeOf(f) * clump(f, phase);
      const w = arm.width;
      if (rand() < 0.2 * look.knots * light) {
        const q = offset(p, out, -w * 0.15 + gauss() * w * 0.3, gauss() * w * 0.3);
        const r = 110 + rand() * 230;
        blob(HII, q, r * 2, 0.16);
        blob(HII, q, r, 0.5);
        blob(CORE, q, r * 0.25, 0.45);
      }
      if (rand() < 0.14 * look.knots * light) {
        blob(CLUSTER, offset(p, out, w * 0.2 + gauss() * w * 0.4, gauss() * w * 0.3), 80 + rand() * 140, 0.6);
      }
    }
  }

  // 7. Grain: the single stars, faint, so the painting does not look airbrushed up close.
  for (const s of galaxyStars()) {
    // The bulge's own stars would wash the bar out to white; the bar has its grain already.
    if (s.warm > 0.6) continue;
    const color: Rgb = s.arm ? SPECKLE : DISK;
    dot(color, s, s.size, s.alpha * 0.5);
  }

  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  return canvas;
}

/** Points along an arm about `stepLy` apart, with the fraction along it and the outward direction at each. */
function walk(arm: GalaxyArm, stepLy: number): { p: MapPoint; f: number; out: MapPoint }[] {
  const fine = 2_000;
  const pts: { p: MapPoint; f: number }[] = [];
  for (let i = 0; i <= fine; i++) pts.push({ p: armPoint(arm, i / fine), f: i / fine });
  const out: { p: MapPoint; f: number; out: MapPoint }[] = [];
  let since = stepLy;
  for (let i = 1; i < pts.length; i++) {
    since += Math.hypot(pts[i].p.x - pts[i - 1].p.x, pts[i].p.y - pts[i - 1].p.y);
    if (since < stepLy) continue;
    since = 0;
    const { p, f } = pts[i];
    const r = Math.hypot(p.x, p.y) || 1;
    out.push({ p, f, out: { x: p.x / r, y: p.y / r } });
  }
  return out;
}

/** A point moved `across` light-years outward from the center (negative is inward) and `along` around it. */
function offset(p: MapPoint, out: MapPoint, across: number, along: number): MapPoint {
  return { x: p.x + out.x * across - out.y * along, y: p.y + out.y * across + out.x * along };
}

function bloom(ctx: CanvasRenderingContext2D, px: number, strength: number) {
  const small = document.createElement('canvas');
  small.width = small.height = px / 16;
  const sctx = small.getContext('2d');
  if (!sctx) return;
  sctx.imageSmoothingEnabled = true;
  sctx.drawImage(ctx.canvas, 0, 0, small.width, small.height);
  // Twice through a middle size, so the stretch is smooth rather than blocky.
  const mid = document.createElement('canvas');
  mid.width = mid.height = px / 4;
  const mctx = mid.getContext('2d');
  if (!mctx) return;
  mctx.imageSmoothingEnabled = true;
  mctx.drawImage(small, 0, 0, mid.width, mid.height);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = strength;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(mid, 0, 0, px, px);
  ctx.restore();
}

/** The same picture in red only, for Night mode: green and blue dropped, and dimmed to about half, as Night mode
 *  dims every picture to keep the eyes dark-adapted. */
function redden(day: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = day.width;
  canvas.height = day.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;
  ctx.drawImage(day, 0, 0);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  // Pure red with the brightness carried in the alpha, weighted by each pixel's own alpha, so the faint glow stays
  // faint and the bar still reads brighter than the disk.
  for (let i = 0; i < d.length; i += 4) {
    const l = (0.42 * d[i] + 0.45 * d[i + 1] + 0.13 * d[i + 2]) * (d[i + 3] / 255);
    d[i] = 255;
    d[i + 1] = 0;
    d[i + 2] = 0;
    d[i + 3] = Math.min(150, l * 0.55);
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

const sprites = new Map<string, HTMLCanvasElement>();

/** A 64 px soft disc in one color: full in the middle, gone at the edge. Scaled by drawImage to any size. */
function sprite(rgb: Rgb): HTMLCanvasElement {
  const key = rgb.join(',');
  const kept = sprites.get(key);
  if (kept) return kept;
  const s = document.createElement('canvas');
  s.width = s.height = 64;
  const ctx = s.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, rgba(rgb, 1));
    g.addColorStop(0.25, rgba(rgb, 0.7));
    g.addColorStop(0.55, rgba(rgb, 0.25));
    g.addColorStop(1, rgba(rgb, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  sprites.set(key, s);
  return s;
}

function rgba(rgb: Rgb, a: number): string {
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
}
