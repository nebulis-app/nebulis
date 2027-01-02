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
import { IMPORT_TMP_BASE, UPLOAD_INCOMING_DIR, removeStagedUpload } from '../../server/lib/library/importStaging';
import { scanImportFolder } from '../../server/lib/library/folderScan';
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

describe('the name of an uploaded folder', () => {
  const send = (folderName: string, rel: string, tmpId?: string) => {
    const req = request(app).post('/import/upload-temp').field('folderName', folderName).field('relativePaths', JSON.stringify([rel]));
    if (tmpId) void req.field('tmpId', tmpId);
    return req.attach('files', Buffer.from('pixels'), path.basename(rel));
  };

  it('is kept, so the scan sees the folder the person chose', async () => {
    const first = await send('Audit M31', 'stacked.jpg');
    const second = await send('Audit M31', 'lights/L_1.jpg', first.body.data.tmpId);

    expect(first.body.data.tmpPath).toBe(path.join(IMPORT_TMP_BASE, first.body.data.tmpId, 'Audit M31'));
    expect(second.body.data.tmpPath).toBe(first.body.data.tmpPath);
    const scan = await scanImportFolder(first.body.data.tmpPath, { importJpg: true });
    expect(scan.objects.map(o => [o.targetObjectId, o.fileCount])).toEqual([['M31', 2]]);
  });

  it.each(['..', '../..', 'a/b', ''])('ignores %j, which is not a folder name', async bad => {
    const res = await send(bad, 'x.jpg');
    expect(res.body.data.tmpPath).toBe(path.join(IMPORT_TMP_BASE, res.body.data.tmpId));
  });

  it('leaves nothing behind once the staged folder is cleaned up', async () => {
    const res = await send('M31', 'x.jpg');
    await removeStagedUpload(res.body.data.tmpPath);
    expect(fs.existsSync(path.join(IMPORT_TMP_BASE, res.body.data.tmpId))).toBe(false);
    expect(fs.existsSync(IMPORT_TMP_BASE)).toBe(true);
  });
});
