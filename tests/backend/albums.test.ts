import { describe, it, expect, afterAll, beforeAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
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

  it('makes, reorders and deletes an album through its routes', async () => {
    const admin = routeApp(albumsRouter, '/albums');
    const created = await request(admin).post('/albums').send({ title: 'Cygnus 2026', description: 'A summer in Cygnus.', imageIds: [ids[0], ids[1]] });
    expect(created.status).toBe(201);
    expect(created.body.data.images.map((i: { title: string }) => i.title)).toEqual(['SHO final', 'HOO']);
    const albumId = created.body.data.id as string;
    const moved = await request(admin).put(`/albums/${albumId}`).send({ imageIds: [ids[1], ids[0]] });
    expect(moved.body.data.imageIds).toEqual([ids[1], ids[0]]);
    expect((await request(admin).get('/albums')).body.data.map((a: { id: string }) => a.id)).toContain(albumId);
    expect((await request(admin).delete(`/albums/${albumId}`)).status).toBe(200);
    expect(getAlbum(albumId)).toBeNull();
    expect(db.prepare<[string], { n: number }>('SELECT COUNT(*) AS n FROM albumItems WHERE albumId = ?').get(albumId)?.n).toBe(0);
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
