import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

// Isolated DATA_DIR before any server module loads (paths.ts reads it at import).
vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  process.env.DATA_DIR = _fs.mkdtempSync(_path.join(_root, 'nebulis-localintegration-test-'));
});

import { getIntegrationBreakdownAsync, getLocalIntegrationStats, setFilterAliases, setIntegrationGoals } from '../../server/lib/library/integration';
import { stmts } from '../../server/lib/library/objects';
import { LIBRARY_DIR } from '../../server/lib/paths';
import db from '../../server/lib/db';
import { recordLibraryFile, recordLinkedLibraryFiles } from '../../server/lib/library/libraryFiles';
import { reconcileLibraryIndex } from '../../server/lib/library/libraryIndex';

const OBJECT_ID = 'M31';
const FOLDER = 'M31';

function card(key: string, value: string | number): string {
  const v = typeof value === 'number' ? String(value).padStart(20) : `'${value}'`;
  return `${key.padEnd(8)}= ${v}`.padEnd(80);
}

function fitsBuffer(cards: [string, string | number][]): Buffer {
  const lines = [`SIMPLE  = ${'T'.padStart(20)}`.padEnd(80), card('BITPIX', 16), card('NAXIS', 0)];
  for (const [k, v] of cards) lines.push(card(k, v));
  lines.push('END'.padEnd(80));
  let header = lines.join('');
  header += ' '.repeat((2880 - (header.length % 2880)) % 2880);
  return Buffer.concat([Buffer.from(header, 'ascii'), Buffer.alloc(2880)]);
}

function addSub(fileName: string, cards: [string, string | number][]): void {
  const dir = path.join(LIBRARY_DIR, FOLDER);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, fileName), fitsBuffer(cards));
}

beforeEach(() => {
  for (const t of ['libraryFiles', 'libraryDirScan', 'libraryDeletedSessions', 'objectIntegrationGoals', 'libraryObjects', 'subFrameHeaderCache', 'objectIntegrationTotals']) db.prepare(`DELETE FROM ${t}`).run();
  setFilterAliases([]);
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  stmts.upsertObject.run(
    OBJECT_ID, FOLDER, 0, new Date().toISOString(), 0, null,
    null, null, null, null, null, null, null, null, null,
  );
});

describe('millisecond stacks', () => {
  it('count as thousandths of a second', async () => {
    addSub('Stacked_2000_M31_5ms_IRCUT_20260920-230000.fit', []);
    reconcileLibraryIndex(OBJECT_ID);
    const [breakdown] = await getIntegrationBreakdownAsync([OBJECT_ID]).then(r => Array.isArray(r) ? r : [r]);
    expect(JSON.stringify(breakdown)).toContain('"exposureSec":10');
    expect(JSON.stringify(breakdown)).not.toContain('10000');
  });
});

describe('getLocalIntegrationStats', () => {
  it('counts the longer record of each night, and takes an exposure the header lacks from the file name', async () => {
    addSub('Light_M31_10.0s_IRCUT_20260920-230000.fit', [['EXPTIME', 10]]);
    addSub('Light_M31_10.0s_IRCUT_20260920-231000.fit', [['EXPOSURE', 20]]);
    addSub('Light_M31_10.0s_IRCUT_20260921-230000.fit', [['OBJECT', 'M31']]);
    // The telescope says ten frames that night, and two sub-frames are here: the longer record counts.
    addSub('Stacked_10_M31_10.0s_IRCUT_20260920-235000.fit', [['EXPTIME', 100]]);

    const stats = await getLocalIntegrationStats(OBJECT_ID);
    expect(stats.totalFrames).toBe(11);
    expect(stats.totalExposureSec).toBe(110);
    expect(stats.sessions).toEqual([
      { date: '2026-09-20', frames: 10, exposureSec: 100 },
      { date: '2026-09-21', frames: 1, exposureSec: 10 },
    ]);
  });

  it('reads each header once and answers later calls from the header cache', async () => {
    addSub('Light_M31_10.0s_IRCUT_20260920-230000.fit', [['EXPTIME', 10]]);
    await getLocalIntegrationStats(OBJECT_ID);
    const cached = db.prepare('SELECT relPath, exposureSec FROM subFrameHeaderCache').all();
    expect(cached).toEqual([{ relPath: 'M31/Light_M31_10.0s_IRCUT_20260920-230000.fit', exposureSec: 10 }]);

    const openSpy = vi.spyOn(fs, 'openSync');
    const openAsyncSpy = vi.spyOn(fs.promises, 'open');
    try {
      const again = await getLocalIntegrationStats(OBJECT_ID);
      expect(again.totalExposureSec).toBe(10);
      expect(openSpy).not.toHaveBeenCalled();
      expect(openAsyncSpy).not.toHaveBeenCalled();
    } finally {
      openSpy.mockRestore();
      openAsyncSpy.mockRestore();
    }
  });

  it('lets other work run while summing a large object', async () => {
    for (let i = 0; i < 250; i++) {
      const t = `23${String(Math.floor(i / 60)).padStart(2, '0')}${String(i % 60).padStart(2, '0')}`;
      addSub(`Light_M31_10.0s_IRCUT_20260920-${t}.fit`, [['EXPTIME', 10]]);
    }
    let ranMeanwhile = false;
    setImmediate(() => { ranMeanwhile = true; });
    const pending = getLocalIntegrationStats(OBJECT_ID);
    expect(ranMeanwhile).toBe(false);
    const stats = await pending;
    expect(ranMeanwhile).toBe(true);
    expect(stats.totalFrames).toBe(250);
    expect(stats.totalExposureSec).toBe(2500);
  });

  it('puts each frame on the night the library filed it under, like the per-filter total, and leaves out a deleted night', async () => {
    const record = (fileName: string, row: { captureDate?: string; sessionDateOverride?: string }): void => {
      addSub(fileName, [['EXPTIME', 10]]);
      recordLibraryFile({ objectId: OBJECT_ID, folderName: FOLDER, fileName, role: 'sub', captureTime: '230000', ...row });
    };
    // A night changed in the folder import, a name with no date, and a name that does not say it is a sub-frame.
    record('Light_M31_10.0s_IRCUT_20260920-230000.fit', { captureDate: '2026-09-20', sessionDateOverride: '2026-09-18' });
    record('Light_M31_10.0s_IRCUT_20260920-230100.fit', { captureDate: '2026-09-20' });
    record('frame_0001.fit', { captureDate: '2026-09-21' });
    await reconcileLibraryIndex({ full: true });

    const nightsOf = async () => (await getLocalIntegrationStats(OBJECT_ID)).sessions.map(s => [s.date, s.frames, s.exposureSec]);
    expect(await nightsOf()).toEqual([['2026-09-18', 1, 10], ['2026-09-20', 1, 10], ['2026-09-21', 1, 10]]);
    const breakdown = await getIntegrationBreakdownAsync(OBJECT_ID);
    expect(breakdown.filters.flatMap(f => f.nights.map(n => n.date)).sort()).toEqual(['2026-09-18', '2026-09-20', '2026-09-21']);

    // No file changes here, so the stored total has to notice the deleted night by itself.
    db.prepare("INSERT INTO libraryDeletedSessions (objectId, date) VALUES (?, '2026-09-20')").run(OBJECT_ID);
    expect(await nightsOf()).toEqual([['2026-09-18', 1, 10], ['2026-09-21', 1, 10]]);
  });

  it('counts linked folders, also for an object with no folder of its own, and not a file that went missing', async () => {
    const drive = fs.mkdtempSync(path.join(process.env.DATA_DIR!, 'drive-'));
    db.prepare("INSERT INTO librarySources (id, label, rootPath, createdAt) VALUES ('src-1', 'Drive', ?, 'x')").run(drive);
    const names = ['230000', '230100', '230200'].map(t => `Light_M31_10.0s_IRCUT_20260920-${t}.fit`);
    for (const name of names) fs.writeFileSync(path.join(drive, name), fitsBuffer([['EXPTIME', 10]]));
    recordLinkedLibraryFiles(names.map((fileName, i) => ({
      objectId: OBJECT_ID, relPath: `@src/src-1/${fileName}`, sourceId: 'src-1', sourcePath: fileName, fileName, role: 'sub',
      captureDate: '2026-09-20', captureTime: `230${i}00`, telescopeId: null, bytes: fs.statSync(path.join(drive, fileName)).size,
    }) as never));
    await reconcileLibraryIndex({ full: true });
    expect(await getLocalIntegrationStats(OBJECT_ID)).toMatchObject({ totalFrames: 3, totalExposureSec: 30, sessions: [{ date: '2026-09-20', frames: 3, exposureSec: 30 }] });

    db.prepare("UPDATE libraryFiles SET missingSince = 'x' WHERE fileName = ?").run(names[0]);
    expect(await getLocalIntegrationStats(OBJECT_ID)).toMatchObject({ totalFrames: 2, totalExposureSec: 20 });

    // Beside a copy in the library, both add up on the same night.
    addSub('Light_M31_10.0s_IRCUT_20260920-231500.fit', [['EXPTIME', 10]]);
    await reconcileLibraryIndex({ full: true });
    const stats = await getLocalIntegrationStats(OBJECT_ID);
    expect(stats).toMatchObject({ totalFrames: 3, totalExposureSec: 30 });
    expect((await getIntegrationBreakdownAsync(OBJECT_ID)).totalExposureSec).toBe(stats.totalExposureSec);
    db.prepare("DELETE FROM librarySources WHERE id = 'src-1'").run();
  });

  it('answers zero for an object with no folder', async () => {
    const stats = await getLocalIntegrationStats('NGC9999');
    expect(stats).toMatchObject({ totalFrames: 0, totalExposureSec: 0, sessions: [] });
  });
});

describe('stored nightly totals', () => {
  const storedRows = () => db.prepare("SELECT objectId FROM objectIntegrationTotals WHERE kind = 'record'").all();

  it('answers an indexed object from its stored totals without reading any header', async () => {
    addSub('Light_M31_10.0s_IRCUT_20260920-230000.fit', [['EXPTIME', 10]]);
    addSub('Light_M31_10.0s_IRCUT_20260921-230000.fit', [['EXPTIME', 20]]);
    await reconcileLibraryIndex({ full: true });

    const first = await getLocalIntegrationStats(OBJECT_ID);
    expect(storedRows()).toEqual([{ objectId: OBJECT_ID }]);

    // With the header cache gone, only the stored totals can answer without opening a file.
    db.prepare('DELETE FROM subFrameHeaderCache').run();
    const openSpy = vi.spyOn(fs, 'openSync');
    const openAsyncSpy = vi.spyOn(fs.promises, 'open');
    try {
      const again = await getLocalIntegrationStats(OBJECT_ID);
      expect(again).toEqual(first);
      expect(again).toMatchObject({ totalFrames: 2, totalExposureSec: 30, totalFormatted: '30s' });
      expect(openSpy).not.toHaveBeenCalled();
      expect(openAsyncSpy).not.toHaveBeenCalled();
    } finally {
      openSpy.mockRestore();
      openAsyncSpy.mockRestore();
    }
  });

  it('adds up again once the index sees a new, changed or removed file', async () => {
    addSub('Light_M31_10.0s_IRCUT_20260920-230000.fit', [['EXPTIME', 10]]);
    await reconcileLibraryIndex({ full: true });
    expect((await getLocalIntegrationStats(OBJECT_ID)).totalExposureSec).toBe(10);

    addSub('Light_M31_10.0s_IRCUT_20260921-230000.fit', [['EXPTIME', 20]]);
    await reconcileLibraryIndex({ full: true });
    expect(await getLocalIntegrationStats(OBJECT_ID)).toMatchObject({ totalFrames: 2, totalExposureSec: 30 });

    // Same name, new header: the size or time differs, so it is read again.
    addSub('Light_M31_10.0s_IRCUT_20260921-230000.fit', [['EXPTIME', 60], ['FILTER', 'LP']]);
    const rel = path.join(LIBRARY_DIR, FOLDER, 'Light_M31_10.0s_IRCUT_20260921-230000.fit');
    fs.utimesSync(rel, new Date(), new Date(Date.now() + 5_000));
    await reconcileLibraryIndex({ full: true });
    expect(await getLocalIntegrationStats(OBJECT_ID)).toMatchObject({ totalFrames: 2, totalExposureSec: 70 });

    fs.rmSync(rel);
    await reconcileLibraryIndex({ full: true });
    expect(await getLocalIntegrationStats(OBJECT_ID)).toMatchObject({ totalFrames: 1, totalExposureSec: 10 });
  });

  it('stores nothing for an object the index has not walked yet', async () => {
    addSub('Light_M31_10.0s_IRCUT_20260920-230000.fit', [['EXPTIME', 10]]);
    expect((await getLocalIntegrationStats(OBJECT_ID)).totalExposureSec).toBe(10);
    expect(storedRows()).toEqual([]);
  });

  it('stores nothing while a header cannot be read, so the next call tries again', async () => {
    addSub('Light_M31_10.0s_IRCUT_20260920-230000.fit', [['EXPTIME', 10]]);
    fs.writeFileSync(path.join(LIBRARY_DIR, FOLDER, 'Light_M31_10.0s_IRCUT_20260920-231000.fit'), 'not a FITS file');
    await reconcileLibraryIndex({ full: true });
    expect(await getLocalIntegrationStats(OBJECT_ID)).toMatchObject({ totalFrames: 1, totalExposureSec: 10 });
    expect(storedRows()).toEqual([]);
  });
});

describe('stored per-filter totals', () => {
  const stored = () => db.prepare("SELECT objectId FROM objectIntegrationTotals WHERE kind = 'record'").all();
  const seconds = async () => (await getIntegrationBreakdownAsync(OBJECT_ID)).filters.map(f => [f.filter, f.exposureSec, f.goalSec]);

  beforeEach(async () => {
    addSub('Light_M31_10.0s_IRCUT_20260920-230000.fit', [['EXPTIME', 10], ['FILTER', 'Ha']]);
    addSub('Light_M31_10.0s_IRCUT_20260921-230000.fit', [['EXPTIME', 20], ['FILTER', 'OIII']]);
    await reconcileLibraryIndex({ full: true });
  });

  it('answers from the stored breakdown without reading any header', async () => {
    const first = await getIntegrationBreakdownAsync(OBJECT_ID);
    expect(stored()).toEqual([{ objectId: OBJECT_ID }]);

    db.prepare('DELETE FROM subFrameHeaderCache').run();
    const openAsyncSpy = vi.spyOn(fs.promises, 'open');
    const openSpy = vi.spyOn(fs, 'openSync');
    try {
      expect(await getIntegrationBreakdownAsync(OBJECT_ID)).toEqual(first);
      expect(openAsyncSpy).not.toHaveBeenCalled();
      expect(openSpy).not.toHaveBeenCalled();
    } finally {
      openAsyncSpy.mockRestore();
      openSpy.mockRestore();
    }
  });

  it('follows a goal, an alias, a deleted night and a new file', async () => {
    expect(await seconds()).toEqual([['Ha', 10, null], ['OIII', 20, null]]);

    setIntegrationGoals(OBJECT_ID, [{ filter: 'Ha', goalSec: 3600 }]);
    expect(await seconds()).toEqual([['Ha', 10, 3600], ['OIII', 20, null]]);

    setFilterAliases([{ alias: 'OIII', canonical: 'O3' }]);
    expect(await seconds()).toEqual([['Ha', 10, 3600], ['O3', 20, null]]);

    db.prepare('INSERT INTO libraryDeletedSessions (objectId, date) VALUES (?, ?)').run(OBJECT_ID, '2026-09-21');
    expect(await seconds()).toEqual([['Ha', 10, 3600]]);

    addSub('Light_M31_10.0s_IRCUT_20260920-231000.fit', [['EXPTIME', 30], ['FILTER', 'Ha']]);
    await reconcileLibraryIndex({ full: true });
    expect(await seconds()).toEqual([['Ha', 40, 3600]]);
  });

  it('stores nothing for an object the index has not walked yet', async () => {
    db.prepare('UPDATE libraryObjects SET indexedAt = NULL WHERE objectId = ?').run(OBJECT_ID);
    expect(await seconds()).toEqual([['Ha', 10, null], ['OIII', 20, null]]);
    expect(stored()).toEqual([]);
  });
});
