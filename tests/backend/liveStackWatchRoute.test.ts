import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { apiEnvelope } from '../../server/middleware/apiEnvelope.js';

const profile = { id: 't1', hostname: '192.168.1.221', kind: 'seestar-s50-pro', archivedAt: null };
const session = { running: false, watch: vi.fn(), start: vi.fn(), stop: vi.fn(), touch: vi.fn(), status: () => ({ running: session.running }) };

vi.mock('../../server/lib/telescopes.js', () => ({ getProfileById: () => profile }));
vi.mock('../../server/lib/liveStack/session.js', () => ({
  getLiveStack: () => session,
  isLiveStackCamera: () => false,
}));

import { liveStackRouter } from '../../server/routes/liveStack.js';

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => { req.userRole = req.headers['x-role'] === 'admin' ? 'admin' : 'viewer'; next(); });
  app.use('/telescopes/:id/live-stack', liveStackRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });

const watch = (role: string) => fetch(`${baseUrl}/telescopes/t1/live-stack/watch`, { method: 'POST', headers: { 'x-role': role } });

describe('starting the live view', () => {
  it('lets an admin start it, and lets a viewer join one that is already running', async () => {
    session.running = false;
    session.watch.mockClear();
    expect((await watch('viewer')).status).toBe(403);
    expect(session.watch).not.toHaveBeenCalled();
    expect((await watch('admin')).status).toBe(200);
    expect(session.watch).toHaveBeenCalledTimes(1);
    session.running = true;
    expect((await watch('viewer')).status).toBe(200);
    expect(session.watch).toHaveBeenCalledTimes(2);
  });
});
