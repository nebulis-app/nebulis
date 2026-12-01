import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import { createHash } from 'crypto';
import express from 'express';

// DATA_DIR lives under a dot-prefixed folder on purpose: `~/.nebulis` and friends are a normal place
// to keep this data, and Express's sendFile (via send) defaults to `dotfiles: 'ignore'`, which turns
// every dot-prefixed path segment into a 404 for a file that is sitting right there.
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, '.nebulis-dot-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { libraryRouter } from '../../server/routes/library';
import { ORIGINAL_BACKUPS_DIR, importLegacyOriginalBackups } from '../../server/lib/library/replaceFile';
import { LIBRARY_DIR } from '../../server/lib/paths';

const REL = 'M31/stacked.jpg';
const ORIGINAL = 'original bytes, before the rotate';

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });

  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => {
    req.id = 'test-request';
    req.userId = 'test-user';
    req.userRole = 'admin';
    next();
  });
  app.use('/', libraryRouter);

  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

describe('GET /file-original when the data folder is dot-prefixed', () => {
  it('serves the kept original instead of 404ing on the dot segment', async () => {
    // The layout the pre-version store wrote: <DATA_DIR>/original-backups/<sha1(relPath)[0..16]>/<basename>
    // plus a source.txt naming the picture. The boot import moves it into the version
    // store, which is what file-original reads now; the dot-prefixed DATA_DIR is the
    // point of the test either way.
    fs.mkdirSync(path.join(LIBRARY_DIR, 'M31'), { recursive: true });
    fs.writeFileSync(path.join(LIBRARY_DIR, REL), 'edited bytes');
    const backupDir = path.join(ORIGINAL_BACKUPS_DIR, createHash('sha1').update(REL).digest('hex').slice(0, 16));
    fs.mkdirSync(backupDir, { recursive: true });
    fs.writeFileSync(path.join(backupDir, 'stacked.jpg'), ORIGINAL);
    fs.writeFileSync(path.join(backupDir, 'source.txt'), `${REL}\n`);

    expect(importLegacyOriginalBackups().imported).toBe(1);
    expect(fs.existsSync(backupDir)).toBe(false); // consumed, so the next boot is a no-op

    const res = await fetch(`${baseUrl}/file-original?path=${encodeURIComponent(REL)}`);

    expect(res.status).toBe(200);
    expect(await res.text()).toBe(ORIGINAL);
  });
});
