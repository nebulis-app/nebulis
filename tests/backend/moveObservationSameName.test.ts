import { describe, it, expect, afterAll, beforeEach, vi } from 'vitest';

// DATA_DIR must point at a temp dir before any server module loads (paths.ts captures it at import).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-movesamename-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { stmts } from '../../server/lib/library/objects';
import { moveObservation } from '../../server/lib/library/observations';
import { LIBRARY_DIR } from '../../server/lib/paths';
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

describe('moveObservation when the target already has a file with the same name', () => {
  it('keeps both files when their bytes differ', () => {
    fs.writeFileSync(path.join(LIBRARY_DIR, FROM, NAME), 'source bytes');
    fs.writeFileSync(path.join(LIBRARY_DIR, TO, NAME), 'target bytes');

    moveObservation(FROM, DATE, TO);

    expect(fs.readFileSync(path.join(LIBRARY_DIR, TO, NAME), 'utf8')).toBe('target bytes');
    const survivors = fs.readdirSync(path.join(LIBRARY_DIR, TO)).filter(n => n !== NAME && n.endsWith('.fits'));
    expect(survivors).toHaveLength(1);
    expect(fs.readFileSync(path.join(LIBRARY_DIR, TO, survivors[0]), 'utf8')).toBe('source bytes');
    expect(fs.existsSync(path.join(LIBRARY_DIR, FROM, NAME))).toBe(false);
  });

  it('drops the source copy when the bytes are identical', () => {
    fs.writeFileSync(path.join(LIBRARY_DIR, FROM, NAME), 'same bytes');
    fs.writeFileSync(path.join(LIBRARY_DIR, TO, NAME), 'same bytes');

    moveObservation(FROM, DATE, TO);

    expect(fs.readdirSync(path.join(LIBRARY_DIR, TO)).filter(n => n.endsWith('.fits'))).toEqual([NAME]);
    expect(fs.existsSync(path.join(LIBRARY_DIR, FROM, NAME))).toBe(false);
  });
});
