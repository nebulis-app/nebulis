import { describe, expect, it } from 'vitest';
import { fixStarColors, fixStarGlow, largeStars } from '../../server/lib/imageEdit/finish.js';
import { prepare, render, type LinearImage } from '../../server/lib/imageEdit/pipeline.js';
import { RecipeSchema, type Recipe } from '../../server/lib/imageEdit/schemas.js';

const adjust = { brightness: 0, contrast: 0, saturation: 1 };
const noise = (i: number) => (((i * 2654435761) >>> 0) % 1000) / 1000 - 0.5;

describe('green cast', () => {
  const W = 120, H = 120;
  // Sky with a little noise, a green patch, a teal patch (green and blue together) and a neutral one.
  const patches = [
    { name: 'green', x: 10, rgb: [0.05, 0.09, 0.05] },
    { name: 'teal', x: 40, rgb: [0.03, 0.07, 0.07] },
    { name: 'gray', x: 70, rgb: [0.06, 0.06, 0.06] },
  ];
  const image = (): LinearImage => ({
    width: W, height: H,
    planes: [0, 1, 2].map(c => Float32Array.from({ length: W * H }, (_, i) => {
      const x = i % W, y = Math.floor(i / W);
      const patch = y >= 40 && y < 60 ? patches.find(p => x >= p.x && x < p.x + 20) : undefined;
      return patch ? patch.rgb[c] : 0.02 + 0.002 * noise(i * 3 + c);
    })),
  });
  const recipe = (greenCast: boolean): Recipe => RecipeSchema.parse({ color: { neutralSky: false, starBalance: false, greenCast }, adjust });
  const at = (img: LinearImage, c: number, x: number) => img.planes[c][50 * W + x];

  it('takes the green out of a green patch and leaves a teal one and a gray one', () => {
    const out = prepare(image(), recipe(true));
    expect(at(out, 1, 15)).toBeLessThan(0.07);
    expect(at(out, 1, 15)).toBeGreaterThan(0.05);
    expect(at(out, 1, 45)).toBeCloseTo(0.07, 6);
    expect(at(out, 1, 75)).toBeCloseTo(0.06, 6);
    expect(at(out, 0, 15)).toBeCloseTo(0.05, 6);
  });

  it('does not touch the sky, noise and all', () => {
    const before = image(), out = prepare(before, recipe(true));
    for (let i = 0; i < 20 * W; i++) expect(out.planes[1][i]).toBe(before.planes[1][i]);
  });

  it('is off unless asked for', () => {
    const before = image();
    expect(prepare(before, recipe(false)).planes[1]).toEqual(before.planes[1]);
  });
});

describe('local contrast and veil', () => {
  const W = 200, H = 200;
  const stretched = (value: (x: number, y: number) => number): LinearImage => ({
    width: W, height: H,
    planes: [0, 1, 2].map(() => Float32Array.from({ length: W * H }, (_, i) => value(i % W, Math.floor(i / W)))),
  });
  const recipe = (localContrast: number, veil: number): Recipe => RecipeSchema.parse({ stretch: null, adjust: { ...adjust, localContrast, veil } });
  const spread = (rgb: Uint16Array, x0: number, x1: number, y0 = 20, y1 = 180) => {
    const values: number[] = [];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) values.push(rgb[(y * W + x) * 3] / 65535);
    const mean = values.reduce((a, v) => a + v, 0) / values.length;
    return Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / values.length);
  };
  // 60% sky with a little noise, then an object with fine texture.
  const textured = stretched((x, y) => (x < 120 ? 0.1 + 0.002 * noise(x + y * W) : 0.4 + 0.04 * Math.sin(x * 0.7) * Math.sin(y * 0.7)));

  it('is the plain picture at zero', () => {
    const plain = render(textured, RecipeSchema.parse({ stretch: null, adjust }), null);
    expect(render(textured, recipe(0, 0), null).rgb).toEqual(plain.rgb);
  });

  it('sharpens the texture of an object and leaves the sky', () => {
    const flat = render(textured, recipe(0, 0), null), sharp = render(textured, recipe(0.8, 0), null);
    expect(spread(sharp.rgb, 135, 190)).toBeGreaterThan(1.25 * spread(flat.rgb, 135, 190));
    expect(spread(sharp.rgb, 10, 100)).toBeCloseTo(spread(flat.rgb, 10, 100), 4);
  });

  it('draws no dark ring round a star', () => {
    const star = stretched((x, y) => 0.1 + 0.002 * noise(x + y * W) + 0.2 + (Math.hypot(x - 100, y - 100) < 2.5 ? 0.7 : 0));
    const flat = render(star, recipe(0, 0), null), sharp = render(star, recipe(1, 0), null);
    let worst = 0;
    for (let y = 80; y < 120; y++) for (let x = 80; x < 120; x++) {
      const d = Math.hypot(x - 100, y - 100);
      if (d > 5 && d < 18) worst = Math.max(worst, (flat.rgb[(y * W + x) * 3] - sharp.rgb[(y * W + x) * 3]) / 65535);
    }
    expect(worst).toBeLessThan(0.02);
  });

  it('draws a region the way the whole picture shows it', () => {
    const whole = render(textured, recipe(0.8, 0.5), null);
    const part = render(textured, recipe(0.8, 0.5), null, { x: 0.6, y: 0.25, width: 0.3, height: 0.5 });
    // Region pixel (0, 0) is whole-picture pixel (120, 50).
    for (const [px, py] of [[0, 0], [10, 20], [40, 60]]) {
      const w = whole.rgb[((50 + py) * W + 120 + px) * 3], p = part.rgb[(py * part.width + px) * 3];
      expect(Math.abs(w - p) / 65535).toBeLessThan(0.01);
    }
  });

  it('lowers a broad haze and keeps a small object', () => {
    // Sky, a haze (broad, gentle), and a bright blob: the veil goes, the blob stays.
    const hazy = stretched((x, y) => 0.12 + 0.002 * noise(x + y * W) + 0.12 * Math.exp(-((x - 60) ** 2 + (y - 100) ** 2) / (2 * 35 * 35)) + (Math.hypot(x - 150, y - 100) < 4 ? 0.5 : 0));
    const none = render(hazy, recipe(0, 0), null), veiled = render(hazy, recipe(0, 1), null);
    const at = (r: typeof none, x: number, y: number) => r.rgb[(y * W + x) * 3] / 65535;
    expect(at(none, 60, 100) - at(veiled, 60, 100)).toBeGreaterThan(0.05);
    expect(at(none, 150, 100) - at(veiled, 150, 100)).toBeLessThan(0.03);
    expect(Math.abs(at(none, 185, 20) - at(veiled, 185, 20))).toBeLessThan(0.01);
  });

  it('keeps the hue of what it sharpens', () => {
    const tint: LinearImage = { width: W, height: H, planes: [1, 0.7, 0.5].map(k => Float32Array.from({ length: W * H }, (_, i) => (i % W < 120 ? 0.1 : 0.3 * k + 0.02 * Math.sin((i % W) * 0.7)))) };
    const out = render(tint, recipe(1, 0), null);
    const at = (x: number) => [0, 1, 2].map(c => out.rgb[(100 * W + x) * 3 + c]);
    const [r, g, b] = at(150);
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
  });
});

describe('star color', () => {
  const W = 80, H = 80;
  const near = (x: number, y: number, cx: number) => Math.hypot(x - cx, y - 40) < 3;
  /** Small stars, each of one color, over a sky, and a wide patch of teal gas. */
  const picture = () => {
    const rgb = new Uint16Array(W * H * 3);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const v = near(x, y, 12) ? [0.4, 0.7, 0.72] : near(x, y, 28) ? [0.7, 0.4, 0.7] : near(x, y, 44) ? [0.75, 0.71, 0.62] : x >= 56 ? [0.2, 0.5, 0.52] : [0.1, 0.1, 0.1];
      v.forEach((c, k) => { rgb[(y * W + x) * 3 + k] = Math.round(c * 65535); });
    }
    return rgb;
  };
  const at = (rgb: Uint16Array, x: number) => [0, 1, 2].map(c => rgb[(40 * W + x) * 3 + c] / 65535);

  it('takes the cyan and the pink out of a star, and leaves a yellow star and teal gas', () => {
    const rgb = picture();
    fixStarColors(rgb, W, H, 1, 1);
    expect(at(rgb, 12)[1]).toBeCloseTo(0.56, 2);
    expect(at(rgb, 28)[1]).toBeCloseTo(0.7, 2);
    expect(at(rgb, 44)[1]).toBeCloseTo(0.71, 4);
    expect(at(rgb, 68)[1]).toBeCloseTo(0.5, 4);
  });
});

describe('a warm star through a light pollution filter', () => {
  const W = 80, H = 80;
  /** A small star of `color` on a dark sky, after the fix. */
  const fixed = (color: number[], radius = 3): number[] => {
    const rgb = Uint16Array.from({ length: W * H * 3 }, (_, k) => {
      const i = Math.floor(k / 3), star = Math.hypot((i % W) - 40, Math.floor(i / W) - 40) <= radius;
      return Math.round((star ? color[k % 3] : 0.09) * 65535);
    });
    fixStarColors(rgb, W, H, 1, 1);
    return [0, 1, 2].map(c => rgb[(40 * W + 40) * 3 + c] / 65535);
  };

  it('goes from orange to the gold it has without the filter, as bright as it was', () => {
    const [r, g, b] = fixed([0.78, 0.6, 0.55]);
    expect((g - b) / (r - b)).toBeCloseTo(0.65, 2);
    expect(r + g + b).toBeCloseTo(0.78 + 0.6 + 0.55, 3);
  });

  it('gets less color where that is strong, of the same hue and brightness', () => {
    const [r, g, b] = fixed([0.8, 0.7, 0.4]);
    expect((r - b) / r).toBeLessThan(0.4);
    expect((g - b) / (r - b)).toBeCloseTo(0.75, 3);
    expect(r + g + b).toBeCloseTo(1.9, 3);
  });

  it('keeps the color a warm star has without the filter', () => {
    expect(fixed([0.75, 0.72, 0.62])).toEqual([0.75, 0.72, 0.62].map(v => Math.round(v * 65535) / 65535));
  });

  it('does not turn a pink gas knot gold, nor touch red gas wider than a star', () => {
    const [r, , b] = fixed([0.7, 0.45, 0.5]);
    expect([r, b]).toEqual([0.7, 0.5].map(v => Math.round(v * 65535) / 65535));
    expect(fixed([0.7, 0.4, 0.35], 38)).toEqual([0.7, 0.4, 0.35].map(v => Math.round(v * 65535) / 65535));
  });
});

describe('the blue rim of a hot star', () => {
  const W = 160, H = 160;
  /** A disk of `radius` on a dark sky, `rim` from 8 pixels out: big enough to fill the square that finds small stars. */
  const disk = (radius: number, core: number[], rim: number[]): Uint16Array => Uint16Array.from({ length: W * H * 3 }, (_, k) => {
    const i = Math.floor(k / 3), r = Math.hypot((i % W) - 80, Math.floor(i / W) - 80);
    return Math.round((r > radius ? 0.09 : (r > 8 ? rim : core)[k % 3]) * 65535);
  });
  const at = (rgb: Uint16Array, x: number) => [0, 1, 2].map(c => rgb[(80 * W + x) * 3 + c] / 65535);

  it('becomes a pale blue as bright as it was, with no pink left, on a star larger than the small square', () => {
    const rgb = disk(14, [0.95, 0.97, 0.99], [0.38, 0.42, 0.56]);
    fixStarColors(rgb, W, H, 1, 1);
    const [r, g, b] = at(rgb, 92);
    expect(r / b).toBeCloseTo(0.82, 2);
    expect(g).toBeCloseTo((r + b) / 2, 2);
    expect(r + b).toBeCloseTo(0.94, 3);
    expect(at(rgb, 80)[2]).toBeCloseTo(0.99, 3);
  });

  it('is not seen in a small teal nebula, nor in wide blue dust', () => {
    const teal = disk(14, [0.2, 0.5, 0.5], [0.2, 0.5, 0.5]), dust = disk(70, [0.3, 0.36, 0.5], [0.3, 0.36, 0.5]);
    const before = at(teal, 90), blue = at(dust, 100);
    fixStarColors(teal, W, H, 1, 1);
    fixStarColors(dust, W, H, 1, 1);
    expect(at(teal, 90)[2]).toBe(before[2]);
    expect(at(teal, 90)[0]).toBe(before[0]);
    expect(at(dust, 100)).toEqual(blue);
  });
});

describe('the glow of a large hot star', () => {
  const W = 200, H = 200;
  /** Brightnesses with a white patch where `inside` says so. */
  const levels = (inside: (x: number, y: number) => boolean): Float32Array => Float32Array.from({ length: W * H }, (_, i) => (inside(i % W, Math.floor(i / W)) ? 0.95 : 0.1));
  const even = (color: number[]): Uint16Array => Uint16Array.from({ length: W * H * 3 }, (_, k) => Math.round(color[k % 3] * 65535));
  const at = (rgb: Uint16Array, x: number) => [0, 1, 2].map(c => rgb[(100 * W + x) * 3 + c] / 65535);
  const star = { x: 100, y: 100, radius: 15 };

  it('is looked for round a large white disk, not a small star or a ragged nebula core', () => {
    const [found, ...more] = largeStars(levels((x, y) => Math.hypot(x - 60, y - 80) < 10), W, H, 2);
    expect(more).toEqual([]);
    expect(found.x).toBeCloseTo(121, 0);
    expect(found.y).toBeCloseTo(161, 0);
    expect(found.radius).toBeCloseTo(20, 0);
    expect(largeStars(levels((x, y) => Math.hypot(x - 60, y - 80) < 2), W, H, 2)).toEqual([]);
    expect(largeStars(levels((x, y) => Math.abs(x - 60) < 40 && Math.abs(y - 80) < 5), W, H, 2)).toEqual([]);
  });

  it('goes from cyan to a pale blue as bright as it was, and no farther out than the star is large', () => {
    const rgb = even([0.45, 0.6, 0.66]), before = at(rgb, 0);
    fixStarGlow(rgb, W, H, 1, [star]);
    const [r, g, b] = at(rgb, 125);
    expect(r / b).toBeCloseTo(0.82, 2);
    expect(g).toBeCloseTo((r + b) / 2, 3);
    expect(r + b).toBeCloseTo(1.11, 3);
    expect(at(rgb, 161)).toEqual(before);
  });

  it('leaves teal gas, violet-blue dust and warm light beside the star alone', () => {
    for (const color of [[0.3, 0.6, 0.55], [0.36, 0.39, 0.5], [0.7, 0.5, 0.4]]) {
      const rgb = even(color), before = rgb.slice();
      fixStarGlow(rgb, W, H, 1, [star]);
      expect(rgb).toEqual(before);
    }
  });
});

describe('faint red gas', () => {
  const W = 400, H = 300;
  // A finished picture: faint gas in the middle of a gray sky, with a star in it.
  const scene = (gas: number[], star = [0.9, 0.9, 0.9]): LinearImage => ({
    width: W, height: H,
    planes: [0, 1, 2].map(c => Float32Array.from({ length: W * H }, (_, i) => {
      const x = i % W, y = Math.floor(i / W);
      if (Math.hypot(x - 200, y - 150) <= 3) return star[c];
      return x >= 100 && x < 300 && y >= 75 && y < 225 ? gas[c] : 0.1;
    })),
  });
  const at = (gas: number[], gasColor: number, x: number, y: number): number[] => {
    const out = render(scene(gas), RecipeSchema.parse({ stretch: null, adjust: { brightness: 0, contrast: 0, saturation: 1, gasColor } }), null);
    return [0, 1, 2].map(c => out.rgb[(y * W + x) * 3 + c] / 65535);
  };
  const strength = ([r, g, b]: number[]): number => (r - Math.min(g, b)) / r;
  const BROWN = [0.16, 0.13, 0.13];

  it('turns brown gas red at the same brightness', () => {
    const before = at(BROWN, 0, 150, 110), after = at(BROWN, 1, 150, 110);
    expect(strength(after)).toBeGreaterThan(strength(before) + 0.1);
    expect(after[0] + after[1] + after[2]).toBeCloseTo(before[0] + before[1] + before[2], 3);
  });

  it.each([['salmon', [0.4, 0.23, 0.2]], ['mauve', [0.3, 0.2, 0.23]]])('takes the orange or the purple out of %s gas', (_name, color) => {
    const [r, g, b] = at(color, 1, 150, 110);
    expect(Math.abs(g - b)).toBeLessThan(0.005);
    expect(r + g + b).toBeCloseTo(color[0] + color[1] + color[2], 3);
  });

  it('leaves the sky, and a star in the gas', () => {
    expect(at(BROWN, 1, 20, 20)).toEqual(at(BROWN, 0, 20, 20));
    expect(at(BROWN, 1, 200, 150)).toEqual(at(BROWN, 0, 200, 150));
  });

  it.each([
    ['gas that is already red', [0.5, 0.2, 0.2]], ['bright pale gas', [0.7, 0.55, 0.55]], ['a warm galaxy', [0.3, 0.25, 0.18]], ['teal gas', [0.12, 0.2, 0.2]],
    ['purple light', [0.2, 0.13, 0.19]], ['a sky a little warmer in one place', [0.105, 0.1, 0.1]],
  ])('leaves %s', (_name, color) => {
    at(color, 1, 150, 110).forEach((v, c) => { expect(v).toBeCloseTo(at(color, 0, 150, 110)[c], 2); });
  });

  it('leaves the small red glow of a warm star', () => {
    const glow: LinearImage = { width: W, height: H, planes: [0, 1, 2].map(c => Float32Array.from({ length: W * H }, (_, i) => (Math.hypot((i % W) - 200, Math.floor(i / W) - 150) <= 4 ? BROWN[c] : 0.1))) };
    const draw = (gasColor: number) => render(glow, RecipeSchema.parse({ stretch: null, adjust: { brightness: 0, contrast: 0, saturation: 1, gasColor } }), null).rgb;
    expect(draw(1)).toEqual(draw(0));
  });

  it('draws a part as the whole does', () => {
    const recipe = RecipeSchema.parse({ stretch: null, adjust: { brightness: 0, contrast: 0, saturation: 1, gasColor: 1 } });
    const whole = render(scene(BROWN), recipe, null), part = render(scene(BROWN), recipe, null, { x: 0.25, y: 0.25, width: 0.5, height: 0.5 });
    const from = (75 + 40) * W + 100 + 30, to = 40 * part.width + 30;
    expect([...part.rgb.slice(to * 3, to * 3 + 30)]).toEqual([...whole.rgb.slice(from * 3, from * 3 + 30)]);
  });
});

describe('a recipe saved before these existed', () => {
  it('opens with no green removal, no local contrast and no veil', () => {
    const old = RecipeSchema.parse({ color: { neutralSky: true, starBalance: true }, adjust });
    expect(old.color).toMatchObject({ greenCast: false });
    expect(old.adjust).toMatchObject({ localContrast: 0, veil: 0 });
  });
});
