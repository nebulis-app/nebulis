import fs from 'fs';
import http, { type Server } from 'http';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { shareDir, sweepExpiredShares, writeShare } from '../../server/lib/share/files';
import express from 'express';
import { createShareApp, shareOnlyGate } from '../../server/lib/share/publicPages';
import { createAlbum, createShareLink, getShareLink, setShareSettings } from '../../server/lib/share/store';
import type { ShareAlbumManifest } from '../../server/lib/share/manifest';
import type { RenderedShareImage } from '../../server/lib/share/render';

const TOKEN = 'a'.repeat(43);

const manifest: ShareAlbumManifest = {
  title: 'Winter <sky>', description: '', cover: 0, lifetimeDays: 7, lang: 'de', countViews: true, fullSize: false,
  images: [{
    title: 'Cocoon', designation: 'IC5146', objectType: 'Nebula', capturedOn: '2026-10-01',
    integrationSeconds: 60, frameCount: 6, filter: null, rig: null, about: null,
  }],
};
const images = [{ display: Buffer.from('display'), thumb: Buffer.from('thumb'), card: Buffer.from('card'), full: null }] as unknown as RenderedShareImage[];

let server: Server;
let base = '';
let linkId = '';

beforeAll(async () => {
  // The order server/index.ts uses, with a stand-in for the rest of the app.
  const app = express();
  app.use(shareOnlyGate);
  app.use('/s', createShareApp());
  app.use((_req, res) => { res.send('the app'); });
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(shareDir(TOKEN), { recursive: true, force: true });
});

beforeEach(async () => {
  setShareSettings({ enabled: true, publicUrl: '', shareOnly: true });
  const album = createAlbum({ imageIds: ['a'] });
  linkId = createShareLink({ albumId: album.id, token: 'sealed', expiresAt: Date.now() + 60_000, countViews: true }).id;
  await writeShare(TOKEN, { linkId, expiresAt: Date.now() + 60_000, manifest }, images);
});

const get = (path: string, init?: RequestInit) => fetch(`${base}${path}`, init);

describe('share pages', () => {
  it('serves the pages, pictures and page assets of a live link', async () => {
    const page = await get(`/s/${TOKEN}`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
    const html = await page.text();
    expect(html).toContain('Winter &lt;sky&gt;');
    expect(html).toContain(`href="/s/${TOKEN}/i/1"`);

    for (const path of [`/s/${TOKEN}/de`, `/s/${TOKEN}/i/1`, `/s/${TOKEN}/de/i/1`, '/s/_app/app.css', '/s/_app/app.js',
      '/s/_app/fonts/inter-latin-400-normal.woff2']) {
      expect((await get(path)).status, path).toBe(200);
    }
    expect(await (await get(`/s/${TOKEN}/i/1/image.jpg`)).text()).toBe('display');
    expect(await (await get(`/s/${TOKEN}/card.jpg`)).text()).toBe('card');
  });

  it('puts the public address, path and all, on the page', async () => {
    setShareSettings({ publicUrl: 'https://photos.example.com/astro' });
    const html = await (await get(`/s/${TOKEN}`)).text();
    expect(html).toContain(`href="/astro/s/${TOKEN}/i/1"`);
    expect(html).toContain(`content="https://photos.example.com/astro/s/${TOKEN}/card.jpg"`);
  });

  it('answers 404 to everything else under /s, never handing on to the app', async () => {
    for (const path of ['/s', '/s/', `/s/${'b'.repeat(43)}`, `/s/${TOKEN}/fr`, `/s/${TOKEN}/i/2`, `/s/${TOKEN}/i/1/full.jpg`,
      `/s/${TOKEN}/i/1/share.json`, `/s/${TOKEN}/i/1/..%2Fshare.json`, '/s/_app/fonts/..%2F..%2Fpackage.json', '/s/api/v1/health']) {
      expect((await get(path)).status, path).toBe(404);
    }
    expect((await get(`/s/${TOKEN}`, { method: 'POST' })).status).toBe(404);
  });

  it('serves nothing while sharing is off', async () => {
    setShareSettings({ enabled: false });
    for (const path of [`/s/${TOKEN}`, `/s/${TOKEN}/i/1/image.jpg`, '/s/_app/app.css']) {
      expect((await get(path)).status, path).toBe(404);
    }
  });

  it('counts a view', async () => {
    expect((await get(`/s/v/${TOKEN}`)).status).toBe(200);
    expect(getShareLink(linkId)?.views).toBe(1);
  });

  it('stops serving an expired link and sweeps its files', async () => {
    await writeShare(TOKEN, { linkId, expiresAt: Date.now() - 1, manifest }, images);
    expect((await get(`/s/${TOKEN}`)).status).toBe(404);
    expect((await get(`/s/${TOKEN}/i/1/image.jpg`)).status).toBe(404);
    await sweepExpiredShares();
    expect(fs.existsSync(shareDir(TOKEN))).toBe(false);
  });
});

// fetch will not send a Host header of our choosing, so these go over node:http.
const status = (path: string, headers: Record<string, string>) => new Promise<number>((resolve, reject) => {
  const { port } = server.address() as AddressInfo;
  http.get({ host: '127.0.0.1', port, path, headers }, res => { res.resume(); resolve(res.statusCode!); }).on('error', reject);
});

const APP_PATHS = ['/', '/settings', '/shares', '/api/v1/health', '/api/v1/auth/login', '/api/v1/library/file?path=x',
  '/api/v1/telescope/files', '/api/v1/reports/session/x', '/assets/index.js', '/S/x', '/s', '//s/x', '/sx', '/%73/x'];

describe('the public name', () => {
  beforeEach(() => { setShareSettings({ publicUrl: 'https://share.example.com/astro' }); });

  it('reaches share pages and nothing else, however the name is written', async () => {
    const names: Array<Record<string, string>> = [
      { host: 'share.example.com' },
      { host: 'SHARE.Example.com:443' },
      { host: 'share.example.com.' },
      // A proxy that rewrites Host but says who was asked for.
      { host: 'nebulis:8080', 'x-forwarded-host': 'share.example.com' },
    ];
    for (const headers of names) {
      for (const path of APP_PATHS) expect(await status(path, headers), `${JSON.stringify(headers)} ${path}`).toBe(404);
      expect(await status(`/s/${TOKEN}`, headers)).toBe(200);
    }
  });

  it('stays limited with sharing turned off', async () => {
    setShareSettings({ enabled: false });
    expect(await status('/api/v1/health', { host: 'share.example.com' })).toBe(404);
  });

  it('leaves every other address, and an unlimited public one, alone', async () => {
    for (const host of ['192.168.1.10:8080', 'nebulis.local', 'example.com', 'share.example.com.evil.test']) {
      expect(await status('/settings', { host }), host).toBe(200);
    }
    setShareSettings({ shareOnly: false });
    expect(await status('/settings', { host: 'share.example.com' })).toBe(200);
  });
});

describe('server wiring', () => {
  it('puts the gate ahead of every other route and the request log', () => {
    const source = fs.readFileSync('server/index.ts', 'utf8');
    const gate = source.indexOf('app.use(shareOnlyGate)');
    expect(gate).toBeGreaterThan(0);
    for (const later of ['// Request timing logger', "app.use('/api", 'express.static(', 'app.get(']) {
      const at = source.indexOf(later);
      if (at >= 0) expect(at, later).toBeGreaterThan(gate);
    }
  });
});
