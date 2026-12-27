import express from 'express';
import fs from 'fs';
import path from 'path';
import http from 'http';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import db from '../../server/lib/db';
import { getLibraryDir } from '../../server/lib/libraryPath';
import { objectSharePictures } from '../../server/lib/share/pictures';
import { stackAlbumId } from '../../server/lib/share/stackId';
import { albumsRouter } from '../../server/routes/albums';
import { sharesRouter } from '../../server/routes/shares';
import { createAlbum, createShareLink, setShareSettings } from '../../server/lib/share/store';
import { encrypt } from '../../server/lib/crypto/secretBox';
import { shareBaseUrl } from '../../server/lib/share/settings';
import { removeShare, writeShare } from '../../server/lib/share/files';
import { ShareAlbumManifestSchema } from '../../server/lib/share/manifest';

let server: http.Server;
let baseUrl = '';
let role: 'admin' | 'viewer' = 'admin';

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => {
    req.id = 'share-test';
    req.userId = 'u1';
    req.userRole = role;
    next();
  });
  app.use('/albums', albumsRouter);
  app.use('/shares', sharesRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
});

beforeEach(() => {
  db.prepare('DELETE FROM shareLinks').run();
  db.prepare('DELETE FROM albumImages').run();
  db.prepare('DELETE FROM albums').run();
  process.env.NEBULIS_SHARING = 'off';
  setShareSettings({ enabled: false, publicUrl: '', shareOnly: true });
});

interface ApiBody {
  data?: unknown;
  error?: { code?: string; message?: string };
}

async function send(method: string, path: string, body?: unknown): Promise<{ status: number; json: ApiBody }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() as ApiBody };
}

interface AlbumBody {
  id: string;
  title: string;
  imageIds: string[];
  coverImageId: string | null;
}

describe('album routes', () => {
  it('creates, lists, changes and deletes an album', async () => {
    const created = await send('POST', '/albums', { title: 'Winter', imageIds: ['a', 'b'] });
    expect(created.status).toBe(200);
    const album = created.json.data as AlbumBody;
    expect(album).toMatchObject({ title: 'Winter', imageIds: ['a', 'b'], coverImageId: 'a' });

    const listed = await send('GET', '/albums');
    expect(listed.json.data as unknown[]).toHaveLength(1);

    const changed = await send('PATCH', `/albums/${album.id}`, { imageIds: ['b', 'a'] });
    expect((changed.json.data as AlbumBody).imageIds).toEqual(['b', 'a']);

    expect((await send('DELETE', `/albums/${album.id}`)).status).toBe(200);
    expect((await send('GET', `/albums/${album.id}`)).status).toBe(404);
  });

  it('refuses a cover outside the album', async () => {
    const res = await send('POST', '/albums', { imageIds: ['a'], coverImageId: 'b' });
    expect(res.status).toBe(422);
    expect(res.json.error?.code).toBe('VALIDATION_ERROR');
  });
});

describe('share routes', () => {
  it('says when a live link has no published page behind it', async () => {
    const album = createAlbum({ title: 'Winter', imageIds: [] });
    const link = (token: string, expiresAt: number) => createShareLink({ albumId: album.id, token: encrypt(token), expiresAt, countViews: false, fullSize: false, lang: 'en' });
    const day = 86_400_000;
    const gone = link('a'.repeat(43), Date.now() + day);
    const served = link('b'.repeat(43), Date.now() + day);
    const expired = link('c'.repeat(43), Date.now() - day);
    await writeShare('b'.repeat(43), {
      linkId: served.id,
      expiresAt: Date.now() + day,
      manifest: ShareAlbumManifestSchema.parse({ title: 'Winter', description: '', cover: 0, lifetimeDays: 30, lang: 'en', countViews: false, fullSize: false, totalIntegrationSeconds: 0, images: [{ title: 'M42', designation: 'M42', objectType: 'Nebula', capturedOn: '2026-12-01', integrationSeconds: 0, frameCount: 0, filter: null, rig: null, about: null }] }),
    }, []);
    try {
      const listed = (await send('GET', '/shares')).json.data as { id: string; pageMissing: boolean }[];
      const missing = Object.fromEntries(listed.map(row => [row.id, row.pageMissing]));
      expect(missing).toEqual({ [gone.id]: true, [served.id]: false, [expired.id]: false });
    } finally {
      await removeShare('b'.repeat(43));
    }
  });

  it('does not tell a viewer the address of any shared album', async () => {
    const album = createAlbum({ title: 'Private' });
    createShareLink({ albumId: album.id, token: encrypt('d'.repeat(43)), expiresAt: Date.now() + 86_400_000, countViews: false, fullSize: false, lang: 'en' });
    expect((await send('GET', '/shares')).json.data).toHaveLength(1);
    role = 'viewer';
    try {
      expect(await send('GET', '/shares')).toMatchObject({ status: 200, json: { data: [] } });
    } finally {
      role = 'admin';
    }
  });

  it('switches the feature off cleanly', async () => {
    for (const res of [
      await send('PUT', '/shares/settings', { enabled: true }),
      await send('POST', '/shares', { albumId: 'x', lifetimeDays: 30 }),
    ]) {
      expect(res.status).toBe(404);
      expect(res.json.error?.code).toBe('SHARING_DISABLED');
    }
    expect((await send('GET', '/shares/settings')).json.data).toMatchObject({ available: false });
  });

  it('is off until turned on', async () => {
    process.env.NEBULIS_SHARING = '';
    expect((await send('GET', '/shares/settings')).json.data).toMatchObject({ enabled: false, publicUrl: '' });
    const publish = await send('POST', '/shares', { albumId: 'x', lifetimeDays: 30 });
    expect(publish.json.error?.code).toBe('SHARING_OFF');
  });

  it('cleans the public address and refuses what is not one', async () => {
    process.env.NEBULIS_SHARING = '';
    const saved = await send('PUT', '/shares/settings', { publicUrl: ' photos.example.com/ ' });
    expect(saved.json.data).toMatchObject({ publicUrl: 'https://photos.example.com', enabled: false });
    for (const publicUrl of ['javascript://x', 'ftp://example.com', 'https://a:b@example.com', 'https://example.com/?x=1', 'not a url']) {
      expect((await send('PUT', '/shares/settings', { publicUrl })).status, publicUrl).toBe(422);
    }
  });

  it('limits a new public name to share pages, but not a home one or the one in use', async () => {
    process.env.NEBULIS_SHARING = '';
    const save = async (body: object) => (await send('PUT', '/shares/settings', body)).json.data;
    expect(await save({ publicUrl: 'share.example.com' })).toMatchObject({ shareOnly: true });
    for (const publicUrl of ['http://192.168.1.10:8080', 'http://nebulis.local', 'http://127.0.0.1:1']) {
      expect(await save({ publicUrl }), publicUrl).toMatchObject({ shareOnly: false });
    }
    // Turning the limit on for the address this request came in by would lock the caller out.
    const locked = await send('PUT', '/shares/settings', { shareOnly: true });
    expect(locked.status).toBe(422);
    expect(locked.json.error?.message).toMatch(/using this address/);
  });

  it('builds each link from the public address in force now', async () => {
    const album = createAlbum({ imageIds: ['a'] });
    createShareLink({ albumId: album.id, token: encrypt('tok'), expiresAt: Date.now() + 86_400_000 });
    const url = async () => ((await send('GET', '/shares')).json.data as Array<{ url: string }>)[0].url;

    // The test reaches the server on loopback, so the link names the network address when the machine has one.
    expect(await url()).toBe(`${shareBaseUrl('http', new URL(baseUrl).host)}/s/tok`);
    setShareSettings({ publicUrl: 'https://photos.example.com/astro' });
    expect(await url()).toBe('https://photos.example.com/astro/s/tok');
  });

  it('takes only the offered lifetimes when updating a page', async () => {
    const bad = await send('POST', '/shares/missing/update', { lifetimeDays: 5 });
    expect(bad.status).toBe(422);
    for (const body of [{}, { lifetimeDays: 90 }]) expect((await send('POST', '/shares/missing/update', body)).status).toBe(404);
  });

  it('refuses publishing without a known album or any picture', async () => {
    process.env.NEBULIS_SHARING = '';
    setShareSettings({ enabled: true });
    const missing = await send('POST', '/shares', { albumId: 'missing', lifetimeDays: 30 });
    expect(missing.status).toBe(404);
    expect(missing.json.error?.code).toBe('NOT_FOUND');

    const empty = createAlbum({});
    const noPictures = await send('POST', '/shares', { albumId: empty.id, lifetimeDays: 30 });
    expect(noPictures.status).toBe(422);
    expect(noPictures.json.error?.message).toMatch(/at least one picture/i);
  });
});

describe('the address in a link', () => {
  const lan = () => '192.168.1.20';

  it('names the server on the network when the owner is on the server itself', () => {
    expect(shareBaseUrl('http', 'localhost:3002', lan)).toBe('http://192.168.1.20:3002');
    expect(shareBaseUrl('http', '127.0.0.1', lan)).toBe('http://192.168.1.20');
    expect(shareBaseUrl('http', '[::1]:8080', lan)).toBe('http://192.168.1.20:8080');
  });

  it('keeps any other address, and loopback when there is no network address', () => {
    expect(shareBaseUrl('http', 'nebulis.local:8080', lan)).toBe('http://nebulis.local:8080');
    expect(shareBaseUrl('http', 'localhost:3002', () => null)).toBe('http://localhost:3002');
  });

  it('uses the public address over both', () => {
    setShareSettings({ publicUrl: 'https://photos.example.com' });
    expect(shareBaseUrl('http', 'localhost:3002', lan)).toBe('https://photos.example.com');
  });
});

describe('an album\'s pictures', () => {
  const stack = 'Stacked_40_M 42_10.0s_LP_20261203-220000.jpg';

  beforeEach(() => {
    const dir = path.join(getLibraryDir(), 'M42');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, stack), 'stack bytes');
  });

  it('come with the name of their object and their library path', async () => {
    const [picture] = objectSharePictures('M42');
    // The id the gallery listing gives a stack is the one an album resolves.
    expect(picture.id).toBe(stackAlbumId(`M42/${stack}`, 'M42'));
    const album = createAlbum({ imageIds: [picture.id] });
    const detail = (await send('GET', `/albums/${album.id}`)).json.data as { images: Array<{ objectName: string; path: string }> };
    expect(detail.images[0]).toMatchObject({ path: `M42/${stack}` });
    expect(detail.images[0].objectName).toMatch(/Orion/);
  });

  it('download as one ZIP named after the album', async () => {
    const [picture] = objectSharePictures('M42');
    const album = createAlbum({ title: 'Winter: Orion/2026', imageIds: [picture.id] });
    const res = await fetch(`${baseUrl}/albums/${album.id}/download`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toContain('Winter Orion 2026.zip');
    const zip = Buffer.from(await res.arrayBuffer());
    expect(zip.subarray(0, 2).toString()).toBe('PK');
    expect(zip.includes(`Winter Orion 2026/01 ${stack}`)).toBe(true);
    expect(zip.includes('stack bytes')).toBe(true);
  });

  it('has nothing to download when empty or unknown', async () => {
    const album = createAlbum({});
    for (const id of [album.id, 'missing']) expect((await send('GET', `/albums/${id}/download`)).status).toBe(404);
  });
});
