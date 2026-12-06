/**
 * Response compression (server/lib/compression.ts).
 *
 * Mounts the real middleware on a bare express app (no supertest, matching
 * spaFallback.test.ts) so the policy is exercised as configured, not the
 * library's own defaults: large text/JSON is gzipped, small JSON below the
 * threshold is not, and an already-compressed format is never re-compressed.
 *
 * The failure this prevents is the one measured on 2026-12-06: without
 * compression the first visit shipped 3.31 MiB of JavaScript and CSS and took
 * 19.1 s to LCP on a 1.6 Mbps link, against 1.00 MiB and 7.2 s with it.
 *
 * Raw http, not fetch: fetch in Node decompresses the body and hides the bytes
 * this test is about.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import zlib from 'node:zlib';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { compressResponses } from '../../server/lib/compression.js';

const BIG = {
  objects: Array.from({ length: 200 }, (_, i) => ({
    id: `M${i + 1}`,
    name: `Object ${i + 1}`,
    type: 'Emission Nebula',
    note: 'captured from the telescope over several nights',
  })),
};

let server: http.Server;
let port: number;

function request(path: string, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, headers }, res => {
      const chunks: Buffer[] = [];
      res.on('data', c => chunks.push(c as Buffer));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

beforeAll(async () => {
  const app = express();
  app.use(compressResponses);
  app.get('/big', (_req, res) => { res.json(BIG); });
  app.get('/small', (_req, res) => { res.json({ ok: true }); });
  app.get('/picture', (_req, res) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.end(Buffer.alloc(4096, 7));
  });
  server = app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => new Promise<void>(resolve => server.close(() => resolve())));

describe('response compression', () => {
  it('gzips a JSON body over the threshold', async () => {
    const res = await request('/big', { 'Accept-Encoding': 'gzip' });
    expect(res.status).toBe(200);
    expect(res.headers['content-encoding']).toBe('gzip');
    expect(String(res.headers.vary)).toContain('Accept-Encoding');
    expect(JSON.parse(zlib.gunzipSync(res.body).toString())).toEqual(BIG);
  });

  it('leaves a body under the threshold alone', async () => {
    const res = await request('/small', { 'Accept-Encoding': 'gzip' });
    expect(res.headers['content-encoding']).toBeUndefined();
    expect(JSON.parse(res.body.toString())).toEqual({ ok: true });
  });

  it('never re-compresses an already-compressed format', async () => {
    const res = await request('/picture', { 'Accept-Encoding': 'gzip' });
    expect(res.headers['content-encoding']).toBeUndefined();
    expect(res.body.length).toBe(4096);
  });

  it('sends the body as it is to a client that did not ask for compression', async () => {
    const res = await request('/big', { 'Accept-Encoding': 'identity' });
    expect(res.headers['content-encoding']).toBeUndefined();
    expect(JSON.parse(res.body.toString())).toEqual(BIG);
  });
});
