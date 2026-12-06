// Keeps the generated copies in public/stellarium (gitignored) equal to their sources in scripts/. Edit the sources only.
//   node scripts/stellarium-sync.mjs           copy the sources over, rebuild embed.html (no network, no re-mirroring)
//   node scripts/stellarium-sync.mjs --check   change nothing; exit 1 and name what is stale (used by public:sync and a test)
// Run by predev and prebuild. Where there is nothing to sync (no mirror yet, or a public checkout without the sources) it
// says so and exits 0, so it never blocks a build that does not use the sky.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = process.env.STELLARIUM_ROOT ?? path.join(here, '..', 'public', 'stellarium');

/** source in scripts/ -> served name in public/stellarium */
export const COPIES = [
  ['stellarium-overlay.js', 'nebulis-sky.js'],
  ['stellarium-geo.js', 'nebulis-geo.js'],
  ['stellarium-state.js', 'nebulis-state.js'],
  ['stellarium-embed.js', 'nebulis-embed.js'],
  // The notice and the license that go with the copy, in the web build, the Docker image and the Mac bundle.
  ['stellarium-notice.txt', 'NOTICE.txt'],
  ['../LICENSE', 'LICENSE-AGPL-3.0.txt'],
];

const same = (a, b) => fs.existsSync(a) && fs.existsSync(b) && fs.readFileSync(a).equals(fs.readFileSync(b));

/** What is out of date: copies that differ from their source, and an embed.html that is missing or not the embed page. */
export function staleFiles() {
  const stale = COPIES.filter(([src, out]) => !same(path.join(here, src), path.join(root, out))).map(([, out]) => out);
  const embed = path.join(root, 'embed.html');
  const html = fs.existsSync(embed) ? fs.readFileSync(embed, 'utf8') : '';
  if (!html.includes('nebulis-embed.js') || html.includes('nebulis-sky.js')) stale.push('embed.html');
  return stale;
}

export function available() {
  return fs.existsSync(path.join(root, 'index.html')) && COPIES.every(([src]) => fs.existsSync(path.join(here, src)));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const check = process.argv.includes('--check');
  if (!available()) {
    console.log('stellarium-sync: nothing to sync (no mirrored page or no sources here).');
  } else if (check) {
    const stale = staleFiles();
    if (stale.length) {
      console.error(`stellarium-sync: stale in public/stellarium: ${stale.join(', ')}\n  Run: node scripts/stellarium-sync.mjs`);
      process.exit(1);
    }
    console.log('stellarium-sync: copies are current.');
  } else {
    for (const [src, out] of COPIES) fs.copyFileSync(path.join(here, src), path.join(root, out));
    await import('./stellarium-embed-page.mjs');
    console.log('stellarium-sync: copies updated.');
  }
}
