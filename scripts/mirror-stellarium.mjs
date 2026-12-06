/*
 * Mirror the official Stellarium Web frontend into public/stellarium for the sky panel. Generated and ignored here:
 * public/stellarium (rebuilt from stellarium-files.json by `npm run stellarium:install`).
 * Run: node scripts/mirror-stellarium.mjs
 * Then run `node scripts/stellarium-files.mjs --update`: it drops what is not in the shared base set, completes the sky
 * picture tiles, and rewrites the file list (stellarium-files.json) that web, Docker and the Mac app all use.
 */
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { isRewritten, rewriteText } from './stellarium-rewrite.mjs';

const root = new URL('../public/stellarium/', import.meta.url).pathname;
fs.mkdirSync(root, { recursive: true });
const saved = new Map();
let total = 0;

function save(url, buf, contentType) {
  if (!buf || buf.length === 0) return;
  const u = new URL(url);
  let rel;
  if (u.hostname === 'stellarium-web.org' && u.pathname === '/') rel = 'index.html';
  else if (u.hostname.includes('stellarium') || u.hostname.includes('digitaloceanspaces')) {
    rel = path.join('cdn', u.hostname, decodeURIComponent(u.pathname));
  } else return;
  const file = path.resolve(root, rel);
  // The path comes from a remote URL: never write outside the mirror folder.
  if (!file.startsWith(path.resolve(root) + path.sep)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
  saved.set(url, { file, size: buf.length, type: contentType });
  total += buf.length;
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.on('response', async res => {
  const url = res.url();
  if (!url.startsWith('http')) return;
  const host = new URL(url).hostname;
  if (!host.includes('stellarium') && !host.includes('digitaloceanspaces')) return;
  try {
    const buf = await res.body();
    save(url, buf, res.headers()['content-type'] ?? '');
  } catch {}
});
await page.goto('https://stellarium-web.org/?lat=0&lng=0&elev=0&date=2026-11-06T02:30:00.000Z&fov=60', { waitUntil: 'networkidle', timeout: 90000 });
await page.waitForTimeout(15000);
// A few zooms make it request deeper star data, which the page uses after the first frame.
for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, -600); await page.waitForTimeout(2500); }
await page.waitForTimeout(3000);
await browser.close();
console.log('saved', saved.size, 'files', (total/1024/1024).toFixed(1), 'MB');
for (const [url] of [...saved].slice(0, 8)) console.log(url);

// The frontend hardcodes its CDN and marks modules crossorigin; the copy is served from our origin, so both are rewritten
// (the rules live in stellarium-rewrite.mjs, shared with stellarium-files.mjs).
function rewrite(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) { rewrite(file); continue; }
    if (!isRewritten(entry.name)) continue;
    const before = fs.readFileSync(file, 'utf8');
    const text = rewriteText(entry.name, before);
    if (text !== before) fs.writeFileSync(file, text);
  }
}
rewrite(root);
// The page itself is not on the CDN, so a plain download cannot get it back: keep the rewritten copy in the repo.
fs.copyFileSync(path.join(root, 'index.html'), new URL('./stellarium-page.html', import.meta.url));

// The telescope-field overlay is ours, not Stellarium's; it runs inside the copied page.
fs.copyFileSync(new URL('./stellarium-overlay.js', import.meta.url), path.join(root, 'nebulis-sky.js'));
fs.copyFileSync(new URL('./stellarium-geo.js', import.meta.url), path.join(root, 'nebulis-geo.js'));
fs.copyFileSync(new URL('./stellarium-state.js', import.meta.url), path.join(root, 'nebulis-state.js'));

// Sky 2 (trial): the sky map's framed copy, without Stellarium's interface.
await import('./stellarium-embed-page.mjs');
