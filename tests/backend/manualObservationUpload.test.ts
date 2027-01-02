/** A photo Nebulis cannot store stops a manual observation, instead of being left out of it. */
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-manual-upload-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import request from 'supertest';
import db from '../../server/lib/db';
import { ensureLibraryDir } from '../../server/lib/library/objects';
import { libraryRouter } from '../../server/routes/library';
import { routeApp } from './helpers/routeApp';

const app = routeApp(libraryRouter);
const send = (fileName: string, objectName = 'M 13') => request(app).post('/manual-observations')
  .field('objectName', objectName).field('date', '2026-06-01')
  .attach('image', Buffer.from([0xff, 0xd8, 0xff, 0xd9]), fileName);
const objects = () => db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM libraryObjects').get()!.n;
const leftInTemp = (tag: string) => fs.readdirSync(os.tmpdir()).filter(f => f.startsWith('manual_') && f.includes(tag));

beforeEach(() => { db.prepare('DELETE FROM libraryObjects').run(); ensureLibraryDir(); });
afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

it.each(['IMG_1.HEIC', 'photo.webp'])('refuses %s, says which types work, and creates nothing', async name => {
  const res = await send(name);
  expect([res.status, res.body.error.code]).toEqual([415, 'UNSUPPORTED_IMAGE_TYPE']);
  expect(res.body.error.message).toMatch(/JPG.*PNG/);
  expect(objects()).toBe(0);
});

it('still saves a JPG with the observation', async () => {
  expect((await send('photo.jpg')).status).toBe(200);
  expect(objects()).toBe(1);
});

it('does not leave the photo in the temp folder when the form is refused', async () => {
  const tag = path.basename(TEST_DATA_DIR);
  expect((await send(`${tag}.jpg`, ' ')).status).toBe(400);
  // Removed once the answer has gone out.
  await vi.waitFor(() => expect(leftInTemp(tag)).toEqual([]));
});
