/**
 * Draws each stack under every stretch profile side by side, with how much of the picture runs into white and how much of the
 * faint range is lifted, so a profile can be judged by eye and by number. Usage:
 *   npx tsx scripts/stretch-bench.ts <outdir> name=stack.fit ...
 * Each stack is cropped to the frames' coverage, has its background taken out and its color calibrated, as Auto does.
 */
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { emptyEdgeCrop } from '../server/lib/imageEdit/emptyEdges.js';
import { prepare, readLinearImage, render } from '../server/lib/imageEdit/pipeline.js';
import { RecipeSchema } from '../server/lib/imageEdit/schemas.js';
import { STRETCH_PROFILES, type StretchProfileId } from '../server/lib/imageEdit/stretchProfile.js';

const [out, ...specs] = process.argv.slice(2);
if (!out || specs.length === 0) { console.error('usage: stretch-bench.ts <outdir> name=stack.fit ...'); process.exit(2); }
fs.mkdirSync(out, { recursive: true });
const adjust = { brightness: 0, contrast: 0, saturation: 1 };
const WIDTH = 520;

for (const spec of specs) {
  const [name, file] = spec.split('=');
  const full = readLinearImage(file);
  const base = prepare(full, RecipeSchema.parse({
    crop: emptyEdgeCrop(full), background: { method: 'native', smoothing: 0 }, color: { neutralSky: true, starBalance: true }, adjust,
  }));
  const panels: Buffer[] = [];
  const lines: string[] = [];
  for (const [id, p] of Object.entries(STRETCH_PROFILES) as [StretchProfileId, typeof STRETCH_PROFILES.standard][]) {
    const recipe = RecipeSchema.parse({ stretch: { ...p, linked: true }, adjust });
    const { rgb, width, height } = render(base, recipe, 1400);
    let blown = 0, faint = 0;
    const n = width * height;
    for (let i = 0; i < n; i++) {
      const r = rgb[i * 3] / 65535, g = rgb[i * 3 + 1] / 65535, b = rgb[i * 3 + 2] / 65535;
      if (Math.max(r, g, b) >= 0.98) blown++;
      const lum = (r + g + b) / 3;
      if (lum > p.background + 0.04 && lum < 0.5) faint++;
    }
    lines.push(`${name.padEnd(8)} ${id.padEnd(13)} blown ${(100 * blown / n).toFixed(2).padStart(6)}%  faint range ${(100 * faint / n).toFixed(1).padStart(5)}%`);
    const jpeg = await sharp(Buffer.from(new Uint8Array(new Uint16Array(rgb).map(v => v >> 8))), { raw: { width, height, channels: 3 } })
      .resize({ width: WIDTH }).jpeg({ quality: 88 }).toBuffer();
    const label = Buffer.from(`<svg width="${WIDTH}" height="26"><rect width="100%" height="100%" fill="#0b1020"/><text x="8" y="18" font-family="Helvetica" font-size="15" fill="#fff">${id}</text></svg>`);
    const meta = await sharp(jpeg).metadata();
    panels.push(await sharp({ create: { width: WIDTH, height: 26 + (meta.height ?? 0), channels: 3, background: '#000' } })
      .composite([{ input: label, top: 0, left: 0 }, { input: jpeg, top: 26, left: 0 }]).png().toBuffer());
  }
  const meta = await sharp(panels[0]).metadata();
  await sharp({ create: { width: WIDTH * panels.length, height: meta.height ?? 0, channels: 3, background: '#000' } })
    .composite(panels.map((input, i) => ({ input, top: 0, left: i * WIDTH }))).jpeg({ quality: 88 }).toFile(path.join(out, `${name}.jpg`));
  console.log(lines.join('\n'));
}
