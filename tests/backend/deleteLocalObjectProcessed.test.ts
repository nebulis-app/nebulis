/** Deleting an object takes its finished pictures too: a restored object must not list pictures whose files are gone. */
import { describe, it, expect, afterAll, beforeEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-deleteprocessed-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

const { libraryPresent } = vi.hoisted(() => ({ libraryPresent: vi.fn(async () => true) }));
vi.mock('../../server/lib/libraryPath.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../../server/lib/libraryPath')>()),
  isLibraryAvailable: libraryPresent,
}));

import db from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { stmts, deleteLocalObject, restoreLocalObject } from '../../server/lib/library/objects';
import { dropMissingProcessedImages } from '../../server/lib/library/processed';
import { versionsDir } from '../../server/lib/imageEdit/versions';

function seedObject(objectId: string, folder = objectId): void {
  fs.mkdirSync(path.join(LIBRARY_DIR, folder, 'processed'), { recursive: true });
  stmts.upsertObject.run(objectId, folder, 0, new Date().toISOString(), 0, null,
    objectId, objectId, 'Galaxy', '', '', null, null, null, null);
}

/** A finished picture with everything that hangs off it: a star, the cover, an edit with its files, and a snapshot. */
function seedPicture(id: string, objectId: string, folder = objectId): string {
  const filename = `${id}.jpg`;
  const rel = `${folder}/processed/${filename}`;
  const now = new Date().toISOString();
  fs.writeFileSync(path.join(LIBRARY_DIR, rel), 'jpg');
  stmts.insertProcessedImage.run(id, objectId, null, filename, filename, '', '', 3, 'image/jpeg', now, null, 'user');
  db.prepare('INSERT INTO imageFavorites (imagePath, userId) VALUES (?, ?)').run(rel, 'u1');
  db.prepare('UPDATE libraryObjects SET galleryImage = ?, galleryImageUserSet = 1 WHERE objectId = ?').run(rel, objectId);
  db.prepare('INSERT INTO imageEdits (imageId, objectId, recipe, updatedAt) VALUES (?, ?, ?, ?)').run(id, objectId, '{}', now);
  db.prepare('INSERT INTO imageEditSnapshots (id, imageId, objectId, name, recipe, createdAt) VALUES (?, ?, ?, ?, ?, ?)')
    .run(`snap-${id}`, id, objectId, 'first', '{}', now);
  fs.mkdirSync(versionsDir(id), { recursive: true });
  return rel;
}

const count = (sql: string, value: string): number => db.prepare<[string], { n: number }>(sql).get(value)?.n ?? -1;

function traces(id: string, rel: string) {
  return {
    row: count('SELECT COUNT(*) AS n FROM sessionProcessedImages WHERE id = ?', id),
    favorite: count('SELECT COUNT(*) AS n FROM imageFavorites WHERE imagePath = ?', rel),
    cover: count('SELECT COUNT(*) AS n FROM libraryObjects WHERE galleryImage = ?', rel),
    edit: count('SELECT COUNT(*) AS n FROM imageEdits WHERE imageId = ?', id),
    snapshot: count('SELECT COUNT(*) AS n FROM imageEditSnapshots WHERE imageId = ?', id),
    editFiles: fs.existsSync(versionsDir(id)) ? 1 : 0,
  };
}
const NONE = { row: 0, favorite: 0, cover: 0, edit: 0, snapshot: 0, editFiles: 0 };
const ALL = { row: 1, favorite: 1, cover: 1, edit: 1, snapshot: 1, editFiles: 1 };

beforeEach(() => { libraryPresent.mockResolvedValue(true); });
afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

describe('deleting an object with finished pictures', () => {
  it('forgets the pictures and everything kept about them, so a restore starts clean', async () => {
    seedObject('M31');
    const rel = seedPicture('pic-m31', 'M31');
    expect(traces('pic-m31', rel)).toEqual(ALL);

    await deleteLocalObject('M31');
    expect(traces('pic-m31', rel)).toEqual(NONE);

    restoreLocalObject('M31');
    expect(stmts.getAllProcessedImagesForObject.all('M31')).toEqual([]);
  });

  it('in a folder two objects share, removes only its own pictures', async () => {
    seedObject('Shared', 'Shared');
    seedObject('SHARED', 'SHARED');
    const mine = seedPicture('pic-mine', 'Shared');
    const other = seedPicture('pic-other', 'SHARED', 'Shared');

    await deleteLocalObject('Shared');

    expect(fs.existsSync(path.join(LIBRARY_DIR, mine))).toBe(false);
    expect(fs.existsSync(path.join(LIBRARY_DIR, other))).toBe(true);
    expect(traces('pic-mine', mine).row).toBe(0);
    expect(traces('pic-other', other).row).toBe(1);
  });
});

describe('restoring an object deleted by an older version', () => {
  it('drops the pictures whose files are gone and keeps the ones still there', async () => {
    seedObject('M33');
    const gone = seedPicture('pic-gone', 'M33');
    const kept = seedPicture('pic-kept', 'M33');
    fs.unlinkSync(path.join(LIBRARY_DIR, gone));

    await dropMissingProcessedImages('M33');

    expect(traces('pic-gone', gone)).toEqual(NONE);
    expect(traces('pic-kept', kept).row).toBe(1);
  });

  it('drops nothing while the library is not there, because then every file looks missing', async () => {
    seedObject('M51');
    const rel = seedPicture('pic-m51', 'M51');
    fs.unlinkSync(path.join(LIBRARY_DIR, rel));
    libraryPresent.mockResolvedValue(false);

    await dropMissingProcessedImages('M51');

    expect(traces('pic-m51', rel)).toEqual(ALL);
  });
});
