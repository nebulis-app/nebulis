/**
 * Compares background removal methods on real stacks: Nebulis (built in), GraXpert AI and Siril.
 *
 *   npx tsx scripts/bg-bench.ts externals <work> <name=stack.fit>...   runs GraXpert and Siril (slow, cached in <work>)
 *   npx tsx scripts/bg-bench.ts report <work> <name=stack.fit>...      scores every method, writes pictures to <work>/out
 *
 * Two kinds of score, since no one knows a real stack's true background:
 *  - Flatness: how even the sky is left, from the darkest blocks of the result, and how much of the nebula's brightness is kept.
 *  - Recovery: a known glow (a ramp, a corner glow and a lamp at one side, a different strength per color) is added to the
 *    stack, and each method's result on that is compared with its result on the stack alone. A method that removes
 *    the glow perfectly gives the same picture both times, so the difference is its error.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { emptyEdgeCrop } from '../server/lib/imageEdit/emptyEdges.js';
import { removeBackgroundWithGraxpert } from '../server/lib/imageEdit/graxpert.js';
import { prepare, readLinearImage, render, writeFits, type LinearImage } from '../server/lib/imageEdit/pipeline.js';
import { removeBackground } from '../server/lib/imageEdit/background.js';
import { RecipeSchema } from '../server/lib/imageEdit/schemas.js';

const GRAXPERT = '/Applications/GraXpert.app/Contents/MacOS/GraXpert';
const SIRIL = '/Applications/Siril.app/Contents/MacOS/siril-cli';
/** Targets that also get the known-glow test (it doubles the GraXpert time). */
const INJECT = new Set((process.env.BENCH_INJECT ?? 'orion,m31,m27,m104,ic1805').split(','));

const adjust = { brightness: 0, contrast: 0, saturation: 1 };
const cropRecipe = (crop: ReturnType<typeof emptyEdgeCrop>) => RecipeSchema.parse({ crop, adjust });
const colorRecipe = RecipeSchema.parse({ color: { neutralSky: true, starBalance: true }, adjust });

interface Target { name: string; file: string }
const [mode, work, ...specs] = process.argv.slice(2);
const targets: Target[] = specs.map(s => { const [name, file] = s.split('='); return { name, file }; });
if (!mode || !work || targets.length === 0) { console.error('usage: bg-bench.ts externals|report <work> name=stack.fit ...'); process.exit(2); }

const median = (v: ArrayLike<number>): number => { const a = Array.from(v).sort((x, y) => x - y); return a[a.length >> 1] ?? 0; };
const madn = (v: ArrayLike<number>): number => { const m = median(v); return 1.4826 * median(Array.from(v, x => Math.abs(x - m))); };
const dirOf = (t: Target): string => { const d = path.join(work, t.name); fs.mkdirSync(d, { recursive: true }); return d; };

/** The stack as the pipeline would hand it to the background step: edges that hold no picture trimmed. */
function croppedInput(t: Target): LinearImage {
  const cache = path.join(dirOf(t), 'input.fit');
  if (fs.existsSync(cache)) return readLinearImage(cache, true);
  const full = readLinearImage(t.file);
  const cropped = prepare(full, cropRecipe(emptyEdgeCrop(full)));
  writeFits(cropped, cache);
  return cropped;
}

interface Sky { level: number[]; noise: number }
/** Each plane's sky level, and the pixel noise (from the quiet blocks of the luminance). */
function skyOf(image: LinearImage): Sky {
  const b = blocks(image, 64);
  const quiet = Array.from(b.noise.keys()).sort((i, j) => b.light[i] - b.light[j]).slice(0, Math.floor(b.light.length * 0.3));
  return { level: b.planes.map(p => median(quiet.map(i => p[i]))), noise: median(quiet.map(i => b.noise[i])) };
}

interface Blocks { nx: number; ny: number; planes: Float32Array[]; light: Float32Array; noise: Float32Array }
/** Medians of every block of `size` pixels, per plane, plus the luminance's and its noise. */
const blockCache = new WeakMap<LinearImage, Blocks>();
function blocks(image: LinearImage, size: number): Blocks {
  const known = blockCache.get(image);
  if (known && size === 64) return known;
  const made = blocksOf(image, size);
  if (size === 64) blockCache.set(image, made);
  return made;
}
function blocksOf(image: LinearImage, size: number): Blocks {
  const { width, height, planes } = image, nx = Math.floor(width / size), ny = Math.floor(height / size);
  const out = planes.map(() => new Float32Array(nx * ny)), light = new Float32Array(nx * ny), noise = new Float32Array(nx * ny);
  for (let by = 0; by < ny; by++) {
    for (let bx = 0; bx < nx; bx++) {
      const per = planes.map(() => [] as number[]), lum: number[] = [];
      for (let y = by * size; y < (by + 1) * size; y += 2) {
        for (let x = bx * size; x < (bx + 1) * size; x += 2) {
          let s = 0;
          planes.forEach((p, c) => { per[c].push(p[y * width + x]); s += p[y * width + x]; });
          lum.push(s / planes.length);
        }
      }
      per.forEach((v, c) => { out[c][by * nx + bx] = median(v); });
      light[by * nx + bx] = median(lum);
      noise[by * nx + bx] = madn(lum);
    }
  }
  return { nx, ny, planes: out, light, noise };
}

/** `original` is the reference: its brightest blocks are where the nebula is, and what it has over its own sky is what should be kept. */
interface Flatness { flat: number; range: number; chroma: number; keep: number; removed: number }
function flatness(image: LinearImage, reference: LinearImage, original: LinearImage, noise: number): Flatness {
  const b = blocks(image, 64), o = blocks(reference, 64), raw = blocks(original, 64), n = b.light.length;
  const dark = Array.from({ length: n }, (_, i) => i).sort((i, j) => b.light[i] - b.light[j]).slice(0, Math.floor(n * 0.4));
  const lightD = dark.map(i => b.light[i]);
  const spread = (v: number[]): number => madn(v) / noise;
  // The red and blue excess over luminance: a color cast that changes across the frame.
  const rx = dark.map(i => b.planes[0][i] - b.light[i]), bx = dark.map(i => b.planes[b.planes.length - 1][i] - b.light[i]);
  const sorted = [...lightD].sort((x, y) => x - y);
  // How much of the nebula's brightness over the sky is left, taken on the blocks that are brightest in the original.
  const bright = Array.from({ length: n }, (_, i) => i).sort((i, j) => o.light[j] - o.light[i]).slice(0, Math.max(4, Math.floor(n * 0.03)));
  const lift = (x: Blocks): number => median(bright.map(i => x.light[i])) - median(Array.from({ length: n }, (_, i) => i).sort((i, j) => x.light[i] - x.light[j]).slice(0, Math.floor(n * 0.4)).map(i => x.light[i]));
  return {
    flat: spread(lightD),
    range: (sorted[Math.floor(sorted.length * 0.95)] - sorted[Math.floor(sorted.length * 0.05)]) / noise,
    chroma: Math.max(spread(rx), spread(bx)),
    keep: lift(b) / lift(o),
    // How much the method took away across the frame: the spread of what it subtracted, red plane, in noise units.
    removed: (() => { const d = Array.from(raw.planes[0], (v, i) => v - b.planes[0][i]).sort((x, y) => x - y); return (d[Math.floor(d.length * 0.95)] - d[Math.floor(d.length * 0.05)]) / noise; })(),
  };
}

/** What a method failed to take away: its result with the glow in, less its result without, per plane, block by block. A constant offset is not an error. */
function glowError(without: LinearImage, withGlow: LinearImage, base: LinearImage, noise: number): { rms: number; sky: number; worst: number } {
  const errors: number[] = [], skyErrors: number[] = [];
  const ba = blocks(without, 64), bb = blocks(withGlow, 64), bs = blocks(base, 64);
  const dark = Array.from(bs.light.keys()).sort((i, j) => bs.light[i] - bs.light[j]).slice(0, Math.floor(bs.light.length * 0.4));
  ba.planes.forEach((pa, c) => {
    const d = Array.from(pa, (v, i) => bb.planes[c][i] - v), shift = median(d);
    d.forEach(v => { errors.push((v - shift) / noise); });
    dark.forEach(i => skyErrors.push((d[i] - shift) / noise));
  });
  const rms = (v: number[]): number => Math.sqrt(v.reduce((s, x) => s + x * x, 0) / v.length);
  return { rms: rms(errors), sky: rms(skyErrors), worst: Math.max(...errors.map(Math.abs)) };
}

/** How far a result is from another, block by block, in noise units. */
function distance(a: LinearImage, b: LinearImage, noise: number): number {
  const ba = blocks(a, 64), bb = blocks(b, 64);
  const d: number[] = [];
  ba.planes.forEach((pa, c) => { const diff = Array.from(pa, (v, i) => v - bb.planes[c][i]), shift = median(diff); diff.forEach(v => d.push((v - shift) / noise)); });
  return Math.sqrt(d.reduce((s, x) => s + x * x, 0) / d.length);
}

/**
 * How much brighter (positive) or darker (negative) than another result this one is under that result's brightest fifth of
 * blocks, in noise units, once the two are lined up on the whole frame. Negative is a nebula that was eaten.
 */
function nebulaOffset(a: LinearImage, reference: LinearImage, noise: number): number {
  const ba = blocks(a, 64).light, br = blocks(reference, 64).light, n = ba.length;
  const diff = Array.from(ba, (v, i) => v - br[i]), shift = median(diff);
  const top = Array.from(br.keys()).sort((i, j) => br[j] - br[i]).slice(0, Math.floor(n * 0.2));
  return median(top.map(i => diff[i] - shift)) / noise;
}

/** A glow nobody left in the picture: a slope, a bright corner and a lamp at the right, stronger in red than in blue. */
function glow(width: number, height: number, level: number[], noise: number): Float32Array[] {
  const strength = [1, 0.76, 0.52], span = Number(process.env.BENCH_GLOW ?? 40);
  return level.map((_, c) => {
    // The shape below runs from 0 to about 1.6 across the frame.
    const out = new Float32Array(width * height), amp = (span * noise * strength[Math.min(c, 2)]) / 1.6;
    for (let y = 0; y < height; y++) {
      const v = y / (height - 1);
      for (let x = 0; x < width; x++) {
        const u = x / (width - 1);
        const corner = Math.exp(-(u ** 2 / (2 * 0.35 ** 2) + (v - 0.85) ** 2 / (2 * 0.25 ** 2)));
        const lamp = 0.5 * Math.exp(-((u - 1) ** 2 / (2 * 0.2 ** 2) + (v - 0.3) ** 2 / (2 * 0.3 ** 2)));
        out[y * width + x] = amp * (0.35 * v + corner + lamp);
      }
    }
    return out;
  });
}

function injected(t: Target, base: LinearImage): LinearImage {
  const cache = path.join(dirOf(t), 'injected.fit');
  if (fs.existsSync(cache)) return readLinearImage(cache, true);
  const sky = skyOf(base), g = glow(base.width, base.height, sky.level, sky.noise);
  const image = { ...base, planes: base.planes.map((p, c) => p.map((v, i) => v + g[c][i])) };
  writeFits(image, cache);
  return image;
}

type Method = { id: string; label: string; run: (t: Target, input: string, tag: string, image: LinearImage) => LinearImage | Promise<LinearImage> };

function siril(commands: string[], dir: string, input: string, tag: string): string {
  const output = path.join(dir, `${tag}.fit`);
  if (fs.existsSync(output)) return output;
  const script = path.join(dir, `${tag}.ssf`);
  fs.writeFileSync(script, ['requires 1.2.0', 'setext fit', `cd ${JSON.stringify(dir)}`, `load ${JSON.stringify(path.basename(input, '.fit'))}`, ...commands, `save ${tag}`].join('\n') + '\n');
  execFileSync(SIRIL, ['-d', dir, '-s', script], { stdio: 'pipe', timeout: 30 * 60_000 });
  return output;
}

async function graxpert(dir: string, input: string, tag: string): Promise<string> {
  const output = path.join(dir, `${tag}.fit`);
  if (fs.existsSync(output)) return output;
  const scratch = path.join(dir, `work-${tag}`);
  fs.mkdirSync(scratch, { recursive: true });
  const t = Date.now();
  fs.renameSync(await removeBackgroundWithGraxpert(GRAXPERT, input, scratch, 0.5), output);
  console.log(`  graxpert ${tag}: ${((Date.now() - t) / 1000).toFixed(0)} s`);
  fs.rmSync(scratch, { recursive: true, force: true });
  return output;
}

/** Siril writes its pictures bottom row first; the reader knows. Guards against a flipped result all the same. */
function readExternal(file: string, like: LinearImage): LinearImage {
  const image = readLinearImage(file, true);
  if (image.width !== like.width || image.height !== like.height) throw new Error(`${file}: ${image.width}x${image.height}, expected ${like.width}x${like.height}`);
  const { width: w, height: h } = like;
  const differ = (flip: boolean): number => { let s = 0; for (let y = 0; y < h; y += 7) for (let x = 0; x < w; x += 7) s += Math.abs(image.planes[1][(flip ? h - 1 - y : y) * w + x] - like.planes[1][y * w + x]); return s; };
  if (differ(false) > differ(true)) console.warn(`  warning: ${file} is flipped`);
  return image;
}

const external: Method[] = [
  { id: 'graxpert', label: 'GraXpert AI', run: async (t, input, tag, image) => readExternal(await graxpert(dirOf(t), input, `graxpert${tag}`), image) },
  { id: 'siril-rbf', label: 'Siril RBF', run: (t, input, tag, image) => readExternal(siril(['subsky -rbf'], dirOf(t), input, `siril-rbf${tag}`), image) },
  { id: 'siril-poly', label: 'Siril poly 4', run: (t, input, tag, image) => readExternal(siril(['subsky 4'], dirOf(t), input, `siril-poly${tag}`), image) },
];

const native: Method[] = [{ id: 'native', label: 'Nebulis', run: (_t, _i, _g, image) => removeBackground(image, JSON.parse(process.env.BENCH_OPTS ?? '{}')) }];
for (const [n, key] of [['B', 'BENCH_OPTS2'], ['C', 'BENCH_OPTS3']] as const) {
  if (process.env[key]) {
    const opts = JSON.parse(process.env[key] as string) as Record<string, number>;
    native.push({ id: `native${n}`, label: `Nebulis ${n} ${JSON.stringify(opts).replace(/[{}"]/g, '')}`, run: (_t, _i, _g, image) => removeBackground(image, opts) });
  }
}
if (process.env.BENCH_LEGACY) {
  const legacy = await import(process.env.BENCH_LEGACY) as { removeBackground: (i: LinearImage) => LinearImage };
  native.unshift({ id: 'legacy', label: 'Nebulis (old)', run: (_t, _i, _g, image) => legacy.removeBackground(image) });
}

async function runExternals(): Promise<void> {
  for (const t of targets) {
    console.log(t.name);
    const base = croppedInput(t);
    const input = path.join(dirOf(t), 'input.fit');
    for (const m of external) await m.run(t, input, '', base);
    if (INJECT.has(t.name)) {
      const withGlow = injected(t, base);
      for (const m of external) await m.run(t, path.join(dirOf(t), 'injected.fit'), '-glow', withGlow);
    }
  }
}

/** The result stretched like a picture would be, at reduced size: `probe` pulls the sky up so a left over glow shows. */
async function picture(image: LinearImage, probe: boolean, width: number): Promise<Buffer> {
  const calibrated = prepare(image, colorRecipe);
  const stretch = probe ? { background: 0.3, blackSigma: 3, linked: true } : { background: 0.12, blackSigma: 1.5, linked: true };
  const recipe = RecipeSchema.parse({ stretch, adjust });
  // The probe is binned hard (noise would hide the glow) and blown back up.
  const w = probe ? Math.round(width / 3) : width;
  const r = render(calibrated, recipe, Math.round(w * image.height / image.width), null);
  const rgb8 = Buffer.alloc(r.rgb.length);
  for (let i = 0; i < r.rgb.length; i++) rgb8[i] = r.rgb[i] >> 8;
  const small = sharp(rgb8, { raw: { width: r.width, height: r.height, channels: 3 } });
  return (probe ? small.resize(width, Math.round(width * image.height / image.width), { kernel: 'cubic' }) : small).jpeg({ quality: 90 }).toBuffer();
}

async function sheet(file: string, panels: { label: string; jpeg: Buffer }[], width: number): Promise<void> {
  const metas = await Promise.all(panels.map(p => sharp(p.jpeg).metadata()));
  const h = metas[0].height ?? 0, bar = 28;
  const parts = panels.flatMap((p, i) => [
    { input: p.jpeg, left: i * width, top: bar },
    { input: Buffer.from(`<svg width="${width}" height="${bar}" xmlns="http://www.w3.org/2000/svg"><text x="8" y="20" font-family="Helvetica" font-size="16" fill="#e5e7eb">${p.label}</text></svg>`), left: i * width, top: 0 },
  ]);
  await sharp({ create: { width: width * panels.length, height: h + bar, channels: 3, background: '#0b1020' } }).composite(parts).jpeg({ quality: 88 }).toFile(file);
}

async function runReport(): Promise<void> {
  const methods = [...native, ...external];
  const rows: string[] = [], recovery: string[] = [];
  fs.mkdirSync(path.join(work, 'out'), { recursive: true });
  for (const t of targets) {
    const base = croppedInput(t), input = path.join(dirOf(t), 'input.fit');
    const { noise, level } = skyOf(base);
    console.log(`${t.name}: ${base.width}x${base.height}, sky ${level.map(l => l.toFixed(4)).join('/')}, noise ${noise.toExponential(2)}`);
    const results = [{ m: { id: 'none', label: 'Original' } as Pick<Method, 'id' | 'label'>, image: base }];
    for (const m of methods) {
      const started = Date.now();
      const image = await m.run(t, input, '', base);
      results.push({ m, image });
      if (!external.includes(m)) console.log(`  ${m.id}: ${((Date.now() - started) / 1000).toFixed(1)} s`);
    }
    const reference = (results.find(r => r.m.id === 'graxpert') ?? results[0]).image;
    for (const { m, image } of results) {
      const f = flatness(image, reference, base, noise);
      rows.push(`${t.name.padEnd(8)} ${m.label.padEnd(14)} flat ${f.flat.toFixed(2).padStart(6)}  range ${f.range.toFixed(2).padStart(6)}  chroma ${f.chroma.toFixed(2).padStart(6)}  keep ${(100 * f.keep).toFixed(0).padStart(4)}%  removed ${f.removed.toFixed(0).padStart(4)}`);
    }
    for (const probe of [false, true]) {
      const panels = await Promise.all(results.map(async ({ m, image }) => ({ label: m.label, jpeg: await picture(image, probe, 420) })));
      await sheet(path.join(work, 'out', `${t.name}${probe ? '-probe' : ''}.jpg`), panels, 420);
    }
    if (INJECT.has(t.name)) {
      const withGlow = injected(t, base), glowInput = path.join(dirOf(t), 'injected.fit');
      const g = glow(base.width, base.height, level, noise);
      for (const m of methods) {
        const a = await m.run(t, input, '', base), b = await m.run(t, glowInput, '-glow', withGlow);
        const e = glowError(a, b, base, noise);
        const gb = blocks({ ...base, planes: g }, 64), gSpan = Math.max(...gb.planes[0]) - Math.min(...gb.planes[0]);
        recovery.push(`${t.name.padEnd(8)} ${m.label.padEnd(14)} error rms ${e.rms.toFixed(2).padStart(7)} (sky blocks ${e.sky.toFixed(2).padStart(7)}), worst ${e.worst.toFixed(1).padStart(6)}  [glow spans ${(gSpan / noise).toFixed(0)} noise units in red]`);
      }
    }
  }
  console.log('\nFLATNESS (lower is better, in pixel-noise units; keep near 100%)');
  console.log(rows.join('\n'));
  console.log('\nRECOVERY OF A KNOWN GLOW (lower is better, in pixel-noise units)');
  console.log(recovery.join('\n'));
}

/**
 * Tries every combination of the options in BENCH_GRID (for example {"stiffness":[4,7],"tolerance":[1,2]}) and prints
 * averages over the targets: the sky's flatness and range as a share of GraXpert's, the distance from GraXpert's result, and the
 * error on a known glow. GraXpert and Siril must have been run already ('externals').
 */
async function runSweep(): Promise<void> {
  const grid = JSON.parse(process.env.BENCH_GRID ?? '{}') as Record<string, number[]>;
  const combos = Object.keys(grid).reduce<Record<string, number>[]>((all, k) => all.flatMap(c => grid[k].map(v => ({ ...c, [k]: v }))), [{}]);
  interface Variant { label: string; apply: (t: Target, kind: 'base' | 'glow', image: LinearImage) => LinearImage | Promise<LinearImage> }
  const variants: Variant[] = combos.map(o => ({ label: JSON.stringify(o), apply: (_t, _k, image) => removeBackground(image, o) }));
  if (process.env.BENCH_REFS) {
    for (const [id, label] of [['siril-rbf', 'Siril RBF'], ['siril-poly', 'Siril poly 4']] as const) {
      variants.push({ label, apply: (t, kind, image) => readExternal(path.join(dirOf(t), `${id}${kind === 'glow' ? '-glow' : ''}.fit`), image) });
    }
    const legacy = await import(process.env.BENCH_LEGACY as string) as { removeBackground: (i: LinearImage) => LinearImage };
    variants.push({ label: 'old Nebulis', apply: (_t, _k, image) => legacy.removeBackground(image) });
  }
  const sum = variants.map(() => ({ flat: 0, range: 0, chroma: 0, vs: 0, glow: 0, sky: 0, n: 0, g: 0, worstFlat: 0, eat: 0, worstEat: 0, keep: 0, worstKeep: 9 }));
  const perTarget: string[] = [];
  for (const t of targets) {
    const base = croppedInput(t), input = path.join(dirOf(t), 'input.fit'), { noise } = skyOf(base);
    const gx = readExternal(await graxpert(dirOf(t), input, 'graxpert'), base), gxFlat = flatness(gx, gx, base, noise);
    const glowInput = INJECT.has(t.name) ? injected(t, base) : null;
    for (const [vi, v] of variants.entries()) {
      const out = await v.apply(t, 'base', base), f = flatness(out, gx, base, noise), s = sum[vi];
      s.flat += f.flat / gxFlat.flat; s.range += f.range / gxFlat.range; s.chroma += f.chroma / gxFlat.chroma; s.vs += distance(out, gx, noise); s.n++;
      s.worstFlat = Math.max(s.worstFlat, f.flat / gxFlat.flat);
      const eat = nebulaOffset(out, gx, noise); s.eat += eat; s.worstEat = Math.min(s.worstEat, eat); s.keep += f.keep; s.worstKeep = Math.min(s.worstKeep, f.keep);
      if (glowInput) { const e = glowError(out, await v.apply(t, 'glow', glowInput), base, noise); s.glow += e.rms; s.sky += e.sky; s.g++; }
      perTarget.push(`${v.label} ${t.name}: flat x${(f.flat / gxFlat.flat).toFixed(2)} vsGX ${distance(out, gx, noise).toFixed(2)} nebula ${eat.toFixed(2)} keep ${(100 * f.keep).toFixed(0)}%`);
    }
    console.log(`${t.name} done`);
  }
  console.log('\nSWEEP: flat, range, chroma as multiples of GraXpert (1 = as flat); vsGX distance from GraXpert; nebula: darker (-) or brighter than GraXpert under its brightest blocks; glow error (rms, sky blocks)');
  variants.forEach((v, vi) => {
    const s = sum[vi];
    console.log(`${v.label.padEnd(58)} flat x${(s.flat / s.n).toFixed(2)} (worst x${s.worstFlat.toFixed(1)}) range x${(s.range / s.n).toFixed(2)} chroma x${(s.chroma / s.n).toFixed(2)}  vsGX ${(s.vs / s.n).toFixed(2)}  nebula ${(s.eat / s.n).toFixed(2)} (worst ${s.worstEat.toFixed(2)}) keep ${(100 * s.keep / s.n).toFixed(0)}% (worst ${(100 * s.worstKeep).toFixed(0)}%)  glow ${(s.glow / s.g).toFixed(2)} (${(s.sky / s.g).toFixed(2)})`);
  });
  if (process.env.BENCH_DETAIL) console.log(perTarget.join('\n'));
}

await (mode === 'externals' ? runExternals() : mode === 'sweep' ? runSweep() : runReport());
