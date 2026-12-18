import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const dir = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-idescape-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { libraryRouter } from '../../server/routes/library';
import { editedVariantTarget } from '../../server/lib/library/editedVariant';
import { LIBRARY_DIR } from '../../server/lib/paths';

// An id whose folder resolves inside the library, but which walks out once it is glued into a file name:
// `gallery_q` swallows one `..` that the folder path spent on `q`.
const up = path.relative(LIBRARY_DIR, path.dirname(path.dirname(LIBRARY_DIR)));
const tail = path.join(path.basename(path.dirname(LIBRARY_DIR)), path.basename(LIBRARY_DIR), 'z');
const CRAFTED_ID = ['q', '..', up, tail].join('/');
// Where the file would land. Made to exist, or the rename fails for the wrong reason.
const outsideDir = path.dirname(path.join(LIBRARY_DIR, 'z', `gallery_${CRAFTED_ID}.png`));

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  fs.mkdirSync(path.join(LIBRARY_DIR, 'z'), { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  const app = express();
  app.use(apiEnvelope);
  app.use((req, _res, next) => { req.id = 't'; req.userId = null; req.userRole = 'admin'; next(); });
  app.use('/', libraryRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

describe('an object id is never a path inside a file name', () => {
  it('sets up an id that leaves the library', () => {
    expect(path.resolve(LIBRARY_DIR, CRAFTED_ID)).toBe(path.join(LIBRARY_DIR, 'z'));
    expect(outsideDir.startsWith(LIBRARY_DIR + path.sep)).toBe(false);
  });

  it('refuses a gallery picture upload and writes nothing outside the library', async () => {
    const form = new FormData();
    form.append('image', new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }), 'a.png');
    const res = await fetch(`${baseUrl}/objects/${encodeURIComponent(CRAFTED_ID)}/gallery-image/upload`, { method: 'POST', body: form });
    expect(fs.readdirSync(outsideDir).filter(n => n.endsWith('.png'))).toEqual([]);
    expect(res.status).toBe(400);
  });

  it('refuses an edited variant target', () => {
    expect(() => editedVariantTarget(CRAFTED_ID, '2026-01-02', 'jpg')).toThrow('outside the library');
  });
});
