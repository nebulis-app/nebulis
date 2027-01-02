import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-importnights-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import sharp from 'sharp';
import db from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { parseFilename, sessionNightFor } from '../../server/lib/telescopeFiles';
import { stmts } from '../../server/lib/library/objects';
import { recordLibraryFiles, getLibraryFilesForObject, sessionDateForRow } from '../../server/lib/library/libraryFiles';
import { deriveFileDate, mtimeNight } from '../../server/lib/library/dateDerivation';
import { canonicalImportName, parsesToDate } from '../../server/lib/library/importNaming';
import { planObjectImport, deletedFileKey, type ObjectPlanInput } from '../../server/lib/library/importPlan';
import {
  deleteLocalSession, restoreLocalSession, deletedFileKeys, healLateStackNights,
} from '../../server/lib/library/observations';

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

const night = (name: string) => sessionNightFor(parseFilename(name));

function seedObject(objectId: string): string {
  const dir = path.join(LIBRARY_DIR, objectId);
  fs.mkdirSync(dir, { recursive: true });
  stmts.upsertObject.run(objectId, objectId, 0, new Date().toISOString(), 0, null,
    objectId, objectId, 'Galaxy', '', '', null, null, null, null);
  return dir;
}

describe('a run that goes past 07:00', () => {
  it('files the stack on the night the run started', () => {
    // 120 x 30 s is an hour, saved 30 s after 07:00: the run began before it.
    expect(night('Stacked_120_M31_30.0s_IRCUT_20240116-070030.jpg')).toBe('2024-01-15');
    expect(night('Stacked_120_M31_30.0s_IRCUT_20240116-070030_thn.jpg')).toBe('2024-01-15');
    expect(night('Stacked_44_IC342_30.0s_IRCUT_20261111-070036.jpg')).toBe('2026-11-10');
  });

  it('leaves a stack that fits after 07:00 on that day', () => {
    // 10 x 30 s is five minutes: saved at 07:30 it can have been shot entirely after the cut-off.
    expect(night('Stacked_10_M31_30.0s_IRCUT_20240116-073000.jpg')).toBe('2024-01-16');
    expect(night('Stacked_900_M31_30.0s_IRCUT_20240116-200000.jpg')).toBe('2024-01-16');
  });

  it('does not move sub-frames, which have rules of their own', () => {
    expect(night('Light_M31_30.0s_IRCUT_20240116-070030.fit')).toBe('2024-01-16');
  });

  it('files a morning re-stack on the night before, and one made later on its own day', () => {
    expect(night('DSO_Stacked_1466_M 31_30.0s_20240116_075756.jpg')).toBe('2024-01-15');
    expect(night('DSO_Stacked_12_M 31_10.0s_20240116_115959.jpg')).toBe('2024-01-15');
    expect(night('DSO_Stacked_1466_M 31_30.0s_20240116_140000.jpg')).toBe('2024-01-16');
  });

  it('keeps a night the user chose when such a stack is renamed to it', () => {
    const name = canonicalImportName('Stacked_900_M31_30.0s_IRCUT_20240116-090000.jpg', '2024-01-20', '2024-01-16', '090000', new Set());
    expect(parsesToDate(name, '2024-01-20')).toBe(true);
  });

  it('moves a session already recorded on the wrong night', () => {
    const dir = seedObject('IC342');
    const name = 'Stacked_44_IC342_30.0s_IRCUT_20261111-070036.jpg';
    fs.writeFileSync(path.join(dir, name), 'x');
    recordLibraryFiles([{ objectId: 'IC342', folderName: 'IC342', fileName: name, bytes: 1 }]);
    stmts.addSession.run('IC342', '2026-11-11');

    healLateStackNights();

    const dates = db.prepare<[string], { date: string }>('SELECT date FROM librarySessions WHERE objectId = ?').all('IC342').map(r => r.date);
    expect(dates).toEqual(['2026-11-10']);
  });

  /** A re-stack saved the morning after 2026-11-12, recorded as a night of its own. */
  const seedRestack = (id: string, override?: string): string => {
    const dir = seedObject(id);
    const name = `DSO_Stacked_90_${id}_30.0s_20261113_081500.jpg`;
    fs.writeFileSync(path.join(dir, name), 'x');
    recordLibraryFiles([{ objectId: id, folderName: id, fileName: name, bytes: 1, ...(override ? { sessionDateOverride: override } : {}) }]);
    stmts.addSession.run(id, '2026-11-13');
    return id;
  };
  const datesOf = (id: string) => db.prepare<[string], { date: string }>('SELECT date FROM librarySessions WHERE objectId = ? ORDER BY date').all(id).map(r => r.date);
  const note = (id: string, date: string, words: string) => db.prepare(
    "INSERT INTO notes (id, objectId, date, notes, createdAt, updatedAt) VALUES (?, ?, ?, ?, 'x', 'x')").run(`${id}-${date}`, id, date, words);
  const notesOf = (id: string) => db.prepare<[string], { date: string; notes: string }>('SELECT date, notes FROM notes WHERE objectId = ?').all(id);

  it('moves a morning re-stack to the night before, with its note and finished picture', () => {
    const id = seedRestack('NGC1893');
    note(id, '2026-11-13', 'dew');
    db.prepare("INSERT INTO sessionProcessedImages (id, objectId, date, filename, originalName, uploadedAt) VALUES ('p1', ?, '2026-11-13', 'p.jpg', 'p.jpg', 'x')").run(id);
    healLateStackNights();
    expect(datesOf(id)).toEqual(['2026-11-12']);
    expect(notesOf(id)).toEqual([{ date: '2026-11-12', notes: 'dew' }]);
    expect(db.prepare("SELECT date FROM sessionProcessedImages WHERE id = 'p1'").get()).toEqual({ date: '2026-11-12' });
  });

  it('keeps both notes when both days had one', () => {
    const id = seedRestack('NGC2244');
    stmts.addSession.run(id, '2026-11-12');
    note(id, '2026-11-12', 'clear');
    note(id, '2026-11-13', 'dew');
    healLateStackNights();
    expect(notesOf(id)).toEqual([{ date: '2026-11-12', notes: 'clear\n\ndew' }]);
  });

  it('leaves a re-stack on the night the user chose', () => {
    const id = seedRestack('NGC7000', '2026-11-13');
    healLateStackNights();
    expect(datesOf(id)).toEqual(['2026-11-13']);
  });
});

describe('a millisecond exposure', () => {
  // 2000 x 5 ms is ten seconds of exposure, not nearly three hours.
  const lunar = (stamp: string) => `Stacked_2000_Moon_5ms_IRCUT_${stamp}.jpg`;
  const datesOf = (objectId: string) => db.prepare<[string], { date: string }>(
    'SELECT date FROM librarySessions WHERE objectId = ? ORDER BY date').all(objectId).map(r => r.date);

  it('does not send a morning stack back to the night before', () => {
    expect(night(lunar('20260521-090000'))).toBe('2026-05-21');
  });

  it('moves a session that was filed a day early back to its own day', () => {
    const dir = seedObject('Moon');
    const name = lunar('20260521-090000');
    fs.writeFileSync(path.join(dir, name), 'x');
    recordLibraryFiles([{ objectId: 'Moon', folderName: 'Moon', fileName: name, bytes: 1 }]);
    stmts.addSession.run('Moon', '2026-05-20');

    healLateStackNights();

    expect(datesOf('Moon')).toEqual(['2026-05-21']);
  });

  it('keeps the earlier day when it has pictures of its own', () => {
    const dir = seedObject('Sun');
    const names = [lunar('20260610-210000'), lunar('20260611-090000')];
    for (const name of names) fs.writeFileSync(path.join(dir, name), 'x');
    recordLibraryFiles(names.map(fileName => ({ objectId: 'Sun', folderName: 'Sun', fileName, bytes: 1 })));
    stmts.addSession.run('Sun', '2026-06-10');

    healLateStackNights();

    expect(datesOf('Sun')).toEqual(['2026-06-10', '2026-06-11']);
  });
});

describe('a photo whose date is only in its EXIF data', () => {
  it('rolls an after-midnight shot back to the evening it belongs to', async () => {
    const file = path.join(TEST_DATA_DIR, 'photo.jpg');
    await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } })
      .jpeg().withExif({ IFD2: { DateTimeOriginal: '2024:01:16 01:30:00' } }).toFile(file);
    const derived = deriveFileDate(file, 'photo.jpg', { mtime: new Date() });
    expect(derived).toMatchObject({ date: '2024-01-16', time: '013000' });
  });
});

describe('a deleted night', () => {
  const settings = { importJpg: true, importFits: true, importThumbnails: true } as ObjectPlanInput['settings'];
  const name = 'Stacked_10_M33_10.0s_IRCUT_20240116-013000.jpg';
  const plan = (date: string, size: number) => planObjectImport({
    files: [{ localName: name, originalName: name, size, date, fromSub: false, sessionFolder: null, remotePath: 'x' }],
    settings, tombstonedDates: new Set(['2024-01-15']), tombstonedFiles: deletedFileKeys('M33'),
    priorSessionDates: new Set(), hasPriorImport: true, targetDate: null, localFolder: null, recordedFiles: () => new Map(),
  } as ObjectPlanInput);

  it('stays deleted when its files are later given another night', async () => {
    const dir = seedObject('M33');
    fs.writeFileSync(path.join(dir, name), 'abcde');
    recordLibraryFiles([{ objectId: 'M33', folderName: 'M33', fileName: name, bytes: 5 }]);
    stmts.addSession.run('M33', '2024-01-15');
    await deleteLocalSession('M33', '2024-01-15');

    // With grouping switched off the same file is listed under the 16th.
    expect(plan('2024-01-16', 5).files).toEqual([]);
    // A different file that only shares the name is not blocked.
    expect(plan('2024-01-16', 99).files).toHaveLength(1);
    expect(deletedFileKeys('M33').has(deletedFileKey(name, 5))).toBe(true);
  });

  it('forgets those files when the night is allowed back', () => {
    expect(restoreLocalSession('M33', '2024-01-15')).toBe(true);
    expect(deletedFileKeys('M33').size).toBe(0);
  });
});

describe('a FITS file with only a DATE card', () => {
  const fits = (rel: string, card: string) => {
    const buf = Buffer.alloc(2880, ' ');
    ['SIMPLE  =                    T', card, 'END'].forEach((c, i) => buf.write(c.padEnd(80), i * 80));
    const abs = path.join(TEST_DATA_DIR, path.basename(rel));
    fs.writeFileSync(abs, buf);
    return abs;
  };

  it('prefers the folder date, because DATE is when the file was written', () => {
    const abs = fits('2024-01-15/light.fit', "DATE    = '2024-03-02T18:00:00'");
    expect(deriveFileDate(abs, '2024-01-15/light.fit', { mtime: new Date() })).toMatchObject({ date: '2024-01-15', source: 'folder' });
  });

  it('falls back to DATE as a low-confidence guess', () => {
    const abs = fits('only.fit', "DATE    = '2024-03-02T18:00:00'");
    expect(deriveFileDate(abs, 'only.fit', { mtime: new Date() }, { timeZone: 'UTC' })).toMatchObject({ date: '2024-03-02', source: 'mtime' });
  });
});

describe('third-party file names', () => {
  it.each([
    '2024-01-16_01-30-00_M31_300.00s_0001.fits',
    'M31_2024-01-16_01-30-00.jpg',
  ])('reads the date and time in %s', name => {
    expect(night(name)).toBe('2024-01-15');
  });
});

describe('a file dated only by its modified time', () => {
  it('uses the site clock, not UTC', () => {
    // 20:00 on the 15th in Chicago is already the 16th in UTC.
    expect(mtimeNight('2024-01-16T02:00:00.000Z', 'America/Chicago')).toBe('2024-01-15');
  });
});

describe('recording a file again', () => {
  it('gives a file with no night the one a later import found, and never replaces a pinned one', () => {
    seedObject('M34');
    const base = { objectId: 'M34', folderName: 'M34', fileName: 'photo.jpg', captureDate: null, captureTime: null, bytes: 1 };
    recordLibraryFiles([{ ...base, sessionDateOverride: null }]);
    recordLibraryFiles([{ ...base, sessionDateOverride: '2024-01-15' }]);
    recordLibraryFiles([{ ...base, sessionDateOverride: '2024-02-01' }]);
    expect(getLibraryFilesForObject('M34').map(sessionDateForRow)).toEqual(['2024-01-15']);
  });
});
