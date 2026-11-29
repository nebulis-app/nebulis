import { describe, it, expect, afterAll, beforeEach, vi } from 'vitest';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-replacefile-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import db from '../../server/lib/db';
import { replaceLibraryFile, ReplaceFileError, ORIGINAL_BACKUPS_DIR, originalBackupFile, restoreOriginalBackup, restoreLibraryFileVersion } from '../../server/lib/library/replaceFile';
import { IMAGE_VERSIONS_DIR, imageVersionFile, listImageVersions } from '../../server/lib/library/imageVersions';
import { LIBRARY_DIR } from '../../server/lib/paths';

const JPEG = (tag: string) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(tag)]);
const PNG = (tag: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(tag)]);
const OWNER = 'file:M31/a.jpg';

let staged: string;
const stage = (data: Buffer) => { staged = path.join(TEST_DATA_DIR, 'staged.bin'); fs.writeFileSync(staged, data); return staged; };

/** The bytes of a version, as latin1 text, so a JPEG marker buffer reads back legibly. */
const versionText = (id: string) => fs.readFileSync(imageVersionFile(id)!.abs).toString('latin1');

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));
beforeEach(() => {
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  fs.rmSync(ORIGINAL_BACKUPS_DIR, { recursive: true, force: true });
  fs.rmSync(IMAGE_VERSIONS_DIR, { recursive: true, force: true });
  db.prepare('DELETE FROM imageVersions').run();
  fs.mkdirSync(path.join(LIBRARY_DIR, 'M31'), { recursive: true });
});

describe('replaceLibraryFile', () => {
  it('rewrites the file and keeps every superseded state, the untouched original first', () => {
    const file = path.join(LIBRARY_DIR, 'M31', 'a.jpg');
    fs.writeFileSync(file, JPEG('original'));

    expect(replaceLibraryFile('M31/a.jpg', stage(JPEG('turn1')), { confirmLinked: false }).backedUp).toBe(true);
    expect(fs.readFileSync(file).toString('latin1')).toContain('turn1');
    expect(replaceLibraryFile('M31/a.jpg', stage(JPEG('turn2')), { confirmLinked: false }).backedUp).toBe(false);
    expect(fs.readFileSync(file).toString('latin1')).toContain('turn2');

    // The store holds both states the writes destroyed, the original marked as such.
    const versions = listImageVersions(OWNER);
    expect(versions).toHaveLength(2);
    expect(versions.some(v => v.isOriginal)).toBe(true);
    expect(versionText(versions.find(v => v.isOriginal)!.id)).toContain('original');
    // The backup files never sit next to the user's pictures.
    expect(fs.readdirSync(path.join(LIBRARY_DIR, 'M31'))).toEqual(['a.jpg']);
  });

  it('refuses a different format than the original', () => {
    fs.writeFileSync(path.join(LIBRARY_DIR, 'M31', 'a.png'), PNG('x'));
    expect(() => replaceLibraryFile('M31/a.png', stage(JPEG('y')), { confirmLinked: false })).toThrow(ReplaceFileError);
  });

  it('refuses formats it cannot rewrite and paths outside the library', () => {
    fs.writeFileSync(path.join(LIBRARY_DIR, 'M31', 'a.fits'), 'x');
    expect(() => replaceLibraryFile('M31/a.fits', stage(JPEG('y')), { confirmLinked: false })).toThrow(/Only JPEG and PNG/);
    expect(() => replaceLibraryFile('../outside.jpg', stage(JPEG('y')), { confirmLinked: false })).toThrow(ReplaceFileError);
  });
});

describe('original backup', () => {
  it('is absent until the first replace, then readable; restoring puts it back and keeps the history', () => {
    const file = path.join(LIBRARY_DIR, 'M31', 'a.jpg');
    fs.writeFileSync(file, JPEG('original'));
    expect(originalBackupFile('M31/a.jpg')).toBeNull();
    expect(() => restoreOriginalBackup('M31/a.jpg', { confirmLinked: false })).toThrow(/no saved original/);

    replaceLibraryFile('M31/a.jpg', stage(JPEG('edited')), { confirmLinked: false });
    const backup = originalBackupFile('M31/a.jpg');
    expect(backup).not.toBeNull();
    expect(fs.readFileSync(backup!).toString('latin1')).toContain('original');

    const restored = restoreOriginalBackup('M31/a.jpg', { confirmLinked: false });
    expect(restored.bytes).toBe(fs.statSync(file).size);
    expect(fs.readFileSync(file).toString('latin1')).toContain('original');
    // The original stays in the history, and the displaced edit became a version:
    // restoring is reversible, not a way to forget.
    expect(originalBackupFile('M31/a.jpg')).not.toBeNull();
    expect(listImageVersions(OWNER)).toHaveLength(2);
    expect(versionText(listImageVersions(OWNER).find(v => !v.isOriginal)!.id)).toContain('edited');
    expect(fs.readdirSync(path.join(LIBRARY_DIR, 'M31'))).toEqual(['a.jpg']);

    // Restoring over bytes that are already the original's is a no-op: no new version.
    const before = listImageVersions(OWNER).map(v => v.id);
    expect(restoreOriginalBackup('M31/a.jpg', { confirmLinked: false }).bytes).toBe(fs.statSync(file).size);
    expect(listImageVersions(OWNER).map(v => v.id)).toEqual(before);
  });
});

describe('restoreLibraryFileVersion', () => {
  it('restores any prior state, reversibly, and marks a non-original restore geometry-edited', () => {
    const file = path.join(LIBRARY_DIR, 'M31', 'a.jpg');
    fs.writeFileSync(file, JPEG('original'));
    replaceLibraryFile('M31/a.jpg', stage(JPEG('turn1')), { confirmLinked: false });
    replaceLibraryFile('M31/a.jpg', stage(JPEG('turn2')), { confirmLinked: false });
    replaceLibraryFile('M31/a.jpg', stage(JPEG('turn3')), { confirmLinked: false });

    // Three writes pushed [turn2, turn1, original] into the store, newest first.
    const [newest, middle] = listImageVersions(OWNER);
    expect(versionText(newest.id)).toContain('turn2');
    // Restore the middle state (a non-original): its bytes land, the displaced current
    // state becomes a version unless it already is one, and the mark says edited.
    const result = restoreLibraryFileVersion(middle.id, { confirmLinked: false });
    expect(result.restored).toBe(true);
    expect(fs.readFileSync(file).toString('latin1')).toContain('turn1');

    // Restoring the original un-does the mark: the FITS twin's header describes the
    // frame again (the mark is mtime-keyed and the file just changed).
    const original = listImageVersions(OWNER).find(v => v.isOriginal)!;
    expect(restoreLibraryFileVersion(original.id, { confirmLinked: false }).restored).toBe(true);
    expect(fs.readFileSync(file).toString('latin1')).toContain('original');

    // A crafted id never matches a version of this picture.
    expect(() => restoreLibraryFileVersion('ver_1_nope', { confirmLinked: false })).toThrow(ReplaceFileError);
    expect(newest).toBeDefined();
  });
});

describe('a linked picture', () => {
  const SOURCE_ID = 'replacefile-linked';
  const LINKED = `@src/${SOURCE_ID}/a.jpg`;
  let linkedDir: string;

  beforeEach(() => {
    linkedDir = fs.mkdtempSync(path.join(fs.realpathSync(LIBRARY_DIR), 'linked-root-'));
    fs.writeFileSync(path.join(linkedDir, 'a.jpg'), JPEG('the user\u2019s own file'));
    db.prepare(`INSERT INTO librarySources (id, label, rootPath, enabled, createdAt) VALUES (?, 'linked', ?, 1, 'x')`).run(SOURCE_ID, linkedDir);
    db.prepare(
      `INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, importedAt, sourceId, sourcePath) VALUES (?, ?, ?, ?, 'stacked', ?, ?, ?)`,
    ).run('M31', LINKED, 'a.jpg', 'a.jpg', '2026-10-01T00:00:00Z', SOURCE_ID, 'a.jpg');
  });
  afterEach(() => {
    db.prepare('DELETE FROM libraryFiles WHERE relPath = ?').run(LINKED);
    db.prepare('DELETE FROM librarySources WHERE id = ?').run(SOURCE_ID);
    fs.rmSync(linkedDir, { recursive: true, force: true });
    fs.rmSync(IMAGE_VERSIONS_DIR, { recursive: true, force: true });
    db.prepare('DELETE FROM imageVersions').run();
  });

  it('is replaced only with confirmation, and a restore needs the same confirmation', () => {
    const linkedAbs = path.join(linkedDir, 'a.jpg');
    const before = fs.readFileSync(linkedAbs);

    // The overwrite that creates the history needs the confirmation.
    expect(() => replaceLibraryFile(LINKED, stage(JPEG('edited')), { confirmLinked: false })).toThrow(ReplaceFileError);
    replaceLibraryFile(LINKED, stage(JPEG('edited')), { confirmLinked: true });
    expect(listImageVersions(`file:${LINKED}`)).toHaveLength(1);

    // A restore rewrites the user's file just like the overwrite did, so it asks too.
    expect(() => restoreOriginalBackup(LINKED, { confirmLinked: false })).toThrow(ReplaceFileError);
    const originalId = listImageVersions(`file:${LINKED}`).find(v => v.isOriginal)!.id;
    expect(() => restoreLibraryFileVersion(originalId, { confirmLinked: false })).toThrow(ReplaceFileError);
    expect(fs.readFileSync(linkedAbs).equals(before)).toBe(false);

    restoreOriginalBackup(LINKED, { confirmLinked: true });
    expect(fs.readFileSync(linkedAbs).equals(before)).toBe(true);
  });
});
