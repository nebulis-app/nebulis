import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

// Redirect DATA_DIR to a temp dir before any server module loads (db.ts captures it at import time).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-health-details-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { apiAuth } from '../../server/middleware/auth';
import { healthDetailsRouter } from '../../server/routes/healthDetails';
import { registerUser } from '../../server/lib/auth';
import { createLoopStats } from '../../server/lib/eventLoopMonitor';
import { memoryReport } from '../../server/lib/runtimeHealth';

describe('event loop stats', () => {
  it('keeps the slowest tick even when the 99th percentile hides it', () => {
    const stats = createLoopStats({ windowMs: 1000, keep: 3 });
    // 200 on-time ticks and one 7 second freeze: the p99 stays near zero, the maximum shows the freeze.
    for (let i = 0; i < 200; i++) stats.record(1, 1000 + i);
    stats.record(7000, 1300);
    const report = stats.report();
    expect(report.worstMaxMs).toBe(7000);
    expect(report.worstP99Ms).toBeLessThan(100);
    expect(report.lastWindow).toBeNull();
  });

  it('closes a window after its length and keeps only the newest ones', () => {
    const stats = createLoopStats({ windowMs: 1000, keep: 2 });
    stats.record(5, 0);
    stats.record(300, 500);
    stats.record(1, 1000); // closes window 1 (max 300)
    stats.record(1, 2000); // closes window 2
    stats.record(1, 3000); // closes window 3: window 1 is dropped
    const report = stats.report();
    expect(report.windowsKept).toBe(2);
    expect(report.worstMaxMs).toBe(1);
    expect(report.lastWindow).toMatchObject({ ticks: 1, maxMs: 1 });
  });

  it('reports zeros before any tick', () => {
    expect(createLoopStats().report()).toEqual({ windowSeconds: 60, lastWindow: null, worstP99Ms: 0, worstMaxMs: 0, windowsKept: 0 });
  });
});

describe('memoryReport', () => {
  it('rounds bytes to tenths of a megabyte', () => {
    expect(memoryReport({ rss: 157286400, heapUsed: 52428800, heapTotal: 78643200, external: 1572864, arrayBuffers: 0 }))
      .toEqual({ rssMb: 150, heapUsedMb: 50, heapTotalMb: 75, externalMb: 1.5 });
  });
});

describe('GET /health/details', () => {
  let server: http.Server;
  let baseUrl: string;
  let adminToken: string;
  let viewerToken: string;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    const v1 = express.Router();
    v1.use(apiEnvelope);
    v1.use(apiAuth);
    v1.use('/health/details', healthDetailsRouter);
    app.use('/api/v1', v1);
    server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
    adminToken = (await registerUser('admin', 'secret-password')).token;
    viewerToken = (await registerUser('viewer', 'secret-password', undefined, undefined, 'viewer')).token;
  });

  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  });

  const get = async (token?: string) => {
    const res = await fetch(`${baseUrl}/health/details`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    return { status: res.status, body: await res.json() as { data: Record<string, unknown> } };
  };

  it('answers an admin with event-loop and memory figures', async () => {
    const { status, body } = await get(adminToken);
    expect(status).toBe(200);
    expect(body.data).toMatchObject({
      eventLoop: { windowSeconds: 60, worstP99Ms: expect.any(Number), worstMaxMs: expect.any(Number) },
      memory: { rssMb: expect.any(Number), heapUsedMb: expect.any(Number) },
      libraryBusy: false,
    });
  });

  it('refuses a viewer and a request with no sign-in', async () => {
    expect((await get(viewerToken)).status).toBe(403);
    expect((await get()).status).toBe(401);
  });
});
