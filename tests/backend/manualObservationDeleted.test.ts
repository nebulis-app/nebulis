/**
 * An object page left open can save a night after the object was deleted elsewhere. That must be refused, not
 * bring the object back empty. Logging the object again from a picker (no `existingObjectId`) still brings it back.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const dir = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-manual-deleted-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { libraryRouter } from '../../server/routes/library';
import { deleteLocalObject, stmts } from '../../server/lib/library/objects';
import { getNote } from '../../server/lib/notes';
import { LIBRARY_DIR } from '../../server/lib/paths';

let server: http.Server;
let baseUrl: string;

async function log(fields: Record<string, string>): Promise<{ status: number; code?: string }> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('image', new Blob([Buffer.from('jpg')], { type: 'image/jpeg' }), 'shot.jpg');
  const res = await fetch(`${baseUrl}/manual-observations`, { method: 'POST', body: form });
  const body = await res.json() as { error?: { code?: string } };
  return { status: res.status, code: body.error?.code };
}

/** Logs a night, then deletes the object, as the other tab does. */
async function deletedObject(objectId: string): Promise<void> {
  expect((await log({ objectName: objectId, date: '2026-01-15' })).status).toBe(200);
  await deleteLocalObject(objectId);
  expect(stmts.getObject.get(objectId)?.deleted).toBe(1);
}

beforeAll(async () => {
  const app = express();
  app.use(apiEnvelope);
  app.use((req, _res, next) => { req.userRole = 'admin'; next(); });
  app.use(libraryRouter);
  server = app.listen(0);
  await new Promise<void>(resolve => server.once('listening', () => resolve()));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

describe('POST /manual-observations after the object was deleted', () => {
  it('refuses a save from the page of that object and writes nothing', async () => {
    await deletedObject('M45');
    const res = await log({ objectName: 'Pleiades', existingObjectId: 'M45', date: '2026-02-01', notes: 'late' });
    expect(res).toEqual({ status: 409, code: 'OBJECT_DELETED' });
    expect(stmts.getObject.get('M45')?.deleted).toBe(1);
    expect(stmts.getSessions.all('M45')).toEqual([]);
    expect(getNote('M45', '2026-02-01')).toBeFalsy();
    expect(fs.existsSync(path.join(LIBRARY_DIR, 'M45'))).toBe(false);
  });

  it('refuses it when the name on the page would now resolve to another id', async () => {
    await deletedObject('MyComposite');
    const res = await log({ objectName: 'A Nickname', existingObjectId: 'MyComposite', date: '2026-02-01' });
    expect(res.code).toBe('OBJECT_DELETED');
    expect(fs.readdirSync(LIBRARY_DIR).join()).not.toMatch(/nickname/i);
  });

  it('brings the object back when it is picked on purpose', async () => {
    await deletedObject('M31');
    expect((await log({ objectName: 'M31', date: '2026-02-01' })).status).toBe(200);
    expect(stmts.getObject.get('M31')?.deleted).toBe(0);
  });

  it('saves from the page of an object that is still there', async () => {
    expect((await log({ objectName: 'M33', date: '2026-01-15' })).status).toBe(200);
    expect((await log({ objectName: 'M33', existingObjectId: 'M33', date: '2026-02-01' })).status).toBe(200);
  });
});
