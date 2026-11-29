import { describe, it, expect, afterAll, vi } from 'vitest';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-nightscopelog-'));
  _process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { startSession } from '../../server/lib/seestar/scopeLogStore';
import { sessionsForObjectNight } from '../../server/lib/seestar/sessionFigures';

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

const log = (target: string | null, night: string, at: string) =>
  startSession({ telescopeId: 'scope-1', night, reason: 'capture', target, at: new Date(at) });

describe("the Control sessions of an object's night", () => {
  it('finds them by the object their target names, mosaic panels included, oldest first', () => {
    const panel = log('M42 r1c2', '2026-11-23', '2026-11-24T09:40:00Z');
    const whole = log('M 42', '2026-11-23', '2026-11-24T09:00:00Z');
    log('M31', '2026-11-23', '2026-11-24T08:00:00Z');
    log('M42', '2026-11-22', '2026-11-23T08:00:00Z');
    log(null, '2026-11-23', '2026-11-24T07:00:00Z');

    expect(sessionsForObjectNight('M42', '2026-11-23').map(s => s.id)).toEqual([whole, panel]);
    expect(sessionsForObjectNight('M42', '2026-11-23')[0].telescopeId).toBe('scope-1');
  });

  it('answers a mosaic variant with the sessions of its object', () => {
    expect(sessionsForObjectNight('M42_mosaic', '2026-11-23')).toHaveLength(2);
  });
});
