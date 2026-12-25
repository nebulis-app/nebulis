/**
 * The last steps of an edit, on the finished picture: the bright core held back, pink stars given their green, and the sky
 * moved toward black. Each is off unless the recipe asks. Runs in a stacking worker, like pipeline.ts.
 */

/** Brightness (0 to 1) from which the core counts, and over how much it comes in. */
const CORE_FROM = 0.55, CORE_RAMP = 0.35;
/** Radius of the blur that softens the core's edge, as a share of the long side. */
const CORE_BLUR = 0.005;

/**
 * Where the bright core is, 0 to 1, from a coarse copy of the finished picture. A median goes first, so a star is not taken
 * for a core and left with a dark ring round it.
 */
export function coreMask(rgb: Uint16Array, width: number, height: number, blur: (v: Float32Array, w: number, h: number, r: number) => Float32Array): Float32Array {
  const mask = new Float32Array(width * height);
  for (let i = 0; i < mask.length; i++) {
    const v = (rgb[i * 3] + rgb[i * 3 + 1] + rgb[i * 3 + 2]) / 3 / 65535;
    const u = Math.min(1, Math.max(0, (v - CORE_FROM) / CORE_RAMP));
    mask[i] = u * u * (3 - 2 * u);
  }
  const calm = new Float32Array(mask.length), around: number[] = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    around.length = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      around.push(mask[Math.min(height - 1, Math.max(0, y + dy)) * width + Math.min(width - 1, Math.max(0, x + dx))]);
    }
    calm[y * width + x] = around.sort((a, b) => a - b)[4];
  }
  return blur(calm, width, height, CORE_BLUR * Math.max(width, height));
}

/** A star's half width in the full-size picture, in pixels: the median that tells a star from its surroundings spans it. */
const STAR_RADIUS = 10;
/** How far over its surroundings a pixel must stand before it is a star, and over how much it comes in. */
const STAR_FROM = 10, STAR_RAMP = 40;

/** The side of the blocks `lowestNear` looks at. No smaller than `STAR_RADIUS`, so a pixel's square lies in its block and the ones round it. */
const BLOCK = 16;

/**
 * The lowest value in each block and the blocks round it, which no median in the block can be under. Most of a sky stands so
 * little over it that no pixel there can be a star, and those need no median.
 */
function lowestNear(values: Uint8Array, width: number, height: number): { low: Uint8Array; across: number } {
  const across = Math.ceil(width / BLOCK), down = Math.ceil(height / BLOCK);
  const own = new Uint8Array(across * down).fill(255), low = new Uint8Array(across * down);
  for (let y = 0; y < height; y++) {
    const row = (y >> 4) * across;
    for (let x = 0; x < width; x++) { const b = row + (x >> 4), v = values[y * width + x]; if (v < own[b]) own[b] = v; }
  }
  for (let y = 0; y < down; y++) for (let x = 0; x < across; x++) {
    let least = 255;
    for (let j = Math.max(0, y - 1); j <= Math.min(down - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(across - 1, x + 1); i++) least = Math.min(least, own[j * across + i]);
    low[y * across + x] = least;
  }
  return { low, across };
}

/**
 * The median of the square of `radius` round the pixels that `wanted` marks, from a running histogram along each row. The rest
 * are left at 0.
 */
function median(values: Uint8Array, wanted: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const out = new Uint8Array(values.length), count = new Int32Array(256);
  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y - radius), bottom = Math.min(height - 1, y + radius), rows = bottom - top + 1;
    let last = -Infinity;
    let mid = 0, below = 0, total = 0;
    const column = (x: number, by: number): void => {
      let under = 0;
      for (let at = top * width + x, end = bottom * width + x; at <= end; at += width) {
        const v = values[at];
        count[v] += by;
        // 1 when v < mid. Grain goes either way at random, so an `if` here takes three times as long.
        under += (v - mid) >>> 31;
      }
      below += by * under;
      total += by * rows;
    };
    for (let x = 0; x < width; x++) {
      if (!wanted[y * width + x]) continue;
      const left = Math.max(0, x - radius), right = Math.min(width - 1, x + radius);
      if (x - last > radius) {
        // Too far on from the last one for its square to be of use.
        count.fill(0);
        mid = 0; below = 0; total = 0;
        for (let c = left; c <= right; c++) column(c, 1);
      } else {
        for (let c = Math.max(0, last - radius); c < left; c++) column(c, -1);
        for (let c = Math.min(width - 1, last + radius) + 1; c <= right; c++) column(c, 1);
      }
      last = x;
      const half = total >> 1;
      while (below > half) { mid--; below -= count[mid]; }
      while (below + count[mid] <= half) { below += count[mid]; mid++; }
      out[y * width + x] = mid;
    }
  }
  return out;
}

/** How far a pixel's green is from the middle of its red and blue, or 0 for one a star can have: warm, with green over that middle. */
function offColor(rgb: Uint16Array, i: number): number {
  const short = (rgb[i] + rgb[i + 2]) / 2 - rgb[i + 1];
  return short > 0 || rgb[i + 2] > rgb[i] ? short : 0;
}

/**
 * Where a warm star's green lies between its blue (0) and red (1). Measured on catalog stars in finished pictures on 2026-12-23: 0.65 to
 * 0.8 without a filter, 0.15 to 0.25 through a light pollution filter, which shows a star's color twice as strongly in red.
 */
const WARM_GREEN = 0.65;
/** How far up that way green must be before the step counts in full: at 0 the pixel is as blue as it is green, like a galaxy's pink gas knots. */
const WARM_FROM = 0.15;

/** How much goes from a warm star's red to its green, or 0 where the color is one a star can have. */
function tooOrange(rgb: Uint16Array, i: number): number {
  const range = rgb[i] - rgb[i + 2], up = rgb[i + 1] - rgb[i + 2];
  if (!(range > 0 && up > 0) || up >= WARM_GREEN * range) return 0;
  return (Math.min(1, up / range / WARM_FROM) * (WARM_GREEN * range - up)) / (1 + WARM_GREEN);
}

/**
 * The saturation up to which a warm star keeps its color, and the share it keeps of what is over it. A nebula's look has a third more color
 * than a galaxy's, which its stars got too: the reddest came to 0.38 there and 0.27 in galaxies. Measured on 2026-12-23.
 */
const WARM_FULL = 0.2, WARM_KEEP = 0.5;

/** The share of a warm star's color that is too much, 0 to 1. Fades out like `tooOrange`, so pink gas keeps its own. */
function tooStrong(rgb: Uint16Array, i: number): number {
  const r = rgb[i], range = r - rgb[i + 2], up = rgb[i + 1] - rgb[i + 2];
  if (!(range > 0 && up > 0) || range <= WARM_FULL * r) return 0;
  return Math.min(1, up / range / WARM_FROM) * (1 - WARM_KEEP) * (1 - (WARM_FULL * r) / range);
}

/**
 * The most a star's blue is over its red, as a share of the blue. The hottest stars are a pale blue-white, but the optics spread blue
 * wider than red: round one, the recorded light goes from 1.3 times as much blue as red in the middle to twice as much at the rim.
 */
const MOST_BLUE = 0.18;
/** A bright star's half width with that rim, in full-size pixels. `STAR_RADIUS` is too small: such a star fills its whole square, and so does not stand over it. */
const HALO_RADIUS = 24;
/** How far green may be over the middle of red and blue, as a share of the blue, before the blue is not a star's but oxygen's teal. */
const TEAL_FROM = 0.05;

/** How far a pixel's blue is over what a star can have, or 0 where it is not, or is teal. */
function tooBlue(rgb: Uint16Array, i: number): number {
  const r = rgb[i], b = rgb[i + 2], teal = (rgb[i + 1] - (r + b) / 2) / (TEAL_FROM * Math.max(1, b));
  return Math.max(0, b * (1 - MOST_BLUE) - r) * Math.min(1, Math.max(0, 1 - teal));
}

/**
 * Brings a star's green to the middle of its red and blue: up when it is pink, down when it is cyan, as a hot star is through a light
 * pollution filter. No star is either. A warm star gets the green that makes it yellow, off its red, where the filter left it orange, and less color where that is strong. Then the blue rim of a hot
 * star is held to `MOST_BLUE`. Only what stands over its own surroundings moves, so a pink or teal nebula stays as it is. `scale` is
 * output pixels per full-size pixel.
 */
export function fixStarColors(rgb: Uint16Array, width: number, height: number, amount: number, scale: number): void {
  const level = new Uint8Array(width * height);
  for (let i = 0; i < level.length; i++) level[i] = Math.round((rgb[i * 3] + rgb[i * 3 + 1] + rgb[i * 3 + 2]) / 3 / 257);
  const { low, across } = lowestNear(level, width, height);
  // Only a pixel with a color no star has, and far enough over the darkest thing near it, can change.
  const forWrong = (wrong: (rgb: Uint16Array, i: number) => number, radius: number, change: (at: number, share: number) => void): void => {
    const wanted = new Uint8Array(level.length);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (level[i] - low[(y >> 4) * across + (x >> 4)] > STAR_FROM && wrong(rgb, i * 3) !== 0) wanted[i] = 1;
    }
    const around = median(level, wanted, width, height, Math.max(2, Math.round(radius * scale)));
    for (let i = 0; i < level.length; i++) {
      if (!wanted[i]) continue;
      const w = Math.min(1, Math.max(0, (level[i] - around[i] - STAR_FROM) / STAR_RAMP));
      if (w > 0) change(i * 3, amount * w);
    }
  };
  forWrong((from, i) => tooOrange(from, i) || offColor(from, i) || tooStrong(from, i), STAR_RADIUS, (p, share) => {
    const pull = share * tooStrong(rgb, p), over = Math.round(share * tooOrange(rgb, p));
    rgb[p] -= over;
    rgb[p + 1] += over;
    rgb[p + 1] += Math.round(share * offColor(rgb, p));
    const gray = (rgb[p] + rgb[p + 1] + rgb[p + 2]) / 3;
    for (let c = p; c < p + 3; c++) rgb[c] = Math.round(rgb[c] + pull * (gray - rgb[c]));
  });
  forWrong(tooBlue, HALO_RADIUS, (p, share) => {
    // As much goes on red as comes off blue, so the brightness and the middle that green goes to stay.
    const over = Math.round((share * tooBlue(rgb, p)) / (2 - MOST_BLUE)), short = Math.max(0, offColor(rgb, p));
    rgb[p] += over;
    rgb[p + 1] += Math.round(share * short);
    rgb[p + 2] -= over;
  });
}

/** A star so bright that its middle is white over many pixels: where it is and how wide that middle is, in full-size pixels. */
export interface LargeStar { x: number; y: number; radius: number }
/** Brightness (0 to 1) of a star's white middle, and the smallest one that counts, in full-size pixels. A smaller star's glow is within `HALO_RADIUS`. */
const WHITE_FROM = 0.85, LARGE_RADIUS = 5;
/** How much of the circle round it a white patch must fill to be a star. A nebula's core is ragged. */
const ROUND_FROM = 0.4;

/** The large stars among brightnesses (0 to 1) taken every `step` pixels of the full-size picture. */
export function largeStars(levels: Float32Array, across: number, down: number, step: number): LargeStar[] {
  const seen = new Uint8Array(levels.length), found: LargeStar[] = [];
  for (let start = 0; start < levels.length; start++) {
    if (seen[start] || !(levels[start] >= WHITE_FROM)) continue;
    const patch = [start];
    seen[start] = 1;
    let sumX = 0, sumY = 0;
    for (let n = 0; n < patch.length; n++) {
      const x = patch[n] % across, y = Math.floor(patch[n] / across);
      sumX += x; sumY += y;
      for (const [u, v] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        const i = v * across + u;
        if (u < 0 || v < 0 || u >= across || v >= down || seen[i] || !(levels[i] >= WHITE_FROM)) continue;
        seen[i] = 1;
        patch.push(i);
      }
    }
    const x = sumX / patch.length, y = sumY / patch.length, radius = Math.sqrt(patch.length / Math.PI);
    if (radius * step < LARGE_RADIUS) continue;
    const far = patch.reduce((most, i) => Math.max(most, Math.hypot((i % across) - x, Math.floor(i / across) - y)), 0) + 0.5;
    if ((radius / far) ** 2 >= ROUND_FROM) found.push({ x: (x + 0.5) * step, y: (y + 0.5) * step, radius: radius * step });
  }
  return found;
}

/** How far a large star's glow is corrected, in widths of its white middle: in full to the first, fading out to the second. */
const GLOW_FULL = 2, GLOW_END = 4;
/**
 * How far green may be over the middle of red and blue in that glow, as a share of the blue: a hot star's is at 4 to 8% through a light
 * pollution filter, oxygen's teal mostly at 11 to 36%. Measured on 2026-12-23.
 */
const GLOW_TEAL_FROM = 0.08, GLOW_TEAL_FULL = 0.16;
/** How far under that middle green may be, as a share of the blue, before the glow is left alone: without the filter it is violet-blue, and round the Pleiades partly real blue dust (6% under). */
const GLOW_BLUE = 0.05;

/**
 * Holds the cyan glow of large hot stars, as a light pollution filter gives them, to what a star can have. Their glow is wider than any square
 * that tells a star from its surroundings, so it goes by distance from the star. `stars` are in output pixels.
 */
export function fixStarGlow(rgb: Uint16Array, width: number, height: number, amount: number, stars: LargeStar[]): void {
  const share = new Map<number, number>();
  for (const s of stars) {
    const end = s.radius * GLOW_END;
    for (let y = Math.max(0, Math.ceil(s.y - end)); y <= Math.min(height - 1, Math.floor(s.y + end)); y++) {
      for (let x = Math.max(0, Math.ceil(s.x - end)); x <= Math.min(width - 1, Math.floor(s.x + end)); x++) {
        const u = Math.min(1, Math.max(0, (GLOW_END - Math.hypot(x - s.x, y - s.y) / s.radius) / (GLOW_END - GLOW_FULL)));
        if (u === 0) continue;
        const i = y * width + x, w = u * u * (3 - 2 * u);
        // Stars close together: the nearer one decides, so nothing is corrected twice.
        if (w > (share.get(i) ?? 0)) share.set(i, w);
      }
    }
  }
  for (const [i, w] of share) {
    const p = i * 3, r = rgb[p], g = rgb[p + 1], b = rgb[p + 2];
    if (b <= r) continue;
    const green = (g - (r + b) / 2) / b, k = amount * w * Math.min(1, Math.max(0, (GLOW_TEAL_FULL - green) / (GLOW_TEAL_FULL - GLOW_TEAL_FROM))) * Math.min(1, Math.max(0, 1 + green / GLOW_BLUE));
    const over = Math.round((k * Math.max(0, b * (1 - MOST_BLUE) - r)) / (2 - MOST_BLUE));
    rgb[p] = r + over;
    rgb[p + 1] = g + Math.round(k * ((r + b) / 2 - g));
    rgb[p + 2] = b - over;
  }
}

/** Brightness (0 to 1) from which the highlights are given more room. */
const HIGHLIGHT_FROM = 0.45;

/** The pixels over `HIGHLIGHT_FROM`, in order. */
export function highlights(rgb: Uint16Array): Uint32Array {
  const over = (i: number): boolean => (rgb[i * 3] + rgb[i * 3 + 1] + rgb[i * 3 + 2]) / 196605 > HIGHLIGHT_FROM;
  let count = 0;
  for (let i = 0; i < rgb.length / 3; i++) if (over(i)) count++;
  const places = new Uint32Array(count);
  for (let i = 0, n = 0; n < count; i++) if (over(i)) places[n++] = i;
  return places;
}

/**
 * More room for the highlights: what stands over `HIGHLIGHT_FROM` is scaled by how bright the same pixel is in the gentle
 * stretch. Both rise with the light, so a brighter pixel stays the brighter one and no ring can form round a core.
 * `gentle` holds the pixels at `places` only.
 */
export function openHighlights(rgb: Uint16Array, places: Uint32Array, gentle: Uint16Array, share: number): void {
  for (let n = 0; n < places.length; n++) {
    const i = places[n] * 3, g = n * 3, v = (rgb[i] + rgb[i + 1] + rgb[i + 2]) / 196605;
    const s = (gentle[g] + gentle[g + 1] + gentle[g + 2]) / 196605, to = HIGHLIGHT_FROM + (v - HIGHLIGHT_FROM) * (1 - share + share * s);
    // The color comes from the gentle picture as this one runs out of room for it.
    const k = share * Math.min(1, (v - HIGHLIGHT_FROM) / (1 - HIGHLIGHT_FROM)), sum = Math.max(s, 1e-4);
    for (let c = 0; c < 3; c++) {
      const own = (rgb[i + c] / 65535 / v) * to, soft = (gentle[g + c] / 65535 / sum) * to;
      rgb[i + c] = Math.round(65535 * Math.min(1, Math.max(0, own + k * (soft - own))));
    }
  }
}

/** The brightness, over the new black, under which color fades out: what is left of the sky goes to gray, not colored grain. */
const COLOR_FROM = 0.12;

const middle = (sorted: number[], share = 0.5): number => sorted[Math.floor((sorted.length - 1) * share)];

/**
 * How far apart, in grains, the dark and bright parts of a picture are when faint cloud lies over all of it: more than an
 * open sky's leftover gradient, less than an object with sky round it. Measured on 2026-12-21: open fields 0.3 to 0.65,
 * a Dwarf's IC 1396 1.2, galaxies and bright nebulae 5 and up.
 */
const CLOUD_FROM = 0.7, CLOUD_FULL = 1.1, CLOUD_END = 3, CLOUD_GONE = 4;

/**
 * Where the new black goes: the sky's level and `skyCut` times its grain above it. `tiles` are brightnesses (0 to 1) of
 * pixels sampled from the full-size picture, one list for each part of a grid over it, so the black point does not move with
 * the size of the preview. Where faint cloud fills the frame the middle brightness is cloud, not sky, so black stays under
 * the darkest parts instead.
 */
export function blackPoint(tiles: number[][], skyCut: number): number {
  const levels = tiles.flat().sort((a, b) => a - b);
  if (levels.length === 0) return 0;
  const parts = tiles.filter(t => t.length > 0).map(t => [...t].sort((a, b) => a - b));
  const medians = parts.map(t => middle(t)).sort((a, b) => a - b);
  // Within a part, so that the grain is not taken to be the difference between the sky and the object.
  const grain = Math.max(1 / 255, middle(parts.map(t => middle(t) - middle(t, 0.16)).sort((a, b) => a - b)));
  const spread = (middle(medians, 0.9) - middle(medians, 0.1)) / grain;
  const ramp = (v: number): number => Math.min(1, Math.max(0, v));
  const cloud = ramp((spread - CLOUD_FROM) / (CLOUD_FULL - CLOUD_FROM)) * ramp((CLOUD_GONE - spread) / (CLOUD_GONE - CLOUD_END));
  const open = middle(levels) + skyCut * grain;
  const under = Math.max(0, middle(medians, 0.02) - grain) * Math.min(1, skyCut);
  return Math.min(0.9, open + cloud * (Math.min(open, under) - open));
}

/** How far red has to stand over green and blue before a part of the picture counts as red light and not as uneven sky, 0 to 1. */
const GAS_FROM = 2 / 255, GAS_FULL = 6 / 255;
/** How much of its red a part is given again at full strength, and the saturation at which that starts to fade and is gone: red that already shows is left as it is. */
const GAS_GAIN = 1.2, GAS_PALE = 0.15, GAS_STRONG = 0.45;
/** Which reds are hydrogen, by where green sits against blue as a share of the color: more green is dust, a warm galaxy or orange; much more blue is purple. */
const GAS_WARM = 0.2, GAS_WARM_END = 0.4, GAS_COOL = 0.4, GAS_COOL_END = 0.7;
/** The brightness from which gas is no longer faint, 0 to 1: the sky's gray hardly thins it, so a pale color there is its own. */
const GAS_BRIGHT = 0.3, GAS_BRIGHT_END = 0.55;
/** How far over its surroundings a pixel is a star and not gas, 0 to 1. */
const GAS_STAR = 0.08, GAS_STAR_END = 0.25;

const ease = (from: number, to: number, v: number): number => { const t = Math.min(1, Math.max(0, (v - from) / (to - from))); return t * t * (3 - 2 * t); };

/** How surely a part of the picture, by its finished color without stars, is faint hydrogen: 0 not, 1 it is. */
export function gasShare(r: number, g: number, b: number): number {
  const range = r - Math.min(g, b);
  if (!(range > 0)) return 0;
  const hue = (1 - ease(GAS_WARM, GAS_WARM_END, (g - b) / range)) * (1 - ease(GAS_COOL, GAS_COOL_END, (b - g) / range));
  return ease(GAS_FROM, GAS_FULL, r - (g + b) / 2) * hue * (1 - ease(GAS_BRIGHT, GAS_BRIGHT_END, (r + g + b) / 3));
}

/**
 * What faint hydrogen (`share` of it) is given, 0 to 1. `red`: the stretch puts faint gas on the gray of the sky, which leaves
 * clean red light looking brown, so the red that is only thinned out comes back. `even`: half of green less blue. Hydrogen
 * gives no more green than blue, so a red that leans to orange, which looks brown or salmon, or to purple is the camera's.
 */
export function gasChange(r: number, g: number, b: number, share: number): { red: number; even: number } {
  const range = r - Math.min(g, b);
  if (!(share > 0) || !(range > 0)) return { red: 0, even: 0 };
  return { red: GAS_GAIN * share * (1 - ease(GAS_PALE, GAS_STRONG, range / r)) * Math.max(0, r - (r + g + b) / 3), even: (share * (g - b)) / 2 };
}

/** Moves one pixel toward red by `red` and its green and blue together by `even`, at the same brightness, unless it stands over its surroundings (`around`) as a star does. */
export function addGasColor(rgb: Uint16Array, i: number, red: number, even: number, around: number): void {
  const share = 1 - ease(GAS_STAR, GAS_STAR_END, (rgb[i] + rgb[i + 1] + rgb[i + 2]) / 3 / 65535 - around);
  if (!(share > 0)) return;
  const move = (c: number, by: number): void => { rgb[i + c] = Math.round(Math.min(1, Math.max(0, rgb[i + c] / 65535 + share * by)) * 65535); };
  move(0, red); move(1, -red / 2 - even); move(2, -red / 2 + even);
}

/** The darkest the sky is put, 0 to 1: dark, and still clear of black, which would cut half of its pixels off. */
const DARK_SKY = 10 / 255;

/** The black point that brings the sky, the darkest quarter of the parts `tiles` are from, down by `skyDark` of the way to `DARK_SKY`. */
export function gentleBlackPoint(tiles: number[][], skyDark: number): number {
  const medians = tiles.filter(t => t.length > 0).map(t => middle([...t].sort((a, b) => a - b))).sort((a, b) => a - b);
  if (medians.length === 0) return 0;
  const sky = middle(medians.slice(0, Math.max(1, medians.length >> 2))), to = sky + skyDark * (DARK_SKY - sky);
  return sky > to ? (sky - to) / (1 - to) : 0;
}

/** Moves `black` to zero, keeping white where it is. */
export function darkenSky(rgb: Uint16Array, black: number): void {
  if (!(black > 0)) return;
  for (let i = 0; i < rgb.length; i += 3) {
    const l = (rgb[i] + rgb[i + 1] + rgb[i + 2]) / 3 / 65535;
    const to = Math.max(0, (l - black) / (1 - black)), k = l > 0 ? to / l : 0, keep = Math.min(1, to / COLOR_FROM);
    for (let c = 0; c < 3; c++) rgb[i + c] = Math.round(Math.min(1, Math.max(0, to + ((rgb[i + c] / 65535) * k - to) * keep)) * 65535);
  }
}
