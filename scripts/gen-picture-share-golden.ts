/**
 * Writes the expected share-picture geometry that the web and the Mac app are both tested against.
 *   npx tsx scripts/gen-picture-share-golden.ts
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHARE_LAYOUTS, SHARE_SIZES, coverCrop, shareGeometry, type ShareText } from '../src/lib/pictureShareLayout';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sources = [{ width: 1080, height: 1920 }, { width: 3840, height: 2160 }, { width: 2000, height: 2000 }];
const texts: ShareText[] = [
  { hasTitle: true, hasSubtitle: true, factLines: 2, factCount: 5 },
  { hasTitle: true, hasSubtitle: false, factLines: 1, factCount: 4 },
  { hasTitle: false, hasSubtitle: false, factLines: 0, factCount: 0 },
];
const focus = { x: 0.25, y: 0.8 };
const cases = SHARE_LAYOUTS.flatMap(layout => SHARE_SIZES.flatMap(size => sources.flatMap(source => texts.map(text => {
  const geometry = shareGeometry(layout, size, source, text);
  return { layout, size, source, text, focus, geometry, crop: coverCrop(source, geometry.picture, focus) };
}))));
const json = JSON.stringify(cases, null, 1) + '\n';

const targets = [path.join(root, 'tests/fixtures/picture-share')];
const mac = path.resolve(root, '../nebulis-apple/NebulisDesktop/Tests/Fixtures');
if (existsSync(mac)) targets.push(path.join(mac, 'PictureShare'));
for (const dir of targets) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'geometry.golden.json'), json);
  console.log(`${cases.length} cases -> ${path.join(dir, 'geometry.golden.json')}`);
}
