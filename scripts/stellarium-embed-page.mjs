// Sky 2 (trial): derives public/stellarium/embed.html from the mirrored index.html. It is the same Stellarium page
// with our bridge (nebulis-embed.js, from stellarium-embed.js) in place of the Control sky view's overlay and state
// scripts, so the sky map can frame Stellarium's sky with its own controls. Run by mirror-stellarium.mjs, or on its
// own after a mirror: `node scripts/stellarium-embed-page.mjs`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.env.STELLARIUM_ROOT ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'stellarium');
const index = path.join(root, 'index.html');
if (!fs.existsSync(index)) {
  console.error('No mirrored Stellarium page at', index, '- run scripts/mirror-stellarium.mjs first.');
  process.exit(1);
}
let html = fs.readFileSync(index, 'utf8');
html = html.replace(/\s*<script src="nebulis-sky\.js"><\/script>/, '').replace(/\s*<script src="nebulis-state\.js"><\/script>/, '');
html = html.replace(/<title>[^<]*<\/title>/, '<title>Nebulis sky</title>');
if (!html.includes('nebulis-embed.js')) html = html.replace('</body>', '  <script src="nebulis-embed.js"></script></body>');
fs.writeFileSync(path.join(root, 'embed.html'), html);
fs.copyFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'stellarium-embed.js'), path.join(root, 'nebulis-embed.js'));
console.log('wrote embed.html and nebulis-embed.js');
