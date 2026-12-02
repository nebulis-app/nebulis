import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const dir = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-comet-picture-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { catalogRouter } from '../../server/routes/catalog';
import db from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';

// A comet has no catalog picture and no fixed sky position: its thumbnail is the owner's own picture of it, else a
// stock comet photo. Never a sky survey plate, which would show the stars and no comet.
const OBJECT_ID = 'C2025R3PANSTARRS';
const realFetch = globalThis.fetch;
let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  fs.mkdirSync(path.join(LIBRARY_DIR, OBJECT_ID), { recursive: true });
  await sharp({ create: { width: 90, height: 60, channels: 3, background: '#ff0000' } })
    .jpeg().toFile(path.join(LIBRARY_DIR, OBJECT_ID, 'mine.jpg'));
  db.prepare('INSERT INTO libraryObjects (objectId, folderName, fileCount, lastImport) VALUES (?, ?, 1, ?)')
    .run(OBJECT_ID, OBJECT_ID, new Date().toISOString());
  db.prepare('UPDATE libraryObjects SET galleryImage = ? WHERE objectId = ?').run(`${OBJECT_ID}/mine.jpg`, OBJECT_ID);

  const app = express();
  app.use(apiEnvelope);
  app.use('/catalog', catalogRouter);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

async function picture(id: string) {
  const outside: string[] = [];
  vi.stubGlobal('fetch', (url: string | URL, init?: RequestInit) => {
    if (String(url).startsWith(baseUrl)) return realFetch(url, init);
    outside.push(String(url));
    return Promise.reject(new Error('offline'));
  });
  const res = await fetch(`${baseUrl}/catalog/${encodeURIComponent(id)}/image?w=300&h=200`);
  const body = Buffer.from(await res.arrayBuffer());
  vi.unstubAllGlobals();
  const { dominant } = res.ok ? await sharp(body).stats() : { dominant: null };
  return { res, dominant, outside };
}

describe('catalog image for a comet', () => {
  it("is the owner's picture when the comet is in the library, under its designation or its folder name", async () => {
    for (const id of ['C/2025 R3', OBJECT_ID]) {
      const { res, dominant } = await picture(id);
      expect(res.status).toBe(200);
      expect(dominant!.r).toBeGreaterThan(200);
      expect(dominant!.g).toBeLessThan(40);
    }
  });

  it('is the stock comet photo otherwise, without asking any outside service, and not kept for long', async () => {
    const { res, dominant, outside } = await picture('161P');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(dominant!.b).toBeGreaterThanOrEqual(dominant!.r); // a dark blue night sky
    expect(res.headers.get('cache-control')).toBe('public, max-age=3600');
    expect(outside).toEqual([]);
  });
});
