/**
 * Nebulis Sharpen against GraXpert's deconvolution, on real stacks. Each stack gets Auto's crop, background and color; that
 * picture is sharpened by Nebulis at a few strengths and by GraXpert (run through Siril, as the Mac app runs it), all drawn with
 * the same stretch. Writes 1:1 crops and a page per run, and prints star width and sky grain for each.
 *   npx tsx scripts/sharpen-bench.ts <outdir> name=stack.fit[:profile] ...
 * Set SIRIL_CLI and GRAXPERT_SCRIPT, or the usual places are used. GRAXPERT=0 skips GraXpert.
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { emptyEdgeCrop } from '../server/lib/imageEdit/emptyEdges.js';
import { prepare, readLinearImage, render, writeFits, type LinearImage } from '../server/lib/imageEdit/pipeline.js';
import { RecipeSchema } from '../server/lib/imageEdit/schemas.js';
import { gaussianBlur, luminance, measureFwhm, sharpen, skyAndNoise } from '../server/lib/imageEdit/sharpen.js';
import { STRETCH_PROFILES, type StretchProfileId } from '../server/lib/imageEdit/stretchProfile.js';

const [out, ...specs] = process.argv.slice(2);
if (!out || specs.length === 0) { console.error('usage: sharpen-bench.ts <outdir> name=stack.fit[:profile] ...'); process.exit(2); }
fs.mkdirSync(out, { recursive: true });
const SIRIL = process.env.SIRIL_CLI ?? '/Applications/Siril.app/Contents/MacOS/siril-cli';
const GRAXPERT = process.env.GRAXPERT_SCRIPT ?? path.join(os.homedir(), 'Library/Application Support/org.siril.Siril/siril-scripts/processing/GraXpert-AI.py');
const useGraxpert = process.env.GRAXPERT !== '0' && fs.existsSync(SIRIL) && fs.existsSync(GRAXPERT);
const strengths = (process.env.BENCH_STRENGTHS ?? '0.3,0.6,1').split(',').map(Number);
const CROP = 420;

/** Grain in the flat sky: noise of brightness minus its own 3 px blur, over the darkest half. */
function grain(image: LinearImage): number {
  const lum = luminance(image);
  const smooth = gaussianBlur(lum, image.width, image.height, 3);
  const { sky } = skyAndNoise(lum);
  const d: number[] = [];
  for (let i = 0; i < lum.length; i += 7) if (smooth[i] < sky) d.push(Math.abs(lum[i] - smooth[i]));
  d.sort((a, b) => a - b);
  return d[d.length >> 1] * 1.4826 / Math.max(1e-6, sky);
}

/** The brightest spot after a wide blur: where the object is. */
function brightest(image: LinearImage): { x: number; y: number } {
  const step = 8, w = Math.floor(image.width / step), h = Math.floor(image.height / step);
  const lum = luminance(image), small = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) small[y * w + x] = lum[y * step * image.width + x * step];
  const blur = gaussianBlur(small, w, h, 6);
  let best = 0;
  for (let i = 0; i < blur.length; i++) if (blur[i] > blur[best]) best = i;
  return { x: (best % w) * step, y: Math.floor(best / w) * step };
}

const page: string[] = [];
for (const spec of specs) {
  const [name, rest] = spec.split('=');
  const [file, profileId = 'standard'] = rest.split(':');
  const full = readLinearImage(file);
  const base0 = prepare(full, RecipeSchema.parse({
    crop: emptyEdgeCrop(full), background: { method: 'native', smoothing: 0 }, color: { neutralSky: true, starBalance: true, greenCast: true },
    adjust: { brightness: 0, contrast: 0, saturation: 1 },
  }));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sharpen-bench-'));
  writeFits(base0, path.join(work, 'base.fit'));
  const base = readLinearImage(path.join(work, 'base.fit'));
  const fwhm = measureFwhm(base);
  console.log(`${name}: ${base.width} x ${base.height}, stars ${fwhm?.toFixed(2) ?? '?'} px wide`);
  const variants: { label: string; image: LinearImage; seconds: number }[] = [{ label: 'Before', image: base, seconds: 0 }];
  for (const s of strengths) {
    const t = Date.now();
    const r = sharpen(base, s, fwhm);
    variants.push({ label: `Nebulis ${Math.round(s * 100)}% (${r.iterations} passes)`, image: r.image, seconds: (Date.now() - t) / 1000 });
  }
  if (useGraxpert) {
    const script = `requires 1.2.0\nset32bits\nload "base.fit"\nicc_remove\npyscript "${GRAXPERT}" -deconv_obj -strength 0.50 -psfsize ${(fwhm ?? 3).toFixed(1)} -batch 4\nsave "gx"\n`;
    fs.writeFileSync(path.join(work, 'run.ssf'), script);
    const t = Date.now();
    try {
      execFileSync(SIRIL, ['-d', work, '-s', path.join(work, 'run.ssf')], { stdio: 'pipe', timeout: 15 * 60_000 });
      variants.push({ label: 'GraXpert 50%', image: readLinearImage(path.join(work, 'gx.fit')), seconds: (Date.now() - t) / 1000 });
    } catch (e) { console.log(`  GraXpert failed: ${(e as Error).message.split('\n')[0]}`); }
  }
  const stretch = RecipeSchema.parse({ stretch: { ...STRETCH_PROFILES[profileId as StretchProfileId], linked: true }, adjust: { brightness: 0, contrast: 0, saturation: 1 } });
  const center = brightest(base);
  const regions = [
    { label: 'object', x: center.x - CROP / 2, y: center.y - CROP / 2 },
    { label: 'stars', x: Math.round(base.width * 0.15), y: Math.round(base.height * 0.12) },
  ].map(r => ({ ...r, x: Math.min(base.width - CROP, Math.max(0, Math.round(r.x))), y: Math.min(base.height - CROP, Math.max(0, Math.round(r.y))) }));
  const rows: string[] = [];
  for (const v of variants) {
    const width = measureFwhm(v.image), g = grain(v.image);
    const { rgb } = render(v.image, stretch, null);
    const img = sharp(Buffer.from(new Uint8Array(new Uint16Array(rgb).map(x => x >> 8))), { raw: { width: v.image.width, height: v.image.height, channels: 3 } });
    const files: string[] = [];
    for (const r of regions) {
      const f = `${name}-${r.label}-${v.label.split(' ')[0].toLowerCase()}${v.label.match(/\d+/)?.[0] ?? ''}.png`;
      await img.clone().extract({ left: r.x, top: r.y, width: CROP, height: CROP }).png().toFile(path.join(out, f));
      files.push(f);
    }
    const line = `${v.label}: stars ${width?.toFixed(2) ?? '?'} px, sky grain ${(g * 100).toFixed(2)}%${v.seconds ? `, ${v.seconds.toFixed(1)} s` : ''}`;
    console.log('  ' + line);
    rows.push(`<div class="col"><div class="cap">${line}</div>${files.map(f => `<img src="${f}">`).join('')}</div>`);
  }
  page.push(`<h2>${name}</h2><div class="row">${rows.join('')}</div>`);
  fs.rmSync(work, { recursive: true, force: true });
}
fs.writeFileSync(path.join(out, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Nebulis Sharpen trial</title>
<style>body{background:#0b1020;color:#e8ecf4;font:14px -apple-system,sans-serif;margin:24px}h2{margin:28px 0 8px}.row{display:flex;gap:10px;overflow-x:auto}.col{flex:none;width:${CROP}px}.cap{height:44px;font-size:12px;color:#aab}img{display:block;width:${CROP}px;margin-bottom:8px;image-rendering:pixelated}</style>
<h1>Nebulis Sharpen trial</h1><p>1:1 crops, same stretch for every column. Star width is the median full width at half maximum; sky grain is relative to the sky level (lower is smoother).</p>${page.join('')}`);
console.log(`wrote ${path.join(out, 'index.html')}`);
