import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import os from 'os';
import path from 'path';
import fs from 'fs';

// DATA_DIR must point at a temp dir before any server module loads (see folderImport.test.ts).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-importfail-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import { scanImportFolder } from '../../server/lib/library/folderScan';
import { commitFolderImport, getImportStatus, getImportHistory } from '../../server/lib/library/import';
import { IMPORT_TMP_BASE } from '../../server/lib/library/importStaging';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { getActiveSite, updateSite } from '../../server/lib/observingSites';
import db from '../../server/lib/db';

const NAMES = ['shot_20250110-220000.jpg', 'shot_20250110-220100.jpg', 'shot_20250110-220200.jpg'];
const made: string[] = [];

function makeSource(base = os.tmpdir()): string {
  fs.mkdirSync(base, { recursive: true });
  const root = fs.mkdtempSync(path.join(base, 'nebulis-src-'));
  made.push(root);
  fs.mkdirSync(path.join(root, 'M 31'));
  NAMES.forEach((n, i) => fs.writeFileSync(path.join(root, 'M 31', n), `picture ${i}`));
  return root;
}

async function importAll(root: string) {
  const scan = await scanImportFolder(root, {});
  await commitFolderImport({
    rootPath: root,
    objects: scan.objects.map(o => ({ folderName: o.folderName, targetObjectId: 'M31', targetFolderName: o.folderName, sessionMap: {} })),
  });
  return getImportStatus();
}

const libraryJpgs = () => (fs.readdirSync(LIBRARY_DIR, { recursive: true }) as string[])
  .filter(p => p.endsWith('.jpg') && !p.split(path.sep).some(s => s.startsWith('.')));

// chmod does not stop root from reading.
describe.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('folder import with files that cannot be copied', () => {
  beforeAll(() => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline in tests')));
    updateSite(getActiveSite().id, { timezone: 'UTC' });
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    for (const dir of [...made, TEST_DATA_DIR]) fs.rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(() => {
    fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
    for (const table of ['libraryFiles', 'librarySessions', 'libraryObjects', 'importHistory']) db.prepare(`DELETE FROM "${table}"`).run();
  });

  it('counts them apart, names them in status and history, and a second run copies them', async () => {
    const root = makeSource();
    const locked = NAMES.slice(1).map(n => path.join(root, 'M 31', n));
    locked.forEach(f => fs.chmodSync(f, 0o000));

    const status = await importAll(root);
    expect(libraryJpgs()).toHaveLength(1);
    expect(status.filesImported).toBe(1);
    expect(status.filesErrored).toBe(2);
    expect(status.failedFiles?.map(f => f.name).sort()).toEqual(NAMES.slice(1).map(n => `M 31/${n}`));
    // The error goes into alerts, which can leave the server: a count only, no file names or paths.
    expect(status.error).toBe('2 files could not be copied. Run the import again to retry.');
    expect(status.failedFiles?.map(f => f.code)).toEqual(['permission', 'permission']);
    expect(JSON.stringify(status.failedFiles)).not.toContain(root);

    const [entry] = getImportHistory().entries;
    expect(entry.newFiles).toBe(1);
    expect(entry.filesErrored).toBe(2);
    expect(entry.failedFiles?.map(f => f.name)).toContain(`M 31/${NAMES[2]}`);
    expect(entry.error).toBe(status.error);
    expect(entry.failedFiles?.[0].code).toBe('permission');
    expect(JSON.stringify(entry)).not.toContain(root);

    locked.forEach(f => fs.chmodSync(f, 0o644));
    const retry = await importAll(root);
    expect(retry.filesImported).toBe(2);
    expect(retry.skippedFiles).toBe(1);
    expect(retry.error).toBeNull();
    expect(retry.failedFiles ?? []).toEqual([]);
    expect(libraryJpgs()).toHaveLength(3);
  });

  it('keeps the uploaded copy of a failed file so it can be tried again', async () => {
    const root = makeSource(IMPORT_TMP_BASE);
    const locked = path.join(root, 'M 31', NAMES[0]);
    fs.chmodSync(locked, 0o000);

    const status = await importAll(root);
    expect(status.filesErrored).toBe(1);
    expect(fs.existsSync(locked)).toBe(true);

    fs.chmodSync(locked, 0o644);
    const retry = await importAll(root);
    expect(retry.error).toBeNull();
    expect(libraryJpgs()).toHaveLength(3);
    expect(fs.existsSync(root)).toBe(false);
  });

  it('counts a calibration file that could not be kept', async () => {
    const root = makeSource();
    fs.mkdirSync(path.join(root, 'CALI_FRAME'));
    const dark = path.join(root, 'CALI_FRAME', 'dark.fits');
    fs.writeFileSync(dark, 'dark');
    fs.chmodSync(dark, 0o000);

    const status = await importAll(root);
    fs.chmodSync(dark, 0o644);
    expect(status.filesImported).toBe(3);
    expect(status.failedFiles?.map(f => f.name)).toEqual(['CALI_FRAME/dark.fits']);
  });
});
