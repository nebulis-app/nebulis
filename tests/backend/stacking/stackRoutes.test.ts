import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(root, { recursive: true });
  process.env.DATA_DIR = _fs.mkdtempSync(_path.join(root, 'nebulis-stack-routes-'));
  return { free: null as number | null, role: 'admin' };
});
vi.mock('../../../server/lib/archive/archiveSpace', async original => ({ ...await original<object>(), availableBytes: () => Promise.resolve(h.free) }));

import express from 'express';
import fs from 'fs';
import http from 'http';
import type { AddressInfo } from 'net';
import path from 'path';
import { stmts } from '../../../server/lib/library/objects';
import { recordLibraryFile } from '../../../server/lib/library/libraryFiles';
import { LIBRARY_DIR } from '../../../server/lib/paths';
import { StackPlanResponseSchema, StackRunResponseSchema, StackRunsResponseSchema } from '../../../server/lib/stacking/stackSchemas';
import { updateSettingsData } from '../../../server/lib/telescopes';
import { apiEnvelope } from '../../../server/middleware/apiEnvelope';
import { libraryStacksRouter } from '../../../server/routes/libraryStacks';
import { SyntheticSky } from './syntheticSky';

const A = '2026-09-05';
const sky = new SyntheticSky({ width: 240, height: 160, stars: 60, seed: 11 });
let server: http.Server, base: string;

function object(id: string, frames: number): void {
  const dir = path.join(LIBRARY_DIR, id);
  stmts.upsertObject.run(id, id, 0, new Date().toISOString(), 0, null, id, id, null, null, null, null, null, null, null);
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < frames; i++) {
    const name = `Light_${id}_10.0s_LP_20260905-2200${String(i).padStart(2, '0')}.fit`;
    sky.writeFrame(path.join(dir, name), { degrees: i, dx: i, dy: 0 }, { bayer: 'GRBG', noiseSeed: i });
    recordLibraryFile({ objectId: id, folderName: id, fileName: name, role: 'sub', captureDate: A, captureTime: '223000' });
  }
}

interface Answer { status: number; data: never; code: string | undefined; text: string }
async function call(method: 'GET' | 'POST', url: string, body?: object): Promise<Answer> {
  const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text(), json = JSON.parse(text) as { data: never; error: { code: string } | null };
  return { status: res.status, data: json.data, code: json.error?.code, text };
}
const plan = async (id: string): Promise<{ id: string }[]> => StackPlanResponseSchema.parse((await call('POST', `/objects/${id}/stacks/plan`, { dates: [A] })).data).stacks;

beforeAll(async () => {
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  updateSettingsData({ groupObservingNights: true });
  object('NGC10', 6); object('NGC11', 3); object('Moon', 6);
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => { req.id = 't'; req.userId = 'u'; req.userRole = h.role as 'admin'; next(); });
  app.use('/', libraryStacksRouter);
  server = http.createServer(app);
  await new Promise<void>(r => { server.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });

describe('stacking routes', () => {
  it('plans, stacks, reports and never sends an absolute path or the star list', async () => {
    const planned = await call('POST', '/objects/NGC10/stacks/plan', { dates: [A] });
    const { stacks: [stack], unmeasured } = StackPlanResponseSchema.strict().parse(planned.data);
    expect(stack).toMatchObject({ filter: 'LP', totalFrames: 6, exposureSec: 60, nights: [A] });
    expect(stack.bytesNeeded).toBeGreaterThan(240 * 160 * 3 * 4);
    expect(unmeasured).toBe(6);
    const started = await call('POST', '/objects/NGC10/stacks', { dates: [A], stackIds: [stack.id] });
    const [run] = StackRunsResponseSchema.parse(started.data).runs;
    expect(run).toMatchObject({ objectId: 'NGC10', rejection: 'auto' });
    let done!: Answer;
    await vi.waitFor(async () => { done = await call('GET', `/stacks/${run.id}`); expect(StackRunResponseSchema.parse(done.data).state).toBe('done'); }, { timeout: 20000, interval: 50 });
    const listed = await call('GET', '/stacks?objectId=NGC10');
    expect(StackRunsResponseSchema.parse(listed.data).runs.map(r => r.id)).toEqual([run.id]);
    expect(StackRunsResponseSchema.parse((await call('GET', '/stacks?objectId=NGC11')).data).runs).toEqual([]);
    for (const { text } of [planned, started, done, listed]) {
      expect(text).not.toContain(process.cwd());
      expect(text).not.toContain('"stars"');
    }
    // Canceling one that has ended answers with it unchanged.
    expect((await call('POST', `/stacks/${run.id}/cancel`)).data).toMatchObject({ state: 'done' });
  });

  it('lets only an admin start and cancel', async () => {
    const [stack] = await plan('NGC10');
    h.role = 'viewer';
    try {
      expect((await call('POST', '/objects/NGC10/stacks/plan', { dates: [A] })).status).toBe(403);
      expect((await call('POST', '/objects/NGC10/stacks', { dates: [A], stackIds: [stack.id] })).status).toBe(403);
      expect((await call('POST', '/stacks/x/cancel')).status).toBe(403);
      expect((await call('GET', '/stacks')).status).toBe(200);
    } finally { h.role = 'admin'; }
  });

  it('answers 404 for an unknown object, stack id or run', async () => {
    expect(await call('POST', '/objects/NGC999/stacks/plan', { dates: [A] })).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(await call('POST', '/objects/NGC10/stacks', { dates: [A], stackIds: ['nope'] })).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect((await call('GET', '/stacks/nope')).status).toBe(404);
    expect((await call('POST', '/stacks/nope/cancel')).status).toBe(404);
  });

  it('answers 422 for the Moon, for no dates and for too few frames', async () => {
    expect(await call('POST', '/objects/Moon/stacks/plan', { dates: [A] })).toMatchObject({ status: 422, code: 'NOT_STACKABLE' });
    expect(await call('POST', '/objects/NGC10/stacks/plan', { dates: [] })).toMatchObject({ status: 422, code: 'VALIDATION_ERROR' });
    expect(await call('POST', '/objects/NGC10/stacks', { dates: ['yesterday'], stackIds: ['a'] })).toMatchObject({ status: 422, code: 'VALIDATION_ERROR' });
    const [small] = await plan('NGC11');
    expect(await call('POST', '/objects/NGC11/stacks', { dates: [A], stackIds: [small.id] })).toMatchObject({ status: 422, code: 'TOO_FEW_FRAMES' });
  });

  it('answers 507 INSUFFICIENT_SPACE', async () => {
    const [stack] = await plan('NGC10');
    h.free = 1000;
    try {
      expect(await call('POST', '/objects/NGC10/stacks', { dates: [A], stackIds: [stack.id] })).toMatchObject({ status: 507, code: 'INSUFFICIENT_SPACE' });
    } finally { h.free = null; }
  });
});
