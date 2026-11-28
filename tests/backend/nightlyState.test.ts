import { describe, it, expect, afterAll, vi } from 'vitest';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const dir = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-nightly-state-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { getNightlyLastRanDate, setNightlyLastRanDate } from '../../server/lib/nightlyState';

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

describe('the nightly batch run date', () => {
  it('is saved in the database, so a restart still knows it ran', async () => {
    expect(getNightlyLastRanDate()).toBeNull();
    setNightlyLastRanDate('2026-11-26');
    vi.resetModules(); // what a restart does to in-memory state
    const reloaded = await import('../../server/lib/nightlyState');
    expect(reloaded.getNightlyLastRanDate()).toBe('2026-11-26');
  });
});
