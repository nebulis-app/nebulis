import { describe, expect, it } from 'vitest';
import { prepare, render, type LinearImage } from '../../server/lib/imageEdit/pipeline.js';
import { RecipeSchema } from '../../server/lib/imageEdit/schemas.js';

const W = 64, H = 48;

/** A flat sky with a faint nebula, and a star layer of three stars on their own. */
function scene(): { image: LinearImage; layer: LinearImage } {
  const planes = [0, 1, 2].map(() => new Float32Array(W * H));
  const layer = [0, 1, 2].map(() => new Float32Array(W * H));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const nebula = 0.02 * Math.exp(-(((x - 40) / 10) ** 2 + ((y - 24) / 8) ** 2));
    for (let c = 0; c < 3; c++) planes[c][y * W + x] = 0.05 + ((x * 7 + y * 3 + c) % 5) * 0.0004 + nebula;
  }
  for (const [sx, sy, peak] of [[12, 12, 0.6], [20, 34, 0.25], [52, 10, 0.1]]) {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const v = peak * Math.exp(-((x - sx) ** 2 + (y - sy) ** 2) / 4);
      for (let c = 0; c < 3; c++) { layer[c][y * W + x] += v; planes[c][y * W + x] += v; }
    }
  }
  planes[0][0] = 0; planes[1][1] = 1;
  return { image: { width: W, height: H, planes }, layer: { width: W, height: H, planes: layer } };
}

const recipe = (stars: object | null) => RecipeSchema.parse({ stars, stretch: { background: 0.15, blackSigma: 1.5, linked: true }, adjust: { brightness: 0, contrast: 0, saturation: 1 } });
const at = (r: ReturnType<typeof render>, x: number, y: number) => r.rgb[(y * r.width + x) * 3 + 1];

describe('stretching the stars on their own and putting them back', () => {
  it('takes the star layer off the picture and keeps it for the render', () => {
    const { image, layer } = scene();
    const done = prepare(image, recipe({ reduce: 0, method: 'starnet', putBack: 0.5 }), undefined, layer);
    expect(done.starLayer).toBe(layer);
    expect(done.planes[1][12 * W + 12]).toBeCloseTo(image.planes[1][12 * W + 12] - layer.planes[1][12 * W + 12], 5);
  });

  it('leaves the stars in the picture when the stars are stretched with it', () => {
    const { image, layer } = scene();
    const done = prepare(image, recipe({ reduce: 0, method: 'starnet', putBack: null }), undefined, layer);
    expect(done.starLayer).toBeUndefined();
    expect(done.planes[1][12 * W + 12]).toBeCloseTo(image.planes[1][12 * W + 12], 6);
  });

  it('does not use the layer with the built-in method, which has none', () => {
    const { image, layer } = scene();
    expect(prepare(image, recipe({ reduce: 0, method: 'native', putBack: 0.5 }), undefined, layer).starLayer).toBeUndefined();
  });

  it('a stronger put back makes the stars brighter and leaves the sky between them alone', () => {
    const { image, layer } = scene();
    const gentle = recipe({ reduce: 0, method: 'starnet', putBack: 0.1 }), strong = recipe({ reduce: 0, method: 'starnet', putBack: 1 });
    const a = render(prepare(image, gentle, undefined, layer), gentle, null), b = render(prepare(image, strong, undefined, layer), strong, null);
    expect(at(b, 23, 34)).toBeGreaterThan(at(a, 23, 34));
    expect(at(b, 52, 10)).toBeGreaterThan(at(a, 52, 10));
    expect(at(b, 5, 40)).toBe(at(a, 5, 40));
  });

  it('Reduce stars at 1 leaves no stars, and a half leaves a dimmer star', () => {
    const { image, layer } = scene();
    const render_ = (reduce: number) => { const r = recipe({ reduce, method: 'starnet', putBack: 0.6 }); return render(prepare(image, r, undefined, layer), r, null); };
    const full = render_(0), half = render_(0.5), none = render_(1);
    expect(at(none, 12, 12)).toBeLessThan(at(half, 12, 12));
    expect(at(half, 12, 12)).toBeLessThan(at(full, 12, 12));
    expect(at(none, 12, 12)).toBeLessThan(at(full, 20, 34));
  });

  it('keeps a faint star in sight when the picture is stretched hard, and at 1 about as bright as with the picture', () => {
    // As on a real stack of 150 minutes: a dark, clean sky, bright stars, and a faint star 1/200 as bright as them.
    const sky = [0, 1, 2].map(c => Float32Array.from({ length: W * H }, (_, i) => 0.0056 + (((i % W) * 7 + Math.floor(i / W) * 3 + c) % 5) * 0.00005));
    const stars = new Float32Array(W * H);
    for (const [sx, sy, peak] of [[12, 12, 0.6], [20, 24, 0.4], [52, 10, 0.4], [8, 42, 0.003]]) {
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) stars[y * W + x] += peak * Math.exp(-((x - sx) ** 2 + (y - sy) ** 2) / 4);
    }
    const layer: LinearImage = { width: W, height: H, planes: [0, 1, 2].map(() => stars) };
    const image: LinearImage = { width: W, height: H, planes: sky.map(p => p.map((v, i) => v + stars[i])) };
    const shown = (putBack: number | null) => { const r = recipe(putBack === null ? null : { reduce: 0, method: 'starnet', putBack }); const o = render(prepare(image, r, undefined, layer), r, null); return at(o, 8, 42) - at(o, 40, 42); };
    const together = shown(null);
    expect(shown(0.7)).toBeGreaterThan(0.4 * together);
    expect(shown(1)).toBeGreaterThan(0.8 * together);
    expect(shown(0)).toBeLessThan(shown(0.7));
  });

  it('a picture that is already stretched is left as it is', () => {
    const { image, layer } = scene();
    const r = RecipeSchema.parse({ stars: { reduce: 0, method: 'starnet', putBack: 0.5 }, stretch: null, adjust: { brightness: 0, contrast: 0, saturation: 1 } });
    expect(prepare(image, r, undefined, layer).starLayer).toBeUndefined();
  });

  it('a layer with no stars puts nothing back and does not divide by zero', () => {
    const { image } = scene();
    const empty: LinearImage = { width: W, height: H, planes: [0, 1, 2].map(() => new Float32Array(W * H)) };
    const r = recipe({ reduce: 0, method: 'starnet', putBack: 1 });
    const out = render(prepare(image, r, undefined, empty), r, null);
    expect([...out.rgb].every(v => Number.isFinite(v))).toBe(true);
  });
});
