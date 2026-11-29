import { describe, it, expect, afterAll, beforeEach, vi } from 'vitest';

// DATA_DIR must point at a temp dir before any server module loads (paths.ts captures it at import).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-sessionretain-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { deleteLocalFile, retainSessions, stmts } from '../../server/lib/library/objects';
import { setObjectLayout } from '../../server/lib/library/libraryLayout';
import { LIBRARY_DIR } from '../../server/lib/paths';
import db from '../../server/lib/db';

const OBJECT_ID = 'RetainTestObj';
const FILE_A = 'Light_RetainTestObj_10.0s_IRCUT_20260621-120000.fits';
const FILE_B = 'Light_RetainTestObj_10.0s_IRCUT_20260622-120000.fits';

interface SessionRow {
  date: string;
  telescopeId: string | null;
  lat: number | null;
  lon: number | null;
  coordsResolved: number;
  siteId: string | null;
  opticalConfigId: string | null;
  fileFocalMm: number | null;
}

function sessionRow(date: string): SessionRow | undefined {
  return db
    .prepare<[string, string], SessionRow>(
      `SELECT date, telescopeId, lat, lon, coordsResolved, siteId, opticalConfigId, fileFocalMm
       FROM librarySessions WHERE objectId = ? AND date = ?`,
    )
    .get(OBJECT_ID, date);
}

afterAll(() => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  db.prepare('DELETE FROM libraryObjects WHERE objectId = ?').run(OBJECT_ID);
  db.prepare('DELETE FROM librarySessions WHERE objectId = ?').run(OBJECT_ID);
  db.prepare('DELETE FROM libraryFiles WHERE objectId = ?').run(OBJECT_ID);
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });

  stmts.upsertObject.run(
    OBJECT_ID, OBJECT_ID, 2, new Date().toISOString(), 0, null,
    null, null, null, null, null, null, null, null, null,
  );
  setObjectLayout(OBJECT_ID, 'nested');
  const objDir = path.join(LIBRARY_DIR, OBJECT_ID);
  for (const [folder, file] of [['DWARF_RAW_TELE_Session_A', FILE_A], ['DWARF_RAW_TELE_Session_B', FILE_B]]) {
    fs.mkdirSync(path.join(objDir, folder), { recursive: true });
    fs.writeFileSync(path.join(objDir, folder, file), 'x');
  }

  // Two nights, each already carrying everything a session row can hold.
  for (const date of ['2026-06-21', '2026-06-22']) {
    stmts.addSession.run(OBJECT_ID, date);
    db.prepare(
      `UPDATE librarySessions SET telescopeId = 'scope-1', lat = 35.9, lon = -86.8, coordsResolved = 1,
       siteId = 'site-home', opticalConfigId = 'optic-1', fileFocalMm = 250 WHERE objectId = ? AND date = ?`,
    ).run(OBJECT_ID, date);
  }
});

describe('session rows keep their metadata when a different night changes', () => {
  it('deleting one file leaves the other night with its site, optics, coordinates and telescope', () => {
    deleteLocalFile(`${OBJECT_ID}/DWARF_RAW_TELE_Session_A/${FILE_A}`);

    expect(sessionRow('2026-06-21')).toBeUndefined();
    expect(sessionRow('2026-06-22')).toMatchObject({
      telescopeId: 'scope-1',
      lat: 35.9,
      lon: -86.8,
      coordsResolved: 1,
      siteId: 'site-home',
      opticalConfigId: 'optic-1',
      fileFocalMm: 250,
    });
  });

  it('retainSessions removes only the dates that are gone and adds only new ones', () => {
    retainSessions(OBJECT_ID, new Set(['2026-06-22', '2026-06-23']));

    expect(sessionRow('2026-06-21')).toBeUndefined();
    expect(sessionRow('2026-06-22')?.siteId).toBe('site-home');
    expect(sessionRow('2026-06-23')).toMatchObject({ siteId: null, coordsResolved: 0 });
  });

  it('retainSessions with the same dates changes nothing', () => {
    retainSessions(OBJECT_ID, new Set(['2026-06-21', '2026-06-22']));

    expect(sessionRow('2026-06-21')?.opticalConfigId).toBe('optic-1');
    expect(sessionRow('2026-06-22')?.lat).toBe(35.9);
  });
});
