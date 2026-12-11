import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import fs from 'fs';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-skyspace-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import { prefetchSkyImage } from '../../server/lib/skyImage';
import { resetCdsBreaker } from '../../server/lib/skyImageFallback';

const COORDS = { ra: 83.8, dec: -5.4 };
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const fetchMock = vi.fn(async () => new Response(JPEG, { status: 200 }));

/** Make every volume report `bytes` free. */
function freeSpace(bytes: number) {
  vi.spyOn(fs, 'statfsSync').mockReturnValue({ bsize: 1, bavail: bytes } as ReturnType<typeof fs.statfsSync>);
}
const FULL = 10 * 1024 * 1024;

beforeEach(() => {
  resetCdsBreaker();
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => {
  vi.unstubAllGlobals();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

describe('sky images on a nearly full drive', () => {
  it('does not fetch or save a new picture', async () => {
    freeSpace(FULL);
    expect(await prefetchSkyImage('SpaceNew1', COORDS)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fetches once there is room again, without remembering a miss', async () => {
    freeSpace(FULL);
    await prefetchSkyImage('SpaceLater1', COORDS);
    vi.restoreAllMocks();
    expect(await prefetchSkyImage('SpaceLater1', COORDS)).toBeTruthy();
  });

  it('still returns a picture it already has', async () => {
    const saved = await prefetchSkyImage('SpaceCached1', COORDS);
    freeSpace(FULL);
    expect(await prefetchSkyImage('SpaceCached1', COORDS)).toBe(saved);
  });

  it('keeps the old picture when asked to replace it', async () => {
    const saved = await prefetchSkyImage('SpaceForce1', COORDS);
    freeSpace(FULL);
    expect(await prefetchSkyImage('SpaceForce1', { ...COORDS, force: true })).toBe(saved);
    expect(fs.existsSync(saved!)).toBe(true);
  });
});
