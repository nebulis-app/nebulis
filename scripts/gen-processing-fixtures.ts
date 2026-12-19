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
import { IMAGE_EDIT_VERSION, prepare, readLinearImage, render, writeFits, type LinearImage } from '../server/lib/imageEdit/pipeline.js';
import { RecipeSchema, type Recipe, type Region } from '../server/lib/imageEdit/schemas.js';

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

interface Case { name: string; recipe: unknown; longSide: number | null; region: Region | null }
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
];

function main(): void {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'expected'), { recursive: true });
  const input = path.join(OUT, 'input.fit');
  writeFits(synthetic(), input);
  const image = readLinearImage(input);

  const written: unknown[] = [];
  for (const c of cases) {
    const recipe: Recipe = RecipeSchema.parse(c.recipe);
    const prepared = prepare(image, recipe);
    const picture = render(prepared, recipe, c.longSide, c.region);
    fs.writeFileSync(path.join(OUT, 'expected', `${c.name}.u16`), Buffer.from(picture.rgb.buffer, picture.rgb.byteOffset, picture.rgb.byteLength));
    if (c.name === 'everything') writeFits(prepared, path.join(OUT, 'expected', 'everything-prepared.fit'));
    written.push({ name: c.name, recipe, longSide: c.longSide, region: c.region, width: picture.width, height: picture.height });
  }
  fs.writeFileSync(path.join(OUT, 'recipes.json'), JSON.stringify({ version: IMAGE_EDIT_VERSION, cases: written }, null, 1));

  if (fs.existsSync(path.dirname(SWIFT))) {
    fs.rmSync(SWIFT, { recursive: true, force: true });
    fs.cpSync(OUT, SWIFT, { recursive: true });
  } else console.warn(`No Apple repo at ${SWIFT}: only the web copy was written.`);
  console.log(`wrote ${cases.length} cases to ${OUT}`);
}

main();
