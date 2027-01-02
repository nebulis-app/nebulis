import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

// Redirect DATA_DIR before any server module loads (mirrors plannerRoutes.test.ts).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-plannertonightdate-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { plannerRouter } from '../../server/routes/planner';
import { moonTimesForNight } from '../../server/lib/moonTimes';

// GET /planner/tonight?date= used to validate only the YYYY-MM-DD shape, so a
// calendar-invalid date like 2026-13-40 reached zonedDateTimeToUtc, rolled over
// to 2027-02-09, and returned a 200 plan for the wrong night.

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(apiEnvelope);
  app.use('/planner', plannerRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

async function getTonight(date: string): Promise<{ status: number; code: unknown }> {
  const res = await fetch(`${baseUrl}/planner/tonight?date=${encodeURIComponent(date)}&lat=40&lon=-74`);
  const body: unknown = await res.json();
  const error = typeof body === 'object' && body !== null && 'error' in body ? body.error : null;
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
  return { status: res.status, code };
}

describe('GET /planner/tonight — date must be a real calendar date', () => {
  it.each(['2026-13-40', '2026-02-30', '2026-00-10', 'not-a-date'])('rejects %s with 422 VALIDATION_ERROR', async date => {
    const { status, code } = await getTonight(date);
    expect(status).toBe(422);
    expect(code).toBe('VALIDATION_ERROR');
  });

  it('does not reject a real date (2024-02-29, a leap day) at validation', async () => {
    const { code } = await getTonight('2024-02-29');
    expect(code).not.toBe('VALIDATION_ERROR');
  });
});

// Home and Control only want the night's window from this endpoint. Without a
// way to say so they downloaded every visible target (2 MB) to read two times.
describe('GET /planner/tonight?windowOnly=true', () => {
  const get = async (query: string) => {
    const res = await fetch(`${baseUrl}/planner/tonight?date=2026-12-16&lat=40&lon=-74${query}`);
    expect(res.status).toBe(200);
    const body = await res.json() as { data: { targets: unknown[]; timelineStart: string | null; timelineEnd: string | null; nightStart: string | null; nightEnd: string | null; observerTimezone: string | null } };
    return body.data;
  };

  it('answers with the same night window as the full call and no targets', async () => {
    const window = await get('&windowOnly=true');
    expect(window.targets).toEqual([]);
    const full = await get('');
    expect(full.targets.length).toBeGreaterThan(0);
    for (const key of ['timelineStart', 'timelineEnd', 'nightStart', 'nightEnd', 'observerTimezone'] as const) {
      expect(window[key], key).not.toBeNull();
      expect(window[key], key).toBe(full[key]);
    }
  });

  it('gives the Moon the same rise and set the forecast does, past the end of the timeline', async () => {
    const res = await fetch(`${baseUrl}/planner/tonight?date=2026-12-26&lat=35.198&lon=-111.651&windowOnly=true`);
    const { data } = await res.json() as { data: { sunset: string; sunrise: string; moonUpIntervals: { start: string; end: string }[] } };
    const { rise, set } = moonTimesForNight(new Date(data.sunset), new Date(data.sunrise), 35.198, -111.651);
    expect(data.moonUpIntervals).toContainEqual({ start: rise!.toISOString(), end: set!.toISOString() });
    expect(rise!.toISOString().slice(0, 16)).toBe('2026-12-27T03:45');
  });

  it('does not put its empty answer in the cache the full call reads', async () => {
    await get('&minAlt=31&windowOnly=true');
    expect((await get('&minAlt=31')).targets.length).toBeGreaterThan(0);
  });
});
