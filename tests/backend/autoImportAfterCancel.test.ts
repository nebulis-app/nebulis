import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-autocancel-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import { tick } from '../../server/lib/library/housekeeping';
import { claimImportLock, releaseImportLock, cancelImport, runImport, getImportStatus, getImportLockStartedAt } from '../../server/lib/library/import';
import { createProfile } from '../../server/lib/telescopes';

afterAll(() => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

describe('auto-import after a canceled sync', () => {
  it('waits for the telescope\'s own interval instead of starting again within a minute', async () => {
    const share = fs.mkdtempSync(path.join(os.tmpdir(), 'autocancel-share-'));
    fs.mkdirSync(path.join(share, 'M42'));
    fs.writeFileSync(path.join(share, 'M42', 'Stacked_5_M42_10.0s_IRCUT_20260621-220000.jpg'), 'x');
    const profile = createProfile({ name: 'Canceled', kind: 'other', connectionType: 'local', localPath: share, autoImportEnabled: true, autoImportInterval: 60 });

    // A sync started by hand, canceled while it runs.
    expect(claimImportLock()).toBe(true);
    const run = runImport(undefined, undefined, { telescopeId: profile.id, manual: true });
    cancelImport();
    await run;
    releaseImportLock();
    const startedBefore = getImportLockStartedAt();

    await tick();
    expect(getImportStatus().running).toBe(false);
    expect(getImportLockStartedAt()).toBe(startedBefore);

    // An interval later it syncs again as usual.
    const later = Date.now() + 61 * 60 * 1000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    await tick();
    vi.restoreAllMocks();
    expect(getImportLockStartedAt()).not.toBe(startedBefore);
    await vi.waitFor(() => expect(getImportStatus().running).toBe(false), { timeout: 10_000, interval: 20 });
    fs.rmSync(share, { recursive: true, force: true });
  }, 20_000);
});
