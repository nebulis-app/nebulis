/**
 * Writes which pictures each set of smart album rules picks, for the server and the Mac app to be tested against.
 *   npx tsx scripts/gen-smart-album-golden.ts
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The rules sit beside code that opens the database, so it gets an empty one of its own.
const dataDir = mkdtempSync(path.join(tmpdir(), 'nebulis-smart-golden-'));
process.env.DATA_DIR = dataDir;
const { matchSmartPictures } = await import('../server/lib/share/smartAlbums');
const { bestStack } = await import('../server/lib/share/pictures');
const { AlbumRulesSchema } = await import('../server/lib/share/schemas');
const { CALDWELL_TO_NGC } = await import('../server/lib/caldwellCatalog');

const objects: [id: string, type: string][] = [
  ['M31', 'Spiral Galaxy'], ['M42', 'Emission/Reflection Nebula'], ['M45', 'Open Cluster'], ['M57', 'Planetary Nebula'],
  ['M1', 'Supernova Remnant'], ['M40', 'Double Star'], ['NGC1499', 'Emission Nebula'], ['NGC869', 'Open Cluster'],
  ['NGC7000', 'Emission Nebula'], ['IC434', 'Dark Nebula'], ['IC1805', 'Cluster with Nebula'], ['C49', 'HII Region'],
  ['Sh2-155', 'HII Region'], ['Moon', 'Moon'], ['My Field', ''], ['ngc 6960', 'supernova remnant'],
];
const candidates = objects.flatMap(([objectId, type], i) => [0, 1, 2].map(n => ({
  id: `p${String(i).padStart(2, '0')}${'abc'[n]}`,
  objectId,
  type,
  catalogId: objectId,
  processed: (i + n) % 3 !== 0,
  favorite: (i * 2 + n) % 5 === 0,
  // A processed picture has none. Some stacks tie, and the deepest is not always the newest.
  frames: (i + n) % 3 !== 0 ? 0 : 40 * ((i * 2 + n) % 4),
  // Some nights are shared, so ties are settled by the picture's id.
  taken: `${2024 + ((i + n) % 3)}-${String(1 + ((i * 3 + n) % 12)).padStart(2, '0')}-${String(1 + (i % 4)).padStart(2, '0')}`,
})));
// An object with only telescope stacks: the deepest stands for it, not the newest, and the newer of two as deep.
const stacksOnly = (['M33', 'M81'] as const).flatMap(objectId => [240, 240, 90, 0].map((frames, n) => ({
  id: `s${objectId}${'abcd'[n]}`, objectId, type: 'Spiral Galaxy', catalogId: objectId, processed: false, favorite: false, frames,
  taken: `2026-0${n + 1}-10`,
})));
candidates.push(...stacksOnly);
// More than an album holds.
const many = Array.from({ length: 130 }, (_, i) => ({
  id: `m${String(i).padStart(3, '0')}`, objectId: 'M31', type: 'Galaxy', catalogId: 'M31', processed: true, favorite: false, frames: 0,
  taken: `2026-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`,
}));

const patches = [
  ...AlbumRulesSchema.shape.type.removeDefault().options.map(type => ({ type })),
  ...AlbumRulesSchema.shape.catalog.removeDefault().options.map(catalog => ({ catalog })),
  { year: 2025 }, { year: 1999 }, { favorites: true }, { processed: true }, { bestPerObject: true },
  { type: 'nebulae', year: 2026, bestPerObject: true },
  { type: 'clusters', catalog: 'caldwell', favorites: true },
  { catalog: 'messier', processed: true, bestPerObject: true },
];
const cases = [
  ...patches.map(patch => ({ set: 'candidates', rules: AlbumRulesSchema.parse(patch) })),
  { set: 'many', rules: AlbumRulesSchema.parse({}) },
].map(c => ({ ...c, expected: matchSmartPictures(c.set === 'many' ? many : candidates, c.rules) }));

const stack = (name: string) => ({ name, path: `M42/${name}` });
const nights = [
  { crowned: null, stacks: ['Stacked_90_M42_10.0s_20260101-210000.jpg', 'Stacked_240_M42_10.0s_20260101-220000.jpg'] },
  { crowned: 'M42/a.jpg', stacks: ['Stacked_90_M42.jpg', 'a.jpg'] },
  { crowned: 'M42/gone.jpg', stacks: ['a.jpg', 'c.jpg', 'b.jpg'] },
  { crowned: null, stacks: ['Stacked_90_M42_20260101-210000.jpg', 'Stacked_90_M42_20260101-230000.jpg'] },
].map(n => ({ ...n, expected: bestStack(n.stacks.map(stack), n.crowned).name }));

const caldwell = [...new Set(Object.values(CALDWELL_TO_NGC).map(id => id.replace(/\s+/g, '').toUpperCase()))].sort();
const json = JSON.stringify({ candidates, many, cases, nights, caldwell }, null, 1) + '\n';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const targets = [path.join(root, 'tests/fixtures/smart-albums')];
const mac = path.resolve(root, '../nebulis-apple/NebulisDesktop/Tests/Fixtures');
if (existsSync(mac)) targets.push(path.join(mac, 'SmartAlbums'));
for (const dir of targets) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'smart-albums.golden.json'), json);
  console.log(`${cases.length} rule sets -> ${path.join(dir, 'smart-albums.golden.json')}`);
}
rmSync(dataDir, { recursive: true, force: true });
process.exit(0);
