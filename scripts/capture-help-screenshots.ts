/**
 * Captures the Help page screenshots from a running Nebulis web app.
 *
 *   npm run help:shots -- --login          sign in once in a visible browser (saves .help-shots/auth.json)
 *   npm run help:shots                     capture everything into .help-shots/out/ for review
 *   npm run help:shots -- --only objects   capture shots whose name starts with "objects" (comma list)
 *   npm run help:shots -- --write          also copy the results over src/assets/help/
 *
 * Read-only by design: it opens pages, menus and dialogs and never presses a Save, Discard,
 * Download or Delete button. Selecting frames only ticks local checkboxes.
 *
 * Nothing about the owner may show. A second, empty server stands in for everything worked out from a place (sites, forecast,
 * planner, sky events, Explore), so times and curves belong to a made-up site. It is required:
 *
 *   DATA_DIR=$(mktemp -d) PORT=3399 npx tsx server/index.ts
 *
 * Every other answer has names, email addresses, coordinates, time zones and home folders replaced before the page sees it,
 * and the browser runs in the made-up site's time zone. Look at every picture before --write all the same.
 *
 * --reel v2-4 captures the pictures of that "What's new" reel instead (npm run whatsnew:shots, see whatsnew-24-shots.ts).
 *
 * Options: --demo http://localhost:3399   --base http://localhost:5173   --object M16   --width 1400 --height 831
 * Every shot is independent. A failure is reported at the end and the rest still run.
 */
import { chromium, type Browser, type BrowserContext, type Page, type Locator, type Route } from '@playwright/test';
import sharp from 'sharp';
import QRCode from 'qrcode';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { addSampleShots } from './help-sample-shots';
import { addReelShots, REEL_SIZE } from './whatsnew-24-shots';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORK = path.join(ROOT, '.help-shots');
const AUTH = path.join(WORK, 'auth.json');

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const opt = (n: string, d: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
/** The What's new reel to capture, or '' for the Help pictures. */
const REEL = opt('reel', '');
if (REEL && REEL !== 'v2-4') throw new Error(`no pictures are set up here for the reel "${REEL}"`);
const OUT = REEL ? path.join(ROOT, '.whatsnew-shots', REEL) : path.join(WORK, 'out');
const ASSETS = REEL ? path.join(ROOT, 'public', 'whatsnew', REEL) : path.join(ROOT, 'src', 'assets', 'help');
const BASE = opt('base', 'http://localhost:5173');
const DEMO = opt('demo', 'http://localhost:3399');
const OBJECT = opt('object', 'M16');
/** For pictures with a Tonight panel: something that is up in the evening in the season of the capture. */
const EVENING = opt('evening-object', 'M31');
const WIDTH = Number(opt('width', REEL ? String(REEL_SIZE.width) : '1400'));
const HEIGHT = Number(opt('height', REEL ? String(REEL_SIZE.height) : '831'));
const TRIES = Number(opt('tries', '3'));
const ONLY = opt('only', '').split(',').filter(Boolean);

/** How the app saves its gray Dark theme. A saved 'dark' means the navy Dark (classic): see useTheme.ts. */
const DARK_THEME = 'dark-neutral';

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

async function login(browser: Browser) {
  fs.mkdirSync(WORK, { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT } });
  const page = await ctx.newPage();
  await page.goto(BASE);
  console.log('Sign in in the browser window. Waiting up to 5 minutes...');
  await page.waitForFunction(() => !!localStorage.getItem('nebulis_auth_token'), undefined, { timeout: 300_000 });
  await wait(1500);
  await ctx.storageState({ path: AUTH });
  await ctx.close();
  console.log(`Saved ${path.relative(ROOT, AUTH)}. Run the script again without --login.`);
}

/** Close the What's New reel or tour prompt if one opens over the page. */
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
  await wait(900);
}

/** Pages whose Help picture is only being staged for a reel: its steps run and nothing is saved. */
let staging = false;
async function save(dest: string, shot: Buffer) {
  if (staging) return;
  const file = path.join(OUT, dest);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await sharp(shot).webp({ quality: REEL ? 88 : 82 }).toFile(file);
  console.log(`  ok  ${dest}`);
}

/** Real places to hide, found from the sites API at the start of a run. The active site becomes "Backyard". */
interface Places {
  /** [real name, fake name] */
  names: [string, string][];
  /** Timezones that would give a location away. */
  zones: string[];
  /** [regex source matching a real site's coordinates, fake coordinates] */
  coords: [string, string][];
}
let PLACES: Places = { names: [], zones: [], coords: [] };
const FAKE_SITES = ['Dark-sky site', 'Lake house', "Friend's farm", 'Rooftop', 'Club field'];
const FAKE_COORDS = '40.00°, -100.00°';
const FAKE_SITE_COORDS = ['38.40°, -98.30°', '41.20°, -101.50°', '39.10°, -99.20°', '42.30°, -103.10°', '37.60°, -97.10°'];
const FAKE_ZONE = 'America/Denver';

function escapeRegExp(v: string): string {
  return v.replace(/[.*+?^${}()|[\]\\]/g, (c) => `\\${c}`);
}

/** Replace anything personal on screen before a capture: email addresses, home-folder names, and your real sites
 *  (names, coordinates, timezones). Real names that are still visible afterwards are logged as LEAK. */
async function redact(page: Page) {
  const escape = escapeRegExp;
  // Built here, not in the page, so the browser-side function stays free of helpers.
  const rules: { src: string; flags: string; to: string }[] = [];
  for (const [real, fake] of PLACES.names) {
    // Short names (like "Home") are ordinary words too. cleanText already took them out of the answers.
    if (real.length >= 5) rules.push({ src: `\\b${escape(real)}\\b`, flags: 'gi', to: fake });
  }
  for (const z of PLACES.zones) rules.push({ src: escape(z), flags: 'g', to: FAKE_ZONE });
  // Each real site's own coordinates, in any rounding, before the catch-all for coordinates read from image data.
  // Swapped for a placeholder first, so the catch-all below cannot overwrite them; the real fakes go in at the end.
  PLACES.coords.forEach(([src], i) => rules.push({ src, flags: 'g', to: `§SITE${i}§` }));
  const watch = [...PLACES.names.filter(([r, fake]) => r !== fake && !FAKE_SITES.includes(r) && r !== 'Backyard').map(([r]) => r), ...PLACES.zones].filter(r => r.length >= 5);
  if (OWNER) rules.push({ src: OWNER.source, flags: 'gi', to: 'Sam' });
  const fakes = PLACES.coords.map(c => c[1]);
  const leaks = await page.evaluate(({ rules, coords, watch, fakes }) => {
    const compiled = rules.map(r => ({ re: new RegExp(r.src, r.flags), to: r.to }));
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const v = n.nodeValue ?? '';
      // A site can be called "Home"; never rename the top-bar Home link itself.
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
    const text = document.body.innerText.toLowerCase();
    return watch.filter(w => text.includes(w.toLowerCase()));
  }, { rules, coords: FAKE_COORDS, watch, fakes });
  // Never save an error screen as documentation, nor one that still names a place or the owner.
  const shown = await page.evaluate(() => document.body.innerText + ' ' + Array.from(document.querySelectorAll('input,textarea')).map(e => (e as HTMLInputElement).value).join(' '));
  if (leaks.length || (OWNER && new RegExp(OWNER.source, 'i').test(shown))) throw new Error('a real name or place is still on screen');
  const bad = ['Too many requests', 'Something went wrong', 'Failed to fetch', 'Could not load', "Couldn't load"].find(m => shown.includes(m));
  if (bad) throw new Error(`the page shows an error ("${bad}")`);
}
/** Finds the real sites and decides what each is called in the screenshots. */
async function loadPlaces(ctx: BrowserContext) {
  const page = await ctx.newPage();
  await page.goto(BASE);
  await page.waitForFunction(() => !!localStorage.getItem('nebulis_auth_token'), undefined, { timeout: 20_000 });
  const data = await page.evaluate(async () => {
    // The web app keeps its session in a cookie and stores only the flag 'cookie' here; a real token is a bearer.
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
  // The whole-degree part of each coordinate, so any rounding the app shows (35.9, 35.93, 35.9251) is caught.
  const whole = (v: number) => `${v < 0 ? '-' : ''}${Math.trunc(Math.abs(v))}\\.\\d+`;
  const coords: [string, string][] = data.sites.map((s, i) => [`${whole(s.latitude)}°?,?\\s*${whole(s.longitude)}°?`, FAKE_SITE_COORDS[i % FAKE_SITE_COORDS.length]]);
  PLACES = { names: names.filter(([real]) => real.trim()), zones: [...new Set(data.sites.map(s => s.timezone).filter(Boolean))], coords };
  const words = [...new Set([...data.people, os.userInfo().username].flatMap(n => [n, ...n.split(/[\s@._-]+/)]).filter(w => w.length >= 3 && !/^(admin|user|viewer|test|demo|claude)$/i.test(w)))];
  // Longest first, and with anything run on after it, so "sams-macbook" goes with "sam".
  OWNER = new RegExp(`\\b(${words.sort((a, b) => b.length - a.length).map(escapeRegExp).join('|')})\\w*`, 'gi');
  console.log(`Hiding ${PLACES.names.length} sites: the active one shows as "Backyard".`);
}
// Map tiles show real streets and place names, so every map gets a plain background.
let BLANK_TILE: Buffer | null = null;
async function blankMapTiles(ctx: BrowserContext) {
  BLANK_TILE = await sharp({ create: { width: 256, height: 256, channels: 3, background: '#1e293b' } }).png().toBuffer();
  await ctx.route(/(tile|arcgisonline|basemaps|cartocdn|openstreetmap|mapbox)/i, async r => {
    const host = new URL(r.request().url()).hostname;
    if (r.request().resourceType() !== 'image' || host === 'localhost' || host === '127.0.0.1') return r.continue();
    return r.fulfill({ status: 200, contentType: 'image/png', body: BLANK_TILE! });
  });
}
const view = async (page: Page) => { await redact(page); return page.screenshot({ type: 'png' }); };
const box = async (l: Locator) => { await redact(l.page()); return l.screenshot({ type: 'png' }); };

/** The newest night of OBJECT, as an /observations/... URL. */
async function latestNight(page: Page, object = OBJECT): Promise<string> {
  await go(page, `/object/${object}`);
  await page.getByRole('tab', { name: /^Nights/ }).click().catch(() => {});
  await wait(600);
  const href = await page.locator(`a[href*="/observations/${object}/"]`).first().getAttribute('href');
  if (!href) throw new Error(`no night found for ${OBJECT}`);
  return href;
}

async function openSettings(page: Page, tab: string, section?: string) {
  await go(page, `/settings?tab=${tab}${section ? `&section=${section}` : ''}`);
}


/* ── Illustrative data ────────────────────────────────────────────────────────
 * Your library has no sub-frames, no integration goals and no plan for tonight, so those
 * screens would be empty. For the shots that need them, only the responses below are replaced
 * (in this browser tab; nothing is written to the server). Everything else on the page is real.
 * The numbers are made up and plausible. They are not from real frames. */
/** Words that name the owner: the account names, their parts and the computer's user name. Filled at the start of a run. */
let OWNER: RegExp | null = null;
const FAKE_LAT = 40;
const FAKE_LON = -105.5;
/** Working names in the library that would look odd in the documentation. Whole values only. */
const TIDY: Record<string, string> = {
  Test: 'Winter favorites', Test123: 'First light', 'Test Share': 'Refractor', Dwarf_FTP: 'DWARF 3', 'Android Review Seestar': 'Old Seestar',
};
function cleanText(v: string, key: string): string {
  if (TIDY[v] && !/url|path|^id$|Id$/i.test(key)) return TIDY[v];
  // The network library's share name is the owner's; the picture only needs a made-up one.
  if (key === 'share') return 'Astrophotos';
  let out = v;
  for (const [real, fake] of PLACES.names) {
    if (real.length >= 5) out = out.replace(new RegExp(`\\b${escapeRegExp(real)}\\b`, 'gi'), fake);
    else if (/site|location|place/i.test(key) && out.trim().toLowerCase() === real.trim().toLowerCase()) out = fake;
  }
  for (const z of PLACES.zones) out = out.replaceAll(z, FAKE_ZONE);
  out = out.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, 'you@example.com');
  // A network library path can carry the real SMB share name after the server's address.
  out = out.replace(/(\b\d{1,3}(?:\.\d{1,3}){3}\/)[^/\s]+/g, '$1Astrophotos');
  // An address the page has to call keeps its text: changing it would break the picture, and it is not shown.
  if (OWNER && !/url|path|^id$|Id$|href|src/i.test(key)) out = out.replace(OWNER, 'Sam');
  return out;
}
/** A server answer with everything that names the owner or a real place replaced. */
function clean(v: unknown, key = ''): unknown {
  if (typeof v === 'string') return cleanText(v, key);
  if (typeof v === 'number') {
    if (/^(lat|latitude|sitelat|locationlat)$/i.test(key)) return FAKE_LAT;
    if (/^(lon|lng|longitude|sitelong?|locationlong?)$/i.test(key)) return FAKE_LON;
    return v;
  }
  if (Array.isArray(v)) return v.map(x => clean(x, key));
  // The weather of a past night, with its date, says roughly where it was.
  if (key === 'weather' && v && typeof v === 'object' && 'cloudCover' in v) return { ...v, temperature: 9, cloudCover: 4, humidity: 52, windSpeed: 6, dewPoint: 0, visibility: 24_000, precipProb: 0 };
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x, k)]));
  return v;
}
const FROM_PLACE = /^\/api\/(v1\/)?(sites|forecast|planner|sky-events|explore|planned-sessions|alerts)(\/|$)/;
let DEMO_TOKEN = '';
let DEMO_SCOPE = '';
/** The answer to an API call: from the demo server when it depends on a place, else from the real one, cleaned. */
async function safeFetch(r: Route) {
  const u = new URL(r.request().url());
  const fromDemo = FROM_PLACE.test(u.pathname) || u.searchParams.has('lat');
  if (fromDemo && u.searchParams.has('telescopeId')) u.searchParams.set('telescopeId', DEMO_SCOPE);
  const resp = fromDemo
    ? await r.fetch({ url: DEMO + u.pathname + u.search, headers: { 'content-type': 'application/json', authorization: `Bearer ${DEMO_TOKEN}` } })
    // Drawing a picture with GraXpert can take minutes.
    : await r.fetch({ timeout: 300_000 });
  const type = resp.headers()['content-type'] ?? '';
  if (!type.includes('json')) return { resp, json: null };
  const json = await resp.json();
  return { resp, json: fromDemo ? json : clean(json) };
}
async function cleanEveryAnswer(ctx: BrowserContext) {
  // A closing page sends its unsaved settings with a `keepalive` request, which leaves after the routes below are gone.
  // It would reach the real server, so in these pages nothing hears the page close and no such request is made.
  await ctx.addInitScript(() => {
    window.addEventListener('pagehide', e => e.stopImmediatePropagation(), true);
    const send = window.fetch.bind(window);
    window.fetch = (input, init) => (init?.keepalive ? Promise.resolve(new Response('{"ok":true,"data":{}}', { headers: { 'content-type': 'application/json' } })) : send(input, init));
    navigator.sendBeacon = () => true;
  });
  await ctx.route(/^https?:\/\/[^/]+\/api\//, async r => {
    if (!['fetch', 'xhr'].includes(r.request().resourceType())) return r.request().method() === 'GET' ? r.fallback() : r.abort();
    const where = new URL(r.request().url()).pathname;
    // The library shown is a real one. Nothing here may change it, so a write is answered and goes no further.
    // Drawing a processed picture is a POST that saves nothing.
    if (r.request().method() !== 'GET' && !FROM_PLACE.test(where) && !/\/(preview|render|histogram|stages|stacking-export\/plan)$/.test(where)) {
      console.log(`  not sent: ${r.request().method()} ${where}`);
      return r.fulfill(envelope({}));
    }
    const sam = { id: 'demo', username: 'sam', displayName: 'Sam', email: 'you@example.com', role: 'admin', createdAt: '2026-06-01T12:00:00Z' };
    if (/\/auth\/me$/.test(where)) return r.fulfill(envelope(sam));
    if (/\/auth\/users$/.test(where)) return r.fulfill(envelope([sam, { ...sam, id: 'demo2', username: 'alex', displayName: 'Alex', email: 'alex@example.com', role: 'viewer' }]));
    try {
      const { resp, json } = await safeFetch(r);
      // Every picture shows the Dark theme, whatever the library's owner uses.
      if (/\/preferences\/ui$/.test(where) && json) (json as { data: Record<string, unknown> }).data['nebulis-theme'] = DARK_THEME;
      await (json === null ? r.fulfill({ response: resp }) : r.fulfill({ response: resp, json }));
    } catch {
      // The page closed, or the call failed. Never let the uncleaned answer through instead.
      await r.abort().catch(() => {});
    }
  });
}
/** Gives the empty demo server an account and made-up sites. Refuses a server that already has users. */
async function prepareDemo() {
  const file = path.join(WORK, 'demo-token');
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
    DEMO_SCOPE = (await api('GET', '/telescopes') as { id: string }[])[0].id;
    return;
  }
  DEMO_TOKEN = (await api('POST', '/auth/register', { username: 'sam', displayName: 'Sam', password: randomBytes(18).toString('base64url') + 'aA1!' }) as { token: string }).token;
  fs.writeFileSync(file, DEMO_TOKEN, { mode: 0o600 });
  DEMO_SCOPE = (await api('POST', '/telescopes', { name: 'Seestar', kind: 'seestar-s50', hostname: '192.0.2.10', shareName: 'EMMC Images', autoImportEnabled: false }) as { id: string }).id;
  const first = (await api('GET', '/sites') as { id: string }[])[0];
  const site = (name: string, latitude: number, longitude: number, bortleClass: number) => ({ name, latitude, longitude, timezone: FAKE_ZONE, bortleClass });
  await api('PUT', `/sites/${first.id}`, site('Backyard', FAKE_LAT, FAKE_LON, 5));
  await api('POST', '/sites', site('Dark-sky site', 38.4, -106.3, 2));
  await api('POST', '/sites', site('Lake house', 41.2, -104.5, 4));
}
const envelope = (data: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data }) });

type Verdict = { score: number; grade: 'good' | 'fair' | 'bad'; flags: string[]; reasons: unknown[] };
const GOOD = (score: number): Verdict => ({ score, grade: 'good', flags: [], reasons: [] });
/** Frame index to verdict: mostly good, a few fair, a few bad, to show every kind of flag. */
function verdictFor(i: number): Verdict {
  const bad = (score: number, flag: string, reason: unknown): Verdict => ({ score, grade: 'bad', flags: [flag], reasons: [reason] });
  const fair = (score: number, flag: string, reason: unknown): Verdict => ({ score, grade: 'fair', flags: [flag], reasons: [reason] });
  switch (i) {
    case 6: return fair(64, 'soft', { flag: 'soft', fwhm: 4.6, typical: 3.1 });
    case 9: return bad(21, 'clouds', { flag: 'clouds', stars: 34, typical: 240, percentFewer: 86, brighterSky: true });
    case 10: return bad(27, 'clouds', { flag: 'clouds', stars: 52, typical: 240, percentFewer: 78, brighterSky: true });
    case 14: return fair(58, 'streak', { flag: 'streak', angle: 38 });
    case 15: return bad(15, 'trails', { flag: 'trails', ratio: 2.4, angle: 12, plain: false });
    case 19: return fair(66, 'noisy', { flag: 'noisy', percentAbove: 41 });
    default: return GOOD(86 + ((i * 7) % 11));
  }
}

/** Gives one night 24 measured raw frames. */
async function mockFrames(page: Page, objectId: string, date: string, opts: { maxSessions?: number; nightsFacet?: boolean } = {}) {
  const COUNT = 24;
  const names: string[] = [];
  let thumb: string | null = null;
  let start = Date.parse(date.split('?')[0] + 'T13:00:00Z');
  if (!Number.isFinite(start)) start = Date.now() - 86_400_000;
  const fileFor = (i: number) => {
    const mins = 5 * i;
    const stamp = `${date.split('?')[0].replace(/-/g, '')}-${String(21 + Math.floor(mins / 60)).padStart(2, '0')}${String(mins % 60).padStart(2, '0')}00`;
    const name = `Light_${objectId}_30.0s_LP_${stamp}.fit`;
    const pth = `/library/${objectId}/${date}/subs/${name}`;
    return {
      stamp, name, size: 8_388_608, type: 'fits', fileType: 'sub', path: pth, exposure: '30', filter: 'LP',
      timestamp: new Date(start + i * 300_000).toISOString(), date, frameCount: 1, isThumbnail: false,
      downloadUrl: `/api/library/file?path=${encodeURIComponent(pth)}`,
    };
  };
  await page.route(/\/api\/library\/observations\/[^/?]+\/[^/?]+/, async r => {
    const j = (await safeFetch(r)).json as { data?: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
    const d = j.data ?? {};
    const real = (d.files ?? []) as { type?: string; downloadUrl?: string; timestamp?: string }[];
    thumb = real.find(f => f.type === 'image')?.downloadUrl ?? null;
    const first = Date.parse(real[0]?.timestamp ?? '');
    if (Number.isFinite(first)) start = first - COUNT * 300_000;
    const subs = Array.from({ length: COUNT }, (_, i) => fileFor(i));
    names.splice(0, names.length, ...subs.map(f => f.name));
    d.files = [...real, ...subs];
    d.subFiles = subs;
    await r.fulfill(envelope(d));
  });
  const metrics = (i: number) => ({
    width: 1080, height: 1920, starCount: 240 - (i % 5) * 6, fwhm: 3.1, elongation: 1.1, orientation: 0, background: 900, noise: 12,
    gradient: 1, peakSNR: 30, streak: null, saturatedFraction: 0, ra: null, dec: null,
  });
  await page.route(/\/frame-analysis(\/nights)?(\?.*)?$/, async r => {
    if (r.request().method() !== 'GET') return r.fulfill(envelope({}));
    const frames = Array.from({ length: COUNT }, (_, i) => {
      const f = fileFor(i);
      const v = verdictFor(i);
      return { path: f.path, name: f.name, timestamp: f.stamp, thumbUrl: thumb, downloadUrl: f.downloadUrl, file: f, metrics: metrics(i), verdict: v, review: null, kept: v.grade !== 'bad' };
    });
    const answer = (d: string) => ({
      objectId, date: d, frames, reference: { stars: 240, fwhm: 3.1, elongation: 1.1, noise: 12, background: 900, weak: false },
      measured: COUNT, total: COUNT, pending: 0, failures: {},
    });
    // Several nights in one call: the review button and bar read these. Only the captured night has frames to decide.
    const dates = new URL(r.request().url()).searchParams.get('dates')?.split(',');
    return r.fulfill(envelope(dates ? { nights: dates.map(d => (d === date ? answer(d) : { ...answer(d), frames: [] })) } : answer(date)));
  });
  await page.route(/\/frame-analysis\/(measure|review)/, r => r.fulfill(envelope({ queued: 0, pending: 0, total: COUNT })));
  if (opts.nightsFacet) {
    await page.route(`**/api/library/objects/${objectId}/media?*`, async r => {
      const j = (await safeFetch(r)).json as { data?: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
      const d = j.data ?? {};
      d.facets = { ...(d.facets ?? {}), nights: ['2026-10-06', '2026-09-27', '2026-06-03', '2026-06-02'].map(x => ({ date: x, count: COUNT })) };
      await r.fulfill(envelope(d));
    });
  }
  await page.route(`**/api/library/objects/${objectId}/sessions`, async r => {
    const j = (await safeFetch(r)).json as { data?: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
    const all = Array.isArray(j.data) ? j.data : [];
    const sessions = (opts.maxSessions ? all.slice(0, opts.maxSessions) : all).map((x: object) => ({ ...x, subFrameCount: COUNT }));
    await r.fulfill(envelope(sessions));
  });
}

/** An Integration card with two filters, one of them with a goal. */
async function mockIntegration(page: Page, objectId: string, date: string) {
  const night = (d: string, frames: number, sec: number) => ({ date: d, frames, exposureSec: sec });
  await page.route(`**/api/library/objects/${objectId}/integration/filters*`, r => r.fulfill(envelope({
    objectId, totalFrames: 1013, totalExposureSec: 30390, unreadableFrames: 0,
    filters: [
      { filter: 'LP', frames: 744, exposureSec: 22320, goalSec: 36000, nights: [night(date, 205, 6150), night('2026-09-27', 111, 3330), night('2026-06-03', 279, 5580)] },
      { filter: 'IRCUT', frames: 269, exposureSec: 8070, goalSec: null, nights: [night('2026-04-23', 269, 8070)] },
    ],
  })));
}

/** The export dialog: one filter fully matched, one missing its darks and flats. */
async function mockStackingExport(page: Page, objectId: string, date: string) {
  const cal = (type: string, name: string, extra: Record<string, unknown> = {}) => ({
    type, name, scope: null, folderName: name, key: `${type}-${name}`, source: 'matched', fileCount: 20, bytes: 1_000_000,
    exposureSec: 30, gain: 80, binning: 1, sensorTempC: -10, filter: null, capturedAt: '2026-09-01T00:00:00Z', isExpired: false, ...extra,
  });
  const complete = {
    id: 'g1', night: date, filter: 'LP', exposureSec: 30, gain: 80, binning: 1, sensorTempC: -10, frames: 24, kept: 21, bytes: 190_000_000,
    dark: cal('dark', 'Darks 30s g80'), flat: cal('flat', 'Flats LP', { filter: 'LP', deltaDays: 0 }), flatDark: null, bias: cal('bias', 'Bias g80'), issues: [],
  };
  const problem = {
    ...complete, id: 'g2', filter: 'IRCUT', frames: 12, kept: 12, bytes: 95_000_000, dark: null, flat: null, bias: null,
    issues: [{ code: 'no_dark', severity: 'error' }, { code: 'no_flat', severity: 'error', params: { filter: 'IRCUT' } }],
  };
  await page.route(`**/api/library/objects/${objectId}/stacking-export/plan`, r => r.fulfill(envelope({
    objectId, nights: [date], includeNotKept: false, groups: [complete, problem], unmeasuredByNight: {},
    totals: { lights: 33, excluded: 3, calibrationFrames: 60, bytes: 285_000_000, errors: 2, warnings: 0 },
  })));
}

type PlanKind = 'plan' | 'conflict' | 'outcome' | 'none';
interface StoredBlock { id: number; startTime: string; endTime: string; [k: string]: unknown }

/** The Planner with an in-memory list of planned blocks instead of the server's. Plan My Night still does its real
 *  calculation; the blocks it proposes are kept here (the POSTs that would save them are answered by this mock and
 *  go nowhere). The returned helpers open the best-rated night of the forecast and build a plan on it. */
async function mockPlanner(page: Page, kind: PlanKind) {
  let ratings: { date: string; score: number }[] = [];
  const store: StoredBlock[] = [];
  let nextId = 1;
  await page.route('**/api/forecast**', async r => {
    const { resp, json } = await safeFetch(r);
    const j = json as { data?: { nightRatings?: typeof ratings } };
    if (Array.isArray(j.data?.nightRatings)) ratings = j.data.nightRatings;
    await r.fulfill({ response: resp, json: j });
  });
  // The Plan My Night dialog asks the demo server for a fresh plan. Give it a fixed, made-up plan to show.
  await page.route('**/api/planner/plan', async r => {
    const body = r.request().postDataJSON() as { windowStart?: string; slotMinutes?: number };
    const start0 = Date.parse(body.windowStart ?? new Date().toISOString());
    const slot = (body.slotMinutes ?? 90) * 60_000;
    const target = (id: string, name: string, type: string, ra: number, dec: number, magnitude: number, major: number, constellation: string, commonNames: string[]) => ({
      id, name, type, ra, dec, magnitude, majorAxisArcmin: major, minorAxisArcmin: null, constellation, commonNames, isAlreadyImaged: false,
    });
    const rows = [
      { target: target('NGC891', 'Silver Sliver Galaxy', 'Galaxy', 2.375, 42.35, 9.9, 13.5, 'Andromeda', ['Silver Sliver Galaxy']), meanAlt: 80, moonSeparation: 88, filterBand: 'broadband', cloud: 0, seeing: 1 },
      { target: target('NGC1333', 'Embryo Nebula', 'Cluster + Nebula', 2.44, 31.27, 5.7, 6.0, 'Perseus', ['Embryo Nebula']), meanAlt: 78, moonSeparation: 79, filterBand: 'broadband', cloud: 33, seeing: 1 },
      { target: target('IC417', 'Spider Nebula', 'Emission Nebula', 5.47, 34.45, 6.8, 21.0, 'Auriga', ['Spider Nebula']), meanAlt: 78, moonSeparation: 55, filterBand: 'narrowband', cloud: 33, seeing: 1 },
      { target: target('SH2-232', 'Sh2-232', 'Emission Nebula', 5.64, 39.9, 11.0, 90.0, 'Auriga', []), meanAlt: 81, moonSeparation: 53, filterBand: 'narrowband', cloud: 6, seeing: 1 },
      { target: target('SH2-224', 'Sh2-224', 'Emission Nebula', 5.92, 42.2, 12.0, 45.0, 'Auriga', []), meanAlt: 79, moonSeparation: 58, filterBand: 'narrowband', cloud: 5, seeing: 1 },
      { target: target('M97', 'Owl Nebula', 'Planetary Nebula', 11.246, 55.019, 9.9, 3.4, 'Ursa Major', ['Owl Nebula']), meanAlt: 66, moonSeparation: 44, filterBand: 'narrowband', cloud: 6, seeing: 1 },
      { target: target('M101', 'Pinwheel Galaxy', 'Spiral Galaxy', 14.053, 54.349, 7.9, 28.8, 'Ursa Major', ['Pinwheel Galaxy']), meanAlt: 67, moonSeparation: 40, filterBand: 'broadband', cloud: 5, seeing: 1 },
    ];
    const blocks = rows.map((row, i) => ({
      target: row.target,
      start: new Date(start0 + (i + 1) * 30 * 60_000 + i * slot).toISOString(),
      end: new Date(start0 + (i + 1) * 30 * 60_000 + (i + 1) * slot).toISOString(),
      meanAlt: row.meanAlt, moonSeparation: row.moonSeparation, moonVerdict: 'ok', filterBand: row.filterBand,
      sky: { cloudCover: row.cloud, seeing: row.seeing, transparency: 2, dewRisk: false, usable: true },
    }));
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: blocks }) });
  });
  await page.route('**/api/planned-sessions**', async r => {
    const method = r.request().method();
    const now = new Date().toISOString();
    if (method === 'POST') {
      const body = r.request().postDataJSON() as Record<string, unknown>;
      const row = { notes: '', framingSetup: null, skipped: 0, outcome: null, ...body, id: nextId++, createdAt: now, updatedAt: now } as unknown as StoredBlock;
      store.push(row);
      return r.fulfill(envelope(row));
    }
    if (method === 'DELETE') {
      const id = Number(r.request().url().split('/').pop()?.split('?')[0]);
      const at = store.findIndex(b => b.id === id);
      if (at >= 0) store.splice(at, 1);
      return r.fulfill(envelope({ deleted: true }));
    }
    if (method !== 'GET') return r.fulfill(envelope({}));
    const u = new URL(r.request().url());
    const from = Date.parse(u.searchParams.get('from') ?? '');
    const to = Date.parse(u.searchParams.get('to') ?? '');
    const ordered = [...store].sort((x, y) => Date.parse(x.startTime) - Date.parse(y.startTime));
    const outcomes = [
      { status: 'partial', plannedSec: 7200, achievedSec: 6000, frames: 200 },
      { status: 'awaiting_import', plannedSec: 7200, achievedSec: 0, frames: 0 },
      { status: 'done', plannedSec: 7200, achievedSec: 7200, frames: 240 },
    ];
    const shown = ordered.map((b, i) => {
      const copy = { ...b };
      if (kind === 'outcome') copy.outcome = outcomes[i % outcomes.length];
      // Overlap the second block with the first, to show how a double-booking looks.
      if (kind === 'conflict' && i === 1) {
        const shift = Date.parse(ordered[0].startTime) + 30 * 60_000;
        const len = Date.parse(b.endTime) - Date.parse(b.startTime);
        copy.startTime = new Date(shift).toISOString();
        copy.endTime = new Date(shift + len).toISOString();
      }
      return copy;
    });
    return r.fulfill(envelope(shown.filter(b => Date.parse(b.startTime) < to && Date.parse(b.endTime) > from)));
  });
  return {
    /** Opens the night with the best forecast score in the day strip. */
    async openBestNight(p: Page) {
      for (let i = 0; i < 20 && ratings.length === 0; i++) await wait(300);
      if (ratings.length === 0) return;
      const best = ratings.reduce((a, b) => (b.score > a.score ? b : a));
      const day = Number(best.date.slice(8));
      const btn = p.getByRole('button', { name: new RegExp(`^[A-Za-z]{3,}\\s*${day}\\b`) }).first();
      if (await btn.count()) {
        await btn.click();
        await p.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
        await wait(2500);
      }
    },
    /** Runs Plan My Night on the open night. With `add`, presses Add to put the proposed blocks on the schedule. */
    async buildPlan(p: Page, add: boolean) {
      await p.getByRole('button', { name: /plan my night/i }).first().click();
      await p.getByText('Build my plan').click();
      await p.getByRole('button', { name: /^Add to / }).waitFor({ timeout: 30_000 });
      await wait(800);
      if (!add) return;
      await p.getByRole('button', { name: /^Add to / }).click();
      await p.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => {});
      await wait(3500);
    },
  };
}

/** `scale` 2 is for dialogs and other small crops, which would look soft at 1. */
type Shot = { name: string; run: (page: Page) => Promise<void>; scale: number };
const shots: Shot[] = [];
const shot = (name: string, run: Shot['run'], scale = 1) => { shots.push({ name, run, scale }); };

/* ── Getting started ──────────────────────────────────────────────────────── */
shot('getting-started/settings-telescopes', async p => { await openSettings(p, 'hardware'); await save('getting-started/settings-telescopes.webp', await view(p)); });
shot('getting-started/add-telescope-modal', async p => {
  await openSettings(p, 'hardware');
  await p.getByRole('button', { name: /Add smart telescope/i }).first().click();
  const d = p.getByRole('dialog').first();
  await d.waitFor();
  await wait(500);
  await save('getting-started/add-telescope-modal.webp', await box(d));
});
shot('getting-started/settings-sky', async p => { await openSettings(p, 'sky', 'sites'); await save('getting-started/settings-sky.webp', await view(p)); });
shot('getting-started/sync-dropdown', async p => {
  await go(p, '/');
  await p.getByRole('button', { name: /online/i }).first().click();
  await wait(500);
  await save('getting-started/sync-dropdown.webp', await view(p));
});

/* ── Library ──────────────────────────────────────────────────────────────── */
shot('tour/library/filter-menu', async p => {
  await go(p, '/library');
  await p.getByRole('button', { name: /^Filters/ }).first().click();
  await wait(500);
  await save('tour/library/filter-menu.webp', await view(p));
});
shot('tour/library/mosaic', async p => {
  await go(p, '/library');
  await p.getByRole('button', { name: 'View', exact: true }).click();
  await p.getByRole('button', { name: 'Mosaic', exact: true }).click();
  await p.keyboard.press('Escape');
  await wait(1200);
  await wait(2500);
  await save('tour/library/mosaic.webp', await view(p));
});
shot('tour/library/object-action-bar', async p => {
  await go(p, `/object/${EVENING}`);
  await p.getByRole('button', { name: 'More actions' }).click();
  await wait(400);
  await save('tour/library/object-action-bar.webp', await view(p));
});
shot('tour/library/session-notes', async p => {
  const night = await latestNight(p);
  await go(p, night);
  await p.getByRole('button', { name: /notes/i }).first().click();
  const d = p.getByRole('dialog').first();
  await d.waitFor();
  await save('tour/library/session-notes.webp', await box(d));
});
shot('tour/library/storage-breakdown', async p => {
  await openSettings(p, 'storage', 'cleanup');
  await p.getByText('Largest by object').waitFor({ timeout: 30_000 });
  await wait(400);
  await save('tour/library/storage-breakdown.webp', await view(p));
});

/* ── Object Details ───────────────────────────────────────────────────────── */
shot('tour/objects/overview', async p => { await go(p, `/object/${EVENING}`); await save('tour/objects/overview.webp', await view(p)); });
shot('tour/objects/tonight', async p => {
  await go(p, `/object/${EVENING}`);
  const panel = p.getByRole('heading', { name: /tonight/i }).first().locator('xpath=ancestor::section[1] | ancestor::div[contains(@class,"rounded")][1]');
  await save('tour/objects/tonight.webp', await box(panel.first()));
});
shot('tour/objects/combined', async p => {
  await go(p, `/object/${EVENING}`);
  await p.mouse.wheel(0, 500);
  await wait(800);
  await save('tour/objects/combined.webp', await view(p));
});
shot('tour/objects/nights', async p => {
  await go(p, `/object/${EVENING}`);
  await p.getByRole('tab', { name: /^Nights/ }).click();
  await wait(900);
  await p.mouse.wheel(0, 450);
  await wait(500);
  await save('tour/objects/nights.webp', await view(p));
});
/* ── Gallery ──────────────────────────────────────────────────────────────── */
shot('tour/gallery/overview', async p => { await go(p, '/library/gallery'); await save('tour/gallery/overview.webp', await view(p)); });
shot('tour/gallery/viewer', async p => {
  await go(p, `/object/${OBJECT}`);
  await p.getByRole('button', { name: /^Telescope image/ }).first().click();
  await p.getByRole('dialog').first().waitFor();
  await wait(2000);
  await save('tour/gallery/viewer.webp', await view(p));
});
shot('tour/gallery/manage', async p => {
  await go(p, '/library/gallery');
  const search = p.getByPlaceholder(/search/i).first();
  await p.getByRole('button', { name: /clear filters/i }).first().click();
  await search.fill(OBJECT);
  await wait(1200);
  await save('tour/gallery/manage.webp', await view(p));
});

/* ── Observations ─────────────────────────────────────────────────────────── */
shot('tour/observations/calendar', async p => { await go(p, '/observations'); await save('tour/observations/calendar.webp', await view(p)); });
shot('tour/observations/list', async p => {
  await go(p, '/observations');
  await p.getByRole('button', { name: 'List' }).click();
  await wait(800);
  await save('tour/observations/list.webp', await view(p));
});
shot('tour/observations/detail', async p => { await go(p, await latestNight(p)); await save('tour/observations/detail.webp', await view(p)); });
shot('tour/observations/map', async p => {
  await go(p, '/observations');
  await p.getByRole('button', { name: 'Map' }).click();
  await wait(2500);
  await save('tour/observations/map.webp', await view(p));
});

/* ── Forecast ─────────────────────────────────────────────────────────────── */
shot('tour/forecast/tonight', async p => { await go(p, '/forecast?tab=tonight'); await save('tour/forecast/tonight.webp', await view(p)); });
shot('tour/forecast/week', async p => {
  await go(p, '/forecast?tab=ahead');
  await save('tour/forecast/week.webp', await view(p));
});
shot('tour/forecast/reliability', async p => {
  await go(p, '/forecast?tab=ahead');
  await p.getByRole('heading', { name: 'Forecast reliability' }).scrollIntoViewIfNeeded();
  await wait(500);
  await save('tour/forecast/reliability.webp', await view(p));
});
shot('tour/forecast/climate', async p => { await go(p, '/forecast?tab=site'); await save('tour/forecast/climate.webp', await view(p)); });
shot('tour/forecast/sky', async p => {
  await go(p, '/forecast?tab=site');
  await p.getByRole('heading', { name: 'Your sky over the nights' }).scrollIntoViewIfNeeded();
  await wait(500);
  await save('tour/forecast/sky.webp', await view(p));
});
shot('tour/forecast/location', async p => {
  await go(p, '/forecast?tab=tonight');
  // The picker is labelled with the real site's name; it is renamed only in the screenshot.
  const picker = p.getByRole('button').filter({ hasText: new RegExp(PLACES.names.map(([real]) => escapeRegExp(real)).join('|')) }).first();
  await picker.click();
  await wait(500);
  await save('tour/forecast/location.webp', await view(p));
});

/* ── Planner (read-only: shows whatever is already planned) ───────────────── */
/* ── Planner (illustrative plan, see mockPlanner) ─────────────────────────── */
async function plannerOnBestNight(p: Page, kind: PlanKind) {
  const m = await mockPlanner(p, kind);
  await go(p, '/planner');
  await m.openBestNight(p);
  if (kind !== 'none') await m.buildPlan(p, true);
  return m;
}
shot('tour/planner/schedule', async p => { await plannerOnBestNight(p, 'plan'); await save('tour/planner/schedule.webp', await view(p)); });
shot('tour/planner/curves', async p => {
  await plannerOnBestNight(p, 'plan');
  await p.getByText(/altitude/i).first().scrollIntoViewIfNeeded().catch(() => {});
  await wait(1200);
  await save('tour/planner/curves.webp', await view(p));
});
shot('tour/planner/conflicts', async p => { await plannerOnBestNight(p, 'conflict'); await save('tour/planner/conflicts.webp', await view(p)); });
shot('tour/planner/conditions', async p => { await plannerOnBestNight(p, 'plan'); await save('tour/planner/conditions.webp', await box(p.locator('main').locator('> *').first())); });
shot('tour/planner/plan-vs-actual', async p => { await plannerOnBestNight(p, 'outcome'); await save('tour/planner/plan-vs-actual.webp', await view(p)); });
shot('tour/planner/plan-my-night', async p => {
  const m = await plannerOnBestNight(p, 'none');
  await m.buildPlan(p, false);
  await save('tour/planner/plan-my-night.webp', await view(p));
});
/* ── Explore ──────────────────────────────────────────────────────────────── */
shot('tour/explore/overview', async p => { await go(p, '/explore'); await wait(1500); await save('tour/explore/overview.webp', await view(p)); });
shot('tour/explore/rig', async p => {
  await go(p, '/explore');
  const row = p.locator('section[aria-labelledby="explore-best"]');
  await row.locator('img').first().waitFor({ timeout: 30_000 }).catch(() => {});
  await wait(1500);
  await save('tour/explore/rig.webp', await box(row));
});
shot('tour/explore/category', async p => {
  await go(p, '/explore');
  await p.getByRole('link', { name: 'Galaxies' }).first().click();
  await p.waitForLoadState('networkidle').catch(() => {});
  await wait(8000);
  await save('tour/explore/category.webp', await view(p));
});
shot('tour/explore/card', async p => {
  await go(p, '/explore');
  await p.getByRole('link', { name: 'Galaxies' }).first().click();
  await wait(1500);
  const card = p.getByRole('button', { name: /^Open / }).first().locator('xpath=ancestor::div[contains(@class,"group")][1]');
  await save('tour/explore/card.webp', await box(card));
});

/* ── Catalogs ─────────────────────────────────────────────────────────────── */
shot('tour/catalogs/landing', async p => { await go(p, '/catalogs'); await save('tour/catalogs/landing.webp', await view(p)); });
shot('tour/catalogs/board', async p => { await go(p, '/catalogs/messier'); await save('tour/catalogs/board.webp', await view(p)); });
shot('tour/catalogs/popup', async p => {
  await go(p, '/catalogs/messier');
  await p.getByRole('button', { name: /^M16, / }).click();
  await p.getByText('Open in Planner').waitFor();
  await wait(800);
  await save('tour/catalogs/popup.webp', await view(p));
});
shot('tour/catalogs/progress', async p => {
  await go(p, '/catalogs/messier');
  await p.mouse.wheel(0, 400);
  await wait(500);
  await save('tour/catalogs/progress.webp', await view(p));
});
shot('tour/catalogs/in-frame', async p => {
  await go(p, '/catalogs/sharpless');
  const badge = p.getByText(/^In [A-Z]+\s?\d+/).first();
  await scrollTo(p, badge, 360);
  await save('tour/catalogs/in-frame.webp', await view(p));
});
shot('tour/catalogs/my-catalog', async p => { await go(p, '/catalogs/messier/mine'); await wait(2000); await save('tour/catalogs/my-catalog.webp', await view(p)); });

/* ── Settings ─────────────────────────────────────────────────────────────── */
shot('tour/settings/search', async p => {
  await openSettings(p, 'general');
  await p.keyboard.press('/');
  await p.keyboard.type('filter');
  await wait(700);
  await save('tour/settings/search.webp', await view(p));
});
shot('settings/devices', async p => { await openSettings(p, 'account', 'devices'); await save('settings/devices.webp', await view(p)); });
shot('settings/account', async p => { await openSettings(p, 'account'); await save('settings/account.webp', await view(p)); });
shot('settings/storage', async p => { await openSettings(p, 'storage'); await save('settings/storage.webp', await view(p)); });
shot('settings/advanced', async p => { await openSettings(p, 'danger'); await save('settings/advanced.webp', await view(p)); });
shot('settings/library', async p => { await openSettings(p, 'library', 'analysis'); await save('settings/library.webp', await view(p)); });
async function mockAlerts(p: Page) {
  const details = { dew: true, plan: true, dewLeadMinutes: 60, poorNightPoints: 25, issLeadMinutes: 10, issMinAltitude: 30, issTransitRadiusKm: 50 };
  const overview = {
    channels: [{
      id: 'ch1', name: 'Phone', kind: 'ntfy', urlPreview: 'ntfy.sh/backyard-skies-7f3a', hasSecret: false,
      events: ['night.clear', 'night.dew', 'goal.reached', 'import.finished', 'import.failed'], details,
      enabled: true, createdAt: '2026-12-20T18:00:00Z', lastSentAt: null, lastStatus: null, lastError: null,
    }],
    devices: [{
      id: 'dev1', name: "Sam's iPhone", platform: 'ios', apnsEnv: 'production', language: 'en',
      events: ['night.clear', 'night.dew', 'goal.reached', 'night.watchdog', 'import.finished'], details,
      enabled: true, createdAt: '2026-12-21T18:00:00Z', lastSentAt: null, lastStatus: null, lastError: null,
    }],
    config: { language: 'en', clearNight: { checkTime: '20:00', minClearHours: 3, maxCloudCover: 30 } },
    lastClearNightCheck: null,
    nextClearNightCheck: { at: '2026-12-29T20:00:00-07:00', when: 'today', timeZone: 'America/Denver' },
  };
  await p.route(/\/api\/alerts(\?.*)?$/, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: overview }) }));
}
shot('settings/alerts', async p => {
  await mockAlerts(p);
  await openSettings(p, 'alerts');
  await wait(900);
  await save('settings/alerts.webp', await view(p));
});
shot('settings/alert-events', async p => {
  await mockAlerts(p);
  await p.setViewportSize({ width: 1400, height: 1100 });
  await openSettings(p, 'alerts');
  await wait(800);
  await p.getByRole('button', { name: 'Edit', exact: true }).first().click();
  await p.getByRole('dialog').waitFor();
  await wait(700);
  await save('settings/alert-events.webp', await view(p));
});
shot('settings/alert-iphone', async p => {
  await mockAlerts(p);
  await openSettings(p, 'alerts');
  await wait(900);
  const list = p.locator('ul').filter({ hasText: "Sam's iPhone" }).first();
  await save('settings/alert-iphone.webp', await box(list));
});

/* ── Frame quality, stacking, integration, rigs, annotate ─────────────────── */
/** The object page scrolled to the Integration card beside the pictures. */
async function integrationShot(p: Page, dest: string) {
  await mockIntegration(p, OBJECT, '2026-10-06');
  await go(p, `/object/${OBJECT}`);
  const card = p.locator('section[aria-label="Integration"]');
  await card.getByRole('progressbar').first().waitFor();
  await scrollTo(p, card, 200);
  await p.mouse.move(2, 2);
  await save(dest, await view(p));
}
shot('tour/objects/integration', async p => { await integrationShot(p, 'tour/objects/integration.webp'); });
shot('integration/card', async p => { await integrationShot(p, 'integration/card.webp'); });
/** Scroll so the locator sits `offset` px below the top of the viewport. */
async function scrollTo(p: Page, l: Locator, offset = 120) {
  await l.scrollIntoViewIfNeeded();
  const b = await l.boundingBox();
  if (b) await p.evaluate(y => window.scrollBy(0, y), b.y - offset);
  await wait(500);
}
async function framesPage(p: Page) {
  const night = await latestNight(p);
  const date = night.split('/').pop()!;
  await mockFrames(p, OBJECT, date);
  await go(p, night);
  await p.getByRole('tab', { name: /sub-?frames/i }).or(p.getByRole('button', { name: /sub-?frames/i })).first().click();
  await wait(2500);
}
shot('frames/list', async p => {
  await framesPage(p);
  await scrollTo(p, p.getByRole('button', { name: /Review( \d+)? (sub-?)?frames|Analyze Frames/i }).first(), 90);
  await p.mouse.move(2, 2);
  await wait(600);
  await save('frames/list.webp', await view(p));
});
shot('frames/preview', async p => {
  await framesPage(p);
  const row = p.getByRole('checkbox', { name: /^Select / }).nth(1).locator('xpath=ancestor::*[self::tr or self::li][1]');
  await scrollTo(p, p.getByRole('button', { name: /Review( \d+)? (sub-?)?frames|Analyze Frames/i }).first(), 90);
  await row.hover({ force: true, timeout: 5000 }).catch(() => {});
  await wait(1500);
  await save('frames/preview.webp', await view(p));
});
shot('frames/select', async p => {
  await framesPage(p);
  const boxes = p.getByRole('checkbox', { name: /^Select / });
  await scrollTo(p, p.getByRole('button', { name: /Review( \d+)? (sub-?)?frames|Analyze Frames/i }).first(), 90);
  for (const i of [0, 1, 3]) await boxes.nth(i).check();
  await p.mouse.move(2, 2);
  await wait(800);
  await save('frames/select.webp', await view(p));
});
shot('frames/analyze', async p => {
  const night = await latestNight(p);
  await mockFrames(p, OBJECT, night.split('/').pop()!, { maxSessions: 4, nightsFacet: true });
  await go(p, `/object/${OBJECT}`);
  await p.getByRole('button', { name: /Review( \d+)? (sub-?)?frames|Analyze Frames/i }).first().click();
  await wait(7000);
  await p.mouse.move(2, 2);
  await save('frames/analyze.webp', await view(p));
});
shot('frames/export-stacking', async p => {
  const night = await latestNight(p);
  const date = night.split('/').pop()!;
  await mockFrames(p, OBJECT, date, { maxSessions: 3 });
  await mockStackingExport(p, OBJECT, date);
  await go(p, `/object/${OBJECT}`);
  await p.getByRole('button', { name: 'More actions' }).click();
  await p.getByRole('menuitem', { name: 'Export for stacking' }).click();
  const d = p.getByRole('dialog', { name: 'Export for stacking' });
  await d.waitFor();
  await wait(2000);
  await save('frames/export-stacking.webp', await box(d));
});
shot('integration/filter-aliases', async p => {
  await openSettings(p, 'library', 'organization');
  const h = p.getByText('Filter aliases').first();
  await h.scrollIntoViewIfNeeded();
  await wait(500);
  await save('integration/filter-aliases.webp', await view(p));
});
shot('integration/rig', async p => {
  await go(p, await latestNight(p));
  await save('integration/rig.webp', await view(p));
});
shot('integration/group-by-rig', async p => {
  await p.setViewportSize({ width: 1400, height: 1050 });
  await go(p, `/object/${EVENING}`);
  await p.getByRole('button', { name: 'View', exact: true }).first().click();
  await p.getByRole('button', { name: 'Telescope', exact: true }).first().click();
  await wait(1000);
  await p.mouse.click(20, 600);
  await p.getByText('Test-Seestar', { exact: true }).last().scrollIntoViewIfNeeded();
  await p.evaluate(() => window.scrollBy(0, -430));
  await wait(400);
  await p.getByRole('button', { name: 'View', exact: true }).first().click();
  await wait(700);
  await save('integration/group-by-rig.webp', await view(p));
});
async function openViewer(p: Page) {
  await go(p, `/object/${OBJECT}`);
  await p.getByRole('button', { name: /^Telescope image/ }).first().click();
  await p.getByRole('dialog').first().waitFor();
  await wait(2000);
}
shot('annotate/rings', async p => {
  await openViewer(p);
  const d = p.getByRole('dialog').first();
  await d.getByRole('button', { name: 'Name the objects in this image' }).click();
  await wait(3500);
  await save('annotate/rings.webp', await view(p));
});
shot('annotate/download', async p => {
  await openViewer(p);
  const d = p.getByRole('dialog').first();
  await d.getByRole('button', { name: 'Name the objects in this image' }).click();
  await wait(3500);
  await d.getByRole('button', { name: 'More actions' }).click();
  await p.getByRole('menuitem', { name: 'Download' }).click();
  await wait(900);
  await save('annotate/download.webp', await view(p));
});

/* ── Uploading ────────────────────────────────────────────────────────────── */
shot('uploading/upload-files', async p => {
  await go(p, '/library');
  await p.getByRole('button', { name: /^Add/ }).first().click();
  await p.getByRole('menuitem', { name: /Upload Files/i }).click();
  const d = p.getByRole('dialog').first();
  await d.waitFor();
  await wait(500);
  await save('uploading/upload-files.webp', await box(d));
});
shot('uploading/new-observation', async p => {
  await go(p, '/library');
  await p.getByRole('button', { name: /^Add/ }).first().click();
  await p.getByRole('menuitem', { name: /New Observation/i }).click();
  await wait(800);
  await save('uploading/new-observation.webp', await view(p));
});

/* ── 2.4 features ─────────────────────────────────────────────────────────── */
/** Home with every telescope on and plainly named, whatever is switched off, or called a test, in the real library. */
async function mockHomeTelescopes(p: Page) {
  await p.route(/\/api\/telescopes\/status\/all(\?.*)?$/, async r => {
    const { json } = await safeFetch(r);
    const scopes = (json as { data: { name: string }[] }).data;
    await r.fulfill(envelope(scopes.map(s => ({ ...s, name: s.name.replace(/^Test-/, ''), online: true }))));
  });
}
shot('home/dashboard', async p => { await mockHomeTelescopes(p); await go(p, '/'); await save('home/dashboard.webp', await view(p)); });
shot('home/edit-dashboard', async p => {
  await mockHomeTelescopes(p);
  await go(p, '/');
  await p.getByRole('button', { name: /my dashboard|dashboards/i }).first().click();
  await wait(600);
  await p.getByRole('menuitem', { name: /^(edit widgets|customize a copy)$/i }).click();
  await wait(900);
  await save('home/edit-dashboard.webp', await view(p));
});
shot('projects/list', async p => { await go(p, '/projects'); await save('projects/list.webp', await view(p)); });
shot('projects/detail', async p => {
  await go(p, '/projects');
  const projects = await p.evaluate(async () => (await (await fetch('/api/projects')).json()).data.projects as { id: string; status: string; nights: string[]; subFrames: number }[]);
  // One that is under way, with several nights and frames to review: anything less leaves parts of the page out.
  const project = projects.find(x => x.status === 'stacked' && x.nights.length > 3 && x.subFrames > 0) ?? projects.find(x => x.status !== 'finished') ?? projects[0];
  if (!project) throw new Error('no project in the library');
  await go(p, `/projects/${encodeURIComponent(project.id)}`);
  await wait(1200);
  await save('projects/detail.webp', await view(p));
});
/** Opens the Process page on a FITS picture from the library. `setup` runs before the page loads. */
async function openProcess(p: Page, setup?: (page: Page, pictureId: string) => Promise<void>) {
  await go(p, '/projects');
  const pictureId = await p.evaluate(async () => {
    const list = (await (await fetch('/api/projects')).json()).data.projects as { id: string }[];
    for (const project of list) {
      const detail = (await (await fetch(`/api/projects/${encodeURIComponent(project.id)}`)).json()).data as { pictures?: { id: string; originalName?: string; path?: string }[] };
      const fit = (detail.pictures ?? []).find(pic => /\.fit$/i.test(pic.originalName ?? pic.path ?? ''));
      if (fit) return fit.id;
    }
    return null;
  });
  if (!pictureId) throw new Error('no FITS picture to process');
  if (setup) await setup(p, pictureId);
  // Choosing a step is kept as the one to open the picture on. Nothing chosen here may reach the owner's settings.
  await p.route(/\/api\/preferences\/ui$/, r => r.request().method() === 'PATCH' ? r.fulfill(envelope({})) : r.fallback());
  await go(p, `/edit/${encodeURIComponent(pictureId)}`);
  await wait(9000);
  return pictureId;
}
shot('process/darkroom', async p => {
  await openProcess(p);
  // A picture opens on the step it was left on; this one shows the crop settings.
  await p.getByRole('navigation', { name: 'Processing steps' }).getByRole('button', { name: /^Crop/ }).click();
  await wait(1500);
  await save('process/darkroom.webp', await view(p));
});
shot('process/auto-process', async p => {
  await openProcess(p);
  const auto = p.getByRole('button', { name: /^Auto process:/ });
  const options = p.getByRole('button', { name: 'Auto process options' });
  await options.click();
  const menu = p.getByRole('group', { name: 'Look' }).locator('xpath=ancestor::div[contains(@class,"absolute")][1]');
  await wait(600);
  const boxes = [await auto.boundingBox(), await options.boundingBox(), await menu.boundingBox()];
  if (boxes.some(b => !b)) throw new Error('Auto process controls not found');
  const found = boxes as { x: number; y: number; width: number; height: number }[];
  const x1 = Math.min(...found.map(b => b.x)) - 6, y1 = Math.min(...found.map(b => b.y)) - 6;
  const x2 = Math.max(...found.map(b => b.x + b.width)) + 6, y2 = Math.max(...found.map(b => b.y + b.height)) + 6;
  await redact(p);
  await save('process/auto-process.webp', await p.screenshot({ type: 'png', clip: { x: x1, y: y1, width: x2 - x1, height: y2 - y1 } }));
}, 2);
shot('process/steps', async p => {
  await openProcess(p);
  await p.getByRole('navigation', { name: 'Processing steps' }).getByRole('button', { name: /^Stars/ }).click();
  await wait(2500);
  await save('process/steps.webp', await view(p));
});
shot('process/snapshots', async p => {
  await openProcess(p, async (q, pictureId) => {
    await q.route(/\/api\/image-edits\/[^/]+\/snapshots$/, r => r.request().method() === 'GET'
      ? r.fulfill(envelope([{ id: 'demo-1', imageId: pictureId, name: 'First look', recipe: null, createdAt: '2026-09-01T00:00:00Z' }]))
      : r.fulfill(envelope({})));
  });
  await p.getByRole('navigation', { name: 'Processing steps' }).getByRole('button', { name: /^Color/ }).click();
  const panel = p.getByRole('heading', { name: 'Snapshots' }).locator('xpath=..');
  await panel.scrollIntoViewIfNeeded();
  await save('process/snapshots.webp', await box(panel));
}, 2);
shot('process/export', async p => {
  await openProcess(p);
  await p.getByRole('button', { name: 'Export', exact: true }).click();
  // A picture with a kept recipe takes a while to draw.
  await p.getByText('Working…').first().waitFor({ state: 'hidden', timeout: 300_000 });
  await wait(2500);
  await save('process/export.webp', await view(p));
});
shot('process/processing-tools', async p => { await openSettings(p, 'library', 'processing'); await save('process/processing-tools.webp', await view(p)); });
/** Opens OBJECT with sample sub-frames, so the shot does not depend on what the library holds. */
async function openStackable(p: Page) {
  const date = (await latestNight(p, EVENING)).split('/').pop()!;
  await mockFrames(p, EVENING, date, { maxSessions: 3 });
  await p.route(/\/api\/library\/objects\/[^/]+\/stacks\/plan/, r => r.fulfill(envelope({
    unmeasured: 0, bytesFree: 412_000_000_000,
    stacks: [{
      id: 's1', filter: 'IRCUT', rigLabel: null, panel: null, gain: 80, binning: 1, exposures: [{ seconds: 30, frames: 66 }],
      nights: (r.request().postDataJSON() as { dates: string[] }).dates, totalFrames: 66, shotFrames: 72, exposureSec: 1980,
      calibration: { dark: 'matched', flat: 'matched', bias: 'matched' }, bytesNeeded: 3_100_000_000,
    }],
  })));
  await go(p, `/object/${EVENING}`);
}
shot('stacking/menu', async p => {
  await openStackable(p);
  await p.getByRole('button', { name: /More actions/i }).first().click();
  await wait(500);
  await save('stacking/menu.webp', await view(p));
});
shot('stacking/modal', async p => {
  await openStackable(p);
  await p.getByRole('button', { name: /More actions/i }).first().click();
  await wait(500);
  await p.getByRole('menuitem', { name: /^Stack/i }).first().click();
  await wait(2600);
  await save('stacking/modal.webp', await view(p));
});
shot('sharing/settings', async p => { await openSettings(p, 'sharing'); await save('sharing/settings.webp', await view(p)); });
shot('sharing/album-share', async p => {
  await go(p, '/library/albums');
  await p.getByRole('button', { name: /^Share$/ }).first().click();
  await wait(600);
  await save('sharing/album-share.webp', await view(p));
});
shot('sharing/object-share', async p => {
  await go(p, `/object/${EVENING}`);
  await p.getByRole('button', { name: /^Share$/ }).first().click();
  await wait(500);
  await save('sharing/object-share.webp', await view(p));
});
shot('albums/overview', async p => { await go(p, '/library/albums'); await save('albums/overview.webp', await view(p)); });

shot('sky-map/sky', async p => { await go(p, '/sky'); await wait(5000); await save('sky-map/sky.webp', await view(p)); });
shot('sky-map/universe', async p => {
  await go(p, '/sky');
  await p.getByRole('button', { name: 'Universe' }).or(p.getByRole('tab', { name: 'Universe' })).or(p.getByRole('radio', { name: 'Universe' })).first().click();
  await wait(6000);
  await save('sky-map/universe.webp', await view(p));
});
shot('sky-map/phone', async p => {
  await p.setViewportSize({ width: 390, height: 1073 });
  await go(p, '/sky');
  await wait(5000);
  await save('sky-map/phone.webp', await view(p));
});
shot('shared/backup-status', async p => { await go(p, '/backup'); await save('shared/backup-status.webp', await view(p)); });

/* ── Phones and TVs ───────────────────────────────────────────────────────── */
/** A sharp (2x) page with a made-up user. The pairing calls are answered here, so no real code is created or shown. */
async function mobileShot(page: Page, run: (p: Page) => Promise<void>) {
  const browser = page.context().browser();
  if (!browser) throw new Error('no browser');
  const ctx = await browser.newContext({ storageState: AUTH, viewport: { width: 1100, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark', timezoneId: FAKE_ZONE });
  try {
    await cleanEveryAnswer(ctx);
    const p = await ctx.newPage();
    await p.route('**/api/auth/me', r => r.fulfill(envelope({ id: 'demo', username: 'sam', displayName: 'Sam', email: 'you@example.com', role: 'admin' })));
    const url = 'http://192.168.1.20:8080';
    const qrDataUrl = await QRCode.toDataURL(url, { margin: 0, width: 448 });
    await p.route('**/api/pair/**', r => r.fulfill(envelope({ status: 'pending' })));
    await p.route('**/api/pair/qr', r => r.fulfill(envelope({ qrDataUrl, url, deviceCode: 'demo', expiresAt: Date.now() + 600_000, pollIntervalSec: 60 })));
    await go(p, '/help?section=mobile-devices');
    await p.getByRole('button', { name: /profile|account/i }).first().click();
    await p.getByRole('button', { name: /Scan QR code/ }).waitFor();
    await run(p);
  } finally {
    await ctx.close();
  }
}
shot('mobile/menu', p => mobileShot(p, async q => {
  await wait(400);
  await redact(q);
  await q.mouse.move(5, 895);
  await wait(400);
  const last = await q.getByRole('button', { name: /Enter code/ }).boundingBox();
  if (!last) throw new Error('menu not open');
  const x = last.x - 40;
  await save('mobile/menu.webp', await q.screenshot({ clip: { x, y: 0, width: 1100 - x, height: last.y + last.height + 14 } }));
}));
shot('mobile/qr', p => mobileShot(p, async q => {
  await q.getByRole('button', { name: /Scan QR code/ }).click();
  await wait(900);
  await redact(q);
  await save('mobile/qr.webp', await q.getByRole('dialog').screenshot());
}));
shot('mobile/enter-code', p => mobileShot(p, async q => {
  await q.getByRole('button', { name: /Enter code/ }).click();
  await wait(600);
  await redact(q);
  await save('mobile/enter-code.webp', await q.getByRole('dialog').screenshot());
}));

const patch = async (page: Page, pattern: RegExp, change: (data: unknown) => unknown) => {
  await page.route(pattern, async r => r.fulfill(envelope(change(((await safeFetch(r)).json as { data: unknown }).data))));
};
addSampleShots({ shot, go, save, view, box, redact, mockFrames, mockStackingExport, latestNight, patch });

/** Runs a Help picture's steps for a reel, and leaves the page as it was for the picture. */
async function stage(page: Page, name: string) {
  const help = helpShots.find(s => s.name === name);
  if (!help) throw new Error(`no Help picture is called ${name}`);
  staging = true;
  try { await help.run(page); } finally { staging = false; }
}
const helpShots = [...shots];
if (REEL) {
  shots.length = 0;
  addReelShots({ shot, go, stage, patch, capture: async (page, name) => save(`${name}.webp`, await view(page)) });
}

async function main() {
  const browser = await chromium.launch({ headless: !flag('login') });
  if (flag('login')) {
    await login(browser);
    await browser.close();
    return;
  }
  if (!fs.existsSync(AUTH)) {
    console.error('No saved session. Run: npm run help:shots -- --login');
    process.exit(1);
  }
  const openContext = async (deviceScaleFactor: number): Promise<BrowserContext> => {
    const made = await browser.newContext({ storageState: AUTH, viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor, colorScheme: 'dark', timezoneId: FAKE_ZONE });
    await made.addInitScript(theme => localStorage.setItem('nebulis-theme', theme), DARK_THEME);
    await made.addInitScript(() => {
      const css = document.createElement('style');
      css.textContent = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}::-webkit-scrollbar{display:none}';
      document.addEventListener('DOMContentLoaded', () => document.head.appendChild(css));
    });
    await blankMapTiles(made);
    return made;
  };
  const ctx = await openContext(1);
  await prepareDemo();
  await loadPlaces(ctx);
  await cleanEveryAnswer(ctx);
  const sharpCtx = await openContext(2);
  await cleanEveryAnswer(sharpCtx);
  const wanted = shots.filter(s => ONLY.length === 0 || ONLY.some(o => s.name.startsWith(o)));
  const failed: { name: string; why: string }[] = [];
  for (const s of wanted) {
    console.log(s.name);
    // A shot that hits a rate limit or a slow load gets two more tries after a pause.
    let why = '';
    for (let attempt = 1; attempt <= TRIES; attempt++) {
      const page = await (s.scale === 2 ? sharpCtx : ctx).newPage();
      page.setDefaultTimeout(12_000);
      try {
        await s.run(page);
        why = '';
        break;
      } catch (e) {
        why = (e as Error).message.split('\n')[0];
        // What was on the page when it failed, for whoever fixes the shot. Kept in the ignored work folder.
        await page.screenshot({ path: path.join(WORK, 'failed', `${s.name.replaceAll('/', '-')}.png`) }).catch(() => {});
        console.log(`  retry ${attempt}/${TRIES}: ${why}`);
      } finally {
        // Leaving first ends the page's timers while its requests can still be stopped.
        await page.goto('about:blank').catch(() => {});
        await page.close();
      }
      if (attempt < TRIES) await wait(/429|rate limit/i.test(why) ? 20_000 : 2_000);
    }
    if (why) {
      console.log(`  FAIL ${why}`);
      failed.push({ name: s.name, why });
    }
  }
  await browser.close();

  if (flag('write')) {
    fs.cpSync(OUT, ASSETS, { recursive: true });
    console.log(`\nCopied ${path.relative(ROOT, OUT)} to ${path.relative(ROOT, ASSETS)}`);
  }
  console.log(`\n${wanted.length - failed.length}/${wanted.length} captured into ${path.relative(ROOT, OUT)}`);
  for (const f of failed) console.log(`  FAILED ${f.name}: ${f.why}`);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
