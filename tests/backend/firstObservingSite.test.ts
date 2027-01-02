import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'fs';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-firstsite-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import { createSite, getActiveSite, getDefaultSite, listSites } from '../../server/lib/observingSites';

afterAll(() => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

describe('the first site a person adds', () => {
  it('takes the place of the empty one made at first start', () => {
    const placeholder = getDefaultSite();
    expect(placeholder.latitude).toBeNull();

    const added = createSite({ name: 'Flagstaff', latitude: 35.2, longitude: -111.66, timezone: 'America/Phoenix' });

    expect(listSites().map(s => s.name)).toEqual(['Flagstaff']);
    expect(added.isDefault).toBe(true);
    expect(getActiveSite()).toMatchObject({ name: 'Flagstaff', latitude: 35.2 });
  });

  it('leaves the next one as a second site', () => {
    createSite({ name: 'Dark site', latitude: 36, longitude: -112, timezone: 'America/Phoenix' });
    expect(listSites().map(s => s.name)).toEqual(['Flagstaff', 'Dark site']);
    expect(getDefaultSite().name).toBe('Flagstaff');
  });
});
