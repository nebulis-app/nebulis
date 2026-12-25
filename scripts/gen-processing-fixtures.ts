/**
 * Writes the shared processing fixtures: a small synthetic linear picture (a sky with a slope, vignetting, noise, colored stars and
 * a faint nebula) and what this pipeline makes of it under several recipes. The Mac's Swift copy (`ImageEdit.swift` in the
 * NebulisStacking package) is tested against the same files, so run this after any change to `server/lib/imageEdit/` that changes
 * a result, raise `IMAGE_EDIT_VERSION` (and `ImageEdit.version` in Swift), and run both test suites.
 *
 *   npx tsx scripts/gen-processing-fixtures.ts
 *
 * Writes `tests/fixtures/processing/` and the same files into the Apple repo's `NebulisStacking` tests. Never hand-edit them.
 */
import fs from 'node:fs';
import path from 'node:path';
import { colorStarList, IMAGE_EDIT_VERSION, prepare, readLinearImage, render, writeFits, type LinearImage } from '../server/lib/imageEdit/pipeline.js';
import { RecipeSchema, type Recipe, type Region } from '../server/lib/imageEdit/schemas.js';
import { starLayer, stretchedForStarnet } from '../server/lib/imageEdit/starnetStretch.js';
import { expectedRatios, type GaiaStar } from '../server/lib/imageEdit/colorCatalog.js';
import { fitUnderBestOrientation } from '../server/lib/imageEdit/colorMatch.js';
import { pixelToSky, type Wcs } from '../server/lib/annotate/wcs.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'tests/fixtures/processing');
const SWIFT = path.resolve(ROOT, '../nebulis-apple/NebulisStacking/Tests/NebulisStackingTests/Fixtures/Processing');

const W = 160, H = 120;

function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stars 40 px apart whose red and blue are less sharp than their green, as the Seestar S50 Pro gives them. */
function wideStars(): LinearImage {
  const width = 220, height = 180, rand = random(20261223), sharpness = [1.6, 1.4, 1.9];
  const planes = sharpness.map((sigma, c) => Float32Array.from({ length: width * height }, (_, i) => {
    const x = i % width, y = Math.floor(i / width), at = Math.floor(y / 40) * 6 + Math.floor(x / 40);
    const d2 = ((x + 30) % 40 - 20) ** 2 + ((y + 30) % 40 - 20) ** 2;
    return [0.03, 0.036, 0.033][c] + 0.002 * (rand() - 0.5) + ((0.3 + 0.01 * (at % 17)) / sigma ** 2) * Math.exp(-d2 / (2 * sigma * sigma));
  }));
  return { width, height, planes };
}

/** A large hot star as a light pollution filter shows it, its wide glow cyan and far too blue, near the left edge. A warm one, whose glow must stay. */
function largeStars(): LinearImage {
  const width = 200, height = 150, rand = random(20261224);
  const stars = [{ x: 62, y: 70, light: [0.5, 0.92, 1.05] }, { x: 160, y: 40, light: [1, 0.7, 0.42] }];
  const planes = [0, 1, 2].map(c => Float32Array.from({ length: width * height }, (_, i) => {
    const light = stars.reduce((sum, s) => sum + s.light[c] / (1 + (((i % width) - s.x) ** 2 + (Math.floor(i / width) - s.y) ** 2) / 30) ** 1.6, 0);
    return Math.min(1, 0.03 + 0.003 * (rand() - 0.5) + 1.6 * light);
  }));
  for (const p of planes) p[0] = 0;
  return { width, height, planes };
}

/** Faint red gas over the left half, orange dust on the right, a patch of strong red gas, and stars. */
function faintGas(): LinearImage {
  const width = 240, height = 180, rand = random(20261225);
  const stars = Array.from({ length: 40 }, () => ({ x: rand() * width, y: rand() * height, peak: 0.1 + 0.8 * rand() ** 3 }));
  const bump = (x: number, y: number, cx: number, cy: number, size: number): number => Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * size * size));
  const noise = [0, 1, 2].map(() => Float32Array.from({ length: width * height }, () => 0.002 * (rand() - 0.5)));
  const planes = noise.map((n, c) => n.map((v, i) => {
    const x = i % width, y = Math.floor(i / width);
    const light = stars.reduce((sum, s) => sum + s.peak * bump(x, y, s.x, s.y, 1.3), 0);
    return Math.min(1, 0.03 + v + light + [0.006, 0.0025, 0.003][c] * bump(x, y, 60, 70, 34) + [0.006, 0.004, 0.001][c] * bump(x, y, 185, 60, 26) + [0.05, 0.012, 0.012][c] * bump(x, y, 110, 140, 14));
  }));
  for (const p of planes) p[0] = 0;
  return { width, height, planes };
}

/** A nebula whose core is far too bright for its faint gas, as M42's: dark lanes and a few stars in the core, a large star well away from it, and a small galaxy with a bright core. */
function brightCore(): LinearImage {
  const width = 240, height = 180, rand = random(20261226);
  const bump = (x: number, y: number, cx: number, cy: number, size: number): number => Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * size * size));
  const noise = [0, 1, 2].map(() => Float32Array.from({ length: width * height }, () => 0.001 * (rand() - 0.5)));
  const planes = noise.map((n, c) => n.map((v, i) => {
    const x = i % width, y = Math.floor(i / width), lanes = 1 + 0.35 * Math.sin(x / 2.5) * Math.sin(y / 3.5);
    const core = 0.35 * bump(x, y, 90, 80, 13) * lanes + 0.02 * bump(x, y, 90, 80, 42);
    const stars = 0.4 * bump(x, y, 88, 78, 1.3) + 0.3 * bump(x, y, 100, 86, 1.3) + 0.9 * bump(x, y, 200, 40, 2.2) + 0.05 * bump(x, y, 185, 130, 14) + 0.5 * bump(x, y, 185, 130, 2.5);
    return Math.min(1, 0.02 + v + core * [1, 0.6, 0.7][c] + stars);
  }));
  for (const p of planes) p[0] = 0;
  return { width, height, planes };
}

/** A linear picture such as a stack gives: a sky under 0.1, a slope and a vignette on it, noise, stars and a faint nebula. */
function synthetic(): LinearImage {
  const rand = random(20261219);
  const normal = (): number => Math.sqrt(-2 * Math.log(Math.max(1e-12, rand()))) * Math.cos(2 * Math.PI * rand());
  const planes = [0, 1, 2].map(() => new Float32Array(W * H));
  const sky = [0.030, 0.036, 0.033], noise = [0.0035, 0.0030, 0.0038];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = (x - W / 2) / W, dy = (y - H / 2) / H;
      const glow = 0.012 * (x / W) + 0.008 * (y / H) - 0.02 * (dx * dx + dy * dy);
      const nebula = 0.03 * Math.exp(-(((x - 100) / 28) ** 2 + ((y - 45) / 18) ** 2));
      for (let c = 0; c < 3; c++) planes[c][y * W + x] = sky[c] + glow + nebula * [1.0, 0.45, 0.7][c] + noise[c] * normal();
    }
  }
  for (let s = 0; s < 70; s++) {
    const sx = 10 + rand() * (W - 20), sy = 10 + rand() * (H - 20), peak = 0.05 + 0.9 * rand() ** 3, sigma = 1.1 + 0.9 * rand();
    const tint = [0.8 + 0.4 * rand(), 1, 0.8 + 0.4 * rand()];
    for (let y = Math.max(0, Math.floor(sy - 8)); y <= Math.min(H - 1, Math.ceil(sy + 8)); y++) {
      for (let x = Math.max(0, Math.floor(sx - 8)); x <= Math.min(W - 1, Math.ceil(sx + 8)); x++) {
        const v = peak * Math.exp(-((x - sx) ** 2 + (y - sy) ** 2) / (2 * sigma * sigma));
        for (let c = 0; c < 3; c++) planes[c][y * W + x] += v * tint[c];
      }
    }
  }
  // The pipeline rescales a file to its own lowest and highest value, so the extremes are fixed: a floor and one bright star.
  for (const p of planes) for (let i = 0; i < p.length; i++) p[i] = Math.min(1, Math.max(0, p[i]));
  planes[0][0] = 0; planes[1][0] = 0; planes[2][0] = 0;
  planes[1][3 * W + 3] = 1;
  return { width: W, height: H, planes };
}

interface Case { name: string; recipe: unknown; longSide: number | null; region: Region | null; layer?: boolean; input?: string }
const flat = { brightness: 0, contrast: 0, saturation: 1 };
const stretch = { background: 0.12, blackSigma: 1.5, linked: true };
const cases: Case[] = [
  { name: 'linked', recipe: { stretch, adjust: flat }, longSide: null, region: null },
  { name: 'unlinked', recipe: { stretch: { ...stretch, linked: false }, adjust: flat }, longSide: null, region: null },
  {
    name: 'everything',
    recipe: {
      crop: { left: 0.05, top: 0.04, right: 0.06, bottom: 0.03 }, background: { method: 'native', smoothing: 0.5 },
      color: { neutralSky: true, starBalance: true }, denoise: { method: 'native', strength: 0.6 }, stretch,
      adjust: { brightness: 0.2, contrast: 0.3, saturation: 1.2 },
    },
    longSide: null, region: null,
  },
  { name: 'color-denoise-unlinked', recipe: { color: { neutralSky: true, starBalance: false }, denoise: { method: 'native', strength: 1 }, stretch: { ...stretch, linked: false, background: 0.2, blackSigma: 2 }, adjust: flat }, longSide: null, region: null },
  { name: 'small', recipe: { stretch, adjust: { brightness: -0.1, contrast: 0.1, saturation: 0.8 } }, longSide: 80, region: null },
  { name: 'region', recipe: { stretch, adjust: flat }, longSide: null, region: { x: 0.2, y: 0.3, width: 0.5, height: 0.4 } },
  { name: 'shaped', recipe: { stretch: { ...stretch, lift: 0.6, shoulder: 0.45 }, adjust: flat }, longSide: null, region: null },
  { name: 'shaped-unlinked', recipe: { stretch: { ...stretch, linked: false, lift: 0.3, shoulder: 0.55 }, adjust: flat }, longSide: null, region: null },
  { name: 'green', recipe: { color: { neutralSky: true, starBalance: true, greenCast: true }, stretch, adjust: flat }, longSide: null, region: null },
  { name: 'color-catalog', recipe: { color: { neutralSky: true, starBalance: true, catalog: [1.25, 1, 0.8] }, stretch, adjust: flat }, longSide: null, region: null },
  { name: 'finish', recipe: { stretch, adjust: { ...flat, localContrast: 0.6, veil: 0.5 } }, longSide: null, region: null },
  { name: 'finish-region', recipe: { stretch, adjust: { ...flat, localContrast: 0.8, veil: 0.3 } }, longSide: null, region: { x: 0.3, y: 0.2, width: 0.5, height: 0.5 } },
  { name: 'finish-stretched', recipe: { adjust: { ...flat, localContrast: 0.6, veil: 0.5 } }, longSide: null, region: null },
  { name: 'sharpen-both', recipe: { sharpen: { objects: 0.7, stars: 0.7 }, stretch, adjust: flat }, longSide: null, region: null },
  { name: 'sharpen-objects', recipe: { sharpen: { objects: 1, stars: 0 }, stretch, adjust: flat }, longSide: null, region: null },
  { name: 'sharpen-natural', recipe: { sharpen: { objects: 0.5, stars: 0.5 }, denoise: { method: 'native', strength: 0.6 }, stretch, adjust: flat }, longSide: null, region: null },
  { name: 'sharpen-stars-denoise', recipe: { sharpen: { objects: 0, stars: 0.9 }, denoise: { method: 'native', strength: 0.5 }, stretch, adjust: flat }, longSide: null, region: null },
  // The Vivid look's finishing controls (all off by default, so the version does not move).
  { name: 'green-full', recipe: { color: { neutralSky: true, starBalance: true, greenCast: true, greenFull: true }, stretch, adjust: flat }, longSide: null, region: null },
  { name: 'core-protect', recipe: { stretch: { ...stretch, background: 0.3, lift: 0.6, coreProtect: 0.85 }, adjust: flat }, longSide: null, region: null },
  { name: 'core-protect-region', recipe: { stretch: { ...stretch, background: 0.3, lift: 0.6, coreProtect: 1 }, adjust: flat }, longSide: null, region: { x: 0.4, y: 0.2, width: 0.5, height: 0.5 } },
  { name: 'sky-cut', recipe: { stretch, adjust: { ...flat, brightness: 0.1, contrast: 0.2, skyCut: 1.2 } }, longSide: null, region: null },
  { name: 'sky-cut-small', recipe: { stretch: { ...stretch, linked: false }, adjust: { ...flat, skyCut: 0.5 } }, longSide: 80, region: null },
  { name: 'sky-cut-stretched', recipe: { adjust: { ...flat, skyCut: 0.9 } }, longSide: null, region: null },
  // The core held by a curve, the sky lowered but not cut, and the empty sky cleaned harder than the object.
  { name: 'core-curve', recipe: { stretch: { ...stretch, background: 0.3, lift: 0.6, coreProtect: 0.85, coreCurve: true }, adjust: flat }, longSide: null, region: null },
  { name: 'core-curve-region', recipe: { stretch: { ...stretch, linked: false, background: 0.3, lift: 0.6, coreProtect: 0.5, coreCurve: true }, adjust: { ...flat, saturation: 1.4 } }, longSide: 60, region: { x: 0.4, y: 0.2, width: 0.5, height: 0.5 } },
  { name: 'sky-dark', recipe: { stretch, adjust: { ...flat, brightness: 0.1, contrast: 0.2, skyDark: 1 } }, longSide: null, region: null },
  { name: 'sky-dark-small', recipe: { stretch: { ...stretch, linked: false }, adjust: { ...flat, skyDark: 0.5 } }, longSide: 80, region: null },
  { name: 'sky-dark-stretched', recipe: { adjust: { ...flat, skyDark: 0.8 } }, longSide: null, region: null },
  { name: 'denoise-sky', recipe: { color: { neutralSky: true, starBalance: true }, denoise: { method: 'native', strength: 0.55, sky: 0.92 }, stretch, adjust: flat }, longSide: null, region: null },
  { name: 'denoise-weak', recipe: { denoise: { method: 'native', strength: 0.2, sky: 0.9 }, stretch, adjust: flat }, longSide: null, region: null },
  { name: 'star-color', recipe: { stretch: { ...stretch, linked: false }, adjust: { ...flat, starColor: 1 } }, longSide: null, region: null },
  { name: 'star-color-small', recipe: { stretch, adjust: { ...flat, starColor: 0.7 } }, longSide: 80, region: null },
  { name: 'star-glow', recipe: { stretch, adjust: { ...flat, starColor: 1 } }, longSide: null, region: null, input: 'large-stars.fit' },
  { name: 'star-glow-small', recipe: { stretch, adjust: { ...flat, starColor: 0.6 } }, longSide: 90, region: null, input: 'large-stars.fit' },
  // The hot star itself is outside the part.
  { name: 'star-glow-region', recipe: { stretch, adjust: { ...flat, starColor: 1 } }, longSide: null, region: { x: 0.36, y: 0.2, width: 0.4, height: 0.6 }, input: 'large-stars.fit' },
  { name: 'gas-color', recipe: { stretch, adjust: { ...flat, gasColor: 1 } }, longSide: null, region: null, input: 'faint-gas.fit' },
  { name: 'gas-color-small', recipe: { stretch, adjust: { brightness: 0.1, contrast: 0.1, saturation: 1.1, gasColor: 0.6, skyDark: 0.5 } }, longSide: 90, region: null, input: 'faint-gas.fit' },
  { name: 'gas-color-region', recipe: { stretch, adjust: { ...flat, gasColor: 1 } }, longSide: null, region: { x: 0.1, y: 0.2, width: 0.4, height: 0.5 }, input: 'faint-gas.fit' },
  { name: 'core-detail', recipe: { stretch: { ...stretch, lift: 0.2, shoulder: 0.45, coreDetail: 1 }, adjust: flat }, longSide: null, region: null, input: 'bright-core.fit' },
  { name: 'core-detail-region', recipe: { stretch: { ...stretch, linked: false, coreDetail: 0.5, coreProtect: 0.85, coreCurve: true }, adjust: { ...flat, localContrast: 0.3 } }, longSide: 90, region: { x: 0.2, y: 0.2, width: 0.4, height: 0.5 }, input: 'bright-core.fit' },
  { name: 'core-detail-mask', recipe: { stretch: { ...stretch, coreDetail: 0.5, coreProtect: 0.85 }, adjust: { ...flat, localContrast: 0.4, skyDark: 0.5, gasColor: 1, starColor: 1 } }, longSide: null, region: null, input: 'bright-core.fit' },
  { name: 'stars-put-back', recipe: { stars: { reduce: 0.25, method: 'starnet', putBack: 0.6 }, stretch, adjust: flat }, longSide: null, region: null, layer: true },
  { name: 'stars-put-back-small', recipe: { stars: { reduce: 0, method: 'starnet', putBack: 1 }, stretch: { ...stretch, linked: false }, adjust: flat }, longSide: 80, region: null, layer: true },
  { name: 'stars', recipe: { background: { method: 'native', smoothing: 0 }, stars: { reduce: 0.8, method: 'native' }, stretch, adjust: flat }, longSide: null, region: null },
];

function main(): void {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'expected'), { recursive: true });
  const input = path.join(OUT, 'input.fit');
  writeFits(synthetic(), input);
  const image = readLinearImage(input);
  writeFits(largeStars(), path.join(OUT, 'large-stars.fit'));
  writeFits(faintGas(), path.join(OUT, 'faint-gas.fit'));
  writeFits(brightCore(), path.join(OUT, 'bright-core.fit'));

  // StarNet's part: the picture as StarNet gets it (stretched, padded to its window), a stand-in for its answer (the top 1% of
  // values held down to the 99th percentile), and the star layer worked out from the two, in linear values.
  const { data, meta } = stretchedForStarnet(image);
  const cut = Float64Array.from(data).sort()[Math.floor(data.length * 0.99)];
  const starless = Uint16Array.from(data, v => Math.min(v, cut));
  const layer = starLayer(data, starless, meta.channels, meta);
  const bytes = (a: Uint16Array | Float32Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
  fs.writeFileSync(path.join(OUT, 'expected', 'starnet-input.u16'), bytes(data));
  fs.writeFileSync(path.join(OUT, 'expected', 'starnet-starless.u16'), bytes(starless));
  fs.writeFileSync(path.join(OUT, 'expected', 'starnet-layer.f32'), Buffer.concat(layer.planes.map(bytes)));
  fs.writeFileSync(path.join(OUT, 'starnet.json'), JSON.stringify(meta, null, 1));

  const written: unknown[] = [];
  for (const c of cases) {
    const recipe: Recipe = RecipeSchema.parse(c.recipe);
    const prepared = prepare(c.input ? readLinearImage(path.join(OUT, c.input)) : image, recipe, undefined, c.layer ? layer : undefined);
    const picture = render(prepared, recipe, c.longSide, c.region);
    fs.writeFileSync(path.join(OUT, 'expected', `${c.name}.u16`), Buffer.from(picture.rgb.buffer, picture.rgb.byteOffset, picture.rgb.byteLength));
    if (c.name === 'everything') writeFits(prepared, path.join(OUT, 'expected', 'everything-prepared.fit'));
    written.push({ name: c.name, recipe, longSide: c.longSide, region: c.region, ...(c.input ? { input: c.input } : {}), width: picture.width, height: picture.height });
  }
  fs.writeFileSync(path.join(OUT, 'recipes.json'), JSON.stringify({ version: IMAGE_EDIT_VERSION, cases: written }, null, 1));

  // Star-catalog color: the stars measured on the picture, and the fit from a catalog made of them (a camera that reads red 1.3 times
  // strong and blue 0.8, a tenth of the stars with a wrong catalog color), so the Swift copy must measure, pair and fit the same.
  const stars = colorStarList(image);
  const wcs: Wcs = { crval1: 83.8, crval2: -5.4, crpix1: image.width / 2 + 0.5, crpix2: image.height / 2 + 0.5, cd: { cd11: -2.4 / 3600, cd12: 0, cd21: 0, cd22: 2.4 / 3600 }, width: image.width, height: image.height, yDown: true };
  const catalog: GaiaStar[] = stars.map((s, i) => {
    const sky = pixelToSky(wcs, s.x + 0.3, s.y - 0.2);
    return { ra: sky.raDeg, dec: sky.decDeg, g: 11, bpRp: 0.5 + ((i * 37) % 20) * 0.1 };
  });
  const measured = stars.map((s, i) => {
    const e = expectedRatios(catalog[i].bpRp);
    const wrong = i % 10 === 0 ? 2.5 : 1;
    return { x: s.x, y: s.y, flux: [s.flux[1] * e[0] * 1.3 * wrong, s.flux[1], s.flux[1] * e[2] * 0.8 / wrong] };
  });
  // The same stars through a light pollution filter, so both copies must tell the filter from the stars and pick the same gains.
  const measuredFiltered = measured.map((s, i) => {
    const d = catalog[i].bpRp - 0.82, wrong = i % 10 === 0 ? 2.5 : 1;
    return { ...s, flux: [s.flux[1] * 10 ** (0.19 * d) * 0.7 * wrong, s.flux[1], s.flux[1] * 10 ** (-0.03 * d) * 1.1 / wrong] };
  });
  // Twenty stars far apart, red and blue spread wider than green, for the light the small circle misses. Read back, so both copies see the same floats.
  const wideFile = path.join(OUT, 'wide-stars.fit');
  writeFits(wideStars(), wideFile);
  const wide = colorStarList(readLinearImage(wideFile));
  fs.writeFileSync(path.join(OUT, 'color-catalog.json'), JSON.stringify({
    stars: { count: stars.length, flux: [0, 1, 2].map(c => stars.reduce((sum, s) => sum + s.flux[c], 0)), first: stars.slice(0, 12) },
    wide: wide.map(s => s.flux),
    wcs, catalog, measured: measured.slice(0, 300), fit: fitUnderBestOrientation(measured, catalog, wcs),
    measuredFiltered: measuredFiltered.slice(0, 300), fitFiltered: fitUnderBestOrientation(measuredFiltered, catalog, wcs),
  }, null, 1));

  if (fs.existsSync(path.dirname(SWIFT))) {
    fs.rmSync(SWIFT, { recursive: true, force: true });
    fs.cpSync(OUT, SWIFT, { recursive: true });
  } else console.warn(`No Apple repo at ${SWIFT}: only the web copy was written.`);
  console.log(`wrote ${cases.length} cases to ${OUT}`);
}

main();
