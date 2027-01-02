/**
 * Captures the public README and website home screenshots with a made-up site, so no real place,
 * forecast or telescope ever appears in them. It uses the same rules as capture-help-screenshots.ts:
 * the signed-in library supplies the pictures and object names, and everything computed from a place
 * (sites, forecast, planner, Explore, sky events, planned sessions, alerts) comes from an empty demo server.
 *
 * Prerequisites, exactly as for Help:
 *   1. npm run dev                       (Vite on http://localhost:5173 and the API)
 *   2. DATA_DIR=$(mktemp -d) PORT=3399 npx tsx server/index.ts     (the empty demo server)
 *   3. npm run help:shots -- --login     once, if .help-shots/auth.json is missing or expired
 *
 * Usage:
 *   npm run public:shots -- --only readme/library,home/object
 *   npm run public:shots -- --only home --write
 *   npm run public:shots -- --with-telescope --only home/control
 *
 * Pictures are staged in .public-shots/out/ for review and only copied to docs/readme/ or
 * nebulis-public/public/home/ with --write. Never write a screenshot that still shows a real name or place.
 *
 * What this captures:
 *   readme/library, object, planner, forecast, observations, explore, catalog-wall, catalog-board
 *   home/object, targets, forecast-night, plan-top, plan-top-phone, planner
 *   home/control, control-top, control-top-phone, control-panel (only with a connected telescope,
 *       for example the fake Seestar: see the fake-seestar repository)
 * It does not capture readme/hero.webp or readme/phones.webp (they are design composites with iPhone frames).
 */
import { chromium, type BrowserContext, type Page } from '@playwright/test';
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORK = path.join(ROOT, '.public-shots');
const OUT = path.join(WORK, 'out');
const AUTH = path.join(ROOT, '.help-shots', 'auth.json');

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const opt = (n: string, d: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
const BASE = opt('base', 'http://localhost:5173');
const DEMO = opt('demo', 'http://localhost:3399');
const ONLY = opt('only', '').split(',').filter(Boolean);
const WITH_TELESCOPE = flag('with-telescope');
const DARK_THEME = 'dark-neutral';
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

async function clearPopups(page: Page) {
  for (const name of [/^got it$/i, /^done$/i, /remind me later/i, /^skip/i, /^close$/i]) {
    const b = page.getByRole('dialog').getByRole('button', { name }).first();
    if (await b.isVisible().catch(() => false)) {
      await b.click().catch(() => {});
      await wait(300);
    }
  }
}
async function go(page: Page, url: string) {
  await page.goto(BASE + url);
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await clearPopups(page);
  await wait(1100);
}

/* ── Places and cleaning ─────────────────────────────────────────────────── */
interface Places { names: [string, string][]; zones: string[]; coords: [string, string][] }
let PLACES: Places = { names: [], zones: [], coords: [] };
const FAKE_SITES = ['Dark-sky site', 'Lake house', "Friend's farm", 'Rooftop', 'Club field'];
const FAKE_COORDS = '40.00°, -100.00°';
const FAKE_SITE_COORDS = ['38.40°, -98.30°', '41.20°, -101.50°', '39.10°, -99.20°', '42.30°, -103.10°', '37.60°, -97.10°'];
const FAKE_ZONE = 'America/Denver';
let OWNER: RegExp | null = null;
const escapeRegExp = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, c => `\\${c}`);

function cleanText(v: string, key: string): string {
  if (key === 'share') return 'Astrophotos';
  let out = v;
  for (const [real, fake] of PLACES.names) {
    if (real.length >= 5) out = out.replace(new RegExp(`\\b${escapeRegExp(real)}\\b`, 'gi'), fake);
    else if (/site|location|place/i.test(key) && out.trim().toLowerCase() === real.trim().toLowerCase()) out = fake;
  }
  for (const z of PLACES.zones) out = out.replaceAll(z, FAKE_ZONE);
  out = out.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, 'you@example.com');
  out = out.replace(/(\b\d{1,3}(?:\.\d{1,3}){3}\/)[^/\s]+/g, '$1Astrophotos');
  if (OWNER && !/url|path|^id$|Id$|href|src/i.test(key)) out = out.replace(OWNER, 'Sam');
  return out;
}
function clean(v: unknown, key = ''): unknown {
  if (typeof v === 'string') return cleanText(v, key);
  if (typeof v === 'number') {
    if (/^(lat|latitude|sitelat|locationlat)$/i.test(key)) return 40;
    if (/^(lon|lng|longitude|sitelong?|locationlong?)$/i.test(key)) return -105.5;
    return v;
  }
  if (Array.isArray(v)) return v.map(x => clean(x, key));
  if (key === 'weather' && v && typeof v === 'object' && 'cloudCover' in v) return { ...v, temperature: 9, cloudCover: 4, humidity: 52, windSpeed: 6, dewPoint: 0, visibility: 24_000, precipProb: 0 };
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x, k)]));
  return v;
}
let DEMO_TOKEN = '';
let DEMO_SCOPE = '';
const FROM_PLACE = /^\/api\/(v1\/)?(sites|forecast|planner|sky-events|explore|planned-sessions|alerts)(\/|$)/;
const envelope = (data: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data }) });

async function safeFetch(r: Parameters<Parameters<Page['route']>[1]>[0]) {
  const u = new URL(r.request().url());
  const fromDemo = FROM_PLACE.test(u.pathname) || u.searchParams.has('lat');
  if (fromDemo && u.searchParams.has('telescopeId')) u.searchParams.set('telescopeId', DEMO_SCOPE);
  const resp = fromDemo
    ? await r.fetch({ url: DEMO + u.pathname + u.search, headers: { 'content-type': 'application/json', authorization: `Bearer ${DEMO_TOKEN}` } })
    : await r.fetch({ timeout: 300_000 });
  const type = resp.headers()['content-type'] ?? '';
  if (!type.includes('json')) return { resp, json: null };
  const json = await resp.json();
  return { resp, json: fromDemo ? json : clean(json) };
}

async function cleanEveryAnswer(ctx: BrowserContext) {
  await ctx.addInitScript(() => {
    window.addEventListener('pagehide', e => e.stopImmediatePropagation(), true);
    const send = window.fetch.bind(window);
    window.fetch = (input, init) => (init?.keepalive ? Promise.resolve(new Response('{"ok":true,"data":{}}', { headers: { 'content-type': 'application/json' } })) : send(input, init));
    navigator.sendBeacon = () => true;
  });
  await ctx.route(/^https?:\/\/[^/]+\/api\//, async r => {
    if (!['fetch', 'xhr'].includes(r.request().resourceType())) return r.request().method() === 'GET' ? r.fallback() : r.abort();
    const where = new URL(r.request().url()).pathname;
    // The library is real; a write is answered here and goes no further. Read-only POSTs are let through.
    if (r.request().method() !== 'GET' && !FROM_PLACE.test(where) && !/\/(preview|render|histogram|stages|stacking-export\/plan)$/.test(where)) {
      console.log(`  not sent: ${r.request().method()} ${where}`);
      return r.fulfill(envelope({}));
    }
    const sam = { id: 'demo', username: 'sam', displayName: 'Sam', email: 'you@example.com', role: 'admin', createdAt: '2026-06-01T12:00:00Z' };
    if (/\/auth\/me$/.test(where)) return r.fulfill(envelope(sam));
    if (/\/auth\/users$/.test(where)) return r.fulfill(envelope([sam, { ...sam, id: 'demo2', username: 'alex', displayName: 'Alex', email: 'alex@example.com', role: 'viewer' }]));
    try {
      const { resp, json } = await safeFetch(r);
      if (/\/preferences\/ui$/.test(where) && json) (json as { data: Record<string, unknown> }).data['nebulis-theme'] = DARK_THEME;
      await (json === null ? r.fulfill({ response: resp }) : r.fulfill({ response: resp, json }));
    } catch {
      await r.abort().catch(() => {});
    }
  });
}

async function prepareDemo() {
  const file = path.join(ROOT, '.help-shots', 'demo-token');
  const api = async (method: string, url: string, body?: unknown) => {
    const res = await fetch(DEMO + '/api' + url, { method, headers: { 'content-type': 'application/json', ...(DEMO_TOKEN ? { authorization: `Bearer ${DEMO_TOKEN}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await res.json() as { ok: boolean; data: never; error?: { message: string } };
    if (!j.ok) throw new Error(`demo server ${method} ${url}: ${j.error?.message}`);
    return j.data as unknown;
  };
  const status = await api('GET', '/auth/status') as { hasUsers: boolean };
  if (status.hasUsers) {
    if (!fs.existsSync(file)) throw new Error('The demo server already has users. Start it with a new, empty DATA_DIR.');
    DEMO_TOKEN = fs.readFileSync(file, 'utf8');
    DEMO_SCOPE = ((await api('GET', '/telescopes')) as { id: string }[])[0].id;
    return;
  }
  DEMO_TOKEN = ((await api('POST', '/auth/register', { username: 'sam', displayName: 'Sam', password: randomBytes(18).toString('base64url') + 'aA1!' })) as { token: string }).token;
  fs.writeFileSync(file, DEMO_TOKEN, { mode: 0o600 });
  DEMO_SCOPE = ((await api('POST', '/telescopes', { name: 'Seestar', kind: 'seestar-s50', hostname: '192.0.2.10', shareName: 'EMMC Images', autoImportEnabled: false })) as { id: string }).id;
  const first = (await api('GET', '/sites') as { id: string }[])[0];
  const site = (name: string, latitude: number, longitude: number, bortleClass: number) => ({ name, latitude, longitude, timezone: FAKE_ZONE, bortleClass });
  await api('PUT', `/sites/${first.id}`, site('Backyard', 40, -105.5, 5));
  await api('POST', '/sites', site('Dark-sky site', 38.4, -106.3, 2));
  await api('POST', '/sites', site('Lake house', 41.2, -104.5, 4));
}

async function loadPlaces(ctx: BrowserContext) {
  const page = await ctx.newPage();
  await page.goto(BASE);
  await page.waitForFunction(() => !!localStorage.getItem('nebulis_auth_token'), undefined, { timeout: 20_000 });
  const data = await page.evaluate(async () => {
    const token = localStorage.getItem('nebulis_auth_token');
    const h: Record<string, string> = token && token !== 'cookie' ? { Authorization: 'Bearer ' + token } : {};
    const sites = (await (await fetch('/api/sites', { headers: h })).json()).data as { id: string; name: string; timezone: string; latitude: number; longitude: number }[];
    const active = (await (await fetch('/api/sites/active', { headers: h })).json()).data as { id: string } | null;
    const me = (await (await fetch('/api/auth/me', { headers: h })).json()).data as { username?: string; displayName?: string } | null;
    const users = ((await (await fetch('/api/auth/users', { headers: h })).json()).data ?? []) as { username?: string; displayName?: string }[];
    return { sites, active, people: [me, ...users].flatMap(u => [u?.username ?? '', u?.displayName ?? '']) };
  });
  await page.close();
  let spare = 0;
  const names: [string, string][] = data.sites.map(s => [s.name, s.id === data.active?.id ? 'Backyard' : FAKE_SITES[spare++ % FAKE_SITES.length]]);
  if (!names.some(([, fake]) => fake === 'Backyard') && names[0]) names[0][1] = 'Backyard';
  const whole = (v: number) => `${v < 0 ? '-' : ''}${Math.trunc(Math.abs(v))}\\.\\d+`;
  const coords: [string, string][] = data.sites.map((s, i) => [`${whole(s.latitude)}°?,?\\s*${whole(s.longitude)}°?`, FAKE_SITE_COORDS[i % FAKE_SITE_COORDS.length]]);
  PLACES = { names: names.filter(([real]) => real.trim()), zones: [...new Set(data.sites.map(s => s.timezone).filter(Boolean))], coords };
  const words = [...new Set([...data.people, os.userInfo().username].flatMap(n => [n, ...n.split(/[\s@._-]+/)]).filter(w => w.length >= 3 && !/^(admin|user|viewer|test|demo|claude)$/i.test(w)))];
  OWNER = new RegExp(`\\b(${words.sort((a, b) => b.length - a.length).map(escapeRegExp).join('|')})\\w*`, 'gi');
}

async function redact(page: Page) {
  const rules: { src: string; flags: string; to: string }[] = [];
  for (const [real, fake] of PLACES.names) if (real.length >= 5) rules.push({ src: `\\b${escapeRegExp(real)}\\b`, flags: 'gi', to: fake });
  for (const z of PLACES.zones) rules.push({ src: escapeRegExp(z), flags: 'g', to: FAKE_ZONE });
  PLACES.coords.forEach(([src], i) => rules.push({ src, flags: 'g', to: `§SITE${i}§` }));
  if (OWNER) rules.push({ src: OWNER.source, flags: 'gi', to: 'Sam' });
  const fakes = PLACES.coords.map(c => c[1]);
  const watch = [...PLACES.names.filter(([r, fake]) => r !== fake && !FAKE_SITES.includes(r) && r !== 'Backyard').map(([r]) => r), ...PLACES.zones].filter(r => r.length >= 5);
  const leaks = await page.evaluate(({ rules, coords, watch, fakes }) => {
    const compiled = rules.map(r => ({ re: new RegExp(r.src, r.flags), to: r.to }));
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const v = n.nodeValue ?? '';
      if (v.trim() === 'Home' && n.parentElement?.closest('a[href="/"]')) continue;
      let next = v;
      for (const c of compiled) next = next.replace(c.re, c.to);
      next = next
        .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, 'you@example.com')
        .replace(/\/Users\/\S+\/network-library-mount/g, '/Volumes/Astro')
        .replace(/\/Users\/[^/\s]+/g, '/Users/you')
        .replace(/[a-z0-9]{10,}\.nebulis\.link/gi, 'ab12cdefgh34.nebulis.link')
        .replace(/\b192\.168\.\d+\.\d+\b/g, '192.168.1.20')
        .replace(/\b192\.168\.1\.20\/[^\s/]+/g, '192.168.1.20/Astrophotos')
        .replace(/https?:\/\/(?:localhost|127\.0\.0\.1):5173/gi, 'http://localhost:8080')
        .replace(/[0-9A-F]{2}(?::[0-9A-F]{2}){31}/g, 'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99')
        .replace(/-?\d{1,2}\.\d{2}°,\s*-?\d{1,3}\.\d{2}°/g, coords)
        .replace(/-?\d{1,2}\.\d{3,5},\s*-?\d{1,3}\.\d{3,5}/g, coords)
        .replace(/§SITE(\d+)§/g, (_m, i) => fakes[Number(i)] ?? coords);
      if (next !== v) n.nodeValue = next;
    }
    for (const el of Array.from(document.querySelectorAll('input'))) {
      if (/@/.test(el.value)) el.value = 'you@example.com';
      for (const c of compiled) el.value = el.value.replace(c.re, c.to);
    }
    return watch.filter(w => document.body.innerText.toLowerCase().includes(w.toLowerCase()));
  }, { rules, coords: FAKE_COORDS, watch, fakes });
  const shown = await page.evaluate(() => document.body.innerText + ' ' + Array.from(document.querySelectorAll('input,textarea')).map(e => (e as HTMLInputElement).value).join(' '));
  if (leaks.length || (OWNER && new RegExp(OWNER.source, 'i').test(shown))) throw new Error('a real name or place is still on screen');
  const bad = ['Too many requests', 'Something went wrong', 'Failed to fetch', 'Could not load', "Couldn't load"].find(m => shown.includes(m));
  if (bad) throw new Error(`the page shows an error ("${bad}")`);
}

/* ── Shots ───────────────────────────────────────────────────────────────── */
interface Shot { name: string; width: number; height: number; needsTelescope?: boolean; run: (page: Page) => Promise<void> }
const shots: Shot[] = [];
const shot = (name: string, width: number, height: number, run: (page: Page) => Promise<void>, needsTelescope = false) => shots.push({ name, width, height, needsTelescope, run });
const save = async (page: Page, name: string) => {
  await redact(page);
  const png = await page.screenshot({ type: 'png' });
  const file = path.join(OUT, `${name}.webp`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await sharp(png).webp({ quality: 82 }).toFile(file);
  console.log(`  ok  ${name}.webp`);
};

const README = [1600, 1094] as const;
for (const [name, route, settle] of [
  ['library', '/library', 2500],
  ['object', '/object/M31', 2500],
  ['planner', '/planner', 2500],
  ['forecast', '/forecast', 2500],
  ['observations', '/observations', 2000],
  ['explore', '/explore', 4000],
  ['catalog-wall', '/catalogs/messier/mine', 3000],
  ['catalog-board', '/catalogs/messier', 3000],
] as const) {
  shot(`readme/${name}`, README[0], README[1], async p => { await go(p, route); await wait(settle); await save(p, `readme/${name}`); });
}
shot('home/object', 1720, 600, async p => { await go(p, '/object/M31'); await wait(1500); await save(p, 'home/object'); });
shot('home/planner', 2000, 1163, async p => { await go(p, '/planner'); await wait(2000); await save(p, 'home/planner'); });
shot('home/plan-top', 1266, 712, async p => { await go(p, '/planner'); await wait(2000); await save(p, 'home/plan-top'); });
shot('home/plan-top-phone', 946, 710, async p => { await go(p, '/planner'); await wait(2000); await save(p, 'home/plan-top-phone'); });
shot('home/forecast-night', 610, 359, async p => { await go(p, '/forecast'); await wait(2500); await save(p, 'home/forecast-night'); });
shot('home/targets', 627, 418, async p => { await go(p, '/planner'); await wait(2000); await save(p, 'home/targets'); });
/* These need a telescope connected with a made-up site; use the fake Seestar (see header). */
shot('home/control', 1150, 630, async p => { await go(p, '/control'); await wait(2000); await save(p, 'home/control'); }, true);
shot('home/control-top', 1734, 975, async p => { await go(p, '/control'); await wait(2000); await save(p, 'home/control-top'); }, true);
shot('home/control-top-phone', 964, 723, async p => { await go(p, '/control'); await wait(2000); await save(p, 'home/control-top-phone'); }, true);
shot('home/control-panel', 1400, 920, async p => { await go(p, '/control'); await wait(2000); await save(p, 'home/control-panel'); }, true);

async function main() {
  if (!fs.existsSync(AUTH)) {
    console.error('No saved session. Run: npm run help:shots -- --login');
    process.exit(1);
  }
  const browser = await chromium.launch();
  const makeCtx = async (width: number, height: number) => {
    const ctx = await browser.newContext({ storageState: AUTH, viewport: { width, height }, colorScheme: 'dark', timezoneId: FAKE_ZONE });
    await ctx.addInitScript(theme => localStorage.setItem('nebulis-theme', theme), DARK_THEME);
    await ctx.addInitScript(() => {
      const css = document.createElement('style');
      css.textContent = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}::-webkit-scrollbar{display:none}';
      document.addEventListener('DOMContentLoaded', () => document.head.appendChild(css));
    });
    return ctx;
  };
  const prep = await makeCtx(1400, 900);
  await prepareDemo();
  await loadPlaces(prep);
  await prep.close();
  const wanted = shots.filter(s => (ONLY.length === 0 || ONLY.some(o => s.name === o || s.name.startsWith(`${o}/`) || s.name.startsWith(o))) && (!s.needsTelescope || WITH_TELESCOPE));
  const failed: { name: string; why: string }[] = [];
  for (const s of wanted) {
    console.log(s.name);
    const ctx = await makeCtx(s.width, s.height);
    await cleanEveryAnswer(ctx);
    const page = await ctx.newPage();
    page.setDefaultTimeout(15_000);
    try {
      await s.run(page);
    } catch (e) {
      failed.push({ name: s.name, why: (e as Error).message.split('\n')[0] });
      console.log(`  FAIL ${failed[failed.length - 1].why}`);
    } finally {
      await page.goto('about:blank').catch(() => {});
      await page.close();
      await ctx.close();
    }
  }
  await browser.close();
  if (flag('write')) {
    for (const s of wanted) {
      if (failed.some(f => f.name === s.name)) continue;
      const from = path.join(OUT, `${s.name}.webp`);
      if (!fs.existsSync(from)) continue;
      const to = s.name.startsWith('readme/')
        ? path.join(ROOT, 'docs', 'readme', `${s.name.slice('readme/'.length)}.webp`)
        : path.join(ROOT, '..', 'nebulis-public', 'public', 'home', `${s.name.slice('home/'.length)}.webp`);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
      console.log(`  wrote ${path.relative(ROOT, to)}`);
    }
  }
  console.log(`\n${wanted.length - failed.length}/${wanted.length} captured into ${path.relative(ROOT, OUT)}`);
  for (const f of failed) console.log(`  FAILED ${f.name}: ${f.why}`);
  if (failed.length) process.exitCode = 1;
}
main().catch(e => { console.error(e); process.exit(1); });
