/**
 * Parity: an indexed object must read exactly like the same object read off the disk.
 *
 * The calendar's counts and previews are intricate (cheap-first JPEG, the mosaic
 * combined preview, stacks keyed by path, skipped thumbnails, crowned images, the
 * observing-night rollover), and the point of the library index is to change where
 * the file list comes from and nothing else. The same fixture is read twice: once
 * while its objects are not indexed (the walk, which is the old behavior), once
 * after the reconciler indexed them. The two outputs must be identical.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import path from 'path';
import fs from 'fs';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-libparity-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import db from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { stmts } from '../../server/lib/library/objects';
import { setObjectLayout } from '../../server/lib/library/libraryLayout';
import { recordLibraryFiles, type RecordFileInput } from '../../server/lib/library/libraryFiles';
import { reconcileLibraryIndex, isObjectIndexed, nightFromSessionFolder } from '../../server/lib/library/libraryIndex';
import {
  getLocalFiles,
  getLocalObservationDetail,
  getLocalObservations,
  getNightCards,
} from '../../server/lib/library/observations';
import { updateSettingsData } from '../../server/lib/telescopes';

void TEST_DATA_DIR;

const DWARF = 'DWARF_RAW_TELE_IC 1396_EXP_60_GAIN_60_2026-07-05-23-25-49-658';
const CANONICAL = '2026-07-09_22-00-00';

interface FixtureFile { rel: string }

/** Write a file and record its row the way an import would, so the walk and the index describe the same library. */
function importFile(objectId: string, rel: string, opts: { telescopeId?: string } = {}): void {
  const abs = path.join(LIBRARY_DIR, objectId, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, 'x');
  const slash = rel.lastIndexOf('/');
  const dir = slash < 0 ? null : rel.slice(0, slash);
  const fileName = rel.slice(slash + 1);
  const input: RecordFileInput = { objectId, folderName: objectId, sessionFolder: dir, fileName, telescopeId: opts.telescopeId ?? 'seestar-1', bytes: 1 };
  if (dir) {
    const session = dir.split('/')[0];
    // What the importer pins for a nested file whose name carries no date.
    input.sessionDateOverride = nightFromSessionFolder(session);
  }
  recordLibraryFiles([input]);
}

function seedObject(objectId: string, layout: 'flat' | 'nested'): void {
  stmts.upsertObject.run(
    objectId, objectId, 0, new Date().toISOString(), 0, null,
    'NGC0000', objectId, 'Galaxy', 'And', null, null, '0h', '+0', null,
  );
  setObjectLayout(objectId, layout);
}

const FLAT: FixtureFile[] = [
  'Stacked_30_M31_10.0s_IRCUT_20260705-210530.jpg',
  'Stacked_30_M31_10.0s_IRCUT_20260705-210530.fit',
  'Stacked_30_M31_10.0s_IRCUT_20260705-210530_thn.jpg',
  'Light_M31_10.0s_IRCUT_20260705-205000.fit',
  'Light_M31_10.0s_IRCUT_20260705-205010.fit',
  'Light_M31_10.0s_IRCUT_20260705-205010_thn.jpg',
  'Stacked_20_M31_10.0s_IRCUT_20260706-221000.jpg',
  'Stacked_5_M31_10.0s_IRCUT_20260707-013000.jpg', // after midnight: belongs to the 6th
  'notes_scan.jpg', // no date: a row, but no night
  'processed/final.jpg', // never listed by the walk
].map(rel => ({ rel }));

const NESTED: FixtureFile[] = [
  `${DWARF}/stacked.jpg`,
  `${DWARF}/stacked_thumbnail.jpg`,
  `${DWARF}/shotsInfo.json`,
  `${DWARF}/Thumbnail/frame_0001_thn.jpg`,
  `${CANONICAL}/Stacked_12_IC1396_10.0s_IRCUT_20260709-220500.jpg`,
  `${CANONICAL}/Stacked_12_IC1396_10.0s_IRCUT_20260709-220500.fit`,
  'processed/final.jpg',
].map(rel => ({ rel }));

const MOSAIC: FixtureFile[] = [
  `${DWARF}/stacked.jpg`,
  `${DWARF}/panel_1/stacked.jpg`,
].map(rel => ({ rel }));

const OBJECTS = [
  { id: 'M31', layout: 'flat' as const, files: FLAT },
  { id: 'IC1396', layout: 'nested' as const, files: NESTED },
  { id: 'NGC6992_mosaic', layout: 'nested' as const, files: MOSAIC },
];

/** Sort every array in a value by its JSON, so a different directory order is not a difference. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonical).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canonical(v)]));
  }
  return value;
}

async function readEverything(): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = { observations: canonical(getLocalObservations()) };
  for (const { id } of OBJECTS) {
    const sessions = await getNightCards(id);
    out[`${id}/sessions`] = canonical(sessions);
    out[`${id}/files`] = canonical(getLocalFiles(id));
    const dates = db.prepare<[string], { date: string }>('SELECT date FROM librarySessions WHERE objectId = ?').all(id).map(r => r.date);
    for (const date of dates) {
      out[`${id}/${date}/files`] = canonical(getLocalFiles(id, date));
      out[`${id}/${date}/detail`] = canonical(await getLocalObservationDetail(id, date));
    }
  }
  return out;
}

beforeAll(() => {
  db.prepare('DELETE FROM libraryFiles').run();
  db.prepare('DELETE FROM libraryDirScan').run();
  db.prepare('DELETE FROM libraryObjects').run();
  db.prepare('DELETE FROM librarySessions').run();
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  updateSettingsData({ groupObservingNights: true });
  for (const o of OBJECTS) {
    seedObject(o.id, o.layout);
    for (const f of o.files) importFile(o.id, f.rel);
  }
  // Session rows: the imports above do not create them, the importer does.
  const addSession = db.prepare('INSERT OR IGNORE INTO librarySessions (objectId, date, telescopeId) VALUES (?, ?, ?)');
  for (const date of ['2026-07-05', '2026-07-06']) addSession.run('M31', date, 'seestar-1');
  addSession.run('M31', '2026-06-01', 'seestar-1'); // a note-only night, no files
  for (const date of ['2026-07-05', '2026-07-09']) addSession.run('IC1396', date, 'seestar-1');
  addSession.run('NGC6992_mosaic', '2026-07-05', 'seestar-1');
});

describe('an indexed library reads exactly like the walk', () => {
  it('A0: observations, sessions, files and observation detail are identical', async () => {
    for (const o of OBJECTS) expect(isObjectIndexed(o.id)).toBe(false);
    const walked = await readEverything();

    const result = await reconcileLibraryIndex({ full: true });
    expect(result.result).toBe('ok');
    for (const o of OBJECTS) expect(isObjectIndexed(o.id)).toBe(true);
    const indexed = await readEverything();

    // A non-trivial fixture: the comparison is only worth something if there is something in it.
    const observations = walked.observations as Array<{ objectId: string; fileCount: number }>;
    expect(observations.filter(o => o.objectId === 'M31').length).toBeGreaterThanOrEqual(3);
    expect(observations.reduce((n, o) => n + o.fileCount, 0)).toBeGreaterThan(10);
    expect(indexed).toEqual(walked);
  });

  it('A0: turning night grouping off and on moves sessions the same way with an index', async () => {
    await reconcileLibraryIndex({ full: true });
    updateSettingsData({ groupObservingNights: false });
    const off = await readEverything();
    updateSettingsData({ groupObservingNights: true });
    const on = await readEverything();
    expect(JSON.stringify(off)).not.toEqual(JSON.stringify(on));
  });
});
