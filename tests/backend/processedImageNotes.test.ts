import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const dir = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-image-notes-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { libraryRouter } from '../../server/routes/library';
import db from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { addProcessedImage, getProcessedImageRecord } from '../../server/lib/library/processed';

const OBJECT_ID = 'M31';
let server: http.Server;
let baseUrl: string;
let role = 'admin';

function stage(name: string): string {
  const p = path.join(LIBRARY_DIR, `.stage-${Math.random().toString(36).slice(2)}-${name}`);
  fs.writeFileSync(p, 'pixels');
  return p;
}

async function patch(url: string, body: unknown) {
  const res = await fetch(`${baseUrl}${url}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json() as { data?: { notes?: string } } };
}

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => { req.id = 't'; req.userId = 'u1'; req.userRole = role as 'admin'; next(); });
  app.use('/', libraryRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  role = 'admin';
  for (const t of ['libraryObjects', 'sessionProcessedImages']) db.prepare(`DELETE FROM ${t}`).run();
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.join(LIBRARY_DIR, OBJECT_ID), { recursive: true });
  db.prepare('INSERT INTO libraryObjects (objectId, folderName, fileCount, lastImport) VALUES (?, ?, 0, ?)')
    .run(OBJECT_ID, OBJECT_ID, new Date().toISOString());
});

describe('PATCH a processed image\'s notes: each publication keeps its own', () => {
  it('sets the notes of one picture and leaves the other processing of the object alone', async () => {
    const hoo = addProcessedImage(OBJECT_ID, null, stage('hoo.jpg'), 'M31_HOO.jpg', 'image/jpeg', 'HOO', 'old', null);
    const sho = addProcessedImage(OBJECT_ID, null, stage('sho.jpg'), 'M31_SHO.jpg', 'image/jpeg', 'SHO', 'SHO notes', null);
    const res = await patch(`/objects/${OBJECT_ID}/processed-images/${hoo.id}`, { notes: '  WBPP\nSPCC\nGHS  ' });
    expect(res.status).toBe(200);
    expect(res.json.data?.notes).toBe('WBPP\nSPCC\nGHS');
    expect(getProcessedImageRecord(hoo.id)?.notes).toBe('WBPP\nSPCC\nGHS');
    expect(getProcessedImageRecord(sho.id)?.notes).toBe('SHO notes');
    expect(getProcessedImageRecord(hoo.id)?.title).toBe('HOO');
  });

  it('accepts notes missing (no change), null (cleared) and set', async () => {
    const img = addProcessedImage(OBJECT_ID, null, stage('a.jpg'), 'a.jpg', 'image/jpeg', '', 'kept', null);
    const url = `/objects/${OBJECT_ID}/processed-images/${img.id}`;
    expect((await patch(url, {})).json.data?.notes).toBe('kept');
    expect((await patch(url, { notes: null })).json.data?.notes).toBe('');
    expect((await patch(url, { notes: 'set' })).json.data?.notes).toBe('set');
  });

  it('refuses a wrong type, another object\'s picture and a viewer', async () => {
    const img = addProcessedImage(OBJECT_ID, null, stage('b.jpg'), 'b.jpg', 'image/jpeg', '', '', null);
    expect((await patch(`/objects/${OBJECT_ID}/processed-images/${img.id}`, { notes: 3 })).status).toBe(422);
    expect((await patch(`/objects/M42/processed-images/${img.id}`, { notes: 'x' })).status).toBe(404);
    role = 'viewer';
    expect((await patch(`/objects/${OBJECT_ID}/processed-images/${img.id}`, { notes: 'x' })).status).toBe(403);
  });
});
