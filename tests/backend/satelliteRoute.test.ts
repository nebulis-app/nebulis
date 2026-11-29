import { describe, it, expect, afterAll, vi } from 'vitest';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-satroute-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

// No test may reach CelesTrak: it bans IP addresses that send it bad traffic.
const mockFetch = vi.hoisted(() => vi.fn());
vi.mock('undici', async (importOriginal) => {
  const actual = await importOriginal<typeof import('undici')>();
  return { ...actual, fetch: mockFetch };
});

import fs from 'fs';
import { startSatelliteCatalogRefresh } from '../../server/lib/satelliteCatalog';
import { satelliteRouter } from '../../server/routes/satellite';

const TLE = [
  'ISS (ZARYA)',
  '1 25544U 98067A   24001.00000000  .00000000  00000-0  00000-0 0  9990',
  '2 25544  51.6400 000.0000 0000000   0.0000   0.0000 15.50000000000000',
].join('\n');

afterAll(() => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

describe('satellite catalog', () => {
  it('does no network work just by being imported', () => {
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('exposes the catalog and nothing that identifies satellites', () => {
    const paths = satelliteRouter.stack.map(layer => layer.route?.path);
    expect(paths).toEqual(['/catalog/status', '/catalog/refresh']);
  });

  it('downloads at startup and again once the cache is a day old', async () => {
    vi.useFakeTimers();
    mockFetch.mockImplementation(async () => new Response(TLE));
    const timer = startSatelliteCatalogRefresh();
    try {
      await vi.advanceTimersByTimeAsync(0);
      // The dated archive is written in the background; let it land before the clock moves.
      await vi.waitFor(() => expect(fs.readdirSync(`${TEST_DATA_DIR}/tle-archive`).some(f => f.endsWith('.json.gz'))).toBe(true));
      const atStartup = mockFetch.mock.calls.length;
      expect(atStartup).toBeGreaterThan(0);

      await vi.advanceTimersByTimeAsync(23 * 60 * 60 * 1000);
      expect(mockFetch.mock.calls.length).toBe(atStartup);

      await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
      expect(mockFetch.mock.calls.length).toBeGreaterThan(atStartup);
      await vi.waitFor(() => expect(fs.readdirSync(`${TEST_DATA_DIR}/tle-archive`).filter(f => f.endsWith('.json.gz'))).toHaveLength(2));
    } finally {
      clearInterval(timer);
      vi.useRealTimers();
    }
  });
});
