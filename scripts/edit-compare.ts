/**
 * Renders a stack with the server's processing and compares it with a picture the Mac's engine wrote (nebulis-edit-bench).
 *   npx tsx scripts/edit-compare.ts stack.fit swift.u16 [stretch|everything]
 */
import fs from 'node:fs';
import { prepare, readLinearImage, render } from '../server/lib/imageEdit/pipeline.js';
import { RecipeSchema } from '../server/lib/imageEdit/schemas.js';

const [fit, u16, kind = 'stretch'] = process.argv.slice(2);
if (!fit || !u16) { console.error('usage: edit-compare.ts stack.fit swift.u16 [stretch|everything]'); process.exit(2); }
const stretch = { background: 0.12, blackSigma: 1.5, linked: true };
const recipe = RecipeSchema.parse(kind === 'everything'
  ? { crop: { left: 0.02, top: 0.02, right: 0.02, bottom: 0.02 }, background: { method: 'native', smoothing: 0.5 }, color: { neutralSky: true, starBalance: true }, denoise: { method: 'native', strength: 0.6 }, stretch, adjust: { brightness: 0, contrast: 0.2, saturation: 1.2 } }
  : { stretch, adjust: { brightness: 0, contrast: 0, saturation: 1 } });
const t = Date.now();
const picture = render(prepare(readLinearImage(fit), recipe), recipe, null, null);
const seconds = (Date.now() - t) / 1000;
const file = fs.readFileSync(u16);
const swift = new Uint16Array(file.buffer, file.byteOffset, file.byteLength / 2);
if (swift.length !== picture.rgb.length) { console.log(`size differs: server ${picture.rgb.length}, mac ${swift.length}`); process.exit(1); }
let worst = 0, over2 = 0, sum = 0;
for (let i = 0; i < swift.length; i++) { const d = Math.abs(swift[i] - picture.rgb[i]); worst = Math.max(worst, d); if (d > 2) over2++; sum += d; }
console.log(`${picture.width} x ${picture.height}, server ${seconds.toFixed(2)} s; mean diff ${(sum / swift.length).toFixed(3)}, worst ${worst}, over 2: ${over2} of ${swift.length}`);
