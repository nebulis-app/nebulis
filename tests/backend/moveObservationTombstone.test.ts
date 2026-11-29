import { describe, it, expect, afterAll, beforeEach, vi } from 'vitest';

// DATA_DIR must point at a temp dir before any server module loads (paths.ts captures it at import).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-movetombstone-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { stmts } from '../../server/lib/library/objects';
import { moveObservation, getLocalSessions } from '../../server/lib/library/observations';
import { LIBRARY_DIR } from '../../server/lib/paths';
import db from '../../server/lib/db';

const A = 'MoveBackObjA';
const B = 'MoveBackObjB';
const DATE = '2026-06-21';
const NAME = 'Light_MoveBackObjA_10.0s_IRCUT_20260621-120000.fits';

function seedObject(id: string): void {
  stmts.upsertObject.run(id, id, 1, new Date().toISOString(), 0, null, null, null, null, null, null, null, null, null, null);
  fs.mkdirSync(path.join(LIBRARY_DIR, id), { recursive: true });
}

const sessionDates = (objectId: string): string[] => getLocalSessions(objectId).map(s => s.date);

afterAll(() => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  for (const id of [A, B]) {
    db.prepare('DELETE FROM libraryObjects WHERE objectId = ?').run(id);
    db.prepare('DELETE FROM librarySessions WHERE objectId = ?').run(id);
    db.prepare('DELETE FROM libraryFiles WHERE objectId = ?').run(id);
    db.prepare('DELETE FROM libraryDeletedSessions WHERE objectId = ?').run(id);
  }
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  seedObject(A);
  seedObject(B);
  stmts.addSession.run(A, DATE);
});

// Moving a night tombstones the source date so auto-import cannot resurrect it. The target date has to
// be live again in the same transaction: moving A -> B -> A left A's tombstone in place, so the files
// came back and the night stayed hidden from every read that filters tombstoned dates.
describe('moveObservation and session tombstones', () => {
  it('clears the target date tombstone so a night moved away and back is visible again', () => {
    fs.writeFileSync(path.join(LIBRARY_DIR, A, NAME), 'night bytes');

    moveObservation(A, DATE, B);

    // The source stays hidden: that is what the tombstone is for.
    expect(stmts.isSessionTombstoned.get(A, DATE)).toBeTruthy();
    expect(sessionDates(B)).toContain(DATE);

    moveObservation(B, DATE, A);

    expect(fs.existsSync(path.join(LIBRARY_DIR, A, NAME))).toBe(true);
    expect(stmts.isSessionTombstoned.get(A, DATE)).toBeUndefined();
    expect(sessionDates(A)).toContain(DATE);
  });

  // A move with nothing to move still runs its transaction. Clearing the target's tombstone there
  // would resurrect a night the user deleted on the target without anything being moved onto it.
  it('leaves the target tombstone alone when the move finds nothing to move', () => {
    fs.writeFileSync(path.join(LIBRARY_DIR, B, NAME), 'already there');
    stmts.addSessionTombstone.run(B, DATE, new Date().toISOString());
    expect(sessionDates(B)).not.toContain(DATE);

    const result = moveObservation(A, DATE, B);

    expect(result.moved).toBe(0);
    expect(stmts.isSessionTombstoned.get(B, DATE)).toBeTruthy();
    expect(sessionDates(B)).not.toContain(DATE);
  });
});

// Two processed images can share a `proc_` name. The move used to delete the one being moved, so a different picture was lost.
describe('moveObservation and processed images with the same name', () => {
  const PROC = 'proc_stack.jpg';
  const seedProcessed = (objectId: string, id: string, bytes: string) => {
    const dir = path.join(LIBRARY_DIR, objectId, 'processed');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, PROC), bytes);
    db.prepare(
      `INSERT INTO sessionProcessedImages (id, objectId, date, filename, originalName, size, mimeType, uploadedAt)
       VALUES (?, ?, ?, ?, ?, ?, 'image/jpeg', ?)`,
    ).run(id, objectId, DATE, PROC, PROC, bytes.length, new Date().toISOString());
  };
  beforeEach(() => {
    db.prepare("DELETE FROM sessionProcessedImages WHERE objectId IN (?, ?)").run(A, B);
    fs.writeFileSync(path.join(LIBRARY_DIR, A, NAME), 'night bytes');
  });

  it('keeps a different picture under a numeric suffix and points its row at the new name', () => {
    seedProcessed(B, 'row-b', 'target picture');
    seedProcessed(A, 'row-a', 'moved picture!');

    moveObservation(A, DATE, B);

    const dir = path.join(LIBRARY_DIR, B, 'processed');
    expect(fs.readFileSync(path.join(dir, PROC), 'utf8')).toBe('target picture');
    expect(fs.readFileSync(path.join(dir, 'proc_stack_2.jpg'), 'utf8')).toBe('moved picture!');
    const moved = db.prepare<[string], { filename: string; objectId: string }>('SELECT filename, objectId FROM sessionProcessedImages WHERE id = ?').get('row-a');
    expect(moved).toEqual({ filename: 'proc_stack_2.jpg', objectId: B });
    expect(db.prepare<[string], { filename: string }>('SELECT filename FROM sessionProcessedImages WHERE id = ?').get('row-b')?.filename).toBe(PROC);
  });

  it('drops the source copy when it is the same picture', () => {
    seedProcessed(B, 'row-b', 'same picture');
    seedProcessed(A, 'row-a', 'same picture');

    moveObservation(A, DATE, B);

    const dir = path.join(LIBRARY_DIR, B, 'processed');
    expect(fs.readdirSync(dir)).toEqual([PROC]);
    expect(fs.existsSync(path.join(LIBRARY_DIR, A, 'processed', PROC))).toBe(false);
  });
});

