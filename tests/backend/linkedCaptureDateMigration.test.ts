import { beforeEach, describe, expect, it, vi } from 'vitest';

// Redirect DATA_DIR / LIBRARY_DIR to a temp dir before any server module loads.
vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  process.env.DATA_DIR = _fs.mkdtempSync(_path.join(_root, 'nebulis-linked-dates-'));
});

import '../../server/lib/library/objects'; // creates the tables
import db from '../../server/lib/db';
import { migrateLinkedCaptureDates, sessionDateForRow, getLibraryFilesForObject } from '../../server/lib/library/libraryFiles';
import { healObjectSessions } from '../../server/lib/library/observations';

const insertRow = (input: {
  objectId: string;
  relPath: string;
  fileName: string;
  role?: string;
  captureDate: string | null;
  captureTime: string | null;
  sessionDateOverride?: string | null;
  sourceId?: string | null;
}): void => {
  db.prepare(
    `INSERT INTO libraryFiles
       (objectId, relPath, fileName, originalName, role, captureDate, captureTime, sessionDateOverride,
        telescopeId, bytes, sourceId, sourcePath, importedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?, '2026-11-21T00:00:00Z')`,
  ).run(
    input.objectId, input.relPath, input.fileName, input.fileName, input.role ?? 'sub',
    input.captureDate, input.captureTime, input.sessionDateOverride ?? null,
    input.sourceId === null ? null : input.sourceId ?? 'src1',
    input.relPath.split('/').pop() ?? input.relPath,
  );
};

const linkedRow = (objectId: string, fileName: string, captureDate: string | null, captureTime: string | null) =>
  insertRow({ objectId, relPath: `${objectId}/@src/src1/${fileName}`, fileName, captureDate, captureTime });

describe('migrateLinkedCaptureDates', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM libraryFiles').run();
    db.prepare('DELETE FROM librarySessions').run();
    db.prepare('DELETE FROM libraryObjects').run();
  });

  it('turns a linked row stored under its observing night back into the raw capture date, once', () => {
    db.prepare("INSERT INTO libraryObjects (objectId, folderName, lastImport) VALUES ('M81', 'M81', '2026-11-21')").run();
    // Old convention: a frame shot at 00:30 on the 21st was stored under the night before (the 20th).
    linkedRow('M81', 'Light_M81_30.0s_IRCUT_20261121-003000.fit', '2026-11-20', '003000');

    expect(migrateLinkedCaptureDates().rows).toBe(1);

    const [row] = getLibraryFilesForObject('M81');
    expect(row.captureDate).toBe('2026-11-21');
    expect(row.captureTime).toBe('003000');
    // The night is derived on read, the same rule every managed row follows.
    expect(sessionDateForRow(row)).toBe('2026-11-20');
    expect(db.prepare('SELECT date FROM librarySessions WHERE objectId = ?').get('M81')).toEqual({ date: '2026-11-20' });

    // Idempotent: a second boot writes nothing.
    expect(migrateLinkedCaptureDates()).toEqual({ rows: 0, objectIds: [] });
  });

  it('pins the shown night for a name with no date, so read-time rolling cannot move it again', () => {
    db.prepare("INSERT INTO libraryObjects (objectId, folderName, lastImport) VALUES ('M42', 'M42', '2026-11-21')").run();
    linkedRow('M42', 'stacked.jpg', '2026-11-20', '003000');

    expect(migrateLinkedCaptureDates().rows).toBe(1);

    const [row] = getLibraryFilesForObject('M42');
    expect(row.sessionDateOverride).toBe('2026-11-20');
    expect(sessionDateForRow(row)).toBe('2026-11-20');
    // The override is the marker: the row is not touched again.
    expect(migrateLinkedCaptureDates().rows).toBe(0);
  });

  it('leaves managed rows alone', () => {
    insertRow({ objectId: 'M31', relPath: 'M31/Light_M31_30.0s_IRCUT_20261121-003000.fit', fileName: 'Light_M31_30.0s_IRCUT_20261121-003000.fit', captureDate: '2026-11-21', captureTime: '003000', sourceId: null });

    expect(migrateLinkedCaptureDates().rows).toBe(0);

    const [row] = getLibraryFilesForObject('M31');
    expect(row.captureDate).toBe('2026-11-21');
    expect(row.sessionDateOverride).toBeNull();
  });
});

describe('healing sessions of a linked-only object', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM libraryFiles').run();
    db.prepare('DELETE FROM librarySessions').run();
    db.prepare('DELETE FROM libraryObjects').run();
    db.prepare('DELETE FROM notes').run();
    db.prepare('DELETE FROM libraryDeletedSessions').run();
  });

  it('moves a night written under the wrong convention onto the night its files belong to', () => {
    // A linked folder with no managed object directory: the old heal skipped these entirely.
    linkedRow('M81', 'Light_M81_30.0s_IRCUT_20261121-003000.fit', '2026-11-21', '003000');
    db.prepare("INSERT INTO libraryObjects (objectId, folderName, lastImport) VALUES ('M81', 'M81', '2026-11-21')").run();
    db.prepare("INSERT INTO librarySessions (objectId, date) VALUES ('M81', '2026-11-21')").run();

    healObjectSessions('M81');

    const dates = db.prepare<[string], { date: string }>('SELECT date FROM librarySessions WHERE objectId = ? ORDER BY date').all('M81').map(r => r.date);
    expect(dates).toEqual(['2026-11-20']);
  });
});
