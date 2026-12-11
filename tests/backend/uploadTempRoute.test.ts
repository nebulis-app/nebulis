import { describe, it, expect, afterEach, afterAll, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-uploadtemp-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import request from 'supertest';
import { libraryRouter } from '../../server/routes/library';
import { IMPORT_TMP_BASE, UPLOAD_INCOMING_DIR } from '../../server/lib/library/importStaging';
import { routeApp } from './helpers/routeApp';

const app = routeApp(libraryRouter);
const upload = () => request(app)
  .post('/import/upload-temp')
  .field('relativePaths', JSON.stringify(['M31/light.fit']))
  .attach('files', Buffer.from('pixels'), 'light.fit');

afterEach(() => vi.restoreAllMocks());
afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

describe('POST /import/upload-temp', () => {
  it('receives files on the staging drive, so placing them is a rename', async () => {
    const rename = vi.spyOn(fs, 'renameSync');
    const res = await upload();

    expect(res.status).toBe(200);
    const [from, to] = rename.mock.calls.at(-1)!.map(String);
    expect(path.dirname(from!)).toBe(UPLOAD_INCOMING_DIR);
    expect(to).toBe(path.join(IMPORT_TMP_BASE, res.body.data.tmpId, 'M31', 'light.fit'));
    expect(fs.readFileSync(to!, 'utf8')).toBe('pixels');
    expect(fs.readdirSync(UPLOAD_INCOMING_DIR)).toEqual([]);
  });

  it('never copies on the main thread when a rename is not possible', async () => {
    vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw Object.assign(new Error('cross-device link'), { code: 'EXDEV' });
    });
    const blockingCopy = vi.spyOn(fs, 'copyFileSync');
    const res = await upload();

    expect(res.status).toBe(200);
    expect(blockingCopy).not.toHaveBeenCalled();
    expect(fs.readFileSync(path.join(res.body.data.tmpPath, 'M31', 'light.fit'), 'utf8')).toBe('pixels');
    expect(fs.readdirSync(UPLOAD_INCOMING_DIR)).toEqual([]);
  });
});
