import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-proc-filename-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import request from 'supertest';
import { libraryRouter } from '../../server/routes/library';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { stmts } from '../../server/lib/library/objects';
import { getAllProcessedImagesForObject } from '../../server/lib/library/processed';
import { routeApp } from './helpers/routeApp';

const app = routeApp(libraryRouter);
afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

describe('POST processed image with a non-ASCII filename', () => {
  it('keeps the name as sent instead of reading its UTF-8 bytes as Latin-1', async () => {
    stmts.upsertObject.run('M31', 'M31', 0, new Date().toISOString(), 0, null,
      null, null, null, null, null, null, null, null, null);
    fs.mkdirSync(path.join(LIBRARY_DIR, 'M31'), { recursive: true });

    const res = await request(app)
      .post('/objects/M31/processed-images')
      .attach('image', Buffer.from([0xff, 0xd8, 0xff, 0xd9]), 'Sky +31.5° café.jpg');

    expect(res.status).toBeLessThan(300);
    const [record] = getAllProcessedImagesForObject('M31');
    expect(record!.originalName).toBe('Sky +31.5° café.jpg');
  });
});
