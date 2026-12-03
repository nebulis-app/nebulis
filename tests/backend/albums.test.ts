import { describe, it, expect, afterAll, beforeAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import request from 'supertest';
import sharp from 'sharp';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-albums-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import db from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { addProcessedImage } from '../../server/lib/library/processed';
import { stmts } from '../../server/lib/library/objects';
import { addToAlbum, AlbumError, createAlbum, deleteAlbum, getAlbum, updateAlbum } from '../../server/lib/share/albums';
import { albumsRouter } from '../../server/routes/albums';
import { sharesRouter } from '../../server/routes/shares';
import { sharePublicRouter } from '../../server/routes/sharePublic';
import { routeApp } from './helpers/routeApp';

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

const SECRET_NAME = 'Jeanne-backyard-private.jpg';
const ids: string[] = [];

async function image(objectId: string, name: string, title: string): Promise<string> {
  stmts.upsertObject.run(objectId, objectId, 0, new Date().toISOString(), 0, null, objectId, name, 'Emission Nebula', 'Cygnus', null, null, null, null, null);
  fs.mkdirSync(path.join(LIBRARY_DIR, objectId), { recursive: true });
  const src = path.join(os.tmpdir(), `album-src-${objectId}-${Date.now()}.jpg`);
  await sharp({ create: { width: 1600, height: 1000, channels: 3, background: { r: 30, g: 20, b: 50 } } }).jpeg().toFile(src);
  return addProcessedImage(objectId, null, src, SECRET_NAME, 'image/jpeg', title, '').id;
}

function publicApp() {
  const app = express();
  app.use('/s', sharePublicRouter);
  return app;
}

const binary = (res: NodeJS.ReadableStream & { on: (e: string, f: (c?: Buffer) => void) => void }, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c?: Buffer) => { if (c) chunks.push(c); });
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

beforeAll(async () => {
  ids.push(await image('NGC6888', 'Crescent Nebula', 'SHO final'));
  ids.push(await image('NGC7000', 'North America Nebula', 'HOO'));
  ids.push(await image('IC1396', 'Elephant Trunk', 'Ha'));
});

describe('albums', () => {
  it('keeps images once, in order, with a cover that must be in the album', () => {
    const album = createAlbum({ title: '  Cygnus 2026 ', description: 'Summer', imageIds: [ids[1]!, ids[0]!, ids[1]!], coverImageId: ids[2]! });
    expect(album.title).toBe('Cygnus 2026');
    expect(album.imageIds).toEqual([ids[1], ids[0]]);
    expect(album.coverImageId).toBeNull();
    const reordered = updateAlbum(album.id, { imageIds: [ids[0]!, ids[1]!], coverImageId: ids[1]! });
    expect(reordered.imageIds).toEqual([ids[0], ids[1]]);
    expect(reordered.coverImageId).toBe(ids[1]);
    expect(addToAlbum(album.id, ids[2]!).imageIds).toEqual([ids[0], ids[1], ids[2]]);
    expect(addToAlbum(album.id, ids[2]!).imageIds).toHaveLength(3);
    // Dropping the cover's image drops the cover.
    expect(updateAlbum(album.id, { imageIds: [ids[0]!] }).coverImageId).toBeNull();
    expect(() => createAlbum({ title: ' ' })).toThrow(AlbumError);
    expect(() => createAlbum({ title: 'X', imageIds: ['nope'] })).toThrow(AlbumError);
    deleteAlbum(album.id);
  });

  it('shares a gallery and a page per image, by place, and nothing else', async () => {
    const admin = routeApp(albumsRouter, '/albums');
    const created = await request(admin).post('/albums').send({ title: 'Cygnus 2026', description: 'A summer in Cygnus.', imageIds: [ids[0], ids[1]] });
    expect(created.status).toBe(201);
    expect(created.body.data.images.map((i: { title: string }) => i.title)).toEqual(['SHO final', 'HOO']);
    const albumId = created.body.data.id as string;

    const shares = routeApp(sharesRouter, '/shares');
    expect((await request(shares).post('/shares').send({ blocks: [], imageSize: 'screen' })).status).toBe(400);
    const share = await request(shares).post('/shares').send({ albumId, blocks: ['acquisition', 'about'], imageSize: 'screen', note: 'Two targets.' });
    expect(share.status).toBe(201);
    expect(share.body.data).toMatchObject({ albumId, imageCount: 2, displayTitle: 'Cygnus 2026', albumTitle: 'Cygnus 2026', status: 'active' });
    const link = share.body.data.path as string;

    const gallery = await request(publicApp()).get(link);
    expect(gallery.status).toBe(200);
    expect(gallery.headers['content-security-policy']).toContain("default-src 'none'");
    const html = gallery.text;
    expect(html).toContain('<h1>Cygnus 2026</h1>');
    expect(html).toContain('A summer in Cygnus.');
    expect(html).toContain('Two targets.');
    expect(html.indexOf('SHO final')).toBeLessThan(html.indexOf('HOO'));
    expect(html).toContain(`href="${link}/i/1"`);
    expect(html).toContain(`src="${link}/i/2/thumb.jpg"`);
    expect(html).toContain('2 images');
    for (const secret of [SECRET_NAME, ids[0]!, ids[1]!, 'processed/']) expect(html, secret).not.toContain(secret);

    const first = await request(publicApp()).get(`${link}/i/1`);
    expect(first.status).toBe(200);
    expect(first.text).toContain('1 of 2');
    expect(first.text).toContain(`href="${link}/i/2" rel="next"`);
    expect(first.text).toContain(`href="${link}"`);
    expect(first.text).toContain('Crescent Nebula');
    // The gallery's note is the gallery's; each image keeps its own title.
    expect(first.text).not.toContain('Two targets.');
    expect(first.text).not.toContain(ids[0]!);

    // A language picked by the visitor stays on the links.
    const fr = await request(publicApp()).get(`${link}/i/2?lang=fr`);
    expect(fr.text).toContain('2 sur 2');
    expect(fr.text).toContain(`href="${link}?lang=fr"`);
    expect(fr.text).toContain(`href="${link}/i/1?lang=fr" rel="prev"`);

    for (const bad of ['/i/0', '/i/3', '/i/x', '/image.jpg', '/i/3/image.jpg']) {
      expect((await request(publicApp()).get(`${link}${bad}`)).status, bad).toBe(404);
    }
    const thumb = await request(publicApp()).get(`${link}/i/2/thumb.jpg`).buffer(true).parse(binary);
    expect(thumb.status).toBe(200);
    expect((await sharp(thumb.body as Buffer).metadata()).width).toBe(720);
    expect((await request(publicApp()).get(`${link}/card.jpg`)).status).toBe(200);

    // The static gallery: the grid, a page per image, their pictures and thumbnails.
    const zip = await request(shares).get(`/shares/${share.body.data.id}/export`).buffer(true).parse(binary);
    expect(zip.status).toBe(200);
    const bytes = zip.body as Buffer;
    for (const name of ['index.html', '1.html', '2.html', 'images/1.jpg', 'thumbs/2.jpg', 'fonts/inter-latin-400-normal.woff2']) {
      expect(bytes.includes(Buffer.from(name)), name).toBe(true);
    }

    // An image taken out of the album is out of its link at once.
    await request(admin).put(`/albums/${albumId}`).send({ imageIds: [ids[1]] });
    expect((await request(publicApp()).get(`${link}/i/2`)).status).toBe(404);
    // An album down to one image is that image's page.
    expect((await request(publicApp()).get(`${link}/i/1`)).text).not.toContain('class="gnav"');
    expect((await request(publicApp()).get(link)).text).toContain('HOO');

    // Revoked, then deleted with its album: every route answers 404.
    await request(shares).post(`/shares/${share.body.data.id}/revoke`);
    expect((await request(publicApp()).get(`${link}/i/1`)).status).toBe(404);
    expect((await request(admin).delete(`/albums/${albumId}`)).status).toBe(200);
    expect(getAlbum(albumId)).toBeNull();
    expect(db.prepare<[string], { n: number }>("SELECT COUNT(*) AS n FROM shares WHERE albumId = ?").get(albumId)?.n).toBe(0);
  });

  it('opens an album of one as its image page, with the link title and note', async () => {
    const album = createAlbum({ title: 'Crescent Nebula', imageIds: [ids[0]!] });
    const shares = routeApp(sharesRouter, '/shares');
    const link = (await request(shares).post('/shares').send({ albumId: album.id, blocks: [], imageSize: 'full', title: 'The Crescent', note: 'First light.' })).body.data.path as string;
    const page = await request(publicApp()).get(link);
    expect(page.status).toBe(200);
    expect(page.text).toContain('<h1>The Crescent</h1>');
    expect(page.text).toContain('First light.');
    expect(page.text).not.toContain('class="gnav"');
    expect(page.text).not.toContain('class="ggrid"');
    expect(page.text).toContain(`src="${link}/i/1/image.jpg"`);
    expect(page.text).toContain(`href="${link}/i/1/image.jpg?download=1"`);
    expect((await request(publicApp()).get(`${link}/card.jpg`)).status).toBe(200);
  });

  it('adds one image from the viewer, and refuses what is not a processed image', async () => {
    const admin = routeApp(albumsRouter, '/albums');
    const album = (await request(admin).post('/albums').send({ title: 'Best of' })).body.data;
    const added = await request(admin).post(`/albums/${album.id}/images`).send({ processedImageId: ids[2] });
    expect(added.body.data.imageIds).toEqual([ids[2]]);
    expect((await request(admin).post(`/albums/${album.id}/images`).send({ processedImageId: 'nope' })).status).toBe(422);
    expect((await request(admin).post('/albums/nope/images').send({ processedImageId: ids[2] })).status).toBe(404);
  });
});
