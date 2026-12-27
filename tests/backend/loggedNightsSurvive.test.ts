import { describe, it, expect, afterAll, beforeEach, vi } from 'vitest';

// DATA_DIR must point at a temp dir before any server module loads (paths.ts captures it at import).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-loggednights-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { deleteLocalFile, stmts } from '../../server/lib/library/objects';
import { getLocalObservations, getLocalSessions, moveObservation } from '../../server/lib/library/observations';
import { recordLibraryFile } from '../../server/lib/library/libraryFiles';
import { createNote, getNote } from '../../server/lib/notes';
import { LIBRARY_DIR } from '../../server/lib/paths';
import db from '../../server/lib/db';

const A = 'LoggedNightObjA';
const B = 'LoggedNightObjB';
/** Nights with a picture. */
const SHOT = '2026-09-19';
const SHOT_2 = '2026-09-20';
/** Nights logged by hand, with no file. */
const LOGGED = '2026-08-01';
const LOGGED_NO_NOTE = '2026-08-02';

const fileName = (id: string, date: string) => `Light_${id}_10.0s_IRCUT_${date.replace(/-/g, '')}-220000.fits`;
const addShot = (id: string, date: string): string => {
  fs.writeFileSync(path.join(LIBRARY_DIR, id, fileName(id, date)), `${id} ${date}`);
  stmts.addSession.run(id, date);
  return `${id}/${fileName(id, date)}`;
};
const nights = (id: string): string[] => getLocalSessions(id).map(s => s.date).sort();
const calendarNights = (id: string): string[] =>
  getLocalObservations().filter(o => o.objectId === id).map(o => o.date).sort();
const row = (id: string, date: string) => stmts.getSession.get(id, date);

afterAll(() => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  db.prepare('DELETE FROM notes').run();
  db.prepare('DELETE FROM sessionProcessedImages').run();
  db.prepare('DELETE FROM libraryObjects').run();
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  for (const id of [A, B]) {
    stmts.upsertObject.run(id, id, 0, new Date().toISOString(), 0, null, null, null, null, null, null, null, null, null, null);
    fs.mkdirSync(path.join(LIBRARY_DIR, id), { recursive: true });
  }
  addShot(A, SHOT);
  addShot(A, SHOT_2);
  stmts.addSessionStamped.run(A, LOGGED, 'scope-1');
  createNote({ objectId: A, date: LOGGED, notes: 'thin cloud' });
  stmts.addSession.run(A, LOGGED_NO_NOTE);
});

describe('moving a night', () => {
  it('leaves the nights without files on the object it came from', () => {
    moveObservation(A, SHOT, B);

    expect(nights(A)).toEqual([LOGGED, LOGGED_NO_NOTE, SHOT_2]);
    expect(calendarNights(A)).toEqual([LOGGED, LOGGED_NO_NOTE, SHOT_2]);
    expect(row(A, LOGGED)?.telescopeId).toBe('scope-1');
    expect(getNote(A, LOGGED)?.notes).toBe('thin cloud');
    expect(nights(B)).toEqual([SHOT]);
  });

  it('leaves them when only some files of the night move', () => {
    const second = `Light_${A}_10.0s_IRCUT_20260919-223000.fits`;
    fs.writeFileSync(path.join(LIBRARY_DIR, A, second), 'panel');

    moveObservation(A, SHOT, B, new Set([second]));

    expect(nights(A)).toEqual([LOGGED, LOGGED_NO_NOTE, SHOT, SHOT_2]);
  });

  it('takes a logged night along with its note and telescope', () => {
    moveObservation(A, LOGGED, B);

    expect(nights(A)).toEqual([LOGGED_NO_NOTE, SHOT, SHOT_2]);
    expect(nights(B)).toEqual([LOGGED]);
    expect(row(B, LOGGED)?.telescopeId).toBe('scope-1');
    expect(getNote(B, LOGGED)?.notes).toBe('thin cloud');
  });

  it.each([LOGGED, LOGGED_NO_NOTE])('shows a logged night again after it is moved away and back (%s)', (date) => {
    moveObservation(A, date, B);
    moveObservation(B, date, A);

    expect(nights(A)).toEqual([LOGGED, LOGGED_NO_NOTE, SHOT, SHOT_2]);
    expect(nights(B)).toEqual([]);
  });
});

// `notes` allows one row per object and night. The move used to hit that after the files had gone: an error on screen,
// files on the target, and a database that still described them on the source.
describe('moving a night that has a note on both objects', () => {
  it('joins the notes, keeps what only one of them says, and moves the night', () => {
    createNote({ objectId: A, date: SHOT, notes: 'from A', rating: 4, seeingRating: 2, equipment: 'S50' });
    createNote({ objectId: B, date: SHOT, notes: 'from B', rating: 5 });

    expect(moveObservation(A, SHOT, B)).toEqual({ moved: 1 });

    expect(getNote(B, SHOT)).toMatchObject({ notes: 'from B\n\nfrom A', rating: 5, seeingRating: 2, equipment: 'S50' });
    expect(getNote(A, SHOT)).toBeUndefined();
    expect(nights(A)).toEqual([LOGGED, LOGGED_NO_NOTE, SHOT_2]);
    expect(nights(B)).toEqual([SHOT]);
  });

  it.each([
    ['same text', 'same text', 'same text'],
    ['', 'only B', 'only B'],
    ['only A', '', 'only A'],
  ])('does not repeat or pad the text (%j and %j)', (fromText, toText, joined) => {
    createNote({ objectId: A, date: SHOT, notes: fromText });
    createNote({ objectId: B, date: SHOT, notes: toText });

    moveObservation(A, SHOT, B);

    expect(getNote(B, SHOT)?.notes).toBe(joined);
    expect(getNote(A, SHOT)).toBeUndefined();
  });

  it('leaves both notes alone when part of the night stays', () => {
    const second = `Light_${A}_10.0s_IRCUT_20260919-223000.fits`;
    fs.writeFileSync(path.join(LIBRARY_DIR, A, second), 'panel');
    createNote({ objectId: A, date: SHOT, notes: 'from A' });
    createNote({ objectId: B, date: SHOT, notes: 'from B' });

    moveObservation(A, SHOT, B, new Set([second]));

    expect(getNote(A, SHOT)?.notes).toBe('from A');
    expect(getNote(B, SHOT)?.notes).toBe('from B');
  });

  it('goes through when every other row of the night is on both objects too', () => {
    const shared = 'Light_Shared_10.0s_IRCUT_20260919-210000.fits';
    for (const id of [A, B]) {
      fs.writeFileSync(path.join(LIBRARY_DIR, id, shared), `bytes of ${id}`);
      recordLibraryFile({ objectId: id, folderName: id, fileName: shared, captureDate: SHOT, captureTime: '210000' });
      const dir = path.join(LIBRARY_DIR, id, 'processed');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'proc_x.jpg'), `picture of ${id}`);
      stmts.insertProcessedImage.run(`proc_${id}`, id, SHOT, 'proc_x.jpg', 'x.jpg', '', '', 1, 'image/jpeg', new Date().toISOString(), null, 'user');
      stmts.addSession.run(id, SHOT);
      stmts.addSessionTombstone.run(id, SHOT, new Date().toISOString());
      createNote({ objectId: id, date: SHOT, notes: `note of ${id}` });
    }

    expect(moveObservation(A, SHOT, B)).toEqual({ moved: 2 });

    expect(nights(B)).toEqual([SHOT]);
    expect(getNote(B, SHOT)?.notes).toBe(`note of ${B}\n\nnote of ${A}`);
    const names = db.prepare<[string], { relPath: string }>('SELECT relPath FROM libraryFiles WHERE objectId = ? ORDER BY relPath');
    expect(names.all(A)).toEqual([]);
    expect(names.all(B)).toHaveLength(2);
    expect(fs.readdirSync(path.join(LIBRARY_DIR, B, 'processed')).sort()).toEqual(['proc_x.jpg', 'proc_x_2.jpg']);
  });
});

describe('deleting one file', () => {
  it('leaves the nights without files, and still drops the night it emptied', () => {
    deleteLocalFile(`${A}/${fileName(A, SHOT)}`);

    expect(nights(A)).toEqual([LOGGED, LOGGED_NO_NOTE, SHOT_2]);
  });

  it('keeps the night it emptied when that night has a note', () => {
    createNote({ objectId: A, date: SHOT, notes: 'best night' });

    deleteLocalFile(`${A}/${fileName(A, SHOT)}`);

    expect(nights(A)).toContain(SHOT);
  });

  it('deleting a processed picture removes no night', () => {
    const dir = path.join(LIBRARY_DIR, A, 'processed');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'proc_x.jpg'), 'x');
    stmts.insertProcessedImage.run('proc_x', A, LOGGED, 'proc_x.jpg', 'x.jpg', '', '', 1, 'image/jpeg', new Date().toISOString(), null, 'user');

    deleteLocalFile(`${A}/processed/proc_x.jpg`);

    expect(nights(A)).toEqual([LOGGED, LOGGED_NO_NOTE, SHOT, SHOT_2]);
  });
});
