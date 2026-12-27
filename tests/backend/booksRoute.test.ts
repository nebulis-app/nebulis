import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

// Redirect DATA_DIR to a temp dir before any server module loads (db.ts captures it at import time).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-booksroute-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { getLibraryDir } from '../../server/lib/libraryPath';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { booksRouter } from '../../server/routes/books';
import db from '../../server/lib/db';
import { newDesign, withObject } from '../../src/lib/bookDesign';

let server: http.Server;
let baseUrl: string;
let role = 'admin';

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => {
    req.id = 'test-request';
    req.userId = 'test-user';
    req.userRole = role as typeof req.userRole;
    next();
  });
  app.use('/', booksRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  role = 'admin';
  db.prepare('DELETE FROM books').run();
});

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

describe('books routes', () => {
  it('saves a book from a title alone, with the defaults', async () => {
    const { status, body } = await call('POST', '/', { title: 'Messier' });
    expect(status).toBe(200);
    expect(body.data).toMatchObject({
      title: 'Messier', subtitle: null, introduction: null, coverObjectId: null, coverImageId: null,
      objectIds: [], order: 'manual', index: 'constellation', paper: 'a4', tone: 'light',
      parts: ['picture', 'about', 'work', 'notes'], chapterLayout: 'picture',
    });
    expect(typeof body.data.id).toBe('string');
  });

  it('keeps the order given, drops repeats and blank text', async () => {
    const { body } = await call('POST', '/', { title: 'x', objectIds: ['b', 'a', 'b'], subtitle: '  ', introduction: null });
    expect(body.data.objectIds).toEqual(['b', 'a']);
    expect(body.data.subtitle).toBeNull();
  });

  it('lists and reads books back', async () => {
    const created = (await call('POST', '/', { title: 'One' })).body.data;
    expect((await call('GET', '/')).body.data.map((b: { id: string }) => b.id)).toEqual([created.id]);
    expect((await call('GET', `/${created.id}`)).body.data.title).toBe('One');
    expect((await call('GET', '/nope')).status).toBe(404);
  });

  it('PATCH keeps fields left out and clears fields sent as null', async () => {
    const id = (await call('POST', '/', {
      title: 'x', subtitle: 'sub', tone: 'dark', coverObjectId: 'a', coverImageId: 'a.jpg', objectIds: ['a'],
    })).body.data.id;
    const { body } = await call('PATCH', `/${id}`, { subtitle: null, tone: null, objectIds: ['a', 'c'] });
    expect(body.data).toMatchObject({
      title: 'x', subtitle: null, tone: 'light', coverObjectId: 'a', coverImageId: 'a.jpg', objectIds: ['a', 'c'],
    });
  });

  it('a new cover object drops the picture picked for the old one', async () => {
    const id = (await call('POST', '/', { title: 'x', coverObjectId: 'a', coverImageId: 'a.jpg' })).body.data.id;
    expect((await call('PATCH', `/${id}`, { coverObjectId: 'b' })).body.data.coverImageId).toBeNull();
    expect((await call('PATCH', `/${id}`, { coverObjectId: 'c', coverImageId: 'c.jpg' })).body.data.coverImageId).toBe('c.jpg');
    expect((await call('PATCH', `/${id}`, { coverObjectId: null })).body.data.coverImageId).toBeNull();
  });

  it('refuses an invalid body with 422 and an unknown book with 404', async () => {
    expect((await call('POST', '/', { title: '' })).status).toBe(422);
    expect((await call('PATCH', '/nope', { title: 'y' })).status).toBe(404);
    const id = (await call('POST', '/', { title: 'x' })).body.data.id;
    expect((await call('PATCH', `/${id}`, { paper: 'a3' })).status).toBe(422);
  });

  it('deletes a book', async () => {
    const id = (await call('POST', '/', { title: 'x' })).body.data.id;
    expect((await call('DELETE', `/${id}`)).body.data).toEqual({ deleted: true });
    expect((await call('DELETE', `/${id}`)).status).toBe(404);
  });

  it('saves the album a book was made from and the picture for each object', async () => {
    const pictures = { M31: 'img-1', M42: 'M42/stack.jpg' };
    const created = (await call('POST', '/', { title: 'x', albumId: 'a1', objectIds: ['M31', 'M42'], objectImageIds: pictures })).body.data;
    expect(created).toMatchObject({ albumId: 'a1', objectImageIds: pictures });
    expect((await call('GET', `/${created.id}`)).body.data).toMatchObject({ albumId: 'a1', objectImageIds: pictures });
  });

  it('defaults to no album and no picked pictures', async () => {
    expect((await call('POST', '/', { title: 'x' })).body.data).toMatchObject({ albumId: null, objectImageIds: {} });
  });

  it('PATCH keeps album and pictures when left out and clears them on null', async () => {
    const id = (await call('POST', '/', { title: 'x', albumId: 'a1', objectIds: ['M31'], objectImageIds: { M31: 'img-1' } })).body.data.id;
    expect((await call('PATCH', `/${id}`, { title: 'y' })).body.data).toMatchObject({ albumId: 'a1', objectImageIds: { M31: 'img-1' } });
    expect((await call('PATCH', `/${id}`, { albumId: null, objectImageIds: null })).body.data).toMatchObject({ albumId: null, objectImageIds: {} });
  });

  it('drops picked pictures of objects that are not in the book', async () => {
    const created = (await call('POST', '/', { title: 'x', objectIds: ['M31'], objectImageIds: { M31: 'a', M42: 'b' } })).body.data;
    expect(created.objectImageIds).toEqual({ M31: 'a' });
    const patched = (await call('PATCH', `/${created.id}`, { objectIds: ['M42'] })).body.data;
    expect(patched.objectImageIds).toEqual({});
  });

  it('prints one picture per object unless told otherwise', async () => {
    expect((await call('POST', '/', { title: 'x' })).body.data).toMatchObject({ picturesPerObject: 1, objectPictureIds: {} });
  });

  it('saves how many pictures a chapter prints and which, for objects in the book', async () => {
    const created = (await call('POST', '/', { title: 'x', objectIds: ['M31'], picturesPerObject: 0, objectPictureIds: { M31: ['a', 'b'], M42: ['c'] } })).body.data;
    expect(created).toMatchObject({ picturesPerObject: 0, objectPictureIds: { M31: ['a', 'b'] } });
    expect((await call('PATCH', `/${created.id}`, { title: 'y' })).body.data).toMatchObject({ picturesPerObject: 0, objectPictureIds: { M31: ['a', 'b'] } });
    expect((await call('PATCH', `/${created.id}`, { picturesPerObject: null, objectPictureIds: null })).body.data).toMatchObject({ picturesPerObject: 1, objectPictureIds: {} });
  });

  it('lays pictures out stacked unless told otherwise, and keeps the choice', async () => {
    expect((await call('POST', '/', { title: 'x' })).body.data).toMatchObject({ pictureLayout: 'stacked' });
    const created = (await call('POST', '/', { title: 'x', pictureLayout: 'mosaic' })).body.data;
    expect(created).toMatchObject({ pictureLayout: 'mosaic' });
    expect((await call('PATCH', `/${created.id}`, { title: 'y' })).body.data).toMatchObject({ pictureLayout: 'mosaic' });
    // Sent as null (web, Android) or left out (Swift), it puts the default back or keeps it.
    expect((await call('PATCH', `/${created.id}`, { pictureLayout: null })).body.data).toMatchObject({ pictureLayout: 'stacked' });
    expect((await call('POST', '/', { title: 'x', pictureLayout: null })).body.data).toMatchObject({ pictureLayout: 'stacked' });
  });

  it('refuses a layout it does not know', async () => {
    expect((await call('POST', '/', { title: 'x', pictureLayout: 'carousel' })).status).toBe(422);
  });

  it('opens each chapter of a new book with its picture, and keeps the chapter layout asked for', async () => {
    expect((await call('POST', '/', { title: 'x' })).body.data).toMatchObject({ chapterLayout: 'picture' });
    const created = (await call('POST', '/', { title: 'x', chapterLayout: 'detailed' })).body.data;
    expect(created).toMatchObject({ chapterLayout: 'detailed' });
    expect((await call('PATCH', `/${created.id}`, { title: 'y' })).body.data).toMatchObject({ chapterLayout: 'detailed' });
    expect((await call('PATCH', `/${created.id}`, { chapterLayout: null })).body.data).toMatchObject({ chapterLayout: 'picture' });
    expect((await call('POST', '/', { title: 'x', chapterLayout: 'poster' })).status).toBe(422);
  });

  it('refuses more than 12 as a number of pictures', async () => {
    expect((await call('POST', '/', { title: 'x', picturesPerObject: 13 })).status).toBe(422);
  });

  it('keeps a design, drops what it sets for objects not in the book, and has none for a book saved without', async () => {
    const plain = (await call('POST', '/', { title: 'Old' })).body.data;
    expect(plain.design).toBeNull();
    const design = withObject(withObject(newDesign('photo'), 'M31', { layout: 'grid', frames: { p: { x: 10, y: 20, zoom: 2, turn: 90 } } }), 'gone', { name: 'x' });
    const made = (await call('POST', '/', { title: 'New', objectIds: ['M31'], design })).body.data;
    expect(made.design).toEqual({ ...design, objects: { M31: design.objects.M31 } });
    const renamed = (await call('PATCH', `/${made.id}`, { title: 'Newer' })).body.data;
    expect(renamed.design).toEqual(made.design);
    const emptied = (await call('PATCH', `/${made.id}`, { objectIds: ['M42'] })).body.data;
    expect(emptied.design.objects).toEqual({});
    expect((await call('PATCH', `/${made.id}`, { design: { ...design, style: 'poster' } })).status).toBe(422);
  });

  it('keeps writes for admins', async () => {
    role = 'viewer';
    expect((await call('POST', '/', { title: 'x' })).status).toBe(403);
    expect((await call('GET', '/')).status).toBe(200);
  });
});

describe('GET /books/picture-size', () => {
  const picture = async (rel: string, width: number, height: number, orientation?: number) => {
    const abs = path.join(getLibraryDir(), rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    let img = sharp({ create: { width, height, channels: 3, background: '#203040' } }).jpeg();
    if (orientation) img = img.withMetadata({ orientation });
    await img.toFile(abs);
  };
  const size = (p: string) => call('GET', `/picture-size?path=${encodeURIComponent(p)}`);

  it('reads a picture size from the library', async () => {
    await picture('M42/stack.jpg', 120, 80);
    expect((await size('M42/stack.jpg')).body.data).toEqual({ width: 120, height: 80 });
  });

  it('gives a photo turned by its EXIF orientation upright', async () => {
    await picture('M42/phone.jpg', 120, 80, 6);
    expect((await size('M42/phone.jpg')).body.data).toEqual({ width: 80, height: 120 });
  });

  it('answers 404 for a missing file, a file that is not a picture and a path outside the library', async () => {
    fs.mkdirSync(path.join(getLibraryDir(), 'M42'), { recursive: true });
    fs.writeFileSync(path.join(getLibraryDir(), 'M42/notes.txt'), 'not a picture');
    expect((await size('M42/none.jpg')).status).toBe(404);
    expect((await size('M42/notes.txt')).status).toBe(404);
    expect((await size('../outside.jpg')).status).toBe(404);
  });

  it('asks for a path', async () => {
    expect((await call('GET', '/picture-size')).status).toBe(400);
  });
});
