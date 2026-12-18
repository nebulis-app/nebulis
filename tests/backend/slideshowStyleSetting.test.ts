import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { apiAuth } from '../../server/middleware/auth';
import { settingsRouter } from '../../server/routes/settings';
import { registerUser } from '../../server/lib/auth';
import db from '../../server/lib/db';

let server: http.Server;
let baseUrl: string;
let admin: { token: string };

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use(apiAuth);
  app.use('/settings', settingsRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

// tests/setup.ts clears users between tests, so each signs in afresh.
beforeEach(async () => {
  db.prepare('DELETE FROM users').run();
  const created = await registerUser('slideshowadmin', 'password123');
  admin = { token: created.token };
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
});

async function call(method: 'GET' | 'PUT', body?: unknown) {
  const res = await fetch(`${baseUrl}/settings`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() as { data: { slideshowStyle?: string } } };
}

describe('slideshowStyle setting', () => {
  it('defaults to kenBurns', async () => {
    expect((await call('GET')).body.data.slideshowStyle).toBe('kenBurns');
  });

  it('saves zoomOut and reads it back', async () => {
    expect((await call('PUT', { slideshowStyle: 'zoomOut' })).status).toBe(200);
    expect((await call('GET')).body.data.slideshowStyle).toBe('zoomOut');
  });

  it('keeps the stored value when an update leaves it out', async () => {
    await call('PUT', { slideshowStyle: 'mix' });
    await call('PUT', { planetariumShowInfo: false });
    expect((await call('GET')).body.data.slideshowStyle).toBe('mix');
  });

  it('refuses an unknown style', async () => {
    expect((await call('PUT', { slideshowStyle: 'spin' })).status).toBe(422);
  });
});
