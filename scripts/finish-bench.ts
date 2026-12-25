/**
 * Draws each stack with the finishing settings side by side: nothing, local contrast at two strengths, the veil, and both.
 *   npx tsx scripts/finish-bench.ts <outdir> name=stack.fit ...
 * Each stack gets Auto's crop, background and color, and the stretch profile its object type would get (set `BENCH_PROFILE`).
 */
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { emptyEdgeCrop } from '../server/lib/imageEdit/emptyEdges.js';
import { prepare, readLinearImage, render } from '../server/lib/imageEdit/pipeline.js';
import { RecipeSchema } from '../server/lib/imageEdit/schemas.js';
import { reduceStars } from '../server/lib/imageEdit/stars.js';
import { STRETCH_PROFILES, type StretchProfileId } from '../server/lib/imageEdit/stretchProfile.js';

const [out, ...specs] = process.argv.slice(2);
if (!out || specs.length === 0) { console.error('usage: finish-bench.ts <outdir> name=stack.fit ...'); process.exit(2); }
fs.mkdirSync(out, { recursive: true });
const WIDTH = 520;
const variants = JSON.parse(process.env.BENCH_VARIANTS ?? '[{"label":"none"},{"label":"lc 0.4","localContrast":0.4},{"label":"lc 0.8","localContrast":0.8},{"label":"veil 0.7","veil":0.7},{"label":"lc 0.5 + veil 0.5","localContrast":0.5,"veil":0.5}]') as { label: string; localContrast?: number; veil?: number; stars?: number }[];

for (const spec of specs) {
  const [name, file, profileId = 'standard'] = spec.split('=').flatMap((part, i) => (i === 1 ? part.split(':') : [part]));
  const full = readLinearImage(file);
  const base = prepare(full, RecipeSchema.parse({
    crop: emptyEdgeCrop(full), background: { method: 'native', smoothing: 0 }, color: { neutralSky: true, starBalance: true, greenCast: true },
    adjust: { brightness: 0, contrast: 0, saturation: 1 },
  }));
  const panels: Buffer[] = [];
  for (const v of variants) {
    const recipe = RecipeSchema.parse({
      stretch: { ...STRETCH_PROFILES[profileId as StretchProfileId], linked: true },
      adjust: { brightness: 0, contrast: 0, saturation: 1, localContrast: v.localContrast ?? 0, veil: v.veil ?? 0 },
    });
    const started = Date.now();
    const { rgb, width, height } = render(v.stars ? reduceStars(base, v.stars) : base, recipe, 1400);
    console.log(`${name} ${v.label}: ${Date.now() - started} ms`);
    const jpeg = await sharp(Buffer.from(new Uint8Array(new Uint16Array(rgb).map(x => x >> 8))), { raw: { width, height, channels: 3 } }).resize({ width: WIDTH }).jpeg({ quality: 88 }).toBuffer();
    const label = Buffer.from(`<svg width="${WIDTH}" height="26"><rect width="100%" height="100%" fill="#0b1020"/><text x="8" y="18" font-family="Helvetica" font-size="15" fill="#fff">${v.label}</text></svg>`);
    const meta = await sharp(jpeg).metadata();
    panels.push(await sharp({ create: { width: WIDTH, height: 26 + (meta.height ?? 0), channels: 3, background: '#000' } })
      .composite([{ input: label, top: 0, left: 0 }, { input: jpeg, top: 26, left: 0 }]).png().toBuffer());
  }
  const meta = await sharp(panels[0]).metadata();
  await sharp({ create: { width: WIDTH * panels.length, height: meta.height ?? 0, channels: 3, background: '#000' } })
    .composite(panels.map((input, i) => ({ input, top: 0, left: i * WIDTH }))).jpeg({ quality: 88 }).toFile(path.join(out, `${name}.jpg`));
}
