// Smart albums: what a set of rules picks, and that a published page never changes because a new picture matched.
import fs from 'fs';
import path from 'path';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Its own data folder: files that run before this one in the same worker can leave pictures (a telescope stack of M42)
// in the shared library, and a smart album with no rules would take them in. Nested under <repo>/.test-tmp.
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(root, 'nebulis-smart-albums-'));
  process.env.DATA_DIR = dir;
  return dir;
});
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import db from '../../server/lib/db';
import { decrypt } from '../../server/lib/crypto/secretBox';
import { getLibraryDir } from '../../server/lib/libraryPath';
import { shareDir } from '../../server/lib/share/files';
import { matchSmartPictures, type SmartCandidate } from '../../server/lib/share/smartAlbums';
import { AlbumRulesSchema, type AlbumRules } from '../../server/lib/share/schemas';
import { getShareLink, setShareSettings } from '../../server/lib/share/store';
import { albumsRouter } from '../../server/routes/albums';
import { sharesRouter } from '../../server/routes/shares';

const rules = (patch: Partial<AlbumRules> = {}): AlbumRules => ({ ...AlbumRulesSchema.parse({}), ...patch });

describe('matchSmartPictures', () => {
  const pic = (id: string, patch: Partial<SmartCandidate> = {}): SmartCandidate => ({
    id, objectId: 'M31', type: 'Galaxy', catalogId: 'M31', processed: true, favorite: false, frames: 0, taken: '2026-06-01', ...patch,
  });
  const all = [
    pic('andromeda', { taken: '2026-06-03' }),
    pic('orion', { objectId: 'M42', catalogId: 'M42', type: 'Emission Nebula', taken: '2025-01-10' }),
    pic('pleiades', { objectId: 'M45', catalogId: 'M45', type: 'Open Cluster', processed: false, taken: '2026-11-20' }),
    pic('california', { objectId: 'NGC1499', catalogId: 'NGC1499', type: 'Emission Nebula', favorite: true, taken: '2026-02-02' }),
    pic('horsehead', { objectId: 'IC434', catalogId: 'IC434', type: 'Dark Nebula', taken: '2026-03-03' }),
    pic('cave', { objectId: 'Sh2-155', catalogId: 'Sh2-155', type: 'HII Region', taken: '2026-04-04' }),
    pic('moon', { objectId: 'Moon', catalogId: 'Moon', type: 'Moon', taken: '2026-05-05' }),
  ];

  it('takes everything, newest first, with no rules set', () => {
    expect(matchSmartPictures(all, rules())).toEqual(['pleiades', 'andromeda', 'moon', 'cave', 'horsehead', 'california', 'orion']);
  });

  it.each([
    ['galaxies', ['andromeda']],
    ['nebulae', ['horsehead', 'california', 'orion']],
    ['clusters', ['pleiades']],
    ['other', ['moon', 'cave']],
  ] as const)('keeps %s by type', (type, expected) => {
    expect(matchSmartPictures(all, rules({ type }))).toEqual(expected);
  });

  it.each([
    ['messier', ['pleiades', 'andromeda', 'orion']],
    ['ngc', ['california']],
    ['ic', ['horsehead']],
    ['sharpless', ['cave']],
  ] as const)('keeps the %s catalog', (catalog, expected) => {
    expect(matchSmartPictures(all, rules({ catalog }))).toEqual(expected);
  });

  it('knows a Caldwell object by its NGC number', () => {
    // C14 is NGC869, the Double Cluster.
    expect(matchSmartPictures([pic('double', { catalogId: 'NGC869' }), pic('andromeda')], rules({ catalog: 'caldwell' }))).toEqual(['double']);
  });

  it('keeps a year', () => {
    expect(matchSmartPictures(all, rules({ year: 2025 }))).toEqual(['orion']);
  });

  it('keeps favorites, and processed pictures', () => {
    expect(matchSmartPictures(all, rules({ favorites: true }))).toEqual(['california']);
    expect(matchSmartPictures(all, rules({ processed: true }))).not.toContain('pleiades');
  });

  it('applies rules together', () => {
    expect(matchSmartPictures(all, rules({ type: 'nebulae', year: 2026, processed: true, catalog: 'ngc' }))).toEqual(['california']);
  });

  it('takes one picture per object: a favorite, else a processed one, else the newest', () => {
    const several = [
      pic('a-new-stack', { processed: false, taken: '2026-09-09' }),
      pic('a-processed', { taken: '2026-05-05' }),
      pic('a-favorite', { processed: false, favorite: true, taken: '2026-01-01' }),
      pic('b-old', { objectId: 'M33', catalogId: 'M33', processed: false, taken: '2026-02-01' }),
      pic('b-new', { objectId: 'M33', catalogId: 'M33', processed: false, taken: '2026-08-01' }),
      pic('c-stack', { objectId: 'M51', catalogId: 'M51', processed: false, taken: '2026-10-01' }),
      pic('c-processed', { objectId: 'M51', catalogId: 'M51', taken: '2026-03-01' }),
    ];
    expect(matchSmartPictures(several, rules({ bestPerObject: true }))).toEqual(['b-new', 'c-processed', 'a-favorite']);
  });

  it('stops at 100', () => {
    expect(matchSmartPictures(Array.from({ length: 130 }, (_, i) => pic(`p${i}`)), rules())).toHaveLength(100);
  });

  it('is empty when nothing matches', () => {
    expect(matchSmartPictures(all, rules({ year: 1999 }))).toEqual([]);
  });
});

describe('smart album routes', () => {
  let server: http.Server;
  let baseUrl = '';
  const OBJECT = 'M42';

  function addPicture(id: string, date: string) {
    const dir = path.join(getLibraryDir(), OBJECT, 'processed');
    fs.mkdirSync(dir, { recursive: true });
    db.prepare(`INSERT OR REPLACE INTO sessionProcessedImages
        (id, objectId, date, filename, originalName, title, notes, size, mimeType, uploadedAt, runId, source)
        VALUES (?, ?, ?, 'smart.jpg', 'smart.jpg', ?, '', 1, 'image/jpeg', ?, NULL, 'user')`)
      .run(id, OBJECT, date, id, `${date}T22:00:00Z`);
  }

  beforeAll(async () => {
    const dir = path.join(getLibraryDir(), OBJECT, 'processed');
    fs.mkdirSync(dir, { recursive: true });
    await sharp({ create: { width: 600, height: 400, channels: 3, background: { r: 10, g: 20, b: 30 } } }).jpeg().toFile(path.join(dir, 'smart.jpg'));
    db.prepare(`INSERT OR REPLACE INTO libraryObjects (objectId, folderName, lastImport, objectName, catalogId, objectType) VALUES (?, ?, '', 'Orion Nebula', ?, 'Emission Nebula')`).run(OBJECT, OBJECT, OBJECT);
    const app = express();
    app.use(express.json());
    app.use(apiEnvelope);
    app.use((req, _res, next) => {
      req.id = 'smart-test';
      req.userId = 'u1';
      req.userRole = 'admin';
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
    setShareSettings({ enabled: false, publicUrl: '' });
    fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  });

  beforeEach(() => {
    for (const table of ['shareLinks', 'albumImages', 'albums', 'sessionProcessedImages']) db.prepare(`DELETE FROM ${table}`).run();
    addPicture('smart-old', '2025-12-01');
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function send(method: string, at: string, body?: unknown): Promise<{ status: number; data: any }> {
    const res = await fetch(`${baseUrl}${at}`, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: ((await res.json()) as { data?: unknown }).data };
  }

  it('holds whatever matches its rules now', async () => {
    const created = await send('POST', '/albums', { title: 'All of it', rules: {} });
    expect(created.status).toBe(200);
    expect(created.data).toMatchObject({ rules: rules(), imageIds: ['smart-old'], coverImageId: 'smart-old' });

    addPicture('smart-new', '2026-12-10');
    const read = await send('GET', `/albums/${created.data.id}`);
    expect(read.data.imageIds).toEqual(['smart-new', 'smart-old']);
    expect(read.data.coverImageId).toBe('smart-new');
    expect((await send('GET', '/albums')).data).toMatchObject([{ id: created.data.id, imageCount: 2, coverImageId: 'smart-new' }]);
  });

  it('changes its rules, and nothing sets its pictures by hand', async () => {
    const { data } = await send('POST', '/albums', { rules: {} });
    expect((await send('PATCH', `/albums/${data.id}`, { rules: { year: 1999 } })).data).toMatchObject({ rules: rules({ year: 1999 }), imageIds: [] });
    expect((await send('PATCH', `/albums/${data.id}`, { imageIds: ['smart-old'] })).status).toBe(422);
    expect((await send('PATCH', `/albums/${data.id}`, { coverImageId: 'smart-old' })).status).toBe(422);
    expect((await send('PATCH', `/albums/${data.id}`, { title: 'Renamed', rules: null })).data).toMatchObject({ title: 'Renamed', rules: rules({ year: 1999 }) });
  });

  it('does not turn an album of chosen pictures into a smart one', async () => {
    const { data } = await send('POST', '/albums', { imageIds: ['smart-old'] });
    expect(data.rules).toBeNull();
    expect((await send('PATCH', `/albums/${data.id}`, { rules: {} })).status).toBe(422);
  });

  it('refuses rules it does not know', async () => {
    expect((await send('POST', '/albums', { rules: { type: 'comets' } })).status).toBe(422);
  });

  it('counts what rules would hold before the album exists', async () => {
    expect((await send('POST', '/albums/smart-preview', { rules: {} })).data).toEqual({ count: 1 });
    expect((await send('POST', '/albums/smart-preview', { rules: { type: 'galaxies' } })).data).toEqual({ count: 0 });
  });

  it('leaves the published page alone when a new picture matches, and says there are changes', async () => {
    setShareSettings({ enabled: true, publicUrl: '' });
    const { data: album } = await send('POST', '/albums', { title: 'All of it', rules: {} });
    const link = await send('POST', '/shares', { albumId: album.id, lifetimeDays: 7 });
    expect(link.status).toBe(200);
    expect(link.data.changed).toBe(false);

    const manifest = () => {
      const token = decrypt(getShareLink(link.data.id)!.token);
      return (JSON.parse(fs.readFileSync(path.join(shareDir(token), 'share.json'), 'utf8')) as { manifest: { images: unknown[] } }).manifest.images.length;
    };
    addPicture('smart-new', '2026-12-10');
    const listed = await send('GET', '/shares');
    expect(listed.data).toMatchObject([{ id: link.data.id, changed: true }]);
    expect(manifest()).toBe(1);

    const published = await send('POST', `/shares/${link.data.id}/update`, {});
    expect(published.data.changed).toBe(false);
    expect(manifest()).toBe(2);
    await send('DELETE', `/shares/${link.data.id}`);
  }, 30_000);
});
