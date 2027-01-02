/**
 * The library index reconciler (server/lib/library/libraryIndex.ts).
 *
 * The refusals come first on purpose: a reconciler that wrongly tells the user their
 * files are gone is worse than one that is slow, so each way the library can look empty
 * without being empty is pinned before the happy path.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import path from 'path';
import fs from 'fs';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-libindex-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import db from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { stmts } from '../../server/lib/library/objects';
import { setObjectLayout, listObjectFiles } from '../../server/lib/library/libraryLayout';
import { getLibraryFilesForObject, moveLibraryFileRow, roleForFile } from '../../server/lib/library/libraryFiles';
import { getLocalSessions, healAllSessions } from '../../server/lib/library/observations';
import { acquireLibraryLock } from '../../server/lib/libraryBusy';
import { updateSettingsData } from '../../server/lib/telescopes';
import {
  FULL_PASS_INTERVAL_MS,
  PARSER_VERSION,
  deriveStaleFacts,
  getLibraryIndexStatus,
  isFullPassDue,
  isObjectIndexed,
  listIndexedEntries,
  listMissingFiles,
  nightFromSessionFolder,
  reconcileLibraryIndex,
  resetLibraryIndexForTests,
} from '../../server/lib/library/libraryIndex';

void TEST_DATA_DIR;

function seedObject(objectId: string, layout: 'flat' | 'nested' = 'flat'): string {
  stmts.upsertObject.run(
    objectId, objectId, 0, new Date().toISOString(), 0, null,
    null, null, null, null, null, null, null, null, null,
  );
  setObjectLayout(objectId, layout);
  return path.join(LIBRARY_DIR, objectId);
}

function put(dir: string, rel: string, contents = 'x'): void {
  const abs = path.join(dir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, contents);
}

/** Make a folder's modification time exactly `ms`, so a "nothing changed" check has something to compare. */
function setMtime(dir: string, ms: number): void {
  fs.utimesSync(dir, ms / 1000, ms / 1000);
}

const FLAT_STACK = (n: number) => `Stacked_${n}_M31_10.0s_20260705-2325${String(n).padStart(2, '0')}.jpg`;
const DWARF_SESSION = 'DWARF_RAW_TELE_IC 1396_EXP_60_GAIN_60_2026-07-05-23-25-49-658';

function liveRelPaths(objectId: string): string[] {
  return getLibraryFilesForObject(objectId).filter(r => r.missingSince === null).map(r => r.relPath).sort();
}

function missingRelPaths(objectId: string): string[] {
  return getLibraryFilesForObject(objectId).filter(r => r.missingSince !== null).map(r => r.relPath).sort();
}

beforeEach(() => {
  db.prepare('DELETE FROM libraryFiles').run();
  db.prepare('DELETE FROM libraryDirScan').run();
  db.prepare('DELETE FROM libraryObjects').run();
  db.prepare('DELETE FROM librarySessions').run();
  db.prepare("UPDATE libraryIndexState SET lastQuickAt = NULL, lastFullAt = NULL, lastResult = NULL, lastError = NULL, rootReachable = 1 WHERE id = 1").run();
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  updateSettingsData({ groupObservingNights: true });
  resetLibraryIndexForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ─── Refusals: the library that looks empty but is not ───────────────────────

describe('what the reconciler refuses to conclude', () => {
  function indexedLibrary(): { m31: string; m42: string } {
    const m31 = seedObject('M31');
    const m42 = seedObject('M42');
    put(m31, FLAT_STACK(1));
    put(m31, FLAT_STACK(2));
    put(m42, FLAT_STACK(3));
    return { m31, m42 };
  }

  it('B1: marks nothing missing when the library folder cannot be read', async () => {
    indexedLibrary();
    await reconcileLibraryIndex({ full: true });
    const indexedBefore = isObjectIndexed('M31');
    expect(indexedBefore).toBe(true);

    fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
    const result = await reconcileLibraryIndex({ full: true });

    expect(result.result).toBe('unreachable');
    expect(missingRelPaths('M31')).toEqual([]);
    expect(missingRelPaths('M42')).toEqual([]);
    expect(getLibraryIndexStatus().rootReachable).toBe(false);
    expect(isObjectIndexed('M31')).toBe(true);
  });

  it('B1: marks nothing missing when the library folder is empty but objects are indexed (an unplugged drive)', async () => {
    indexedLibrary();
    await reconcileLibraryIndex({ full: true });

    fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
    fs.mkdirSync(LIBRARY_DIR, { recursive: true }); // the mount point, with nothing mounted
    const result = await reconcileLibraryIndex({ full: true });

    expect(result.result).toBe('unreachable');
    expect(result.error).toMatch(/empty/i);
    expect(missingRelPaths('M31')).toEqual([]);
    expect(liveRelPaths('M31')).toHaveLength(2);
  });

  it('B2: one missing object folder marks only that object, and deletes nothing', async () => {
    const { m31 } = indexedLibrary();
    await reconcileLibraryIndex({ full: true });
    const rowsBefore = db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM libraryFiles').get()?.n;

    fs.rmSync(m31, { recursive: true, force: true });
    const result = await reconcileLibraryIndex({ full: true });

    expect(result.result).toBe('ok');
    expect(missingRelPaths('M31')).toEqual(['M31/' + FLAT_STACK(1), 'M31/' + FLAT_STACK(2)].sort());
    expect(missingRelPaths('M42')).toEqual([]);
    expect(db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM libraryFiles').get()?.n).toBe(rowsBefore);
  });

  it('B2: every object folder missing at once is the share, not the user', async () => {
    const { m31, m42 } = indexedLibrary();
    put(LIBRARY_DIR, '_archive/keep.txt'); // root is non-empty, so only the folders are gone
    await reconcileLibraryIndex({ full: true });

    fs.rmSync(m31, { recursive: true, force: true });
    fs.rmSync(m42, { recursive: true, force: true });
    const result = await reconcileLibraryIndex({ full: true });

    expect(result.result).toBe('unreachable');
    expect(missingRelPaths('M31')).toEqual([]);
    expect(missingRelPaths('M42')).toEqual([]);
  });

  it('marks a stale row under an old object folder missing without hiding its live replacement', async () => {
    const dir = seedObject('NGC2175', 'nested');
    const session = '2026-12-12_00-00-00';
    const name = 'Light_Omicron Tauri_180.0s_Bin1_20261212-225955_0001.fit';
    put(dir, `${session}/${name}`, 'same frame');
    await reconcileLibraryIndex({ full: true });

    // Reproduce #180: after reclassification the live row points into the destination folder, while another row for
    // the same frame survives under the source object's old folder. Their object-relative paths are identical.
    db.prepare(`INSERT INTO libraryFiles
      (objectId, relPath, fileName, originalName, role, captureDate, captureTime, sessionDateOverride,
       telescopeId, bytes, sourcePath, importedAt, sourceId, mtimeMs, missingSince)
      SELECT objectId, 'OmicronTauri/' || substr(relPath, length('NGC2175/') + 1), fileName, originalName,
             role, captureDate, captureTime, sessionDateOverride, telescopeId, bytes, sourcePath, importedAt,
             sourceId, mtimeMs, NULL
        FROM libraryFiles WHERE relPath = ?`).run(`NGC2175/${session}/${name}`);

    const result = await reconcileLibraryIndex({ full: true });

    expect(result.filesMarkedMissing).toBe(1);
    expect(liveRelPaths('NGC2175')).toEqual([`NGC2175/${session}/${name}`]);
    expect(missingRelPaths('NGC2175')).toEqual([`OmicronTauri/${session}/${name}`]);
  });

  it('does not take a row whose folder name differs only in case for a stale one', async () => {
    const dir = seedObject('NGC2175', 'nested');
    const session = '2026-12-12_00-00-00';
    const name = 'Light_NGC 2175_180.0s_Bin1_20261212-225955_0001.fit';
    put(dir, `${session}/${name}`, 'frame');
    await reconcileLibraryIndex({ full: true });
    db.prepare('UPDATE libraryFiles SET relPath = ? WHERE relPath = ?').run(`ngc2175/${session}/${name}`, `NGC2175/${session}/${name}`);

    const result = await reconcileLibraryIndex({ full: true });

    expect(result.filesMarkedMissing).toBe(0);
    expect(missingRelPaths('NGC2175')).toEqual([]);
  });

  it('B3: never writes, renames or deletes anything on disk', async () => {
    const { m31 } = indexedLibrary();
    put(m31, `${FLAT_STACK(9)}`);
    const writers = [
      vi.spyOn(fs, 'writeFileSync'), vi.spyOn(fs, 'renameSync'), vi.spyOn(fs, 'unlinkSync'),
      vi.spyOn(fs, 'rmSync'), vi.spyOn(fs, 'mkdirSync'), vi.spyOn(fs, 'rmdirSync'), vi.spyOn(fs, 'copyFileSync'),
      vi.spyOn(fs.promises, 'writeFile'), vi.spyOn(fs.promises, 'rename'), vi.spyOn(fs.promises, 'unlink'),
      vi.spyOn(fs.promises, 'rm'), vi.spyOn(fs.promises, 'mkdir'),
    ];
    await reconcileLibraryIndex({ full: true });
    fs.rmSync(path.join(m31, FLAT_STACK(1)));
    writers[3].mockClear(); // the test's own cleanup above
    await reconcileLibraryIndex({ full: true });
    for (const spy of writers) expect(spy).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(m31, '.nebulis-files.json'))).toBe(false);
  });

  it('B4: does nothing while the library is busy, and works once it is free', async () => {
    indexedLibrary();
    const release = acquireLibraryLock('import');
    expect(release).not.toBeNull();
    const busy = await reconcileLibraryIndex({ full: true });
    expect(busy.result).toBe('busy');
    expect(isObjectIndexed('M31')).toBe(false);
    expect(liveRelPaths('M31')).toEqual([]);
    release?.();

    const free = await reconcileLibraryIndex({ full: true });
    expect(free.result).toBe('ok');
    expect(liveRelPaths('M31')).toHaveLength(2);
  });

  it('B5: a share that drops partway keeps what finished and touches nothing after it', async () => {
    const a = seedObject('A1');
    const b = seedObject('B1');
    const c = seedObject('C1');
    put(a, FLAT_STACK(1));
    put(b, FLAT_STACK(2));
    put(c, FLAT_STACK(3));
    await reconcileLibraryIndex({ full: true });

    // New files in all three, then the share starts failing after the first object.
    put(a, FLAT_STACK(11));
    put(b, FLAT_STACK(12));
    put(c, FLAT_STACK(13));
    const realOpendir = fs.promises.opendir.bind(fs.promises);
    let calls = 0;
    vi.spyOn(fs.promises, 'opendir').mockImplementation(async (...args: Parameters<typeof fs.promises.opendir>) => {
      calls++;
      if (calls > 1) throw Object.assign(new Error('Input/output error'), { code: 'EIO' });
      return realOpendir(...args);
    });

    const result = await reconcileLibraryIndex({ full: true });

    expect(result.result).toBe('unreachable');
    expect(liveRelPaths('A1')).toContain('A1/' + FLAT_STACK(11));
    expect(liveRelPaths('B1')).toEqual(['B1/' + FLAT_STACK(2)]);
    expect(liveRelPaths('C1')).toEqual(['C1/' + FLAT_STACK(3)]);
    expect(missingRelPaths('B1')).toEqual([]);
    expect(getLibraryIndexStatus().rootReachable).toBe(false);
    expect(getLibraryIndexStatus().lastResult).toBe('unreachable');
  });
});

// ─── What it does learn from the disk ────────────────────────────────────────

describe('reconciling', () => {
  it('C1: picks up a file copied in by hand, with the right night', async () => {
    const dir = seedObject('M31');
    put(dir, FLAT_STACK(1));
    await reconcileLibraryIndex({});
    expect(liveRelPaths('M31')).toHaveLength(1);

    put(dir, FLAT_STACK(2));
    setMtime(dir, Date.now() + 5_000);
    await reconcileLibraryIndex({});

    const rows = getLibraryFilesForObject('M31');
    expect(rows).toHaveLength(2);
    const added = rows.find(r => r.fileName === FLAT_STACK(2));
    expect(added?.captureDate).toBe('2026-07-05');
    // The same classifier the importer uses, not a second opinion.
    expect(added?.role).toBe(roleForFile(FLAT_STACK(2)));
  });

  it('C2: a file deleted by hand goes missing, and comes back if it reappears', async () => {
    const dir = seedObject('M31');
    put(dir, FLAT_STACK(1));
    put(dir, FLAT_STACK(2));
    await reconcileLibraryIndex({});

    fs.rmSync(path.join(dir, FLAT_STACK(1)));
    setMtime(dir, Date.now() + 5_000);
    await reconcileLibraryIndex({});
    expect(missingRelPaths('M31')).toEqual(['M31/' + FLAT_STACK(1)]);
    expect(listIndexedEntries('M31', dir, 'flat').map(e => e.fileName)).toEqual([FLAT_STACK(2)]);

    put(dir, FLAT_STACK(1));
    setMtime(dir, Date.now() + 10_000);
    await reconcileLibraryIndex({});
    expect(missingRelPaths('M31')).toEqual([]);
    expect(liveRelPaths('M31')).toHaveLength(2);
  });

  it('C3: a quick pass skips a folder whose modification time has not moved', async () => {
    const dir = seedObject('M31');
    put(dir, FLAT_STACK(1));
    await reconcileLibraryIndex({});

    const opendir = vi.spyOn(fs.promises, 'opendir');
    await reconcileLibraryIndex({});
    expect(opendir).not.toHaveBeenCalled();

    await reconcileLibraryIndex({ full: true });
    expect(opendir).toHaveBeenCalledTimes(1);
  });

  it('C4: indexes an object whose files live only in session folders and have no rows', async () => {
    const dir = seedObject('IC1396', 'nested');
    put(dir, `${DWARF_SESSION}/stacked.jpg`);
    put(dir, `${DWARF_SESSION}/shotsInfo.json`);
    put(dir, `${DWARF_SESSION}/Thumbnail/frame_0001_thn.jpg`);
    put(dir, 'processed/final.jpg');
    expect(getLibraryFilesForObject('IC1396')).toHaveLength(0);

    await reconcileLibraryIndex({});

    const rows = getLibraryFilesForObject('IC1396');
    expect(rows.map(r => r.relPath).sort()).toEqual([
      `IC1396/${DWARF_SESSION}/Thumbnail/frame_0001_thn.jpg`,
      `IC1396/${DWARF_SESSION}/shotsInfo.json`,
      `IC1396/${DWARF_SESSION}/stacked.jpg`,
    ]);
    // A nested file has no date of its own: its folder supplies the night.
    expect(rows.every(r => r.sessionDateOverride === '2026-07-05')).toBe(true);
  });

  it('C5: completes an object that is only partly indexed', async () => {
    const dir = seedObject('M31');
    put(dir, FLAT_STACK(1));
    put(dir, FLAT_STACK(2));
    put(dir, FLAT_STACK(3));
    db.prepare(
      `INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, importedAt) VALUES (?, ?, ?, ?, 'stacked', ?)`,
    ).run('M31', 'M31/' + FLAT_STACK(1), FLAT_STACK(1), 'IMG_ORIGINAL.jpg', new Date().toISOString());

    await reconcileLibraryIndex({});

    expect(liveRelPaths('M31')).toHaveLength(3);
    // The row the app wrote keeps what it knew about the file.
    expect(getLibraryFilesForObject('M31').find(r => r.fileName === FLAT_STACK(1))?.originalName).toBe('IMG_ORIGINAL.jpg');
  });

  it('C8: a folder whose contents changed without its modification time moving is caught by a full pass only', async () => {
    const dir = seedObject('M31');
    put(dir, FLAT_STACK(1));
    const pinned = Date.now() - 60_000;
    setMtime(dir, pinned);
    await reconcileLibraryIndex({});

    put(dir, FLAT_STACK(2));
    setMtime(dir, pinned); // an SMB share serving a cached directory time
    await reconcileLibraryIndex({});
    expect(liveRelPaths('M31')).toHaveLength(1);

    await reconcileLibraryIndex({ full: true });
    expect(liveRelPaths('M31')).toHaveLength(2);
  });

  it('C9: a full pass is due when none has run, and again after a week', async () => {
    seedObject('M31');
    expect(isFullPassDue()).toBe(true);
    await reconcileLibraryIndex({ full: true });
    expect(isFullPassDue()).toBe(false);
    expect(isFullPassDue(Date.now() + FULL_PASS_INTERVAL_MS + 1000)).toBe(true);
    await reconcileLibraryIndex({});
    expect(getLibraryIndexStatus().lastFullAt).not.toBeNull();
    expect(isFullPassDue()).toBe(false);
  });

  it('asks for a full pass that arrives while a quick one runs, instead of dropping it', async () => {
    const dir = seedObject('M31');
    put(dir, FLAT_STACK(1));
    await reconcileLibraryIndex({ full: true });
    const quick = reconcileLibraryIndex({});
    const full = reconcileLibraryIndex({ full: true });
    await quick;
    const summary = await full;
    expect(summary.full).toBe(true);
  });

  it('only the objects it is asked about', async () => {
    const a = seedObject('A1');
    const b = seedObject('B1');
    put(a, FLAT_STACK(1));
    put(b, FLAT_STACK(2));
    await reconcileLibraryIndex({ objectIds: ['A1'] });
    expect(isObjectIndexed('A1')).toBe(true);
    expect(isObjectIndexed('B1')).toBe(false);
    expect(getLibraryIndexStatus().lastFullAt).toBeNull();
  });

  it('never touches rows that belong to a linked source', async () => {
    const dir = seedObject('M31');
    put(dir, FLAT_STACK(1));
    db.prepare(
      `INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, importedAt, sourceId, sourcePath)
       VALUES ('M31', '@src/s1/a/b.fit', 'b.fit', 'b.fit', 'stacked', ?, 's1', 'a/b.fit')`,
    ).run(new Date().toISOString());
    await reconcileLibraryIndex({ full: true });
    const linked = db.prepare<[], { missingSince: string | null }>("SELECT missingSince FROM libraryFiles WHERE sourceId = 's1'").get();
    expect(linked?.missingSince).toBeNull();
    expect(listIndexedEntries('M31', dir, 'flat').map(e => e.fileName)).toEqual([FLAT_STACK(1)]);
  });
});

// ─── Migration: the walk until an object is indexed ──────────────────────────

describe('reads before and after an object is indexed', () => {
  function normalize(entries: Array<{ relPath: string; fileName: string; sessionFolder: string | null }>) {
    return entries.map(e => `${e.relPath}|${e.fileName}|${e.sessionFolder}`).sort();
  }

  it('D1: an object that is not indexed reads from the disk', () => {
    const dir = seedObject('M31');
    put(dir, FLAT_STACK(1));
    expect(isObjectIndexed('M31')).toBe(false);
    expect(normalize(listIndexedEntries('M31', dir, 'flat'))).toEqual(normalize(listObjectFiles(dir, 'flat')));
  });

  it('D2: once indexed, rows give the same entries the walk does, flat and nested', async () => {
    const flat = seedObject('M31');
    put(flat, FLAT_STACK(1));
    put(flat, FLAT_STACK(2));
    put(flat, 'processed/final.jpg'); // the walk never lists it
    put(flat, '.hidden.jpg');
    const nested = seedObject('IC1396', 'nested');
    put(nested, `${DWARF_SESSION}/stacked.jpg`);
    put(nested, `${DWARF_SESSION}/Thumbnail/frame_thn.jpg`);
    put(nested, 'processed/final.jpg');
    put(nested, 'loose_20260705-232544.jpg');

    await reconcileLibraryIndex({ full: true });

    expect(isObjectIndexed('M31')).toBe(true);
    expect(normalize(listIndexedEntries('M31', flat, 'flat')).filter(e => e.includes('processed'))).toEqual([]);
    for (const [id, dir, layout] of [['M31', flat, 'flat'], ['IC1396', nested, 'nested']] as const) {
      const walked = listObjectFiles(dir, layout).filter(e => !e.fileName.startsWith('.'));
      // Everything the walk finds that is a known file type is in the index entries.
      const indexed = new Set(normalize(listIndexedEntries(id, dir, layout)));
      for (const w of normalize(walked.filter(e => !/processed/.test(e.relPath)))) expect(indexed.has(w)).toBe(true);
      expect(indexed.size).toBe(normalize(walked).filter(w => indexed.has(w)).length);
    }
  });

  it('an indexed object makes no filesystem calls to list its entries', async () => {
    const dir = seedObject('M31');
    put(dir, FLAT_STACK(1));
    await reconcileLibraryIndex({ full: true });
    const spies = [vi.spyOn(fs, 'readdirSync'), vi.spyOn(fs, 'existsSync'), vi.spyOn(fs, 'statSync')];
    listIndexedEntries('M31', dir, 'flat');
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe('stored file facts', () => {
  it('C6: a pass derives them, a rename invalidates them, a parser bump re-derives them, all without the disk', async () => {
    const dir = seedObject('M31');
    put(dir, FLAT_STACK(1));
    await reconcileLibraryIndex({ full: true });
    const row = () => db.prepare<[], { parserVersion: number | null; parsedType: string | null }>('SELECT parserVersion, parsedType FROM libraryFiles').get();
    expect(row()?.parserVersion).toBe(PARSER_VERSION);
    expect(listIndexedEntries('M31', dir, 'flat')[0].facts?.isThumbnail).toBe(false);

    // A rename must not leave the old name's facts behind: readers fall back to parsing until a pass runs.
    moveLibraryFileRow('M31/' + FLAT_STACK(1), 'M31', 'M31', 'renamed_thn.jpg');
    expect(row()?.parserVersion).toBeNull();
    expect(listIndexedEntries('M31', dir, 'flat')[0].facts).toBeUndefined();
    await deriveStaleFacts();
    expect(listIndexedEntries('M31', dir, 'flat')[0].facts?.isThumbnail).toBe(true);

    // An older parser version is stale too.
    db.prepare('UPDATE libraryFiles SET parserVersion = ?').run(PARSER_VERSION - 1);
    expect(listIndexedEntries('M31', dir, 'flat')[0].facts).toBeUndefined();
    const spies = [vi.spyOn(fs, 'readdirSync'), vi.spyOn(fs, 'statSync'), vi.spyOn(fs.promises, 'opendir')];
    expect(await deriveStaleFacts()).toBe(1);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe('night grouping on an indexed library', () => {
  const LATE = 'Stacked_5_M31_10.0s_IRCUT_20260707-013000.jpg'; // 01:30 on the 7th: the 6th's evening while grouping is on

  it('C7: turning grouping off re-buckets sessions the same way for an indexed and an unindexed object', async () => {
    for (const id of ['HA', 'HB']) {
      const dir = seedObject(id);
      put(dir, LATE);
    }
    // Rows as an import under grouping-on would have left them.
    for (const id of ['HA', 'HB']) {
      db.prepare("INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, captureDate, captureTime, importedAt) VALUES (?, ?, ?, ?, 'preview', '2026-07-07', '013000', ?)")
        .run(id, `${id}/${LATE}`, LATE, LATE, new Date().toISOString());
      db.prepare('INSERT INTO librarySessions (objectId, date, telescopeId) VALUES (?, ?, NULL)').run(id, '2026-07-06');
    }
    await reconcileLibraryIndex({ objectIds: ['HA'], full: true });
    expect(isObjectIndexed('HA')).toBe(true);
    expect(isObjectIndexed('HB')).toBe(false);
    const dates = (id: string) => db.prepare<[string], { date: string }>('SELECT date FROM librarySessions WHERE objectId = ? ORDER BY date').all(id).map(r => r.date);

    updateSettingsData({ groupObservingNights: false });
    getLocalSessions('HA');
    expect(dates('HA')).toEqual(['2026-07-06']); // a read does not heal an indexed object
    healAllSessions();
    getLocalSessions('HB'); // an unindexed object still heals on read

    expect(dates('HA')).toEqual(dates('HB'));
    expect(dates('HA')).toEqual(['2026-07-07']);
  });
});

describe('nightFromSessionFolder', () => {
  it('reads a Dwarf folder, a canonical folder, and nothing else', () => {
    expect(nightFromSessionFolder(DWARF_SESSION)).toBe('2026-07-05');
    expect(nightFromSessionFolder('2026-07-06_01-30-00')).toBe('2026-07-05'); // after midnight belongs to the evening
    expect(nightFromSessionFolder('2026-07-05_22-00-00')).toBe('2026-07-05');
    expect(nightFromSessionFolder('unsorted')).toBeNull();
  });
});

describe('listMissingFiles', () => {
  it('lists exactly the files the status counts as missing, grouped by object and path', async () => {
    const m31 = seedObject('M31');
    const m42 = seedObject('M42');
    put(m31, FLAT_STACK(1));
    put(m31, FLAT_STACK(2));
    put(m42, FLAT_STACK(3));
    await reconcileLibraryIndex({ full: true });
    expect(listMissingFiles()).toEqual({ files: [], total: 0 });

    fs.rmSync(path.join(m31, FLAT_STACK(2)));
    fs.rmSync(path.join(m42, FLAT_STACK(3)));
    await reconcileLibraryIndex({ full: true });

    const list = listMissingFiles();
    expect(list.total).toBe(getLibraryIndexStatus().filesMissing);
    expect(list.files.map(f => f.relPath)).toEqual([`M31/${FLAT_STACK(2)}`, `M42/${FLAT_STACK(3)}`]);
    expect(list.files[0]).toMatchObject({ objectId: 'M31', fileName: FLAT_STACK(2) });
    expect(Number.isNaN(Date.parse(list.files[0].missingSince))).toBe(false);
  });

  it('caps the list but still reports the true total', async () => {
    const m31 = seedObject('M31');
    for (let n = 1; n <= 3; n++) put(m31, FLAT_STACK(n));
    await reconcileLibraryIndex({ full: true });
    for (let n = 1; n <= 3; n++) fs.rmSync(path.join(m31, FLAT_STACK(n)));
    await reconcileLibraryIndex({ full: true });

    const list = listMissingFiles(2);
    expect(list.files).toHaveLength(2);
    expect(list.total).toBe(3);
  });

  it('leaves out a file that came back', async () => {
    const m31 = seedObject('M31');
    put(m31, FLAT_STACK(1));
    await reconcileLibraryIndex({ full: true });
    fs.rmSync(path.join(m31, FLAT_STACK(1)));
    await reconcileLibraryIndex({ full: true });
    expect(listMissingFiles().total).toBe(1);
    put(m31, FLAT_STACK(1));
    await reconcileLibraryIndex({ full: true });
    expect(listMissingFiles()).toEqual({ files: [], total: 0 });
  });
});

describe('the missing-files list and the status counts on a large library', () => {
  // On a cold disk, looking up every managed row took 38 seconds, with the whole server waiting.
  it('never look up the row of each managed file', () => {
    const prepare = vi.spyOn(db, 'prepare');
    let queries: string[];
    try {
      listMissingFiles();
      getLibraryIndexStatus();
      queries = prepare.mock.calls.map(call => String(call[0])).filter(sql => sql.includes('FROM libraryFiles'));
    } finally {
      prepare.mockRestore();
    }
    expect(queries.length).toBeGreaterThanOrEqual(4);
    for (const sql of queries) {
      const params = sql.includes('?') ? [1] : [];
      const plan = db.prepare<unknown[], { detail: string }>(`EXPLAIN QUERY PLAN ${sql}`).all(...params).map(r => r.detail).join('; ');
      expect(plan, sql).toMatch(/USING INDEX idx_libraryFiles_missing|USING COVERING INDEX/);
    }
  });

  it('counts present and missing files, and leaves linked files out of both', async () => {
    const m31 = seedObject('M31');
    for (let n = 1; n <= 3; n++) put(m31, FLAT_STACK(n));
    await reconcileLibraryIndex({ full: true });
    fs.rmSync(path.join(m31, FLAT_STACK(1)));
    await reconcileLibraryIndex({ full: true });
    const linked = db.prepare(
      `INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, importedAt, sourceId, missingSince)
       VALUES ('M31', ?, 'a.fit', 'a.fit', 'sub', '2026-07-05T00:00:00Z', 'linked-1', ?)`,
    );
    linked.run('linked/present.fit', null);
    linked.run('linked/gone.fit', '2026-07-06T00:00:00Z');

    expect(getLibraryIndexStatus()).toMatchObject({ filesIndexed: 2, filesMissing: 1 });
    expect(listMissingFiles()).toMatchObject({ total: 1, files: [{ relPath: `M31/${FLAT_STACK(1)}` }] });
  });
});
