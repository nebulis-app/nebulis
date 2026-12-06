// Web performance audit harness: loads the production build of the web app in
// real Chromium, with /api mocked so a library grid renders, and reports LCP,
// CLS, long tasks and transfer bytes.
//
//   1. npm run build
//   2. node scripts/perf-audit.mjs                 # the server as it is today (no compression)
//      COMPRESS=1 node scripts/perf-audit.mjs      # the same build served with gzip
//
// The numbers go into the web performance audit. Read the
// paragraphs under the table there before quoting a run: the cold profiles are
// first visits, the warm profile is a repeat visit with the real cache headers.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import sharp from 'sharp';
import { chromium } from '@playwright/test';

const ROOT = path.resolve('releases/web');
const PORT = 4173;
const COMPRESS = Boolean(process.env.COMPRESS);

// A 400x300 JPEG stands in for a telescope thumbnail. Generated here so the
// harness needs no image file of its own; it is deliberately small, so image
// weight is not part of what the numbers measure.
const thumb = await sharp({
  create: { width: 400, height: 300, channels: 3, background: { r: 12, g: 16, b: 34 } },
})
  .composite([{
    input: Buffer.from(
      '<svg width="400" height="300"><defs><radialGradient id="g">' +
      '<stop offset="0%" stop-color="#f5d0a9" stop-opacity="0.95"/>' +
      '<stop offset="100%" stop-color="#241b3a" stop-opacity="0"/></radialGradient></defs>' +
      '<rect width="400" height="300" fill="url(#g)"/>' +
      '<circle cx="200" cy="150" r="6" fill="#fff"/></svg>',
    ),
  }])
  .jpeg({ quality: 72 })
  .toBuffer();

const TYPES = ['Galaxy', 'Emission Nebula', 'Open Cluster', 'Globular Cluster'];
const CONSTELLATIONS = ['Andromeda', 'Orion', 'Cygnus', 'Lyra', 'Sagittarius'];
const objects = Array.from({ length: 60 }, (_, i) => {
  const id = `M${31 + i}`;
  return {
    id, catalogId: id, folderName: id,
    name: `Target ${i}`, type: TYPES[i % 4], constellation: CONSTELLATIONS[i % 5],
    description: 'A target captured from the telescope.', hasSubFrames: false,
    thumbnailUrl: `/api/library/objects/${id}/thumbnail`,
    sessionsUrl: `/api/library/objects/${id}/sessions`,
    filesUrl: `/api/library/objects/${id}/files`, subFramesUrl: null,
    sessionCount: (i % 7) + 1, lastSessionDate: '2026-11-20',
    lastImport: '2026-11-28T04:00:00Z', source: 'local',
    hasThumbnail: true, isFavorite: i % 9 === 0, variants: [],
  };
});

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

/** Mocked API, answered by the same server as the app. Kept out of Playwright's
 *  request interception on purpose: enabling interception turns the HTTP cache
 *  off, and the repeat-visit profile needs it on. */
function apiResponse(apiPath) {
  const json = data => ({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, data }),
  });
  if (apiPath.endsWith('/thumbnail')) return { status: 200, contentType: 'image/jpeg', body: thumb };
  if (apiPath === '/auth/status') return json({ requiresSetup: false, hasUsers: true });
  if (apiPath === '/auth/me') return json({ id: 1, username: 'audit', role: 'admin' });
  if (apiPath === '/library/objects') return json(objects);
  if (apiPath === '/library/object-filters') return json([]);
  if (apiPath === '/telescopes' || apiPath === '/sites' || apiPath === '/telescopes/status/all') return json([]);
  if (apiPath === '/import/status') return json({ running: false });
  if (apiPath === '/meta/version') return json({ version: '2.3.2' });
  if (apiPath === '/settings' || apiPath === '/preferences/ui') return json({});
  return json(null);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    const answer = apiResponse(url.pathname.replace(/^\/api(?:\/v1)?/, ''));
    res.writeHead(answer.status, {
      'Content-Type': answer.contentType,
      'Content-Length': answer.body.length,
      // The API answers fresh on every request, as it does in production.
      'Cache-Control': 'no-store',
    });
    res.end(answer.body);
    return;
  }
  let file = path.join(ROOT, decodeURIComponent(url.pathname));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    file = path.join(ROOT, 'index.html');
  }
  const isAsset = file.includes(`${path.sep}assets${path.sep}`);
  const compressible = /\.(js|css|html|json|svg)$/.test(file);
  let body = fs.readFileSync(file);
  const headers = {
    'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream',
    // The production policy (server/lib/staticAssets.ts): hashed assets are
    // immutable, index.html revalidates.
    'Cache-Control': isAsset
      ? 'public, max-age=31536000, immutable'
      : (file.endsWith('index.html') ? 'no-cache' : 'public, max-age=3600'),
  };
  if (COMPRESS && compressible) {
    body = zlib.gzipSync(body, { level: 9 });
    headers['Content-Encoding'] = 'gzip';
  }
  headers['Content-Length'] = body.length;
  res.writeHead(200, headers);
  res.end(body);
});
await new Promise(r => server.listen(PORT, r));

// Runs before the app, so the observers see the first paint.
function collect() {
  try { localStorage.setItem('nebulis_auth_token', 'cookie'); } catch {}
  window.__perf = { lcp: 0, lcpEl: '', cls: 0, longTasks: [] };
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) {
      if (e.startTime > window.__perf.lcp) {
        window.__perf.lcp = e.startTime;
        const el = e.element;
        window.__perf.lcpEl = el
          ? `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`
          : '';
      }
    }
  }).observe({ type: 'largest-contentful-paint', buffered: true });
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) if (!e.hadRecentInput) window.__perf.cls += e.value;
  }).observe({ type: 'layout-shift', buffered: true });
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) window.__perf.longTasks.push(e.duration);
  }).observe({ type: 'longtask', buffered: true });
}

async function run(label, { viewport, dpr, cpu, network, warm = false }) {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport, deviceScaleFactor: dpr });
  await context.addInitScript(collect);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 120)));

  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  // A cold run ignores the cache headers; a warm run keeps them, so the first
  // navigation fills the cache and the measured one is a repeat visit.
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: !warm });
  if (cpu) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  if (network) {
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: network.latency,
      downloadThroughput: network.download, uploadThroughput: network.upload,
    });
  }

  if (warm) {
    await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'load', timeout: 180000 });
    await page.waitForTimeout(2000);
    await page.goto('about:blank');
  }

  const started = Date.now();
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'load', timeout: 180000 });
  await page.waitForTimeout(4000); // let the first cards paint

  const result = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    const paints = Object.fromEntries(
      performance.getEntriesByType('paint').map(e => [e.name, Math.round(e.startTime)]),
    );
    const resources = performance.getEntriesByType('resource');
    const bytes = t => resources
      .filter(r => !t || (t === 'js' ? r.name.endsWith('.js') : r.name.endsWith(t)))
      .reduce((s, r) => s + (r.transferSize || 0), 0);
    const tasks = window.__perf.longTasks;
    return {
      ttfb: Math.round(nav.responseStart),
      fcp: paints['first-contentful-paint'],
      lcp: Math.round(window.__perf.lcp),
      lcpEl: window.__perf.lcpEl,
      cls: Number(window.__perf.cls.toFixed(4)),
      tbt: Math.round(tasks.reduce((s, d) => s + Math.max(0, d - 50), 0)),
      longestTask: Math.round(Math.max(0, ...tasks)),
      requests: resources.length,
      transferMiB: Number((bytes() / 1048576).toFixed(2)),
      jsMiB: Number((bytes('js') / 1048576).toFixed(2)),
      domNodes: document.getElementsByTagName('*').length,
    };
  });

  console.log(JSON.stringify({ label, wallMs: Date.now() - started, ...result, errors }, null, 1));
  await browser.close();
}

const desktop = { viewport: { width: 1440, height: 900 }, dpr: 1 };
const mobile = {
  viewport: { width: 390, height: 844 }, dpr: 2, cpu: 4,
  // 1.6 Mbps down, 750 kbps up, 150 ms RTT.
  network: { latency: 150, download: (1.6 * 1024 * 1024) / 8, upload: (750 * 1024) / 8 },
};

const prefix = COMPRESS ? 'gzip-' : 'nogzip-';
await run(`${prefix}desktop-cold`, desktop);
await run(`${prefix}mobile-cold`, mobile);
await run(`${prefix}mobile-warm`, { ...mobile, warm: true });

server.close();
