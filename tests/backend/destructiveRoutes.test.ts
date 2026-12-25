import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-destructive-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { libraryRouter } from '../../server/routes/library';
import { telescopeRouter } from '../../server/routes/telescope';
import db from '../../server/lib/db';
import { stmts } from '../../server/lib/library/objects';
import { addProcessedImage, getProcessedImageRecord } from '../../server/lib/library/processed';
import { addProjectArchive, getProjectArchivePath } from '../../server/lib/library/projectArchives';
import { listImageVersions } from '../../server/lib/library/imageVersions';
import { getLibraryDir } from '../../server/lib/libraryPath';
import { BASE_PATH } from '../../server/lib/smbCache';

/**
 * The routes that delete or rewrite a user's pictures. The library functions under them have their own tests; these pin
 * what only the handler does: who may call it, which paths it refuses, and what is left on disk afterwards.
 */

const objectId = 'DestructiveObj';
const jpeg = (tag: string) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(tag)]);

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => {
    req.id = 'test';
    req.userId = 'u';
    req.username = 'tester';
    req.userRole = req.headers['x-test-role'] === 'viewer' ? 'viewer' : 'admin';
    next();
  });
  app.use('/library', libraryRouter);
  app.use('/telescope', telescopeRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  fs.rmSync(path.join(getLibraryDir(), objectId), { recursive: true, force: true });
  fs.mkdirSync(path.join(getLibraryDir(), objectId), { recursive: true });
  stmts.upsertObject.run(objectId, objectId, 0, new Date().toISOString(), 0, null, null, null, null, null, null, null, null, null, null);
});

async function call(method: string, url: string, opts: { role?: 'viewer'; body?: FormData } = {}) {
  const res = await fetch(`${baseUrl}${url}`, { method, body: opts.body, headers: opts.role ? { 'x-test-role': opts.role } : {} });
  return res.status;
}

/** A picture in the library, and the path the API knows it by. */
function picture(name: string, data = jpeg('original')) {
  const rel = `${objectId}/${name}`;
  const abs = path.join(getLibraryDir(), rel);
  fs.writeFileSync(abs, data);
  return { rel, abs };
}

function staged(data: Buffer) {
  const file = path.join(TEST_DATA_DIR, `staged-${Math.random().toString(36).slice(2)}`);
  fs.writeFileSync(file, data);
  return file;
}

describe.each(['/telescope/files', '/telescope/file'])('DELETE %s', (route) => {
  const url = (p: string) => `${route}?path=${encodeURIComponent(p)}`;

  it('deletes the picture it names', async () => {
    const { rel, abs } = picture('a.jpg');
    expect(await call('DELETE', url(`${BASE_PATH}/${rel}`))).toBe(200);
    expect(fs.existsSync(abs)).toBe(false);
  });

  it('refuses a viewer and keeps the file', async () => {
    const { rel, abs } = picture('a.jpg');
    expect(await call('DELETE', url(`${BASE_PATH}/${rel}`), { role: 'viewer' })).toBe(403);
    expect(fs.existsSync(abs)).toBe(true);
  });

  it('refuses a path that climbs out of the library', async () => {
    const outside = path.join(getLibraryDir(), '..', 'keep.jpg');
    fs.writeFileSync(outside, 'keep');
    expect(await call('DELETE', url(`${BASE_PATH}/../keep.jpg`))).toBe(403);
    expect(await call('DELETE', url(outside))).toBe(403);
    expect(fs.existsSync(outside)).toBe(true);
  });
});

describe('replacing a picture and restoring the original', () => {
  function upload(data: Buffer) {
    const form = new FormData();
    form.append('image', new Blob([new Uint8Array(data)], { type: 'image/jpeg' }), 'edit.jpg');
    return form;
  }
  const replace = (rel: string) => `/library/file/replace?path=${encodeURIComponent(rel)}`;
  const restore = (rel: string) => `/library/file/restore-original?path=${encodeURIComponent(rel)}`;

  it('rewrites the picture, and restore brings the original bytes back', async () => {
    const { rel, abs } = picture('replace.jpg');
    expect(await call('POST', replace(rel), { body: upload(jpeg('edited')) })).toBe(200);
    expect(fs.readFileSync(abs).equals(jpeg('edited'))).toBe(true);
    expect(await call('POST', restore(rel))).toBe(200);
    expect(fs.readFileSync(abs).equals(jpeg('original'))).toBe(true);
  });

  it('refuses a viewer for both and leaves the picture alone', async () => {
    const { rel, abs } = picture('viewer.jpg');
    expect(await call('POST', replace(rel), { body: upload(jpeg('edited')), role: 'viewer' })).toBe(403);
    expect(await call('POST', restore(rel), { role: 'viewer' })).toBe(403);
    expect(fs.readFileSync(abs).equals(jpeg('original'))).toBe(true);
  });

  it('never deletes the kept original from the history', async () => {
    const { rel } = picture('history.jpg');
    await call('POST', replace(rel), { body: upload(jpeg('edited')) });
    const original = listImageVersions(`file:${rel}`).find(v => v.isOriginal)!;
    expect(await call('DELETE', `/library/image-history/${original.id}`)).toBe(409);
    expect(listImageVersions(`file:${rel}`).some(v => v.id === original.id)).toBe(true);
  });
});

describe('deleting your own work', () => {
  const processed = () => addProcessedImage(objectId, '2026-09-10', staged(jpeg('processed')), 'done.jpg', 'image/jpeg', '', '');
  const onDisk = (rel: string) => fs.existsSync(path.join(getLibraryDir(), rel));

  it.each([
    ['for one night', (id: string) => `/library/objects/${objectId}/sessions/2026-09-10/processed-images/${id}`],
    ['for the object', (id: string) => `/library/objects/${objectId}/processed-images/${id}`],
  ])('deletes a processed picture %s, but not for a viewer', async (_name, url) => {
    const record = processed();
    expect(await call('DELETE', url(record.id), { role: 'viewer' })).toBe(403);
    expect(onDisk(record.path)).toBe(true);
    expect(await call('DELETE', url(record.id))).toBe(200);
    expect(onDisk(record.path)).toBe(false);
    expect(getProcessedImageRecord(record.id)).toBeNull();
  });

  it('deletes a project archive, but not for a viewer', async () => {
    const record = addProjectArchive(objectId, staged(Buffer.from('zip')), 'project.zip', 'application/zip', '', '', '');
    const url = `/library/objects/${objectId}/project-archives/${record.id}`;
    expect(await call('DELETE', url, { role: 'viewer' })).toBe(403);
    expect(onDisk(record.path)).toBe(true);
    expect(await call('DELETE', url)).toBe(200);
    expect(onDisk(record.path)).toBe(false);
    expect(getProjectArchivePath(record.id)).toBeNull();
    expect(db.prepare('SELECT COUNT(*) AS n FROM projectArchives WHERE id = ?').get(record.id)).toEqual({ n: 0 });
  });
});
