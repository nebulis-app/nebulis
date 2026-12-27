import { describe, it, expect, vi, afterAll } from 'vitest';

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
import { STARTRAILS_OBJECT_TYPE } from '../../server/lib/library/dwarfStartrails';
import { VIDEOS_OBJECT_TYPE } from '../../server/lib/library/dwarfVideos';
import { WIDE_CAPTURES } from '../../server/lib/library/seestarWideCapture';
import { COLLECTION_TYPES } from '../../src/lib/targetSearch';

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

// The web app cannot import server code, so it keeps its own list. This is what keeps the two in step.
describe('capture collection types', () => {
  it.each([STARTRAILS_OBJECT_TYPE, VIDEOS_OBJECT_TYPE, ...WIDE_CAPTURES.map(c => c.objectType)])(
    'the web app knows "%s" is a collection, not a target',
    type => expect(COLLECTION_TYPES.has(type)).toBe(true),
  );
});
