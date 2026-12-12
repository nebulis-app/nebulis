import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-linkedfitsthumb-test-'));
  _process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import os from 'os';
import path from 'path';
import { libraryRouter } from '../../server/routes/library';
import db from '../../server/lib/db';
import { linkedThumbnailPath } from '../../server/lib/linkedDerivatives';
import { fitsThumbnailPath } from '../../server/lib/fitsThumbnail';

/** A linked file's render is kept in Nebulis's own cache, and the route decides for itself whether to draw it. */

let server: http.Server;
let baseUrl: string;
const sourceRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-linkedfitsthumb-source-')));

beforeAll(async () => {
  db.prepare('INSERT OR REPLACE INTO librarySources (id, label, rootPath, enabled, createdAt) VALUES (?, ?, ?, 1, ?)')
    .run('src_thumb', 'Seestar library', sourceRoot, new Date().toISOString());
  db.prepare(
    `INSERT OR REPLACE INTO libraryFiles
       (objectId, relPath, fileName, originalName, role, bytes, captureDate, sourceId, sourcePath, importedAt)
     VALUES ('LinkedThumbObj', '@src/src_thumb/light_001.fit', 'light_001.fit', 'light_001.fit', 'sub', 8, '2026-09-10', 'src_thumb', 'light_001.fit', ?)`,
  ).run(new Date().toISOString());
  const app = express();
  app.use('/library', libraryRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  fs.rmSync(sourceRoot, { recursive: true, force: true });
});

function tinyFits(): Buffer {
  const cards = ['SIMPLE  =                    T', 'BITPIX  =                   16', 'NAXIS   =                    2',
    'NAXIS1  =                   64', 'NAXIS2  =                   64', 'END'].map(c => c.padEnd(80));
  const data = Buffer.alloc(2880 * 3);
  for (let i = 0; i < 64 * 64; i++) data.writeInt16BE((i * 37) % 30000, 2 * i);
  return Buffer.concat([Buffer.from(cards.join('').padEnd(2880), 'ascii'), data]);
}

describe('GET /library/fits-thumbnail on a linked file', () => {
  it('draws the picture again when the cached render is empty', async () => {
    const file = path.join(sourceRoot, 'light_001.fit');
    fs.writeFileSync(file, tinyFits());
    const url = `${baseUrl}/library/fits-thumbnail?path=${encodeURIComponent('@src/src_thumb/light_001.fit')}`;
    expect((await fetch(url)).status).toBe(200);

    const cached = linkedThumbnailPath(file, fs.statSync(file), path.basename(fitsThumbnailPath(file)));
    expect(fs.existsSync(cached)).toBe(true);
    fs.writeFileSync(cached, '');

    const again = await fetch(url);
    expect(again.status).toBe(200);
    expect((await again.arrayBuffer()).byteLength).toBeGreaterThan(0);
  });
});
