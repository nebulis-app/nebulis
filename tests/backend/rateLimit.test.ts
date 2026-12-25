// Pictures must not use up the limit for everything else, and people behind one address must not share it.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { apiRateLimiter, beforeAuthRateLimiter, isPictureRequest, takeRenderTurn } from '../../server/middleware/rateLimit';

let server: Server;
let base = '';

beforeAll(async () => {
  const app = express();
  app.get('/render', apiEnvelope, async (req, res) => { if (await takeRenderTurn(req, res)) res.apiSuccess({}); });
  app.use(apiEnvelope, beforeAuthRateLimiter, (req, res, next) => {
    if (req.headers['x-user'] === 'refused') { res.apiError(401, 'UNAUTHORIZED', 'no'); return; }
    if (typeof req.headers['x-user'] === 'string') req.userId = req.headers['x-user'];
    next();
  }, apiRateLimiter, (_req, res) => { res.apiSuccess({}); });
  await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });

const status = async (path: string, user: string) => {
  const res = await fetch(base + path, { headers: { 'x-user': user } });
  await res.arrayBuffer();
  return res.status;
};
/** How many of `n` requests got each status. */
async function burst(path: string, user: string, n: number): Promise<Record<number, number>> {
  const counts: Record<number, number> = {};
  for (let sent = 0; sent < n; sent += 50) {
    for (const s of await Promise.all(Array.from({ length: Math.min(50, n - sent) }, () => status(path, user)))) counts[s] = (counts[s] ?? 0) + 1;
  }
  return counts;
}

describe('request limits', () => {
  it('knows the picture routes, and only reads of them', () => {
    for (const path of ['/library/file', '/library/file/thumbnail', '/library/objects/M%2031/thumbnail', '/catalog/M31/image',
      '/library/processed-images/abc', '/library/fits-thumbnail']) {
      expect(isPictureRequest({ method: 'GET', path }), path).toBe(true);
      expect(isPictureRequest({ method: 'DELETE', path }), path).toBe(false);
    }
    for (const path of ['/library/objects', '/catalog/M31/sky', '/auth/me', '/library/focus', '/library/files']) {
      expect(isPictureRequest({ method: 'GET', path }), path).toBe(false);
    }
  });

  it('does not count pictures against other requests, nor one user against another', async () => {
    expect(await burst('/library/file/thumbnail', 'ann', 1500)).toEqual({ 200: 1500 });
    expect(await burst('/library/objects', 'ann', 1250)).toEqual({ 200: 1200, 429: 50 });
    expect(await status('/library/objects', 'ben')).toBe(200);
    expect(await status('/library/file/thumbnail', 'ann')).toBe(200);
  });

  it('limits making pictures that are not cached yet', async () => {
    expect(await burst('/render', 'ann', 650)).toEqual({ 200: 600, 429: 50 });
  });

  // Last: it uses up the address's refusals, on a picture path as well.
  it('still stops a flood of refused sign-ins, wherever they are sent', async () => {
    const counts = await burst('/library/image-history/x/file', 'refused', 1300);
    expect(counts[429]).toBeGreaterThan(50);
  });
});
