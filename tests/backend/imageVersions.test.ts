/**
 * The image version store (server/lib/library/imageVersions.ts) on a real
 * filesystem and a real SQLite file, the way libraryFileOriginalDotPath.test.ts
 * mounts things: DATA_DIR under .test-tmp via vi.hoisted so the module's
 * DATA_DIR-derived paths land in the test tree.
 *
 * Refusal and containment first: the store must refuse a crafted id and refuse
 * to key an unresolvable path before any push is trusted.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'image-versions-'));
  process.env.DATA_DIR = dir;
  return dir;
});
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import fs from 'fs';
import path from 'path';
import db from '../../server/lib/db';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { libraryRouter } from '../../server/routes/library';
import { replaceLibraryFile, restoreLibraryFileVersion, importLegacyOriginalBackups, ORIGINAL_BACKUPS_DIR } from '../../server/lib/library/replaceFile';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { stmts, deleteLocalFile, getLocalObjects } from '../../server/lib/library/objects';
import { collectMediaItems } from '../../server/lib/library/objectMedia';
import { getLocalSessions } from '../../server/lib/library/observations';
import {
  getProcessedImages,
  deleteProcessedImage,
  moveProcessedImageToLibrary,
  replaceProcessedImageFile,
  restoreProcessedFileVersion,
} from '../../server/lib/library/processed';
import {
  IMAGE_VERSIONS_DIR,
  MAX_VERSIONS_PER_IMAGE,
  deleteImageVersion,
  dropImageVersions,
  dropImageVersionsByOwnerPrefix,
  hasImageVersions,
  imageVersionById,
  imageVersionFile,
  listImageVersions,
  ownerKeyForLibraryFile,
  ownerKeyForProcessedImage,
  ownerKeysWithVersions,
  pushImageVersion,
  pushUnlessAlreadyStored,
  rekeyImageVersions,
  sha256FileSync,
} from '../../server/lib/library/imageVersions';

const REL = 'M31/stacked.jpg';

function writeFile(abs: string, marker: string): void {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, `bytes of ${marker}`);
}

function sourceFor(marker: string): string {
  const abs = path.join(LIBRARY_DIR, 'source.jpg');
  writeFile(abs, marker);
  return abs;
}

/** JPEG-looking bytes, so a test can go through replaceLibraryFile's format check. */
const jpegBytes = (tag: string) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(tag)]);

beforeAll(() => {
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
});

afterAll(() => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

describe('the version store', () => {
  it('refuses a crafted id before it reaches the filesystem', () => {
    for (const bad of ['../escape', '/etc/passwd', 'ver_1_%2e%2e', 'ver_1_a/b', 'ver_1_a%00b', '', 'ver_x_y!']) {
      expect(imageVersionFile(bad), `id ${JSON.stringify(bad)}`).toBeNull();
      expect(imageVersionById(bad), `id ${JSON.stringify(bad)}`).toBeNull();
    }
  });

  it('refuses to key a path the resolver refuses', () => {
    expect(ownerKeyForLibraryFile('../../outside.jpg')).toBeNull();
    expect(ownerKeyForLibraryFile('/absolutely/not.jpg')).toBeNull();
    expect(ownerKeyForLibraryFile('@src/no-such-source/x.jpg')).toBeNull();
  });

  it('keys a resolvable path and a processed id', () => {
    expect(ownerKeyForLibraryFile(REL)).toBe(`file:${REL}`);
    expect(ownerKeyForProcessedImage('proc_1_abc')).toBe('proc:proc_1_abc');
  });

  it('pushes the untouched original first, then prior states, newest first', () => {
    const owner = ownerKeyForLibraryFile(REL) as string;

    const first = pushImageVersion(owner, sourceFor('the original'), 'image/jpeg');
    expect(first.isOriginal).toBe(true);

    const second = pushImageVersion(owner, sourceFor('the first edit'), 'image/jpeg');
    expect(second.isOriginal).toBe(false);

    const versions = listImageVersions(owner);
    expect(versions).toHaveLength(2);
    // Newest first, and the row order matches what the panel will show.
    expect(versions[0].id).toBe(second.id);
    expect(versions[1].id).toBe(first.id);
    expect(versions[1].isOriginal).toBe(true);
    expect(versions[0].isOriginal).toBe(false);
    // The pushed bytes are intact and retrievable by id.
    expect(fs.readFileSync(imageVersionFile(first.id)?.abs ?? '', 'utf8')).toBe('bytes of the original');
    expect(hasImageVersions(owner)).toBe(true);
    expect(ownerKeysWithVersions().has(owner)).toBe(true);
  });

  it('serves a version with its mimeType, and 404s one whose file is gone', () => {
    const owner = ownerKeyForLibraryFile(REL) as string;
    const pushed = pushImageVersion(owner, sourceFor('mime check'), 'image/png');
    const file = imageVersionFile(pushed.id);
    expect(file?.mimeType).toBe('image/png');
    expect(file?.bytes).toBe(fs.statSync(file?.abs ?? '').size);

    fs.rmSync(file?.abs ?? '');
    expect(imageVersionFile(pushed.id)).toBeNull();
    // The row survives a missing file (the panel lists it, restore will say why not).
    expect(imageVersionById(pushed.id)?.id).toBe(pushed.id);
  });

  it('caps history at the constant and never evicts the original', () => {
    const owner = `file:${REL}`;
    dropImageVersions(owner);
    let originalId = '';
    for (let i = 0; i < MAX_VERSIONS_PER_IMAGE + 5; i++) {
      const pushed = pushImageVersion(owner, sourceFor(`edit ${i}`), 'image/jpeg');
      if (pushed.isOriginal) originalId = pushed.id;
    }
    const versions = listImageVersions(owner);
    expect(versions).toHaveLength(MAX_VERSIONS_PER_IMAGE);
    expect(versions.some(v => v.id === originalId && v.isOriginal)).toBe(true);
    // The oldest non-original versions were the ones evicted.
    expect(versions.some(v => v.id.startsWith('ver_') && !v.isOriginal)).toBe(true);
  });

  it('never evicts the version a restore asks to keep, even at the cap', () => {
    const owner = `file:${REL}`;
    dropImageVersions(owner);
    let keepId = '';
    for (let i = 0; i < MAX_VERSIONS_PER_IMAGE; i++) {
      const pushed = pushImageVersion(owner, sourceFor(`edit ${i}`), 'image/jpeg');
      if (i === 3) keepId = pushed.id; // an old row, first in line for eviction
    }
    const pushed = pushImageVersion(owner, sourceFor('restore push'), 'image/jpeg', { keep: keepId });
    const ids = listImageVersions(owner).map(v => v.id);
    expect(ids).toContain(keepId);
    expect(ids).toContain(pushed.id);
    expect(ids).toHaveLength(MAX_VERSIONS_PER_IMAGE);
  });

  it('refuses a source that is not a readable file, so the caller can abort the overwrite', () => {
    const owner = `file:${REL}`;
    expect(() => pushImageVersion(owner, path.join(LIBRARY_DIR, 'missing.jpg'), 'image/jpeg')).toThrow();
  });

  it('deletes one version: file first, row after; unknown answers null', () => {
    expect(deleteImageVersion('ver_1_nope')).toBeNull();

    const owner = `file:${REL}`;
    const pushed = pushImageVersion(owner, sourceFor('delete me'), 'image/jpeg');
    const abs = imageVersionFile(pushed.id)?.abs ?? '';
    const bytes = fs.statSync(abs).size;
    expect(deleteImageVersion(pushed.id)).toEqual({ bytes });
    expect(fs.existsSync(abs)).toBe(false);
    expect(imageVersionById(pushed.id)).toBeNull();
  });

  it('drops every version of an owner, and re-keys an owner that moved', () => {
    const owner = `file:${REL}`;
    pushImageVersion(owner, sourceFor('sweep a'), 'image/jpeg');
    pushImageVersion(owner, sourceFor('sweep b'), 'image/jpeg');

    dropImageVersions(owner);
    expect(listImageVersions(owner)).toHaveLength(0);
    expect(fs.readdirSync(IMAGE_VERSIONS_DIR)).toEqual([]);
  });

  it('re-keys history to a new owner key', () => {
    const oldOwner = `proc:proc_9_old`;
    const newOwner = `file:M31/moved.jpg`;
    pushImageVersion(oldOwner, sourceFor('moving'), 'image/jpeg');
    rekeyImageVersions(oldOwner, newOwner);
    expect(listImageVersions(oldOwner)).toHaveLength(0);
    expect(listImageVersions(newOwner)).toHaveLength(1);
    expect(listImageVersions(newOwner)[0].isOriginal).toBe(true);
    dropImageVersions(newOwner);
  });

  it('hashes a file, so a restore can prove identical bytes', () => {
    const abs = path.join(LIBRARY_DIR, 'hashable.jpg');
    writeFile(abs, 'same bytes');
    expect(sha256FileSync(abs)).toBe(sha256FileSync(abs));
    const other = path.join(LIBRARY_DIR, 'different.jpg');
    writeFile(other, 'different bytes');
    expect(sha256FileSync(abs)).not.toBe(sha256FileSync(other));
  });

  it('does not push a duplicate of bytes the store already holds', () => {
    const owner = `file:${REL}`;
    dropImageVersions(owner);
    const abs = path.join(LIBRARY_DIR, 'original-state.jpg');
    writeFile(abs, 'the original state');
    pushImageVersion(owner, abs, 'image/jpeg');

    // An edit, then a restore back: the displaced state equals a stored one, so no new row.
    writeFile(abs, 'an edited state');
    pushImageVersion(owner, abs, 'image/jpeg');
    expect(listImageVersions(owner)).toHaveLength(2);
    writeFile(abs, 'the original state');
    expect(pushUnlessAlreadyStored(owner, abs, 'image/jpeg')).toBeNull();
    expect(listImageVersions(owner)).toHaveLength(2);
    dropImageVersions(owner);
  });

  it('never serves a version whose stored filename escapes the versions dir', () => {
    const owner = `file:${REL}`;
    const pushed = pushImageVersion(owner, sourceFor('guard'), 'image/jpeg');
    // A hand-corrupted row, the way a bad edit or a future bug would leave one.
    db.prepare('UPDATE imageVersions SET filename = ? WHERE id = ?').run('../escape.jpg', pushed.id);
    expect(imageVersionFile(pushed.id)).toBeNull();
    db.prepare('DELETE FROM imageVersions WHERE id = ?').run(pushed.id);
  });
});

describe('pushImageVersion failure isolation', () => {
  it('aborts before recording anything when the store dir is unwritable', () => {
    const owner = `file:${REL}`;
    dropImageVersions(owner);
    fs.mkdirSync(IMAGE_VERSIONS_DIR, { recursive: true });
    // The versions dir becomes a file: every copy into it fails.
    const blockerPath = `${IMAGE_VERSIONS_DIR}_blocked`;
    fs.rmSync(IMAGE_VERSIONS_DIR, { recursive: true, force: true });
    writeFile(blockerPath, 'in the way');
    // Point the store at the blocked path by replacing the dir with a file of the same name.
    fs.rmSync(blockerPath);
    fs.writeFileSync(IMAGE_VERSIONS_DIR, 'not a directory');

    try {
      expect(() => pushImageVersion(owner, sourceFor('must not record'), 'image/jpeg')).toThrow();
      expect(listImageVersions(owner)).toHaveLength(0);
    } finally {
      fs.rmSync(IMAGE_VERSIONS_DIR, { force: true });
      fs.mkdirSync(IMAGE_VERSIONS_DIR, { recursive: true });
    }
  });
});

describe('the store behind real pictures', () => {
  // Mirrors moveProcessedImageToLibrary.test.ts's seeding: an object row, a processed
  // row, real files under the test library.
  const OBJECT_ID = 'VerHistoryObj';
  const DATE = '2026-11-20';
  const PROC_DIR = () => path.join(LIBRARY_DIR, OBJECT_ID, 'processed');

  const seedProcessed = (id: string, filename: string, marker: string) => {
    fs.mkdirSync(PROC_DIR(), { recursive: true });
    fs.writeFileSync(path.join(PROC_DIR(), filename), marker);
    stmts.insertProcessedImage.run(
      id, OBJECT_ID, DATE, filename, filename, '', '', marker.length, 'image/jpeg', new Date().toISOString(), null, 'user',
    );
  };

  const staged = (marker: string) => {
    const abs = path.join(LIBRARY_DIR, `staged-${Math.random().toString(36).slice(2, 8)}.jpg`);
    fs.writeFileSync(abs, marker);
    return abs;
  };

  const versionText = (id: string) => fs.readFileSync(imageVersionFile(id)!.abs, 'utf8');

  beforeEach(() => {
    db.prepare('DELETE FROM libraryObjects WHERE objectId = ?').run(OBJECT_ID);
    db.prepare('DELETE FROM sessionProcessedImages WHERE objectId = ?').run(OBJECT_ID);
    db.prepare('DELETE FROM libraryFiles WHERE objectId = ?').run(OBJECT_ID);
    fs.rmSync(path.join(LIBRARY_DIR, OBJECT_ID), { recursive: true, force: true });
    fs.mkdirSync(PROC_DIR(), { recursive: true });
    stmts.upsertObject.run(
      OBJECT_ID, OBJECT_ID, 0, new Date().toISOString(), 0, null,
      null, null, null, null, null, null, null, null, null,
    );
  });

  it('keeps every state a processed overwrite destroys, under the same file name, and restores them', () => {
    seedProcessed('proc_v1', 'nebula.jpg', 'state zero');
    replaceProcessedImageFile('proc_v1', staged('state one'), 'nebula.jpg', 'image/jpeg');
    replaceProcessedImageFile('proc_v1', staged('state two'), 'nebula.jpg', 'image/jpeg');

    // The row kept its identity: same file on disk, same name, no " (2)" rotation.
    const row = stmts.getProcessedImage.get('proc_v1')!;
    expect(row.filename).toBe('nebula.jpg');
    expect(row.originalName).toBe('nebula.jpg');
    expect(fs.readFileSync(path.join(PROC_DIR(), 'nebula.jpg'), 'utf8')).toBe('state two');

    const owner = 'proc:proc_v1';
    const versions = listImageVersions(owner);
    expect(versions).toHaveLength(2);
    expect(versionText(versions.find(v => v.isOriginal)!.id)).toBe('state zero');
    expect(versionText(versions.find(v => !v.isOriginal)!.id)).toBe('state one');

    // Restoring the original writes it over the file and keeps the displaced state.
    const original = versions.find(v => v.isOriginal)!;
    const restored = restoreProcessedFileVersion(original.id);
    expect(restored.restored).toBe(true);
    expect(fs.readFileSync(path.join(PROC_DIR(), 'nebula.jpg'), 'utf8')).toBe('state zero');
    const after = listImageVersions(owner);
    expect(after).toHaveLength(3);
    expect(versionText(after[0].id)).toBe('state two');

    // Restoring over identical bytes is a no-op that adds no version.
    expect(restoreProcessedFileVersion(original.id).restored).toBe(false);
    expect(listImageVersions(owner)).toHaveLength(3);
  });

  // The panel offers Restore only for a state that differs from what is on screen.
  it('marks the version that matches the live bytes as current, and moves the mark with a restore', () => {
    seedProcessed('proc_cur', 'current.jpg', 'state zero');
    replaceProcessedImageFile('proc_cur', staged('state one'), 'current.jpg', 'image/jpeg');
    const live = path.join(PROC_DIR(), 'current.jpg');
    const currentOf = () => listImageVersions('proc:proc_cur', live).filter(v => v.isCurrent).map(v => versionText(v.id));

    // A fresh save: what is on screen is in no version.
    expect(currentOf()).toEqual([]);
    const original = listImageVersions('proc:proc_cur').find(v => v.isOriginal)!;
    restoreProcessedFileVersion(original.id);
    expect(currentOf()).toEqual(['state zero']);
    // With no live file named (or a missing one), nothing claims to be current.
    expect(listImageVersions('proc:proc_cur').some(v => v.isCurrent)).toBe(false);
    expect(listImageVersions('proc:proc_cur', path.join(PROC_DIR(), 'nope.jpg')).some(v => v.isCurrent)).toBe(false);
  });

  it('drops a processed picture\u2019s history when the picture is deleted', () => {
    seedProcessed('proc_del', 'gone.jpg', 'state zero');
    replaceProcessedImageFile('proc_del', staged('state one'), 'gone.jpg', 'image/jpeg');
    const versions = listImageVersions('proc:proc_del');
    expect(versions).toHaveLength(1);

    deleteProcessedImage('proc_del');
    expect(listImageVersions('proc:proc_del')).toHaveLength(0);
    expect(imageVersionFile(versions[0].id)).toBeNull();
  });

  it('follows a processed picture that moves into the library', () => {
    seedProcessed('proc_move', 'moved.jpg', 'state zero');
    replaceProcessedImageFile('proc_move', staged('state one'), 'moved.jpg', 'image/jpeg');

    const rel = moveProcessedImageToLibrary('proc_move', { sessionFolder: '2026-11-20_00-00-00', telescopeId: null });

    expect(rel).toBe(`${OBJECT_ID}/2026-11-20_00-00-00/moved.jpg`);
    expect(listImageVersions('proc:proc_move')).toHaveLength(0);
    const moved = listImageVersions(`file:${rel}`);
    expect(moved).toHaveLength(1);
    expect(moved[0].isOriginal).toBe(true);
    expect(versionText(moved[0].id)).toBe('state zero');
  });

  it('drops a raw file\u2019s history when deleteLocalFile runs', () => {
    const abs = path.join(LIBRARY_DIR, OBJECT_ID, 'raw.jpg');
    fs.writeFileSync(abs, 'the raw state');
    pushImageVersion(`file:${OBJECT_ID}/raw.jpg`, abs, 'image/jpeg');

    deleteLocalFile(`${OBJECT_ID}/raw.jpg`);

    expect(fs.existsSync(abs)).toBe(false);
    expect(listImageVersions(`file:${OBJECT_ID}/raw.jpg`)).toHaveLength(0);
  });

  it('restores the OLDEST version at the cap without evicting the row it restores', () => {
    // At the cap, the restore's own push needs room; without pinning the restored row,
    // the eviction deleted exactly the version the person asked for, and the restore
    // then failed on the file it had just destroyed.
    const REL = `${OBJECT_ID}/atcap.jpg`;
    const abs = path.join(LIBRARY_DIR, REL);
    fs.writeFileSync(abs, jpegBytes('state zero'));
    for (let i = 1; i <= MAX_VERSIONS_PER_IMAGE; i++) {
      const stagedFile = staged(`state ${i}`);
      fs.writeFileSync(stagedFile, jpegBytes(`state ${i}`));
      replaceLibraryFile(REL, stagedFile, { confirmLinked: false });
      fs.rmSync(stagedFile, { force: true });
    }
    expect(listImageVersions(`file:${REL}`)).toHaveLength(MAX_VERSIONS_PER_IMAGE);

    // The oldest non-original row is first in line for eviction: restore it.
    const oldest = [...listImageVersions(`file:${REL}`)].reverse().find(v => !v.isOriginal)!;
    const result = restoreLibraryFileVersion(oldest.id, { confirmLinked: false });
    expect(result.restored).toBe(true);
    expect(fs.readFileSync(abs).equals(fs.readFileSync(imageVersionFile(oldest.id)!.abs))).toBe(true);
    // The restored row survived its own restore.
    expect(listImageVersions(`file:${REL}`).some(v => v.id === oldest.id)).toBe(true);
    dropImageVersions(`file:${REL}`);
  });

  it('restores the OLDEST processed version at the cap without evicting the row it restores', () => {
    seedProcessed('proc_cap', 'capped.jpg', 'state zero');
    for (let i = 1; i <= MAX_VERSIONS_PER_IMAGE; i++) {
      replaceProcessedImageFile('proc_cap', staged(`state ${i}`), 'capped.jpg', 'image/jpeg');
    }
    expect(listImageVersions('proc:proc_cap')).toHaveLength(MAX_VERSIONS_PER_IMAGE);

    const oldest = [...listImageVersions('proc:proc_cap')].reverse().find(v => !v.isOriginal)!;
    expect(restoreProcessedFileVersion(oldest.id).restored).toBe(true);
    expect(fs.readFileSync(path.join(PROC_DIR(), 'capped.jpg'), 'utf8')).toBe(versionText(oldest.id));
    expect(listImageVersions('proc:proc_cap').some(v => v.id === oldest.id)).toBe(true);
  });

  it('aborts a processed overwrite, leaving the old file untouched, when the store cannot take the push', () => {
    seedProcessed('proc_guard', 'guarded.jpg', 'state zero');
    // Block the store: the versions dir becomes a file, so every copy into it fails.
    fs.rmSync(IMAGE_VERSIONS_DIR, { recursive: true, force: true });
    fs.writeFileSync(IMAGE_VERSIONS_DIR, 'not a directory');
    try {
      expect(() => replaceProcessedImageFile('proc_guard', staged('state one'), 'guarded.jpg', 'image/jpeg')).toThrow();
      expect(fs.readFileSync(path.join(PROC_DIR(), 'guarded.jpg'), 'utf8')).toBe('state zero');
      expect(listImageVersions('proc:proc_guard')).toHaveLength(0);
    } finally {
      fs.rmSync(IMAGE_VERSIONS_DIR, { force: true });
      fs.mkdirSync(IMAGE_VERSIONS_DIR, { recursive: true });
    }
  });

  it('aborts a library overwrite, leaving the old file untouched, when the store cannot take the push', () => {
    const REL = `${OBJECT_ID}/guarded.jpg`;
    const abs = path.join(LIBRARY_DIR, REL);
    fs.writeFileSync(abs, jpegBytes('state zero'));
    fs.rmSync(IMAGE_VERSIONS_DIR, { recursive: true, force: true });
    fs.writeFileSync(IMAGE_VERSIONS_DIR, 'not a directory');
    try {
      const stagedFile = staged('state one');
      fs.writeFileSync(stagedFile, jpegBytes('state one'));
      expect(() => replaceLibraryFile(REL, stagedFile, { confirmLinked: false })).toThrow();
      expect(fs.readFileSync(abs).equals(jpegBytes('state zero'))).toBe(true);
      expect(listImageVersions(`file:${REL}`)).toHaveLength(0);
    } finally {
      fs.rmSync(IMAGE_VERSIONS_DIR, { force: true });
      fs.mkdirSync(IMAGE_VERSIONS_DIR, { recursive: true });
    }
  });

  it('moves the libraryFiles row a restore rewrote, so the client\u2019s ?v= cache-buster follows it', () => {
    const REL = `${OBJECT_ID}/stamped.jpg`;
    const abs = path.join(LIBRARY_DIR, REL);
    fs.writeFileSync(abs, jpegBytes('state zero'));
    // Backdated: a write and a restore inside one millisecond would leave the same mtime and fail this by chance.
    fs.utimesSync(abs, new Date('2026-01-01T00:00:00Z'), new Date('2026-01-01T00:00:00Z'));
    // The row the index would hold for this file: its mtime is what the client's ?v=
    // cache-buster is stamped from, and what the restore must move.
    db.prepare(
      `INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, importedAt, bytes, mtimeMs) VALUES (?, ?, ?, ?, 'stacked', ?, ?, ?)`,
    ).run(OBJECT_ID, REL, 'stamped.jpg', 'stamped.jpg', '2026-10-01T00:00:00Z', fs.statSync(abs).size, Math.floor(fs.statSync(abs).mtimeMs));
    const before = db.prepare<[string], { bytes: number; mtimeMs: number }>(
      'SELECT bytes, mtimeMs FROM libraryFiles WHERE relPath = ?',
    ).get(REL);
    const stagedOne = staged('state one');
    fs.writeFileSync(stagedOne, jpegBytes('state one'));
    replaceLibraryFile(REL, stagedOne, { confirmLinked: false });
    fs.rmSync(stagedOne, { force: true });
    const original = listImageVersions(`file:${REL}`).find(v => v.isOriginal)!;

    restoreLibraryFileVersion(original.id, { confirmLinked: false });

    const after = db.prepare<[string], { bytes: number; mtimeMs: number }>(
      'SELECT bytes, mtimeMs FROM libraryFiles WHERE relPath = ?',
    ).get(REL);
    expect(after).toBeDefined();
    expect(after!.mtimeMs).not.toBe(before!.mtimeMs);
    expect(after!.bytes).toBe(fs.statSync(abs).size);
    db.prepare('DELETE FROM libraryFiles WHERE relPath = ?').run(REL);
    dropImageVersions(`file:${REL}`);
  });

  // Every picture route lets a browser keep a response for hours, so a URL that does not
  // move after an in-place save keeps showing the old pixels everywhere but the editor
  // (whose preview route is no-store). Each list a picture appears in must move its URLs.
  describe('every URL that shows a picture moves after an in-place save', () => {
    const urlsOf = (item: { thumbUrl: string | null; previewUrl: string | null; downloadUrl: string }) =>
      [item.thumbUrl, item.previewUrl, item.downloadUrl];
    const ageRow = (id: string) =>
      db.prepare('UPDATE sessionProcessedImages SET uploadedAt = ? WHERE id = ?').run('2026-01-01T00:00:00.000Z', id);

    it('the object media list, for a processed picture', () => {
      seedProcessed('proc_media', 'media.jpg', 'state zero');
      ageRow('proc_media');
      const before = collectMediaItems([OBJECT_ID], new Set()).find(i => i.recordId === 'proc_media')!;
      replaceProcessedImageFile('proc_media', staged('state one'), 'media.jpg', 'image/jpeg');
      const after = collectMediaItems([OBJECT_ID], new Set()).find(i => i.recordId === 'proc_media')!;
      const [bt, bp, bd] = urlsOf(before);
      const [at, ap, ad] = urlsOf(after);
      expect(at).not.toBe(bt);
      expect(ap).not.toBe(bp);
      expect(ad).not.toBe(bd);
    });

    it('the processed record the observation viewer reads', () => {
      seedProcessed('proc_rec', 'rec.jpg', 'state zero');
      ageRow('proc_rec');
      const before = getProcessedImages(OBJECT_ID, DATE).find(r => r.id === 'proc_rec')!;
      replaceProcessedImageFile('proc_rec', staged('state one'), 'rec.jpg', 'image/jpeg');
      const after = getProcessedImages(OBJECT_ID, DATE).find(r => r.id === 'proc_rec')!;
      expect(after.previewUrl).not.toBe(before.previewUrl);
      expect(after.url).not.toBe(before.url);
    });

    it('the night card, when a processed picture is its cover', () => {
      seedProcessed('proc_night', 'night.jpg', 'state zero');
      ageRow('proc_night');
      db.prepare('DELETE FROM librarySessions WHERE objectId = ?').run(OBJECT_ID);
      db.prepare('INSERT INTO librarySessions (objectId, date, telescopeId, focalResolved) VALUES (?, ?, NULL, 1)').run(OBJECT_ID, DATE);
      const cardOf = () => getLocalSessions(OBJECT_ID).find(s => s.date === DATE)?.thumbnailUrl;
      const before = cardOf();
      expect(before).toContain('night.jpg');
      replaceProcessedImageFile('proc_night', staged('state one'), 'night.jpg', 'image/jpeg');
      expect(cardOf()).not.toBe(before);
    });

    it('the object card, when its automatic cover is saved over', () => {
      const rel = `${OBJECT_ID}/cover.jpg`;
      fs.writeFileSync(path.join(LIBRARY_DIR, rel), jpegBytes('state zero'));
      stmts.setGalleryImage.run(rel, OBJECT_ID);
      const coverOf = () => getLocalObjects('', '', { onlyIds: new Set([OBJECT_ID]) })
        .find(o => o.id === OBJECT_ID)?.galleryImageVersion;
      const before = coverOf();
      const stagedOne = staged('state one');
      fs.writeFileSync(stagedOne, jpegBytes('state one'));
      replaceLibraryFile(rel, stagedOne, { confirmLinked: false });
      fs.rmSync(stagedOne, { force: true });
      expect(coverOf()).not.toBe(before);
      dropImageVersions(`file:${rel}`);
    });
  });

  it('drops the history of every file of a linked source when the source is unlinked', () => {
    pushImageVersion('file:@src/gone-src/a.jpg', sourceFor('linked state'), 'image/jpeg');
    pushImageVersion(`file:${OBJECT_ID}/mine.jpg`, sourceFor('managed state'), 'image/jpeg');

    expect(dropImageVersionsByOwnerPrefix('file:@src/gone-src/')).toBe(1);
    expect(listImageVersions('file:@src/gone-src/a.jpg')).toHaveLength(0);
    expect(listImageVersions(`file:${OBJECT_ID}/mine.jpg`)).toHaveLength(1);
    dropImageVersions(`file:${OBJECT_ID}/mine.jpg`);
  });
});

describe('the legacy original-backups import', () => {
  it('leaves a folder it cannot resolve alone, and a second run imports nothing new', () => {
    const dir = path.join(ORIGINAL_BACKUPS_DIR, 'unresolvablebeef');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'a.jpg'), 'the only untouched copy');
    fs.writeFileSync(path.join(dir, 'source.txt'), '../../outside.jpg\n');

    // A relPath the resolver refuses may be a linked source that is only unplugged
    // right now; its backup can be the only pristine copy of a file Nebulis never
    // owned. The import must leave it for the next boot, not drop it.
    expect(importLegacyOriginalBackups().imported).toBe(0);
    expect(fs.existsSync(path.join(dir, 'a.jpg'))).toBe(true);

    // A resolved relPath imports once; the second call has nothing left to do.
    const REL = `${'VerHist2'}/pic.jpg`;
    const abs = path.join(LIBRARY_DIR, REL);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, 'edited');
    const imported = path.join(ORIGINAL_BACKUPS_DIR, 'cafebabedead');
    fs.mkdirSync(imported, { recursive: true });
    fs.writeFileSync(path.join(imported, 'pic.jpg'), 'the original');
    fs.writeFileSync(path.join(imported, 'source.txt'), `${REL}\n`);

    expect(importLegacyOriginalBackups().imported).toBe(1);
    expect(fs.existsSync(imported)).toBe(false);
    expect(importLegacyOriginalBackups().imported).toBe(0);
    dropImageVersions(`file:${REL}`);

    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('the history routes', () => {
  // The router mounted the way libraryFileOriginalDotPath.test.ts mounts it: the envelope,
  // an admin stub, and the real libraryRouter.
  const JPEG = (tag: string) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(tag)]);
  const REL = 'RouteHist/pic.jpg';
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use(apiEnvelope);
    app.use((_req: unknown, _res: unknown, next: () => void) => {
      ( _req as { id?: string; userId?: string; userRole?: string }).id = 'test';
      (_req as { userId?: string }).userId = 'test';
      (_req as { userRole?: string }).userRole = 'admin';
      next();
    });
    app.use('/', libraryRouter);
    server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });
  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    dropImageVersions(`file:${REL}`);
  });

  it('lists, serves, restores and deletes by the contract, and refuses the Original', async () => {
    const abs = path.join(LIBRARY_DIR, REL);
    const staged = path.join(LIBRARY_DIR, 'route-staged.jpg');
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, JPEG('original'));
    fs.writeFileSync(staged, JPEG('edited'));
    replaceLibraryFile(REL, staged, { confirmLinked: false });

    // The list, newest first.
    const list = await fetch(`${baseUrl}/image-history?kind=telescope&key=${encodeURIComponent(REL)}`);
    expect(list.status).toBe(200);
    const { data } = await list.json() as { data: { versions: { id: string; isOriginal: boolean }[] } };
    expect(data.versions).toHaveLength(1);
    expect(data.versions[0].isOriginal).toBe(true);
    const id = data.versions[0].id;

    // The bytes route serves the stored file.
    const file = await fetch(`${baseUrl}/image-history/${id}/file`);
    expect(file.status).toBe(200);
    expect(Buffer.from(await file.arrayBuffer()).toString('latin1')).toContain('original');

    // The Original refuses deletion.
    const refused = await fetch(`${baseUrl}/image-history/${id}`, { method: 'DELETE' });
    expect(refused.status).toBe(409);

    // Restoring it puts it back over the picture and keeps the history.
    const restore = await fetch(`${baseUrl}/image-history/${id}/restore`, { method: 'POST' });
    expect(restore.status).toBe(200);
    expect(fs.readFileSync(abs).toString('latin1')).toContain('original');
    expect(listImageVersions(`file:${REL}`).length).toBeGreaterThanOrEqual(2);

    // A processed owner key works too.
    const procList = await fetch(`${baseUrl}/image-history?kind=processed&key=proc_none`);
    expect(procList.status).toBe(200);
    expect((await procList.json() as { data: { versions: unknown[] } }).data.versions).toEqual([]);
  });

  it('refuses a crafted id, an unresolvable owner, and a missing kind', async () => {
    // A literal ".." segment is dissolved by the URL parser before the request is sent,
    // so the probes are the forms that survive it: encoded separators, encoded dots,
    // and a NUL. Each must fail the id shape test and answer 404, never a file.
    for (const bad of ['..%2Fetc', 'ver_1_%2e%2e', '%00', 'ver_1_a%2Fb', 'ver_1_%2e%2e%2fetc']) {
      const res = await fetch(`${baseUrl}/image-history/${encodeURIComponent(bad)}/file`);
      expect(res.status, `id ${bad}`).toBe(404);
    }
    expect((await fetch(`${baseUrl}/image-history?kind=telescope&key=${encodeURIComponent('../../etc/passwd')}`)).status).toBe(404);
    expect((await fetch(`${baseUrl}/image-history?kind=url&key=x`)).status).toBe(400);
    expect((await fetch(`${baseUrl}/image-history`)).status).toBe(400);
    expect((await fetch(`${baseUrl}/image-history/ver_1_nope/restore`, { method: 'POST' })).status).toBe(404);
    expect((await fetch(`${baseUrl}/image-history/ver_1_nope`, { method: 'DELETE' })).status).toBe(404);
  });

  it('serves a bounded thumbnail of a version', async () => {
    // A PNG whose pixels carry a sharp-drawn shape, so the resize route has real work.
    const abs = path.join(LIBRARY_DIR, REL);
    const staged = path.join(LIBRARY_DIR, 'thumb-staged.jpg');
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const sharp = (await import('../../server/lib/sharp-optional')).default;
    await sharp({ create: { width: 2400, height: 1600, channels: 3, background: '#234' } }).jpeg().toFile(abs);
    await sharp({ create: { width: 2400, height: 1600, channels: 3, background: '#567' } }).jpeg().toFile(staged);
    replaceLibraryFile(REL, staged, { confirmLinked: false });

    const list = await fetch(`${baseUrl}/image-history?kind=telescope&key=${encodeURIComponent(REL)}`);
    const { data } = await list.json() as { data: { versions: { id: string }[] } };
    const thumb = await fetch(`${baseUrl}/image-history/${data.versions[0].id}/thumbnail`);
    expect(thumb.status).toBe(200);
    expect(thumb.headers.get('content-type')).toBe('image/jpeg');
    const meta = await sharp(Buffer.from(await thumb.arrayBuffer())).metadata();
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(512);
    expect((await fetch(`${baseUrl}/image-history/ver_1_nope/thumbnail`)).status).toBe(404);
  });

  it('moves the library gallery’s URLs for a linked picture saved over in place', async () => {
    const SOURCE_ID = 'gallery-stamp-linked';
    const OBJ = 'GalleryStampObj';
    const linkedDir = fs.mkdtempSync(path.join(fs.realpathSync(LIBRARY_DIR), 'linked-root-'));
    const LINKED = `@src/${SOURCE_ID}/Stacked_M42.jpg`;
    const linkedAbs = path.join(linkedDir, 'Stacked_M42.jpg');
    try {
      const sharp = (await import('../../server/lib/sharp-optional')).default;
      await sharp({ create: { width: 60, height: 40, channels: 3, background: '#345' } }).jpeg().toFile(linkedAbs);
      stmts.upsertObject.run(OBJ, OBJ, 0, new Date().toISOString(), 0, null, null, null, null, null, null, null, null, null, null);
      db.prepare(`INSERT INTO librarySources (id, label, rootPath, enabled, createdAt) VALUES (?, 'gallery test', ?, 1, 'x')`).run(SOURCE_ID, linkedDir);
      db.prepare(
        `INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, importedAt, sourceId, sourcePath, captureDate, bytes, mtimeMs)
         VALUES (?, ?, ?, ?, 'stacked', ?, ?, ?, '2026-10-01', ?, ?)`,
      ).run(OBJ, LINKED, 'Stacked_M42.jpg', 'Stacked_M42.jpg', '2026-10-01T00:00:00Z', SOURCE_ID, 'Stacked_M42.jpg',
        fs.statSync(linkedAbs).size, Math.floor(fs.statSync(linkedAbs).mtimeMs) - 60_000);
      const { getAllLibraryImages, invalidateAllImagesCache } = await import('../../server/lib/library/gallery');
      const entry = () => {
        invalidateAllImagesCache();
        return getAllLibraryImages().items.find(i => i.path === LINKED)!;
      };
      const before = entry();
      expect(before).toBeDefined();

      const staged = path.join(LIBRARY_DIR, 'gallery-staged.jpg');
      await sharp({ create: { width: 30, height: 20, channels: 3, background: '#678' } }).jpeg().toFile(staged);
      replaceLibraryFile(LINKED, staged, { confirmLinked: true });

      const after = entry();
      expect(after.thumbUrl).not.toBe(before.thumbUrl);
      expect(after.previewUrl).not.toBe(before.previewUrl);
      expect(after.downloadUrl).not.toBe(before.downloadUrl);
    } finally {
      db.prepare('DELETE FROM libraryFiles WHERE relPath = ?').run(LINKED);
      db.prepare('DELETE FROM librarySources WHERE id = ?').run(SOURCE_ID);
      db.prepare('DELETE FROM libraryObjects WHERE objectId = ?').run(OBJ);
      dropImageVersions(`file:${LINKED}`);
      fs.rmSync(linkedDir, { recursive: true, force: true });
    }
  });

  it('answers 409 LINKED_REPLACE_UNCONFIRMED for a linked picture, then restores with the confirmation', async () => {
    const SOURCE_ID = 'history-route-linked';
    const linkedDir = fs.mkdtempSync(path.join(fs.realpathSync(LIBRARY_DIR), 'linked-root-'));
    const LINKED = `@src/${SOURCE_ID}/Stacked_M42.jpg`;
    const linkedAbs = path.join(linkedDir, 'Stacked_M42.jpg');
    try {
      const sharp = (await import('../../server/lib/sharp-optional')).default;
      await sharp({ create: { width: 600, height: 400, channels: 3, background: '#345' } }).jpeg().toFile(linkedAbs);
      db.prepare(`INSERT INTO librarySources (id, label, rootPath, enabled, createdAt) VALUES (?, 'route test', ?, 1, 'x')`).run(SOURCE_ID, linkedDir);
      db.prepare(
        `INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, importedAt, sourceId, sourcePath) VALUES (?, ?, ?, ?, 'stacked', ?, ?, ?)`,
      ).run('M42', LINKED, 'Stacked_M42.jpg', 'Stacked_M42.jpg', '2026-10-01T00:00:00Z', SOURCE_ID, 'Stacked_M42.jpg');
      const staged = path.join(LIBRARY_DIR, 'linked-staged.jpg');
      await sharp({ create: { width: 300, height: 200, channels: 3, background: '#678' } }).jpeg().toFile(staged);
      replaceLibraryFile(LINKED, staged, { confirmLinked: true });

      const list = await fetch(`${baseUrl}/image-history?kind=telescope&key=${encodeURIComponent(LINKED)}`);
      const { data } = await list.json() as { data: { versions: { id: string }[] } };
      const versionId = data.versions[0].id;

      const refused = await fetch(`${baseUrl}/image-history/${versionId}/restore`, { method: 'POST' });
      expect(refused.status).toBe(409);
      expect(((await refused.json() as { error?: { code?: string } }).error ?? {}).code).toBe('LINKED_REPLACE_UNCONFIRMED');

      const allowed = await fetch(`${baseUrl}/image-history/${versionId}/restore?confirmLinked=1`, { method: 'POST' });
      expect(allowed.status).toBe(200);
      expect((await allowed.json() as { data?: { restored?: boolean } }).data?.restored).toBe(true);
    } finally {
      db.prepare('DELETE FROM libraryFiles WHERE relPath = ?').run(LINKED);
      db.prepare('DELETE FROM librarySources WHERE id = ?').run(SOURCE_ID);
      dropImageVersions(`file:${LINKED}`);
      fs.rmSync(linkedDir, { recursive: true, force: true });
    }
  });
});
