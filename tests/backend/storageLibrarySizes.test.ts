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
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-storagesizes-'));
  _process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { storageRouter } from '../../server/routes/storage';
import { stmts } from '../../server/lib/library/objects';
import { recordLibraryFile } from '../../server/lib/library/libraryFiles';

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(apiEnvelope);
  app.use((req, _res, next) => { req.id = 'test'; req.userId = 'u'; req.userRole = 'admin'; next(); });
  app.use('/storage', storageRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  for (const [objectId, sizes] of [['M31', [1000, 500]], ['M42', [4000]]] as const) {
    stmts.upsertObject.run(
      objectId, objectId, 0, new Date().toISOString(), 0, null,
      null, null, null, null, null, null, null, null, null,
    );
    sizes.forEach((bytes, i) => recordLibraryFile({ objectId, folderName: objectId, fileName: `f${i}.jpg`, bytes }));
  }
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

describe('GET /storage/library', () => {
  // The old walk of every file took 25 minutes on a network share, and showed 0 B until it finished.
  it('answers at once from the library index, largest first', async () => {
    const body = await (await fetch(`${baseUrl}/storage/library`)).json();
    expect(body.data.objects).toMatchObject([
      { objectId: 'M42', size: 4000, fileCount: 1 },
      { objectId: 'M31', size: 1500, fileCount: 2 },
    ]);
  });
});
