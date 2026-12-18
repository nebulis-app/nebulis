import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-nameform-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import { locateStoredFile } from '../../server/lib/libraryPath';
import { LIBRARY_DIR } from '../../server/lib/paths';

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

/** A share that matches names byte for byte, which this machine's disk may not. */
function byteExact(...onDisk: string[]) {
  return async (p: string): Promise<fs.Stats> => {
    if (onDisk.includes(p)) return {} as fs.Stats;
    throw Object.assign(new Error('missing'), { code: 'ENOENT' });
  };
}

const name = 'M31/processed/Â° é.jpg';
const nfc = path.join(LIBRARY_DIR, name.normalize('NFC'));
const nfd = path.join(LIBRARY_DIR, name.normalize('NFD'));

describe('locateStoredFile', () => {
  it('finds a decomposed file asked for by its composed name', async () => {
    expect(await locateStoredFile(nfc, byteExact(nfd))).toBe(nfd);
  });
  it('finds a composed file asked for by its decomposed name', async () => {
    expect(await locateStoredFile(nfd, byteExact(nfc))).toBe(nfc);
  });
  it('keeps the asked path when it exists', async () => {
    expect(await locateStoredFile(nfc, byteExact(nfc, nfd))).toBe(nfc);
  });
  it('keeps the asked path when neither form exists, so the route reports it missing', async () => {
    expect(await locateStoredFile(nfc, byteExact())).toBe(nfc);
  });
  it('does not touch the disk for a plain ASCII name', async () => {
    const stat = vi.fn(byteExact());
    const plain = path.join(LIBRARY_DIR, 'M31/a.jpg');
    expect(await locateStoredFile(plain, stat)).toBe(plain);
    expect(stat).not.toHaveBeenCalled();
  });
});
