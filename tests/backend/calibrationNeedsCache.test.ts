/** The "What's missing" scan reads every object's headers: one answer per period, shared while it is worked out. */
import { describe, it, expect, vi } from 'vitest';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-calibration-needs-cache-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { afterAll } from 'vitest';
import { calibrationNeeds, _resetCalibrationNeedsForTests } from '../../server/lib/library/calibrationNeeds';

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

describe('calibrationNeeds cache', () => {
  it('shares the work for one period, keeps each period apart, and asks again after a minute', async () => {
    _resetCalibrationNeedsForTests();
    const now = new Date('2026-12-05T18:00:00Z');
    const a = calibrationNeeds(30, now);
    expect(calibrationNeeds(30, new Date(now.getTime() + 1000))).toBe(a);
    const b = calibrationNeeds(90, now);
    expect(b).not.toBe(a);
    // Switching back to 30 days within the minute does not scan again.
    expect(calibrationNeeds(30, new Date(now.getTime() + 2000))).toBe(a);
    const [ra, rb] = await Promise.all([a, b]);
    expect([ra.days, rb.days]).toEqual([30, 90]);
    expect(calibrationNeeds(30, new Date(now.getTime() + 61_000))).not.toBe(a);
  });
});
