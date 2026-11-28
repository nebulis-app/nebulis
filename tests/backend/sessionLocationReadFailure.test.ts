import { describe, it, expect, afterAll, vi } from 'vitest';

// DATA_DIR must point at a temp dir before any server module loads (paths.ts captures it at import).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-sessionloc-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { readFitsCoordsOutcome } from '../../server/lib/library/sessionLocation';

function card(key: string, value: string): string {
  return `${key.padEnd(8)}= ${value}`.padEnd(80);
}

function writeFits(name: string, cards: string[]): string {
  const header = [...cards, 'END'.padEnd(80)].join('').padEnd(2880);
  const file = path.join(TEST_DATA_DIR, name);
  fs.writeFileSync(file, header);
  return file;
}

afterAll(() => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

describe('readFitsCoordsOutcome', () => {
  it('is not settled when the file cannot be read, so "no location" is never cached for it', () => {
    const out = readFitsCoordsOutcome(path.join(TEST_DATA_DIR, 'spun-down-drive.fits'));
    expect(out).toEqual({ coords: null, settled: false });
  });

  it('is settled with coordinates when the header has them', () => {
    const file = writeFits('with-site.fits', [card('SIMPLE', 'T'), card('OBS-LAT', '35.9'), card('OBS-LONG', '-86.8')]);
    expect(readFitsCoordsOutcome(file)).toEqual({ coords: { lat: 35.9, lon: -86.8 }, settled: true });
  });

  it('is settled with no coordinates when the header genuinely has none', () => {
    const file = writeFits('no-site.fits', [card('SIMPLE', 'T')]);
    expect(readFitsCoordsOutcome(file)).toEqual({ coords: null, settled: true });
  });

  it('treats the (0, 0) "GPS not acquired" sentinel as a settled no-location answer', () => {
    const file = writeFits('no-gps.fits', [card('SIMPLE', 'T'), card('OBS-LAT', '0.0'), card('OBS-LONG', '0.0')]);
    expect(readFitsCoordsOutcome(file)).toEqual({ coords: null, settled: true });
  });
});
