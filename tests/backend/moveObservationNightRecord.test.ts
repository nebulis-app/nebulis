import { describe, it, expect, afterAll, beforeEach, vi } from 'vitest';

// DATA_DIR must point at a temp dir before any server module loads (paths.ts captures it at import).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-movenight-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { stmts } from '../../server/lib/library/objects';
import { moveObservation, getLocalFiles } from '../../server/lib/library/observations';
import { reconcileLibraryIndex, isObjectIndexed } from '../../server/lib/library/libraryIndex';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { objectNights } from '../../server/lib/library/nightRecord';
import db from '../../server/lib/db';

const FROM = 'MoveSrcObj';
const TO = 'MoveDstObj';
const DATE = '2026-06-21';
const NAME = 'Light_MoveSrcObj_10.0s_IRCUT_20260621-120000.fits';

function seedObject(id: string): void {
  stmts.upsertObject.run(id, id, 1, new Date().toISOString(), 0, null, null, null, null, null, null, null, null, null, null);
  fs.mkdirSync(path.join(LIBRARY_DIR, id), { recursive: true });
}

afterAll(() => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  for (const id of [FROM, TO]) {
    db.prepare('DELETE FROM libraryObjects WHERE objectId = ?').run(id);
    db.prepare('DELETE FROM librarySessions WHERE objectId = ?').run(id);
    db.prepare('DELETE FROM libraryFiles WHERE objectId = ?').run(id);
  }
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  seedObject(FROM);
  seedObject(TO);
  stmts.addSession.run(FROM, DATE);
});

describe('moving a night that has files', () => {
  it('takes the night\'s weather with it', () => {
    fs.writeFileSync(path.join(LIBRARY_DIR, FROM, NAME), 'source bytes');
    db.prepare('UPDATE librarySessions SET temperature = 12.5, cloudCover = 8 WHERE objectId = ? AND date = ?').run(FROM, DATE);

    moveObservation(FROM, DATE, TO);

    expect(db.prepare('SELECT temperature, cloudCover FROM librarySessions WHERE objectId = ? AND date = ?').get(TO, DATE))
      .toEqual({ temperature: 12.5, cloudCover: 8 });
    expect(db.prepare('SELECT 1 FROM librarySessions WHERE objectId = ? AND date = ?').get(FROM, DATE)).toBeUndefined();
  });

  it('shows its files on a target that was indexed while it had no folder', async () => {
    fs.writeFileSync(path.join(LIBRARY_DIR, FROM, NAME), 'source bytes');
    fs.rmdirSync(path.join(LIBRARY_DIR, TO));
    await reconcileLibraryIndex({ full: true });
    expect(isObjectIndexed(TO)).toBe(true);

    moveObservation(FROM, DATE, TO);

    expect(getLocalFiles(TO, DATE).map(f => f.name)).toEqual([NAME]);
  });
});

// The telescope's own re-stack of two nights is saved on the second. It must not claim the first night again once that night
// has been filed under another object.
describe('moving a night that is part of a multi-night telescope stack', () => {
  const FIRST = '2026-09-27';
  const SECOND = '2026-10-06';
  const write = (name: string) => fs.writeFileSync(path.join(LIBRARY_DIR, FROM, name), name);
  const frames = async (id: string) => (await objectNights(id)).reduce((n, night) => n + night.shotFrames, 0);

  beforeEach(() => {
    db.prepare('DELETE FROM departedStacks').run();
    stmts.addSession.run(FROM, FIRST);
    stmts.addSession.run(FROM, SECOND);
    write('Stacked_111_M 16_30.0s_LP_20260927-210328.jpg');
    write('Stacked_94_M 16_30.0s_LP_20261006-210043.jpg');
    write('DSO_Stacked_205_M 16_30.0s_20261007_060607.jpg');
  });

  it('counts each frame on one object only', async () => {
    expect(await frames(FROM)).toBe(205);
    moveObservation(FROM, FIRST, TO);
    expect(await frames(TO)).toBe(111);
    expect(await frames(FROM)).toBe(94);
  });

  it('counts as before when the night is moved back', async () => {
    moveObservation(FROM, FIRST, TO);
    moveObservation(TO, FIRST, FROM);
    expect(await frames(FROM)).toBe(205);
    expect(await frames(TO)).toBe(0);
  });
});
