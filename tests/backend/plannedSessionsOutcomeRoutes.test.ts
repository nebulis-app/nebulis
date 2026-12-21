import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-plannedoutcome-routes-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { plannedSessionsRouter } from '../../server/routes/plannedSessions';
import db from '../../server/lib/db';

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => {
    req.id = 'test-request';
    req.userId = 'test-user';
    req.userRole = 'admin';
    next();
  });
  app.use('/planned-sessions', plannedSessionsRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  db.prepare('DELETE FROM plannedSessions').run();
});

async function createBlock(startTime: string, endTime: string) {
  const res = await fetch(`${baseUrl}/planned-sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ objectId: 'M42', objectName: 'Orion Nebula', ra: 5.588, dec: -5.391, startTime, endTime }),
  });
  return (await res.json()).data;
}

describe('GET /planned-sessions — outcomes', () => {
  it('attaches an outcome to each session, and omits it with ?outcomes=0', async () => {
    const past = await createBlock('2020-01-01T20:00:00.000Z', '2020-01-01T22:00:00.000Z');
    const future = await createBlock('2099-01-01T20:00:00.000Z', '2099-01-01T21:00:00.000Z');

    const range = '?from=2019-12-31T00:00:00.000Z&to=2100-01-01T00:00:00.000Z';
    const list = (await (await fetch(`${baseUrl}/planned-sessions${range}`)).json()).data;
    const byId = new Map(list.map((s: { id: number }) => [s.id, s]));
    expect(byId.get(past.id)).toMatchObject({ outcome: { status: 'missed', plannedSec: 7200, achievedSec: 0, frames: 0 } });
    expect(byId.get(future.id)).toMatchObject({ outcome: { status: 'upcoming', plannedSec: 3600 } });

    const bare = (await (await fetch(`${baseUrl}/planned-sessions${range}&outcomes=0`)).json()).data;
    expect(bare[0]).not.toHaveProperty('outcome');
  });

  it('marks and unmarks a block as skipped through PATCH', async () => {
    const past = await createBlock('2020-01-01T20:00:00.000Z', '2020-01-01T22:00:00.000Z');
    const patch = (skipped: boolean) => fetch(`${baseUrl}/planned-sessions/${past.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ skipped }),
    });
    expect((await (await patch(true)).json()).data.skipped).toBe(1);
    let list = (await (await fetch(`${baseUrl}/planned-sessions`)).json()).data;
    expect(list[0].outcome.status).toBe('skipped');

    expect((await (await patch(false)).json()).data.skipped).toBe(0);
    list = (await (await fetch(`${baseUrl}/planned-sessions`)).json()).data;
    expect(list[0].outcome.status).toBe('missed');
  });
});

describe('GET /planned-sessions/nights', () => {
  it('returns one summary per object and night within the range', async () => {
    await createBlock('2020-01-01T20:00:00.000Z', '2020-01-01T21:00:00.000Z');
    await createBlock('2020-01-01T22:00:00.000Z', '2020-01-01T23:00:00.000Z');
    await createBlock('2020-01-05T20:00:00.000Z', '2020-01-05T21:00:00.000Z');
    const res = await fetch(`${baseUrl}/planned-sessions/nights?from=2020-01-01&to=2020-01-03`);
    expect(res.status).toBe(200);
    const nights = (await res.json()).data;
    expect(nights).toHaveLength(1);
    expect(nights[0]).toMatchObject({ objectId: 'M42', blocks: 2, plannedSec: 7200, status: 'missed' });
  });

  it('rejects malformed ranges', async () => {
    expect((await fetch(`${baseUrl}/planned-sessions/nights?from=2020-01-05&to=2020-01-01`)).status).toBe(422);
    expect((await fetch(`${baseUrl}/planned-sessions/nights?from=yesterday&to=2020-01-01`)).status).toBe(422);
  });
});

describe('GET /planned-sessions: LP filter', () => {
  const post = (extra: Record<string, unknown>) => fetch(`${baseUrl}/planned-sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ objectId: 'M42', objectName: 'Orion Nebula', ra: 5.588, dec: -5.391, startTime: '2026-11-01T03:00:00.000Z', endTime: '2026-11-01T04:00:00.000Z', ...extra }),
  });
  const listed = async (qs: string) => (await (await fetch(`${baseUrl}/planned-sessions${qs}`)).json()).data as { filter: string | null; lightPollutionFilter: boolean }[];

  it('says which blocks use the filter, with and without outcomes', async () => {
    // A named narrowband filter and a broadband band give opposite answers; both list paths (with and without outcomes) must carry the derived field.
    await post({ filter: 'Ha' });
    await post({ filterBand: 'broadband', startTime: '2026-11-01T05:00:00.000Z', endTime: '2026-11-01T06:00:00.000Z' });
    for (const qs of ['', '?outcomes=0']) {
      const rows = await listed(qs);
      expect(rows.map(r => r.lightPollutionFilter)).toEqual([true, false]);
    }
  });
});

describe('PATCH /planned-sessions/:id — position', () => {
  const patch = (id: number, body: Record<string, unknown>) => fetch(`${baseUrl}/planned-sessions/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  it('moves a block to new times with a new position', async () => {
    const block = await createBlock('2026-10-14T18:00:00.000Z', '2026-10-14T19:00:00.000Z');
    const res = await patch(block.id, { startTime: '2026-10-14T20:00:00.000Z', endTime: '2026-10-14T21:00:00.000Z', ra: 5.6, dec: -5.4 });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({ ra: 5.6, dec: -5.4, startTime: '2026-10-14T20:00:00.000Z' });
  });

  it('refuses a position off the sky', async () => {
    const block = await createBlock('2026-10-14T18:00:00.000Z', '2026-10-14T19:00:00.000Z');
    expect((await patch(block.id, { ra: 24 })).status).toBe(422);
    expect((await patch(block.id, { dec: 91 })).status).toBe(422);
    const list = (await (await fetch(`${baseUrl}/planned-sessions`)).json()).data;
    expect(list[0]).toMatchObject({ ra: 5.588, dec: -5.391 });
  });
});

describe('planned-sessions — a block name', () => {
  const body = { objectId: 'IC434', objectName: 'IC434 (NOMOON)', ra: 5.68, dec: -2.46, startTime: '2026-12-31T20:10:00.000Z', endTime: '2026-12-31T23:20:00.000Z' };
  const send = async (method: string, path: string, payload: unknown) => {
    const res = await fetch(`${baseUrl}/planned-sessions${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    return { status: res.status, body: await res.json() };
  };

  it('is accepted missing, null and set on create', async () => {
    expect((await send('POST', '', body)).body.data.name).toBeNull();
    expect((await send('POST', '', { ...body, name: null })).body.data.name).toBeNull();
    expect((await send('POST', '', { ...body, name: 'Horsehead, no Moon' })).body.data.name).toBe('Horsehead, no Moon');
  });

  it('is accepted missing, null and set on patch, and refused past 80 characters', async () => {
    const { id } = (await send('POST', '', body)).body.data;
    expect((await send('PATCH', `/${id}`, { name: 'Horsehead in Ha' })).body.data.name).toBe('Horsehead in Ha');
    expect((await send('PATCH', `/${id}`, { notes: 'clear sky' })).body.data.name).toBe('Horsehead in Ha');
    expect((await send('PATCH', `/${id}`, { name: null })).body.data.name).toBeNull();
    expect((await send('PATCH', `/${id}`, { name: 'x'.repeat(81) })).status).toBe(422);
    const listed = (await fetch(`${baseUrl}/planned-sessions?outcomes=0`).then(r => r.json())).data;
    expect(listed[0]).toMatchObject({ name: null, objectName: 'IC434 (NOMOON)' });
  });
});
