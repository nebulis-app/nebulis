/**
 * A large library reads from the index: fast, without the filesystem, and without writing.
 *
 * 250 objects, 1,000 sessions and 50,000 files, inserted straight into the tables the way an import
 * leaves them. There is no folder on disk for any of them, which is the point: if a read path still
 * asked the disk, it would find nothing and the counts below would be zero.
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import path from 'path';
import fs from 'fs';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-libscale-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import db from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { stmts } from '../../server/lib/library/objects';
import {
  getLocalFiles,
  getLocalObservationDetail,
  getLocalObservations,
  getLocalSessions,
} from '../../server/lib/library/observations';
import { getAllLibraryImages } from '../../server/lib/library/gallery';
import { computePlanOutcomes } from '../../server/lib/planOutcome';
import { updateSettingsData } from '../../server/lib/telescopes';
import { deriveStaleFacts } from '../../server/lib/library/libraryIndex';
import type { PlannedSession } from '../../server/lib/plannedSessions';

void TEST_DATA_DIR;

const OBJECTS = 250;
const NIGHTS_PER_OBJECT = 4;
const FILES_PER_NIGHT = 50;

const objectId = (i: number) => `OBJ${String(i).padStart(3, '0')}`;
const nightOf = (n: number) => `2026-0${5 + (n % 4)}-${String(10 + n).padStart(2, '0')}`;

function seedLibrary(): void {
  db.exec('DELETE FROM libraryFiles; DELETE FROM libraryDirScan; DELETE FROM libraryObjects; DELETE FROM librarySessions;');
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  updateSettingsData({ groupObservingNights: true });
  const now = new Date().toISOString();
  const insertObject = db.prepare(
    `INSERT INTO libraryObjects (objectId, folderName, fileCount, lastImport, deleted, layout, indexedAt, catalogId, objectName, objectType, constellation)
     VALUES (?, ?, ?, ?, 0, 'flat', ?, ?, ?, 'Galaxy', 'And')`,
  );
  const insertDir = db.prepare("INSERT INTO libraryDirScan (objectId, dirRel, parentRel, mtimeMs, scannedAt) VALUES (?, '', NULL, 1, ?)");
  // focalResolved = 1: the first look at a session reads one FITS header for its focal length and remembers the answer.
  // That is a read of file contents, once per session, and not what the index is about, so these sessions have had it.
  const insertSession = db.prepare('INSERT INTO librarySessions (objectId, date, telescopeId, focalResolved) VALUES (?, ?, ?, 1)');
  const insertFile = db.prepare(
    `INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, captureDate, captureTime, telescopeId, bytes, importedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'seestar-1', 1000, ?)`,
  );
  const seed = db.transaction(() => {
    for (let o = 0; o < OBJECTS; o++) {
      const id = objectId(o);
      insertObject.run(id, id, NIGHTS_PER_OBJECT * FILES_PER_NIGHT, now, now, id, id);
      insertDir.run(id, now);
      for (let n = 0; n < NIGHTS_PER_OBJECT; n++) {
        const date = nightOf(n);
        insertSession.run(id, date, 'seestar-1');
        for (let f = 0; f < FILES_PER_NIGHT; f++) {
          const time = `22${String(Math.floor(f / 60)).padStart(2, '0')}${String(f % 60).padStart(2, '0')}`;
          const stamp = `${date.replaceAll('-', '')}-${time}`;
          const isStack = f === 0;
          const name = isStack
            ? `Stacked_${FILES_PER_NIGHT}_${id}_10.0s_IRCUT_${stamp}.jpg`
            : `Light_${id}_10.0s_IRCUT_${stamp}.fit`;
          insertFile.run(id, `${id}/${name}`, name, name, isStack ? 'preview' : 'sub', date, time, now);
        }
      }
    }
  });
  seed();
}

const totalChanges = () => db.prepare<[], { n: number }>('SELECT total_changes() AS n').get()?.n ?? 0;

beforeAll(async () => {
  seedLibrary();
  // What the first pass does for rows an import wrote: derive the stored facts.
  await deriveStaleFacts();
  // Warm the per-process caches the first request fills (prepared statements, the telescope-attribution memo).
  getLocalObservations();
}, 60_000); // Seeding 50,000 files outlasts the 10 s default when the whole suite is running.

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a large indexed library', () => {
  it('A1: lists every observation, with the file count each night holds', () => {
    const observations = getLocalObservations();
    expect(observations).toHaveLength(OBJECTS * NIGHTS_PER_OBJECT);
    expect(observations.reduce((n, o) => n + o.fileCount, 0)).toBe(OBJECTS * NIGHTS_PER_OBJECT * FILES_PER_NIGHT);
  });
  // No wall-clock assertion here. "Fast" used to be `median < 100 ms`, which measured the machine, not
  // the code: it failed 2 of 4 full-suite runs (105 ms, 254 ms) and passed 5 of 5 when the file ran
  // alone, so it made the suite unreliable without catching a regression. The property that makes the
  // read fast is already pinned deterministically below: A2 proves it never asks the filesystem, A3
  // proves it never writes, so what remains is the index read this test counts. A real performance
  // guard belongs in a benchmark on a fixed runner, not in a unit assertion.

  const SPY_NAMES = ['readdirSync', 'existsSync', 'statSync', 'lstatSync', 'openSync', 'mkdirSync'] as const;

  function spyOnFilesystem() {
    return {
      sync: SPY_NAMES.map(name => [name, vi.spyOn(fs, name)] as const),
      async: [
        ['opendir', vi.spyOn(fs.promises, 'opendir')],
        ['readdir', vi.spyOn(fs.promises, 'readdir')],
        ['stat', vi.spyOn(fs.promises, 'stat')],
      ] as const,
    };
  }

  function callsMade(spies: ReturnType<typeof spyOnFilesystem>): string[] {
    return [...spies.sync, ...spies.async]
      .filter(([, spy]) => spy.mock.calls.length > 0)
      .map(([name, spy]) => `${name} x${spy.mock.calls.length}`);
  }

  it('A2: observations and sessions make no filesystem call', () => {
    const spies = spyOnFilesystem();
    expect(getLocalObservations()).toHaveLength(OBJECTS * NIGHTS_PER_OBJECT);
    expect(getLocalSessions(objectId(7))).toHaveLength(NIGHTS_PER_OBJECT);
    expect(callsMade(spies)).toEqual([]);
  });

  it('A2: plan outcomes make no filesystem call when the sub-frame header cache knows the exposures', async () => {
    const id = objectId(7);
    const now = new Date().toISOString();
    const cache = db.prepare('INSERT OR REPLACE INTO subFrameHeaderCache (relPath, bytes, mtimeMs, rawFilter, exposureSec, cachedAt) VALUES (?, ?, ?, NULL, 10, ?)');
    db.prepare('UPDATE libraryFiles SET mtimeMs = 1 WHERE objectId = ?').run(id); // As the index leaves it.
    db.transaction(() => {
      for (const r of db.prepare<[string], { relPath: string; bytes: number; mtimeMs: number }>("SELECT relPath, bytes, mtimeMs FROM libraryFiles WHERE objectId = ? AND role = 'sub'").all(id)) cache.run(r.relPath, r.bytes, r.mtimeMs, now);
    })();
    const planned: PlannedSession = {
      id: 1, objectId: id, objectName: id, ra: 1, dec: 1,
      startTime: new Date(Date.now() - 3_600_000 * 30).toISOString(),
      endTime: new Date(Date.now() - 3_600_000 * 28).toISOString(),
      notes: '', framingSetup: null, filterBand: null, filter: null, skipped: 0,
      createdAt: now, updatedAt: now,
    };
    const spies = spyOnFilesystem();
    await computePlanOutcomes([planned], { timeZone: 'UTC' });
    expect(callsMade(spies)).toEqual([]);
  });

  it('A2: the gallery and a file listing read no directory (they still stat the files they return, for their live version)', async () => {
    const readdir = vi.spyOn(fs, 'readdirSync');
    const opendir = vi.spyOn(fs.promises, 'opendir');
    getAllLibraryImages();
    getLocalFiles(objectId(7), nightOf(1));
    await getLocalObservationDetail(objectId(7), nightOf(1));
    expect(readdir).not.toHaveBeenCalled();
    expect(opendir).not.toHaveBeenCalled();
  });

  it('A3: listing observations, sessions and files writes nothing to the database', () => {
    getLocalObservations(); // anything the first read heals has been healed
    const before = totalChanges();
    getLocalObservations();
    getLocalSessions(objectId(3));
    getLocalFiles(objectId(3), nightOf(0));
    expect(totalChanges()).toBe(before);
  });

  it('reads the index, not the disk: a file deleted behind its back is still listed until a pass runs', () => {
    const id = 'DISKCHECK';
    const dir = path.join(LIBRARY_DIR, id);
    const name = 'Stacked_30_DISKCHECK_10.0s_IRCUT_20260705-210530.jpg';
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), 'x');
    const now = new Date().toISOString();
    stmts.upsertObject.run(id, id, 1, now, 0, null, null, null, null, null, null, null, null, null, null);
    db.prepare("UPDATE libraryObjects SET layout = 'flat', indexedAt = ? WHERE objectId = ?").run(now, id);
    db.prepare("INSERT OR REPLACE INTO libraryDirScan (objectId, dirRel, parentRel, mtimeMs, scannedAt) VALUES (?, '', NULL, 1, ?)").run(id, now);
    db.prepare(
      `INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, captureDate, captureTime, bytes, importedAt)
       VALUES (?, ?, ?, ?, 'stacked', '2026-07-05', '210530', 1, ?)`,
    ).run(id, `${id}/${name}`, name, name, now);

    const fileCount = () => getLocalObservations().find(o => o.objectId === id)?.fileCount;
    expect(fileCount()).toBe(1);
    fs.rmSync(path.join(dir, name));
    expect(fileCount()).toBe(1);
  });
});
