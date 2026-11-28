import { describe, it, expect, afterAll, beforeEach, vi } from 'vitest';

// Redirect DATA_DIR / LIBRARY_DIR to a temp dir before any server module loads
// (paths.ts captures them at import time). Same setup as deleteLocalFileProcessedImage.test.ts.
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-keeprow-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { stmts } from '../../server/lib/library/objects';
import { deleteProcessedImage } from '../../server/lib/library/processed';
import { LIBRARY_DIR } from '../../server/lib/paths';
import db from '../../server/lib/db';

const OBJECT_ID = 'KeepRowObj';
const FILE = 'image1.png';

function rowCount(): number {
  return db.prepare<[string], { c: number }>('SELECT COUNT(*) as c FROM sessionProcessedImages WHERE objectId = ?')
    .get(OBJECT_ID)!.c;
}

afterAll(() => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  db.prepare('DELETE FROM libraryObjects WHERE objectId = ?').run(OBJECT_ID);
  db.prepare('DELETE FROM sessionProcessedImages WHERE objectId = ?').run(OBJECT_ID);
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.join(LIBRARY_DIR, OBJECT_ID, 'processed'), { recursive: true });
  stmts.upsertObject.run(
    OBJECT_ID, OBJECT_ID, 0, new Date().toISOString(), 0, null,
    null, null, null, null, null, null, null, null, null,
  );
  stmts.insertProcessedImage.run(
    'keep_row_1', OBJECT_ID, '2026-05-25', FILE, FILE,
    '', '', 0, 'image/png', new Date().toISOString(), null, 'user',
  );
});

describe('deleteProcessedImage', () => {
  it('removes the row once the file is gone', () => {
    fs.writeFileSync(path.join(LIBRARY_DIR, OBJECT_ID, 'processed', FILE), 'x');
    deleteProcessedImage('keep_row_1');
    expect(rowCount()).toBe(0);
    expect(fs.existsSync(path.join(LIBRARY_DIR, OBJECT_ID, 'processed', FILE))).toBe(false);
  });

  it('clears the row when the file is already missing', () => {
    deleteProcessedImage('keep_row_1');
    expect(rowCount()).toBe(0);
  });

  it('keeps the row and throws when the file cannot be removed', () => {
    // A directory where the file should be: unlink fails with a code other than ENOENT.
    fs.mkdirSync(path.join(LIBRARY_DIR, OBJECT_ID, 'processed', FILE));
    expect(() => deleteProcessedImage('keep_row_1')).toThrow();
    expect(rowCount()).toBe(1);
  });
});
