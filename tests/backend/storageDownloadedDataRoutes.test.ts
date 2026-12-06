import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

// Redirect DATA_DIR before any server module loads (storage.ts pulls in db.ts).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-downloadedroutes-'));
  _process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { storageRouter } from '../../server/routes/storage';
import type { UserRole } from '../../server/lib/types/userRole';

let server: http.Server;
let baseUrl: string;
let role: UserRole = 'admin';

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => {
    req.id = 'test';
    req.userId = 'u';
    req.username = 'tester';
    req.userRole = role;
    next();
  });
  app.use('/storage', storageRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

function put(rel: string, bytes: number) {
  const file = path.join(TEST_DATA_DIR, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(bytes, 1));
}

interface Usage {
  id: string;
  bytes: number;
  files: number;
  newestMs: number | null;
  limitBytes: number | null;
}

describe('downloaded data routes', () => {
  it('lists what each source holds, with its limit and newest file', async () => {
    put('stellarium-cdn/host/a.bin', 100);
    put('sky-cache/resized/r.jpg', 40);

    const res = await fetch(`${baseUrl}/storage/downloaded-data`);
    expect(res.status).toBe(200);
    const { sources } = (await res.json()).data as { sources: Usage[] };
    const byId = Object.fromEntries(sources.map(s => [s.id, s]));
    expect(Object.keys(byId).sort()).toEqual(['resizedPictures', 'skyTiles', 'surveyTiles', 'thumbnails']);
    expect(byId.skyTiles.bytes).toBe(100);
    expect(byId.resizedPictures.bytes).toBe(40);
    expect(byId.skyTiles.limitBytes).toBeGreaterThan(0);
    expect(byId.resizedPictures.limitBytes).toBeNull();
    expect(byId.skyTiles.newestMs).toBeGreaterThan(0);
  });

  it('clears one source and leaves the others alone', async () => {
    const res = await fetch(`${baseUrl}/storage/downloaded-data/resizedPictures`, { method: 'DELETE' });
    expect(res.status).toBe(200);
    const body = (await res.json()).data as { freedBytes: number; files: number };
    expect(body).toEqual({ freedBytes: 40, files: 1 });
    expect(fs.existsSync(path.join(TEST_DATA_DIR, 'sky-cache/resized/r.jpg'))).toBe(false);
    expect(fs.existsSync(path.join(TEST_DATA_DIR, 'stellarium-cdn/host/a.bin'))).toBe(true);
  });

  it('answers 404 for anything that is not one of its sources', async () => {
    // The last one is the traversal attempt: an id can never name a folder outside the list.
    for (const id of ['catalogPictures', 'satellite', 'library', '..%2Flibrary']) {
      const res = await fetch(`${baseUrl}/storage/downloaded-data/${id}`, { method: 'DELETE' });
      expect(res.status, id).toBe(404);
      const body = await res.json();
      expect(body.error.code).toBe('UNKNOWN_SOURCE');
    }
    expect(fs.existsSync(path.join(TEST_DATA_DIR, 'stellarium-cdn/host/a.bin'))).toBe(true);
  });

  it('is admin only', async () => {
    role = 'viewer';
    try {
      const list = await fetch(`${baseUrl}/storage/downloaded-data`);
      expect(list.status).toBe(403);
      const clear = await fetch(`${baseUrl}/storage/downloaded-data/skyTiles`, { method: 'DELETE' });
      expect(clear.status).toBe(403);
      expect(fs.existsSync(path.join(TEST_DATA_DIR, 'stellarium-cdn/host/a.bin'))).toBe(true);
    } finally {
      role = 'admin';
    }
  });
});
