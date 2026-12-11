import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-libreason-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

// The network step is faked so each failing step can be produced on demand. The folder and
// marker checks in libraryPath run for real against a temp folder standing in for the share.
const connectMock = vi.hoisted(() => vi.fn());
vi.mock('../../server/lib/libraryNetwork', async importOriginal => {
  const real = await importOriginal<typeof import('../../server/lib/libraryNetwork')>();
  return {
    ...real,
    connectNetworkLibrary: connectMock,
    isNetworkLibraryMounted: vi.fn(async () => true),
    resolveNetworkLibraryPath: vi.fn(() => path.join(TEST_DATA_DIR, 'share')),
  };
});

vi.mock('../../server/lib/volumes', async importOriginal => {
  const real = await importOriginal<typeof import('../../server/lib/volumes')>();
  return { ...real, listVolumes: vi.fn(async () => []) };
});

const logMock = vi.hoisted(() => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }));
vi.mock('../../server/lib/logger', async importOriginal => {
  const real = await importOriginal<typeof import('../../server/lib/logger')>();
  return { ...real, log: { ...real.log, ...logMock } };
});

import {
  checkLibraryAvailability,
  getLibraryLocationInfo,
  getLibraryAvailabilityHistory,
  getLastLibraryAvailability,
  resetLibraryAvailabilityReport,
  setLibraryPath,
  setNetworkLibraryConfig,
  getLibraryId,
  writeMarker,
  MARKER_FILENAME,
} from '../../server/lib/libraryPath';

const SHARE = path.join(TEST_DATA_DIR, 'share');
const reachable = { reachable: true, probeMs: 4 };

afterAll(() => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(async () => {
  await setLibraryPath('');
  setNetworkLibraryConfig({ host: '192.168.4.30', share: 'share', domain: '', username: 'u', password: 'secret-pw', subpath: 'Nebulis' });
  resetLibraryAvailabilityReport();
  connectMock.mockReset();
  Object.values(logMock).forEach(m => m.mockReset());
  fs.rmSync(SHARE, { recursive: true, force: true });
});

describe('why the library is unavailable', () => {
  it('names an unreachable host and logs it once, not once per request', async () => {
    connectMock.mockResolvedValue({ reachable: false, failure: 'host-unreachable' });
    const first = await checkLibraryAvailability();
    expect(first).toMatchObject({ available: false, step: 'host-unreachable' });
    expect(first.detail).toContain('192.168.4.30');
    await checkLibraryAvailability();
    await checkLibraryAvailability();
    expect(logMock.warn).toHaveBeenCalledTimes(1);
    expect(logMock.warn.mock.calls[0][0]).toMatchObject({ step: 'host-unreachable', host: '192.168.4.30', share: 'share' });
  });

  it('says a cached probe answer was cached', async () => {
    connectMock.mockResolvedValue({ reachable: false, failure: 'host-unreachable', probeCached: true });
    const result = await checkLibraryAvailability();
    expect(result.detail).toContain('cached');
  });

  it('names a folder that cannot be opened and carries the net use error', async () => {
    connectMock.mockResolvedValue({ ...reachable, connectError: 'Authentication failed. (net use error 1326)' });
    const result = await checkLibraryAvailability();
    expect(result).toMatchObject({ available: false, step: 'folder-error', connectError: 'Authentication failed. (net use error 1326)' });
    expect(result.detail).toContain('ENOENT');
    expect(logMock.warn.mock.calls[0][0]).toMatchObject({ connectError: 'Authentication failed. (net use error 1326)' });
  });

  it('names a folder with no marker, and a marker for another library', async () => {
    connectMock.mockResolvedValue(reachable);
    fs.mkdirSync(SHARE, { recursive: true });
    expect(await checkLibraryAvailability()).toMatchObject({ available: false, step: 'marker-missing' });

    writeMarker(SHARE, 'someone-elses-library');
    expect(await checkLibraryAvailability()).toMatchObject({ available: false, step: 'marker-mismatch' });
    // The cause changed, so it is logged again, once.
    expect(logMock.warn).toHaveBeenCalledTimes(2);
    expect(logMock.warn.mock.calls[1][1]).toContain('cause changed');
  });

  it('names a marker that is not ours', async () => {
    connectMock.mockResolvedValue(reachable);
    fs.mkdirSync(SHARE, { recursive: true });
    fs.writeFileSync(path.join(SHARE, MARKER_FILENAME), 'not json');
    expect(await checkLibraryAvailability()).toMatchObject({ available: false, step: 'marker-invalid' });
  });

  it('logs the recovery with how long it was down', async () => {
    connectMock.mockResolvedValue({ reachable: false, failure: 'host-unreachable' });
    await checkLibraryAvailability();

    connectMock.mockResolvedValue(reachable);
    fs.mkdirSync(SHARE, { recursive: true });
    writeMarker(SHARE, getLibraryId());
    expect(await checkLibraryAvailability()).toMatchObject({ available: true });
    expect(logMock.info).toHaveBeenCalledTimes(1);
    expect(logMock.info.mock.calls[0][0]).toMatchObject({ refusedChecks: 1 });
    expect(logMock.info.mock.calls[0][0].downMs).toBeGreaterThanOrEqual(0);

    // Healthy checks after that say nothing.
    await checkLibraryAvailability();
    expect(logMock.info).toHaveBeenCalledTimes(1);
  });

  it('never puts the password in a log line', async () => {
    connectMock.mockResolvedValue({ ...reachable, connectError: 'Connection failed.' });
    await checkLibraryAvailability();
    const logged = JSON.stringify(logMock.warn.mock.calls);
    expect(logged).not.toContain('secret-pw');
  });
});

describe('many requests at once', () => {
  it('share one check instead of each probing the share', async () => {
    let release: (v: { reachable: boolean; failure: 'host-unreachable' }) => void = () => {};
    connectMock.mockImplementation(() => new Promise(resolve => { release = resolve; }));
    const checks = Array.from({ length: 30 }, () => checkLibraryAvailability());
    release({ reachable: false, failure: 'host-unreachable' });
    const results = await Promise.all(checks);
    expect(connectMock).toHaveBeenCalledTimes(1);
    expect(results.every(r => r.step === 'host-unreachable')).toBe(true);
    expect(logMock.warn).toHaveBeenCalledTimes(1);
  });

  it('check again once the first has finished', async () => {
    connectMock.mockResolvedValue({ reachable: false, failure: 'host-unreachable' });
    await checkLibraryAvailability();
    await checkLibraryAvailability();
    expect(connectMock).toHaveBeenCalledTimes(2);
  });
});

describe('where the cause shows up', () => {
  it('is on the library location info, and absent when available', async () => {
    connectMock.mockResolvedValue({ reachable: false, failure: 'host-unreachable' });
    const down = await getLibraryLocationInfo();
    expect(down.available).toBe(false);
    expect(down.unavailable).toMatchObject({ step: 'host-unreachable' });

    connectMock.mockResolvedValue(reachable);
    fs.mkdirSync(SHARE, { recursive: true });
    writeMarker(SHARE, getLibraryId());
    const up = await getLibraryLocationInfo();
    expect(up.available).toBe(true);
    expect(up.unavailable).toBeUndefined();
  });

  it('keeps a history of changes for the debug log, and the last result', async () => {
    connectMock.mockResolvedValue({ reachable: false, failure: 'host-unreachable' });
    await checkLibraryAvailability();
    expect(getLastLibraryAvailability()).toMatchObject({ available: false, step: 'host-unreachable' });
    connectMock.mockResolvedValue(reachable);
    fs.mkdirSync(SHARE, { recursive: true });
    writeMarker(SHARE, getLibraryId());
    await checkLibraryAvailability();
    const texts = getLibraryAvailabilityHistory().map(e => e.text);
    expect(texts[0]).toContain('unavailable: host-unreachable');
    expect(texts[1]).toContain('available again');
  });
});
