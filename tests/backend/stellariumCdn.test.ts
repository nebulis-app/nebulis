import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StellariumCdnCache, isPlausibleTilePath, tileOrderOf, cacheLimitFromEnv, MAX_FILE_BYTES, MAX_REFUSED_ENTRIES } from '../../server/lib/stellariumCdn';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stellarium-cdn-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const ok = (bytes: number, type = 'image/webp') => () => Promise.resolve(new Response(Buffer.alloc(bytes, 1), { status: 200, headers: { 'content-type': type } }));

describe('tile order limit', () => {
  it('reads the order and refuses ones that do not exist', () => {
    expect(tileOrderOf('surveys/dss/v1/Norder7/Dir0/Npix5.webp')).toBe(7);
    expect(tileOrderOf('stellarium-web/x/properties')).toBeNull();
    expect(isPlausibleTilePath('surveys/dss/v1/Norder9/Dir0/Npix5.webp')).toBe(true);
    expect(isPlausibleTilePath('surveys/dss/v1/Norder10/Dir0/Npix5.webp')).toBe(false);
    expect(isPlausibleTilePath('surveys/dss/v1/Norder99/Dir0/Npix5.webp')).toBe(false);
  });
  it('reads the cache cap from the environment, with a floor', () => {
    expect(cacheLimitFromEnv('64')).toBe(64 * 1024 * 1024);
    expect(cacheLimitFromEnv('1')).toBe(512 * 1024 * 1024);
    expect(cacheLimitFromEnv(undefined)).toBe(512 * 1024 * 1024);
  });
});

describe('StellariumCdnCache', () => {
  it('fetches once for identical requests that arrive together, and writes the file', async () => {
    let calls = 0;
    const cache = new StellariumCdnCache({ dir, fetchImpl: () => { calls += 1; return ok(100)(); } });
    const file = path.join(dir, 'h', 'a.webp');
    const [a, b, c] = await Promise.all([1, 2, 3].map(() => cache.fetchThrough('h', 'a.webp', file)));
    expect(calls).toBe(1);
    for (const r of [a, b, c]) expect(r.kind).toBe('body');
    expect(fs.statSync(file).size).toBe(100);
    expect(fs.readdirSync(path.join(dir, 'h')).filter(n => n.endsWith('.part'))).toEqual([]);
  });

  it('remembers a 403 instead of asking the CDN again', async () => {
    let calls = 0;
    let t = 1_000;
    const cache = new StellariumCdnCache({ dir, now: () => t, fetchImpl: () => { calls += 1; return Promise.resolve(new Response('', { status: 403 })); } });
    const file = path.join(dir, 'h', 'x.webp');
    expect(await cache.fetchThrough('h', 'x.webp', file)).toEqual({ kind: 'status', status: 403 });
    expect(await cache.fetchThrough('h', 'x.webp', file)).toEqual({ kind: 'status', status: 403 });
    expect(calls).toBe(1);
    t += 11 * 60 * 1000;
    await cache.fetchThrough('h', 'x.webp', file);
    expect(calls).toBe(2);
  });

  it('does not remember a server error', async () => {
    let calls = 0;
    const cache = new StellariumCdnCache({ dir, fetchImpl: () => { calls += 1; return Promise.resolve(new Response('', { status: 500 })); } });
    const file = path.join(dir, 'h', 'y.webp');
    await cache.fetchThrough('h', 'y.webp', file);
    await cache.fetchThrough('h', 'y.webp', file);
    expect(calls).toBe(2);
  });

  it('refuses a file that is too large, declared or not', async () => {
    const declared = new StellariumCdnCache({
      dir,
      fetchImpl: () => Promise.resolve(new Response('x', { status: 200, headers: { 'content-length': String(MAX_FILE_BYTES + 1) } })),
    });
    expect(await declared.fetchThrough('h', 'big.bin', path.join(dir, 'h', 'big.bin'))).toEqual({ kind: 'status', status: 413 });
    expect(fs.existsSync(path.join(dir, 'h', 'big.bin'))).toBe(false);
  });

  it('answers 502 when the network fails', async () => {
    const cache = new StellariumCdnCache({ dir, fetchImpl: () => Promise.reject(new Error('offline')) });
    expect(await cache.fetchThrough('h', 'z.webp', path.join(dir, 'h', 'z.webp'))).toEqual({ kind: 'status', status: 502 });
  });

  it('drops the oldest files when over the cap and leaves the newest', async () => {
    const cache = new StellariumCdnCache({ dir, maxBytes: 1000, fetchImpl: ok(400) });
    for (let i = 0; i < 4; i++) {
      await cache.fetchThrough('h', `t${i}.webp`, path.join(dir, 'h', `t${i}.webp`));
      // Distinct mtimes so "oldest" is defined.
      const stamp = new Date(Date.now() - (10 - i) * 1000);
      fs.utimesSync(path.join(dir, 'h', `t${i}.webp`), stamp, stamp);
    }
    const left = fs.readdirSync(path.join(dir, 'h')).sort();
    const total = left.reduce((n, f) => n + fs.statSync(path.join(dir, 'h', f)).size, 0);
    expect(total).toBeLessThanOrEqual(1000);
    expect(left).toContain('t3.webp');
    expect(left).not.toContain('t0.webp');
  });

  it('never runs more than a few fetches at once', async () => {
    let live = 0;
    let peak = 0;
    const cache = new StellariumCdnCache({
      dir,
      fetchImpl: async () => {
        live += 1; peak = Math.max(peak, live);
        await new Promise(r => setTimeout(r, 10));
        live -= 1;
        return new Response(Buffer.alloc(10), { status: 200 });
      },
    });
    await Promise.all(Array.from({ length: 20 }, (_, i) => cache.fetchThrough('h', `p${i}.webp`, path.join(dir, 'h', `p${i}.webp`))));
    expect(peak).toBeLessThanOrEqual(6);
  });

  it('keeps the remembered refusals under a cap, however many made-up paths are asked for', async () => {
    const cache = new StellariumCdnCache({ dir, fetchImpl: () => Promise.resolve(new Response('', { status: 404 })) });
    for (let i = 0; i < MAX_REFUSED_ENTRIES + 300; i++) await cache.fetchThrough('h', `made-up/${i}.webp`, path.join(dir, 'h', `${i}.webp`));
    expect(cache.refusedCount).toBeLessThanOrEqual(MAX_REFUSED_ENTRIES);
    expect(cache.refusedCount).toBeGreaterThan(MAX_REFUSED_ENTRIES - 5);
  });

  it('drops an expired refusal when it is looked up again', async () => {
    let t = 0;
    const cache = new StellariumCdnCache({ dir, now: () => t, fetchImpl: () => Promise.resolve(new Response('', { status: 404 })) });
    await cache.fetchThrough('h', 'a.webp', path.join(dir, 'h', 'a.webp'));
    expect(cache.refusedCount).toBe(1);
    t += 11 * 60 * 1000;
    await cache.fetchThrough('h', 'a.webp', path.join(dir, 'h', 'a.webp'));
    expect(cache.refusedCount).toBe(1);
  });
});
