/**
 * Keeps stored totals (server/lib/library/storedTotals.ts) from going out of date unnoticed. Two ways that can happen
 * without any page failing:
 *   1. a write with INSERT OR REPLACE removes the row it overwrites without counting it as a change;
 *   2. a total is worked out differently, but the ones already stored keep their version number and stay in use.
 *
 * For the second, every kind of total is worked out for the small library below and compared with
 * tests/fixtures/stored-totals.json. When one comes out differently, raise its number in STORED_VERSIONS, then run
 *   UPDATE_STORED_TOTALS=1 npx vitest run tests/backend/storedTotalsGuard.test.ts
 * It refuses to save a changed answer under the same number. If only the library below changed, and not the server, take
 * the kind out of the JSON file first.
 */
import fs from 'fs';
import path from 'path';
import { beforeAll, describe, expect, it } from 'vitest';
import db from '../../server/lib/db';
import { stmts } from '../../server/lib/library/objects';
import { recordLibraryFile, recordLinkedLibraryFiles } from '../../server/lib/library/libraryFiles';
import { STORED_VERSIONS, rowsFingerprint, type StoredKind } from '../../server/lib/library/storedTotals';
import { objectNights } from '../../server/lib/library/nightRecord';
import { getIntegrationBreakdownAsync, getLocalIntegrationStats } from '../../server/lib/library/integration';
import { getLocalObservations } from '../../server/lib/library/observations';
import { getLocalObjects } from '../../server/lib/library/objects';
import { getLibraryObjectSizes } from '../../server/lib/library/storageSizes';
import { collectClusterCounts } from '../../server/lib/library/cluster';
import { summarizeSources } from '../../server/lib/library/librarySources';
import { listLooseObjects } from '../../server/lib/projects';
import { getDefaultSite } from '../../server/lib/observingSites';
import { refreshGoodHours } from '../../server/lib/best/haveHours';
import { createProfile, updateSettingsData } from '../../server/lib/telescopes';
import { getTelescopeNightRate } from '../../server/lib/trainRate';

function serverFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'dist' || e.name === 'node_modules' ? [] : serverFiles(p);
    return e.name.endsWith('.ts') && !e.name.endsWith('.d.ts') ? [p] : [];
  });
}

describe('tables whose changes are numbered', () => {
  // Taken from the triggers themselves, so a table that gets one later is covered too.
  const tables = db.prepare<[], { tbl_name: string }>(
    "SELECT DISTINCT tbl_name FROM sqlite_master WHERE type = 'trigger' AND sql LIKE '%libraryFileChanges%' ORDER BY tbl_name",
  ).all().map(r => r.tbl_name);
  // A table name filled in at run time cannot be checked, so it counts as one of them.
  const replaces = new RegExp(`\\b(?:REPLACE\\s+INTO|UPDATE\\s+OR\\s+REPLACE)\\s+["'\`[]?(?:(?:${tables.join('|')})\\b|\\$\\{)`, 'gi');

  it('are the three known ones', () => {
    expect(tables).toEqual(['frameReview', 'libraryFiles', 'subFrameHeaderCache']);
  });

  it('miss a row that REPLACE takes from another object, which is why it is not allowed', () => {
    const write = (how: string, objectId: string, onConflict = '') => db.prepare(`INSERT ${how} INTO libraryFiles
      (objectId, relPath, fileName, originalName, role, bytes, importedAt) VALUES (?, 'x/a.fit', 'a.fit', 'a.fit', 'sub', 1, 'x') ${onConflict}`).run(objectId);
    write('', 'GUARD-A');
    const before = rowsFingerprint('GUARD-A', 'size');
    write('OR REPLACE', 'GUARD-B');
    expect(rowsFingerprint('GUARD-A', 'size')).toBe(before);
    const second = rowsFingerprint('GUARD-B', 'size');
    write('', 'GUARD-A', 'ON CONFLICT(relPath) DO UPDATE SET objectId = excluded.objectId');
    expect(rowsFingerprint('GUARD-B', 'size')).not.toBe(second);
    db.prepare("DELETE FROM libraryFiles WHERE relPath = 'x/a.fit'").run();
  });

  /** Follows a file that moved. The move itself, in libraryFiles, already counts as a change for both objects. */
  const ALLOWED = ['server/lib/library/libraryFiles.ts: UPDATE OR REPLACE ${table} SET ${column} = ? WHERE ${column} = ?'];

  it('are never written with REPLACE', () => {
    for (const bad of ['INSERT OR REPLACE INTO libraryFiles (', 'replace into\n  "frameReview"', 'UPDATE OR REPLACE subFrameHeaderCache SET', 'INSERT OR REPLACE INTO ${table}']) {
      expect(bad.match(replaces), bad).toHaveLength(1);
    }
    expect('INSERT OR REPLACE INTO libraryFilesOther'.match(replaces)).toBeNull();

    const found = serverFiles('server').flatMap(file => {
      const source = fs.readFileSync(file, 'utf8');
      return [...source.matchAll(replaces)]
        .filter(m => !ALLOWED.some(a => a === `${file}: ${source.slice(m.index).split('`')[0]}`))
        .map(m => `${file}:${source.slice(0, m.index).split('\n').length} ${m[0]}`);
    });
    expect(found, 'A row this overwrites is not counted as a change, so an old stored total can pass for a current one. Use INSERT ... ON CONFLICT ... DO UPDATE.').toEqual([]);
  });
});

const FIXTURE = path.join(process.cwd(), 'tests/fixtures/stored-totals.json');
type Golden = Record<string, { version: number; totals: Record<string, unknown> }>;

/** M31: two nights by two telescopes, a night past midnight, two filters, a moved file, a missing one, stacks and reviews. M42: a linked folder. */
async function workOutEverything(): Promise<Golden> {
  for (const t of ['libraryFiles', 'subFrameHeaderCache', 'frameReview', 'librarySessions', 'libraryObjects', 'objectIntegrationTotals',
    'libraryDirScan', 'librarySources', 'projects']) db.prepare(`DELETE FROM ${t}`).run();
  updateSettingsData({ groupObservingNights: true });
  const [s50, dwarf] = (['seestar-s50', 'dwarf-3'] as const).map(kind => createProfile({ name: kind, kind } as never).id) as [string, string];
  for (const id of ['M31', 'M42']) {
    stmts.upsertObject.run(id, id, 0, '2026-09-03T00:00:00Z', 0, null, id, null, null, null, null, null, null, null, null);
    db.prepare("UPDATE libraryObjects SET indexedAt = '2026-09-03T00:00:00Z' WHERE objectId = ?").run(id);
    db.prepare("INSERT INTO libraryDirScan (objectId, dirRel, mtimeMs, scannedAt) VALUES (?, '', 0, 'x')").run(id);
    stmts.addSessionStamped.run(id, '2026-09-01', s50);
  }

  const add = (fileName: string, role: 'sub' | 'stacked' | 'thumbnail', telescopeId: string, bytes: number): string => {
    const [, day, time] = /(\d{8})-(\d{6})/.exec(fileName)!;
    recordLibraryFile({
      objectId: 'M31', folderName: 'M31', fileName, role, telescopeId, bytes, mtimeMs: 1000, captureTime: time,
      captureDate: `${day!.slice(0, 4)}-${day!.slice(4, 6)}-${day!.slice(6)}`,
    });
    return `M31/${fileName}`;
  };
  const header = (relPath: string, rawFilter: string | null, exposureSec: number | null): void => {
    db.prepare(`INSERT INTO subFrameHeaderCache (relPath, bytes, mtimeMs, rawFilter, exposureSec, cachedAt)
      SELECT relPath, bytes, mtimeMs, ?, ?, 'x' FROM libraryFiles WHERE relPath = ?`).run(rawFilter, exposureSec, relPath);
  };
  const subs = [
    'Light_M31_10.0s_IRCUT_20260901-220000.fit', 'Light_M31_10.0s_IRCUT_20260901-220100.fit', 'Light_M31_10.0s_LP_20260901-230000.fit',
    // Past midnight: still the night of September 1.
    'Light_M31_20.0s_LP_20260902-020000.fit', 'Light_M31_20.0s_IRCUT_20260902-220000.fit', 'Light_M31_20.0s_IRCUT_20260902-220100.fit',
  ].map((name, i) => add(name, 'sub', i < 4 ? s50 : dwarf, 100 + i));
  // The header's exposure differs from the name's for one, and one header says nothing.
  subs.forEach((rel, i) => header(rel, i === 2 || i === 3 ? 'LP' : 'IRCUT', i === 1 ? 30 : i === 5 ? null : i < 3 ? 10 : 20));
  db.prepare("UPDATE libraryFiles SET sessionDateOverride = '2026-08-30' WHERE relPath = ?").run(subs[4]);
  add('Stacked_5_M31_10.0s_IRCUT_20260901-230500.fit', 'stacked', s50, 1000);
  add('Stacked_5_M31_10.0s_IRCUT_20260901-230500.jpg', 'stacked', s50, 500);
  add('Stacked_5_M31_10.0s_IRCUT_20260901-230500_thn.jpg', 'thumbnail', s50, 5);
  const gone = add('Light_M31_10.0s_IRCUT_20260901-235900.fit', 'sub', s50, 9999);
  db.prepare("UPDATE libraryFiles SET missingSince = '2026-09-03T00:00:00Z' WHERE relPath = ?").run(gone);
  const review = db.prepare("INSERT INTO frameReview (relPath, keep, decidedAt) VALUES (?, ?, 'x')");
  review.run(subs[0], 1);
  review.run(subs[1], 0);

  db.prepare("INSERT INTO librarySources (id, label, rootPath, createdAt) VALUES ('linked-1', 'Drive', '/no-such-drive', '2026-09-01T00:00:00Z')").run();
  recordLinkedLibraryFiles(['Light_M42_10.0s_IRCUT_20260901-210000.fit', 'Light_M42_10.0s_IRCUT_20260901-210100.fit', 'Stacked_2_M42_10.0s_IRCUT_20260901-211000.jpg']
    .map((fileName, i) => ({
      objectId: 'M42', relPath: `@src/linked-1/${fileName}`, sourceId: 'linked-1', sourcePath: fileName, fileName, role: i < 2 ? 'sub' : 'stacked',
      captureDate: '2026-09-01', captureTime: `21${String(i).padStart(2, '0')}00`, telescopeId: s50, bytes: 50 + i, mtimeMs: 1000,
    }) as never));
  for (const n of ['210000', '210100']) header(`@src/linked-1/Light_M42_10.0s_IRCUT_20260901-${n}.fit`, 'IRCUT', 10);

  getLocalObservations();
  getLocalObjects();
  await listLooseObjects(20);
  await getTelescopeNightRate(s50);
  await getLibraryObjectSizes();
  await collectClusterCounts();
  await summarizeSources();
  for (const id of ['M31', 'M42']) {
    await getLocalIntegrationStats(id);
    await getIntegrationBreakdownAsync(id);
    await objectNights(id);
  }
  // Good hours need to know where the nights were shot from.
  getDefaultSite();
  db.prepare('UPDATE observingSites SET latitude = 45, longitude = -93, timezone = ?, bortleClass = 4').run('America/Chicago');
  await refreshGoodHours();

  const out: Golden = {};
  for (const row of db.prepare<[], { kind: StoredKind; objectId: string; totals: string }>(
    'SELECT kind, objectId, totals FROM objectIntegrationTotals ORDER BY kind, objectId').all()) {
    const entry = out[row.kind] ??= { version: STORED_VERSIONS[row.kind], totals: {} };
    entry.totals[row.objectId] = JSON.parse(row.totals.replaceAll(s50, 'telescope-1').replaceAll(dwarf, 'telescope-2'));
  }
  return out;
}

describe('what is stored', () => {
  let now: Golden = {};
  let saved: Golden = {};

  beforeAll(async () => {
    now = await workOutEverything();
    saved = fs.existsSync(FIXTURE) ? JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) as Golden : {};
    if (process.env.UPDATE_STORED_TOTALS !== '1') return;
    const next: Golden = {};
    for (const [kind, entry] of Object.entries(now)) {
      const old = saved[kind];
      const same = !old || JSON.stringify(old.totals) === JSON.stringify(entry.totals);
      // Kept as it was, so the test below still fails and says what to do.
      next[kind] = same || entry.version > old.version ? entry : old;
    }
    fs.writeFileSync(FIXTURE, `${JSON.stringify(next, null, 2)}\n`);
    saved = next;
  });

  it('covers every kind', () => {
    expect(Object.keys(now).sort(), 'Give workOutEverything files and a call that store this kind.').toEqual(Object.keys(STORED_VERSIONS).sort());
    expect(Object.keys(saved).sort(), 'Run with UPDATE_STORED_TOTALS=1.').toEqual(Object.keys(STORED_VERSIONS).sort());
  });

  it.each(Object.keys(STORED_VERSIONS) as StoredKind[])('%s: a changed answer has a new version number', kind => {
    const version = STORED_VERSIONS[kind];
    if (version === saved[kind]?.version) {
      expect(now[kind]?.totals, `"${kind}" is worked out differently now, so totals already stored are wrong. Raise ${kind} in STORED_VERSIONS (storedTotals.ts), then run this test with UPDATE_STORED_TOTALS=1.`)
        .toEqual(saved[kind].totals);
    } else {
      expect(version, `"${kind}" has a new version number. Run this test with UPDATE_STORED_TOTALS=1 to save its answers.`).toBe(saved[kind]?.version);
    }
  });
});
