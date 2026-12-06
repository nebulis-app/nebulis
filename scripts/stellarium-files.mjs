// The file list for public/stellarium: what the Stellarium sky ships with, the same for web, Docker and the Mac app.
//   node scripts/stellarium-files.mjs            install: download what stellarium-files.json lists and is missing or wrong
//   node scripts/stellarium-files.mjs --check    change nothing, no network; exit 1 and name what is missing, changed or extra
//   node scripts/stellarium-files.mjs --ensure   what predev and prebuild run: install if there is no copy yet, then sync our scripts
//   node scripts/stellarium-files.mjs --update   after a mirror: drop what is not base, fetch the complete DSS level, rewrite the list
// The list (stellarium-files.json) is committed: path, size and SHA-256 of each file as served. A fresh clone rebuilds the
// same copy from it with `npm run stellarium:install`, with no browser. The Mac bundle (nebulis-apple/scripts/bundle-stellarium.mjs)
// copies exactly this list, so the apps cannot drift apart.
//
// The base set is: the engine and frontend, the bright-star and deep-sky catalogs, the sky cultures, and the DSS color survey
// at level 3 over the WHOLE sky (768 tiles, about 9 MB: a complete picture of the sky with no internet). Not in it, fetched on
// demand and cached by the server (web) or the app (Mac): DSS levels 4 and deeper and the Gaia star tiles (the CDN serves
// /surveys/ to anyone). The extended star packs are left out and unavailable: the CDN answers 403 to a plain request for
// anything under /stellarium-web/ (it only serves its own page), so neither the server nor the app can fetch them.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isRewritten, rewriteText } from './stellarium-rewrite.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = process.env.STELLARIUM_ROOT ?? path.join(here, '..', 'public', 'stellarium');
export const LIST = path.join(here, 'stellarium-files.json');
const PAGE = path.join(here, 'stellarium-page.html');
/** Files the CDN will not give to a plain download (it answers 403 to anything but stellarium-web.org's own page) or that change
 *  under us (the comet list) are kept in the repo, as served here, under the same relative paths as public/stellarium.
 *  stellarium-files.json marks them `"via": "vendor"`; every other file is `"via": "cdn"` and is downloaded. */
const VENDOR = path.join(here, 'stellarium-vendor');
const MAIN_HOST = 'stellarium.sfo2.cdn.digitaloceanspaces.com';
const DSS = `cdn/${MAIN_HOST}/surveys/dss/v1/`;
/** DSS is kept whole down to this HiPS order. Order 3 is 768 tiles; order 4 would be 3,072 and about 50 MB. */
export const DSS_FULL_ORDER = 3;
export const DSS_TILES = 12 * 4 ** DSS_FULL_ORDER;

const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const posix = p => p.split(path.sep).join('/');

/** Whether a path under public/stellarium/cdn belongs in the base set. */
export function isBase(rel) {
  if (!rel.startsWith('cdn/')) return false;
  if (rel.includes('/asset_pack_extended/')) return false;
  const tile = rel.match(/\/surveys\/(dss|gaia)\/[^/]+\/Norder(\d+)\//);
  if (tile) return tile[1] === 'dss' && Number(tile[2]) <= DSS_FULL_ORDER;
  return true;
}

/** Every tile of the DSS level that must be present, as paths under public/stellarium. */
export function requiredTiles() {
  return Array.from({ length: DSS_TILES }, (_, n) => `${DSS}Norder${DSS_FULL_ORDER}/Dir${Math.floor(n / 10000) * 10000}/Npix${n}.webp`);
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, out);
    else if (!e.name.endsWith('.part')) out.push(f);
  }
  return out;
}

/** Files on disk under cdn/, as { path, size, sha256 }. */
export function scanDisk(root = ROOT) {
  return walk(path.join(root, 'cdn')).sort().map(f => {
    const bytes = fs.readFileSync(f);
    return { path: posix(path.relative(root, f)), size: bytes.length, sha256: sha(bytes) };
  });
}

export function readList() {
  return fs.existsSync(LIST) ? JSON.parse(fs.readFileSync(LIST, 'utf8')) : null;
}

/** What differs between the list and the disk. */
export function compare(list, root = ROOT) {
  const onDisk = new Map(scanDisk(root).map(f => [f.path, f]));
  const wanted = new Map(list.files.map(f => [f.path, f]));
  return {
    missing: [...wanted.keys()].filter(p => !onDisk.has(p)),
    changed: [...wanted.keys()].filter(p => onDisk.has(p) && onDisk.get(p).sha256 !== wanted.get(p).sha256),
    extra: [...onDisk.keys()].filter(p => !wanted.has(p)),
  };
}

/** True where there is a list and a mirror to compare it with (a checkout without the sky has neither). */
export function available() {
  return fs.existsSync(LIST) && fs.existsSync(path.join(ROOT, 'cdn'));
}

function upstreamUrl(rel) {
  const m = rel.match(/^cdn\/([^/]+)\/(.+)$/);
  if (!m) throw new Error(`not a CDN path: ${rel}`);
  return `https://${m[1]}/${m[2].split('/').map(encodeURIComponent).join('/')}`;
}

async function download(rel, root = ROOT) {
  const res = await fetch(upstreamUrl(rel));
  if (!res.ok) throw new Error(`${res.status} ${upstreamUrl(rel)}`);
  let bytes = Buffer.from(await res.arrayBuffer());
  const name = path.basename(rel);
  if (isRewritten(name)) bytes = Buffer.from(rewriteText(name, bytes.toString('utf8')));
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
  return bytes;
}

async function pool(items, size, fn) {
  const failed = [];
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) {
      const item = items[next++];
      for (let attempt = 1; ; attempt++) {
        try { await fn(item); break; } catch (e) { if (attempt === 3) { failed.push(`${item}: ${e.message}`); break; } }
      }
    }
  }));
  return failed;
}

function names() {
  const files = scanDisk().map(f => f.path);
  const pick = re => files.map(f => f.match(re)?.[1]).find(Boolean) ?? null;
  return { frontend: pick(/stellarium-web\/frontend-([^/]+)\//), engine: pick(/stellarium-web\/(libswe-[^/]+)\//) };
}

async function update() {
  if (!fs.existsSync(path.join(ROOT, 'cdn'))) { console.error('No mirror at', ROOT, '- run scripts/mirror-stellarium.mjs first.'); process.exit(1); }
  let pruned = 0;
  for (const f of walk(path.join(ROOT, 'cdn'))) {
    if (!isBase(posix(path.relative(ROOT, f)))) { fs.unlinkSync(f); pruned++; }
  }
  const missing = requiredTiles().filter(r => !fs.existsSync(path.join(ROOT, r)));
  console.log(`pruned ${pruned} files outside the base set; fetching ${missing.length} missing DSS tiles`);
  const failed = await pool(missing, 8, r => download(r));
  if (failed.length) { console.error(failed.slice(0, 10).join('\n')); console.error(`\n✗ ${failed.length} tiles could not be fetched; the list was not written.`); process.exit(1); }
  const files = scanDisk();
  // Which files can a plain download rebuild exactly? Those stay "cdn"; the rest are copied into the repo.
  const unreachable = new Set();
  const probe = await pool(files.map(f => f.path), 8, async rel => {
    const res = await fetch(upstreamUrl(rel)).catch(() => null);
    if (!res || !res.ok) { unreachable.add(rel); return; }
    let bytes = Buffer.from(await res.arrayBuffer());
    if (isRewritten(path.basename(rel))) bytes = Buffer.from(rewriteText(path.basename(rel), bytes.toString('utf8')));
    if (sha(bytes) !== files.find(f => f.path === rel).sha256) unreachable.add(rel);
  });
  if (probe.length) { console.error(probe.slice(0, 5).join('\n')); process.exit(1); }
  fs.rmSync(VENDOR, { recursive: true, force: true });
  let vendored = 0;
  for (const f of files) {
    f.via = unreachable.has(f.path) ? 'vendor' : 'cdn';
    if (f.via === 'vendor') {
      fs.mkdirSync(path.dirname(path.join(VENDOR, f.path)), { recursive: true });
      fs.copyFileSync(path.join(ROOT, f.path), path.join(VENDOR, f.path));
      vendored += f.size;
    }
  }
  console.log(`${unreachable.size} files cannot be rebuilt by a plain download; kept in scripts/stellarium-vendor (${(vendored / 1048576).toFixed(1)} MB)`);
  const { frontend, engine } = names();
  fs.writeFileSync(LIST, JSON.stringify({ frontend, engine, dssFullOrder: DSS_FULL_ORDER, files }, null, 1) + '\n');
  const total = files.reduce((n, f) => n + f.size, 0);
  console.log(`wrote ${path.relative(process.cwd(), LIST)}: ${files.length} files, ${(total / 1048576).toFixed(1)} MB (frontend ${frontend}, engine ${engine})`);
}

async function install() {
  const list = readList();
  if (!list) { console.error('No', LIST); process.exit(1); }
  const { missing, changed } = compare(list);
  const todo = [...missing, ...changed];
  if (todo.length) {
    console.log(`downloading ${todo.length} files (${missing.length} missing, ${changed.length} changed)`);
    const wanted = new Map(list.files.map(f => [f.path, f.sha256]));
    const via = new Map(list.files.map(f => [f.path, f.via]));
    const failed = await pool(todo, 8, async r => {
      const kept = path.join(VENDOR, r);
      const fromRepo = via.get(r) === 'vendor';
      const bytes = fromRepo ? fs.readFileSync(kept) : await download(r);
      if (fromRepo) { fs.mkdirSync(path.dirname(path.join(ROOT, r)), { recursive: true }); fs.writeFileSync(path.join(ROOT, r), bytes); }
      if (sha(bytes) !== wanted.get(r)) { fs.unlinkSync(path.join(ROOT, r)); throw new Error('does not match the list (Stellarium changed the file; run the mirror and --update)'); }
    });
    if (failed.length) { console.error(failed.slice(0, 10).join('\n')); console.error(`\n✗ ${failed.length} files failed.`); process.exit(1); }
  }
  // The page is not on the CDN; the repo keeps it. Our own scripts and embed.html come from stellarium-sync.
  if (fs.existsSync(PAGE)) { fs.mkdirSync(ROOT, { recursive: true }); fs.copyFileSync(PAGE, path.join(ROOT, 'index.html')); }
  const sync = spawnSync(process.execPath, [path.join(here, 'stellarium-sync.mjs')], { stdio: 'inherit', env: process.env });
  if (sync.status !== 0) process.exit(sync.status ?? 1);
  console.log(todo.length ? 'public/stellarium is complete.' : 'public/stellarium already matches the list.');
}

/** For predev and prebuild: a missing copy is downloaded once, an existing one is only synced. Never fails a build that does not need the sky. */
function ensure() {
  const script = fileURLToPath(import.meta.url);
  const haveCopy = fs.existsSync(path.join(ROOT, 'cdn'));
  const run = file => spawnSync(process.execPath, [file === 'self' ? script : path.join(here, file)], { stdio: 'inherit', env: process.env });
  if (!haveCopy && readList()) {
    console.log('stellarium: no sky copy yet, downloading it once (about 30 MB).');
    if (run('self').status !== 0) console.warn('stellarium: could not build public/stellarium (offline?). The sky map will be blank. Retry: npm run stellarium:install');
    return;
  }
  run('stellarium-sync.mjs');
}

function check() {
  const list = readList();
  if (!list) { console.error('No', LIST); process.exit(1); }
  const { missing, changed, extra } = compare(list);
  if (!missing.length && !changed.length && !extra.length) { console.log(`public/stellarium matches ${path.basename(LIST)} (${list.files.length} files).`); return; }
  for (const [label, items] of [['missing', missing], ['changed', changed], ['not in the list', extra]]) {
    if (items.length) console.error(`${items.length} ${label}: ${items.slice(0, 5).join(', ')}${items.length > 5 ? ', ...' : ''}`);
  }
  console.error(missing.length || changed.length ? 'Run: npm run stellarium:install' : 'Run: node scripts/stellarium-files.mjs --update (after a mirror) or delete the extra files.');
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = process.argv[2];
  if (arg === '--check') check();
  else if (arg === '--update') await update();
  else if (arg === '--ensure') ensure();
  else await install();
}
