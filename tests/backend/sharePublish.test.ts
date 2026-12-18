// The whole path: a picture in the library becomes a link under /s, and
// revoking the link takes it away again.
import fs from 'fs';
import express from 'express';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import path from 'path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decrypt } from '../../server/lib/crypto/secretBox';
import db from '../../server/lib/db';
import { getLibraryDir } from '../../server/lib/libraryPath';
import { shareDir } from '../../server/lib/share/files';
import { createShareApp } from '../../server/lib/share/publicPages';
import { publishSharedAlbum, revokeSharedAlbum, updateSharedAlbum } from '../../server/lib/share/publish';
import { createAlbum, setShareSettings, updateAlbum } from '../../server/lib/share/store';

const OBJECT = 'M42';
let server: Server;
let base = '';

beforeAll(async () => {
  const dir = path.join(getLibraryDir(), OBJECT, 'processed');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'stack.jpg');
  await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 10, g: 20, b: 30 } } }).jpeg().toFile(file);
  db.prepare('DELETE FROM sessionProcessedImages WHERE id = ?').run('publish-test');
  db.prepare(`INSERT INTO sessionProcessedImages
      (id, objectId, date, filename, originalName, title, notes, size, mimeType, uploadedAt, runId, source)
      VALUES ('publish-test', ?, '2026-12-01', 'stack.jpg', 'stack.jpg', 'Orion', '', ?, 'image/jpeg', ?, NULL, 'user')`)
    .run(OBJECT, fs.statSync(file).size, new Date().toISOString());
  server = express().use('/s', createShareApp()).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  setShareSettings({ enabled: false, publicUrl: '' });
});

describe('publishing a share link', () => {
  it('serves a published album until it is revoked', async () => {
    setShareSettings({ enabled: true, publicUrl: '' });

    const album = createAlbum({ title: 'Winter', imageIds: ['publish-test'] });
    const link = await publishSharedAlbum({ albumId: album.id, lifetimeDays: 7, lang: 'en', fullSize: true });
    const token = decrypt(link.token);
    const url = `${base}/s/${token}`;

    expect(await (await fetch(url)).text()).toContain('Winter');
    for (const file of ['image.jpg', 'thumb.jpg', 'card.jpg', 'full.jpg']) {
      const res = await fetch(`${url}/i/1/${file}`);
      expect(res.headers.get('content-type'), file).toBe('image/jpeg');
    }

    updateAlbum(album.id, { title: 'Spring' });
    await updateSharedAlbum(link.id);
    expect(await (await fetch(url)).text()).toContain('Spring');

    await revokeSharedAlbum(link.id);
    expect((await fetch(url)).status).toBe(404);
    expect(fs.existsSync(shareDir(token))).toBe(false);
  });

  it('publishes only the first 15 pictures of a bigger album, in album order', async () => {
    setShareSettings({ enabled: true, publicUrl: '' });
    const ids = Array.from({ length: 20 }, (_, i) => `publish-many-${i}`);
    const insert = db.prepare(`INSERT OR REPLACE INTO sessionProcessedImages
        (id, objectId, date, filename, originalName, title, notes, size, mimeType, uploadedAt, runId, source)
        VALUES (?, ?, '2026-12-01', 'stack.jpg', 'stack.jpg', ?, '', 1, 'image/jpeg', ?, NULL, 'user')`);
    ids.forEach((id, i) => insert.run(id, OBJECT, `Picture ${i}`, new Date().toISOString()));
    // The cover is past the fifteenth, so the page falls back to its first picture.
    const album = createAlbum({ title: 'Big', imageIds: ids, coverImageId: ids[17] });
    const link = await publishSharedAlbum({ albumId: album.id, lifetimeDays: 7, lang: 'en' });
    const token = decrypt(link.token);
    try {
      const { manifest } = JSON.parse(fs.readFileSync(path.join(shareDir(token), 'share.json'), 'utf8')) as { manifest: { cover: number; images: { title: string }[] } };
      expect(manifest.images.map(image => image.title)).toEqual(ids.slice(0, 15).map((_, i) => `Picture ${i}`));
      expect(manifest.cover).toBe(0);
    } finally {
      await revokeSharedAlbum(link.id);
      for (const id of ids) db.prepare('DELETE FROM sessionProcessedImages WHERE id = ?').run(id);
    }
  }, 30_000);

  it('holds 100 pictures and no more', () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);
    expect(createAlbum({ imageIds: ids(100) }).imageIds).toHaveLength(100);
    expect(() => createAlbum({ imageIds: ids(101) })).toThrow('at most 100');
  });
});
