import { describe, it, expect, vi } from 'vitest';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(root, 'nebulis-widecapture-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { wideCaptureForFolder, wideCaptureForObjectId, getWideCaptureObjectId, WIDE_CAPTURES } from '../../server/lib/library/seestarWideCapture';
import { isObjectFolder, parseFilename, sessionNightFor } from '../../server/lib/telescopeFiles';

describe('Seestar wide camera folders', () => {
  it('maps each family to one shared object, whichever folder it is in', () => {
    expect(wideCaptureForFolder('Meteor_sub')?.capture.objectName).toBe('Seestar Meteors');
    expect(wideCaptureForFolder('meteor')?.capture.objectName).toBe('Seestar Meteors');
    expect(wideCaptureForFolder('MilkyWay_sub')?.capture.objectName).toBe('Seestar Milky Way');
    expect(wideCaptureForFolder('Startrails')?.capture.objectName).toBe('Seestar Star Trails');
  });

  it('does not import Startrails_sub, whose meteor frames Meteor_sub already holds', () => {
    expect(wideCaptureForFolder('Startrails_sub')?.import).toBe(false);
    expect(wideCaptureForFolder('Startrails')?.import).toBe(true);
    expect(wideCaptureForFolder('Meteor_sub')?.import).toBe(true);
    expect(wideCaptureForFolder('MilkyWay_sub')?.import).toBe(true);
  });

  it('leaves real targets alone', () => {
    for (const name of ['M 31', 'NGC 891_sub', 'Meteor Crater', 'Planetary_Photo', 'Milky Way Core']) expect(wideCaptureForFolder(name)).toBeNull();
    expect(isObjectFolder('Startrails')).toBe(true);
  });

  it('gives each family its own stable id', () => {
    const ids = WIDE_CAPTURES.map(getWideCaptureObjectId);
    expect(new Set(ids).size).toBe(3);
    for (const c of WIDE_CAPTURES) expect(wideCaptureForObjectId(getWideCaptureObjectId(c))).toBe(c);
  });

  it('reads the night from the scope\'s wide camera file names', () => {
    const meteor = parseFilename('startrails_20261110204132_20261110_204302_meteor.jpg');
    expect(meteor.date).toBe('2026-11-10');
    expect(parseFilename('startrails_20261110204132_20261110_204302_meteor_thn.jpg')).toMatchObject({ date: '2026-11-10', isThumbnail: true });
    expect(sessionNightFor(meteor)).toBe('2026-11-10');
    const milky = parseFilename('20261015-044409.jpg');
    expect(milky.date).toBe('2026-10-15');
    expect(parseFilename('20261015-044409_thn.jpg')).toMatchObject({ date: '2026-10-15', isThumbnail: true });
  });
});

import { afterAll } from 'vitest';
afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));
