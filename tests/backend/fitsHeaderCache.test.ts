import { describe, it, expect, afterAll, vi } from 'vitest';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-fitsheadercache-'));
  _process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { headerValuesOf } from '../../server/lib/library/fitsHeaderCache';

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

const write = (file: string, gain: number) => {
  const card = (k: string, v: string) => `${k.padEnd(8)}= ${v.padStart(20)}`.padEnd(80);
  const header = [card('SIMPLE', 'T'), card('GAIN', String(gain)), 'END'.padEnd(80)].join('').padEnd(2880);
  fs.writeFileSync(file, header);
};

describe('headerValuesOf', () => {
  it('reads a file again only when its size or date changes', async () => {
    const file = path.join(TEST_DATA_DIR, 'a.fit');
    write(file, 80);
    const stamp = { size: 2880, mtimeMs: 1000 };
    expect((await headerValuesOf(file, stamp)).GAIN).toBe(80);

    write(file, 200);
    expect((await headerValuesOf(file, stamp)).GAIN).toBe(80);
    expect((await headerValuesOf(file, { size: 2880, mtimeMs: 2000 })).GAIN).toBe(200);
  });

  it('answers nothing for a file it cannot read, and does not remember that', async () => {
    const file = path.join(TEST_DATA_DIR, 'later.fit');
    const stamp = { size: 2880, mtimeMs: 1000 };
    expect(await headerValuesOf(file, stamp)).toEqual({});
    write(file, 90);
    expect((await headerValuesOf(file, stamp)).GAIN).toBe(90);
  });
});
