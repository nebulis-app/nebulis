import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-library-new-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import db from '../../server/lib/db';
import { getLocalObjects } from '../../server/lib/library/objects';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { settingsRouter } from '../../server/routes/settings';

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => { req.id = 't'; req.userId = 'u'; req.userRole = 'admin'; next(); });
  app.use('/', settingsRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

const read = async () => (await (await fetch(`${baseUrl}/`)).json() as { data: Record<string, unknown> }).data;
const put = (body: unknown) => fetch(`${baseUrl}/`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('Settings → Library → "Mark new objects"', () => {
  it('is 7 days on a new install', async () => {
    expect((await read()).libraryNewDays).toBe(7);
  });

  it('saves a number of days, and 0 to turn the badge off', async () => {
    expect((await put({ libraryNewDays: 14 })).status).toBe(200);
    expect((await read()).libraryNewDays).toBe(14);
    expect((await put({ libraryNewDays: 0 })).status).toBe(200);
    expect((await read()).libraryNewDays).toBe(0);
  });

  it('is optional: a save without it keeps the value', async () => {
    expect((await put({ libraryNewDays: 10 })).status).toBe(200);
    expect((await put({ galleryFavoritesDefault: true })).status).toBe(200);
    expect((await read()).libraryNewDays).toBe(10);
  });

  it('refuses a negative, fractional or too large value', async () => {
    for (const bad of [-1, 2.5, 366, 'seven']) {
      expect((await put({ libraryNewDays: bad })).status).toBe(422);
    }
  });
});

describe('firstSessionDate on a library object', () => {
  it('is the earliest dated night, and null without one', () => {
    db.prepare('DELETE FROM libraryObjects').run();
    for (const id of ['M45_mosaic', 'M42']) {
      db.prepare("INSERT INTO libraryObjects (objectId, folderName, lastImport, galleryImage) VALUES (?, ?, '2026-12-13', 'x.jpg')").run(id, id);
    }
    for (const date of ['2026-12-12', '2026-11-03', 'unknown', '2026-12-01']) {
      db.prepare('INSERT INTO librarySessions (objectId, date) VALUES (?, ?)').run('M45_mosaic', date);
    }
    const byId = new Map(getLocalObjects().map(o => [o.id, o]));
    expect(byId.get('M45_mosaic')?.firstSessionDate).toBe('2026-11-03');
    expect(byId.get('M45_mosaic')?.lastSessionDate).toBe('2026-12-12');
    expect(byId.get('M42')?.firstSessionDate).toBeNull();
  });
});
