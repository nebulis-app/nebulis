import { describe, it, expect, afterAll, beforeEach, vi } from 'vitest';

// Redirect DATA_DIR before any server module loads (paths.ts captures it at import time).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-trash-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { stmts, deleteLocalObject } from '../../server/lib/library/objects';
import { deleteLocalSession, deleteSessionSubFrames, deletedFileKeys } from '../../server/lib/library/observations';
import { emptyLibraryTrash, LIBRARY_TRASH_DIR } from '../../server/lib/library/libraryTrash';
import { setObjectLayout } from '../../server/lib/library/libraryLayout';
import { LIBRARY_DIR } from '../../server/lib/paths';
import db from '../../server/lib/db';

const ID = 'M31';
const NIGHT = '2026-12-28';
const DIR = `${NIGHT}_00-00-00`;
const FRAME = 'Light_M 31_10.0s_IRCUT_20261228-173659.fit';
const at = (...p: string[]) => path.join(LIBRARY_DIR, ID, ...p);
const write = (...p: string[]) => { fs.mkdirSync(path.dirname(at(...p)), { recursive: true }); fs.writeFileSync(at(...p), 'data'); };
const trash = () => path.join(LIBRARY_DIR, LIBRARY_TRASH_DIR);

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

beforeEach(() => {
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  stmts.upsertObject.run(ID, ID, 0, new Date().toISOString(), 0, null, null, null, null, null, null, null, null, null, null);
  setObjectLayout(ID, 'nested');
});

describe('deleting a night or an object', () => {
  it('takes the whole night folder out at once, thumbnails included, then empties the trash', async () => {
    write(DIR, FRAME);
    write(DIR, '.thumbs', `${FRAME}.v6.jpg`);

    expect((await deleteLocalSession(ID, NIGHT)).failed).toEqual([]);
    expect(fs.existsSync(at(DIR))).toBe(false);
    expect(deletedFileKeys(ID).size).toBe(1);

    await emptyLibraryTrash();
    expect(fs.readdirSync(trash())).toEqual([]);
  });

  it('keeps a folder that also holds another night, and removes only this night\'s files', async () => {
    const other = 'Light_M 31_10.0s_IRCUT_20261101-210000.fit';
    write(DIR, FRAME);
    write(DIR, other);

    await deleteLocalSession(ID, NIGHT);
    expect(fs.existsSync(at(DIR, FRAME))).toBe(false);
    expect(fs.existsSync(at(DIR, other))).toBe(true);
  });

  it('keeps a file in the folder that is recorded as another object\'s', async () => {
    const theirs = 'Light_M 32_10.0s_IRCUT_20261228-180000.fit';
    write(DIR, FRAME);
    write(DIR, theirs);
    db.prepare(`INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, captureDate, captureTime, importedAt)
      VALUES ('M32', ?, ?, ?, 'sub', ?, '180000', ?)`).run(`${ID}/${DIR}/${theirs}`, theirs, theirs, NIGHT, new Date().toISOString());

    await deleteLocalSession(ID, NIGHT);
    expect(fs.existsSync(at(DIR, FRAME))).toBe(false);
    expect(fs.existsSync(at(DIR, theirs))).toBe(true);
  });

  it('takes an object folder out at once', async () => {
    write(DIR, FRAME);
    await deleteLocalObject(ID);
    expect(fs.existsSync(at())).toBe(false);
    await emptyLibraryTrash();
    expect(fs.readdirSync(trash())).toEqual([]);
  });

  it('still removes the folder when it cannot be moved to the trash', async () => {
    write(DIR, FRAME);
    write(DIR, '.thumbs', `${FRAME}.v6.jpg`);
    // A file where the trash folder should be, so the move fails.
    fs.writeFileSync(trash(), 'in the way');

    expect((await deleteLocalSession(ID, NIGHT)).failed).toEqual([]);
    expect(fs.existsSync(at(DIR))).toBe(false);
    write(DIR, FRAME);
    await deleteLocalObject(ID);
    expect(fs.existsSync(at())).toBe(false);
  });

  it('deletes only the sub-frames of the night, and reports one it could not remove', async () => {
    const stuck = 'Light_M 31_10.0s_IRCUT_20261228-173800.fit';
    const stacked = 'Stacked_40_M 31_10.0s_IRCUT_20261228-180000.jpg';
    // More than are removed at once.
    const frames = Array.from({ length: 40 }, (_, i) => `Light_M 31_10.0s_IRCUT_20261228-1737${String(i).padStart(2, '0')}.fit`);
    for (const f of [...frames, stuck, stacked]) write(DIR, f);
    const unlink = fs.promises.unlink;
    const spy = vi.spyOn(fs.promises, 'unlink').mockImplementation(async p => {
      if (String(p).endsWith(stuck)) throw Object.assign(new Error('in use'), { code: 'EBUSY' });
      return unlink(p);
    });
    try {
      expect(await deleteSessionSubFrames(ID, NIGHT)).toEqual({ deleted: 40, failed: [`${DIR}/${stuck}`] });
    } finally {
      spy.mockRestore();
    }
    expect(fs.readdirSync(at(DIR)).sort()).toEqual([stuck, stacked].sort());
  });
});
