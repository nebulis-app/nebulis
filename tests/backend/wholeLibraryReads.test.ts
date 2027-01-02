/**
 * Stops new code from reading the whole library to answer one question.
 *
 * SQLite runs on the server's only thread, so a query that touches every file's row stops every request until it is
 * done: 38 seconds for the missing-files list and over a minute for a telescope's page on a real library (2026-12-26).
 *
 * Two checks, because each misses what the other sees:
 *   1. every SQL string in server/ is planned by SQLite, and one that reads a large table end to end fails;
 *   2. the real GET routes run on a small library, twice with one file changed in between, and one whose second answer
 *      reads the files of every object fails, which is how a harmless query inside a loop over all objects shows.
 *
 * What was there before is listed in tests/fixtures/whole-library-reads.json. That list only shrinks: an entry that no
 * longer applies fails too, so take it out. Add one only for a read that cannot hold up a request, and say why.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(root, 'nebulis-wholereads-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import request from 'supertest';
import type { Router } from 'express';
import db from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { stmts } from '../../server/lib/library/objects';
import { createProfile } from '../../server/lib/telescopes';
import { recordLibraryFile } from '../../server/lib/library/libraryFiles';
// These two add a SQL function and a table that queries elsewhere need.
import '../../server/lib/frameAnalysis/autoMeasure';
import '../../server/lib/frameAnalysis/darkLevel';
import baseline from '../fixtures/whole-library-reads.json';
import { LARGE_TABLES, collectSql, wholeReads } from './helpers/sqlPlans';
import { routeApp } from './helpers/routeApp';

const HELP = 'It reads the whole library. Use an index that starts with what you filter by, keep a stored total, or read in '
  + 'pages and yield between them (see seenGear.ts). Never read the whole library.';

const normal = (sql: string): string => sql.replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ').trim();

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

describe('no query reads a whole large table', () => {
  // db.ts is the schema and its one-time migrations, which run before the server listens.
  const sites = collectSql('server').filter(s => s.file !== 'server/lib/db.ts');
  const found = new Map<string, string>();
  const unplanned: string[] = [];

  beforeAll(() => {
    for (const site of sites) {
      try {
        if (site.sql === null) throw new Error('built at run time');
        for (const hit of wholeReads(db, site.sql)) {
          found.set(`${site.file} | ${normal(site.sql)}`, `${site.file}:${site.line} ${hit.step}`);
        }
      } catch {
        unplanned.push(`${site.file} | ${normal(site.raw)}`);
      }
    }
  });

  it('finds the queries at all', () => {
    expect(sites.length).toBeGreaterThan(900);
  });

  it('has none beyond the known ones', () => {
    const known = new Set(baseline.queries.map(q => `${q.file} | ${q.sql}`));
    expect([...found].filter(([key]) => !known.has(key)).map(([key, where]) => `${where}\n  ${key}`), HELP).toEqual([]);
  });

  it('lists no query that was fixed: take it out of whole-library-reads.json', () => {
    expect(baseline.queries.map(q => `${q.file} | ${q.sql}`).filter(key => !found.has(key))).toEqual([]);
  });

  it('can plan every query, apart from the few built at run time', () => {
    const known = new Set(baseline.unplanned.map(q => `${q.file} | ${q.sql}`));
    expect(unplanned.filter(key => !known.has(key)), 'Write the SQL as one string so this check can read it.').toEqual([]);
  });
});

describe('no route reads the files of every object', () => {
  const OBJECTS = 30;
  const FILES_EACH = 42;
  /** A route may read the files of the object it is about, and a few others. More means it goes through the library. */
  const OBJECTS_ALLOWED = 5;
  const ROUTERS = ['albums', 'annotate', 'books', 'catalogs', 'explore', 'gear', 'healthDetails', 'imageEdits', 'journal', 'library',
    'libraryStacks', 'notes', 'observations', 'plannedSessions', 'planner', 'preferences', 'projects', 'reports', 'season', 'settings',
    'shares', 'sites', 'storage', 'systemLog', 'telescope', 'telescopes', 'wishlist'];
  /** Routes that look for hardware on this computer or the network. */
  const SKIP = /drives|scan|dwarf-mounts|download|stream|\/test$/;

  it('has none beyond the known ones', async () => {
    vi.stubGlobal('fetch', async () => { throw new Error('no network in this test'); });
    const telescope = createProfile({ name: 'Seestar', kind: 'seestar-s50' } as never).id;
    const objects = Array.from({ length: OBJECTS }, (_, i) => `NGC${7000 + i}`);
    db.transaction(() => {
      for (const id of objects) {
        fs.mkdirSync(path.join(LIBRARY_DIR, id), { recursive: true });
        stmts.upsertObject.run(id, id, 0, new Date().toISOString(), 0, null, id, null, null, null, '10h 0m 0s', '+20° 0\' 0"', null, null, null);
        stmts.addSessionStamped.run(id, '2026-09-01', telescope);
        const add = (fileName: string, role: 'sub' | 'stacked'): void => {
          recordLibraryFile({ objectId: id, folderName: id, fileName, role, captureDate: '2026-09-01', captureTime: '220000', telescopeId: telescope });
        };
        for (let n = 0; n < FILES_EACH - 2; n++) add(`Light_${id}_10.0s_IRCUT_20260901-22${String(n).padStart(2, '0')}00.fit`, 'sub');
        add(`Stacked_40_${id}_10.0s_IRCUT_20260901-230000.fit`, 'stacked');
        add(`Stacked_40_${id}_10.0s_IRCUT_20260901-230000.jpg`, 'stacked');
        db.prepare('UPDATE libraryFiles SET mtimeMs = 1000 WHERE objectId = ?').run(id);
        db.prepare(`INSERT INTO subFrameHeaderCache (relPath, bytes, mtimeMs, rawFilter, exposureSec, cachedAt)
          SELECT relPath, bytes, mtimeMs, 'IRCUT', 10, 'x' FROM libraryFiles WHERE objectId = ? AND role = 'sub'`).run(id);
        db.prepare("INSERT INTO libraryDirScan (objectId, dirRel, mtimeMs, scannedAt) VALUES (?, '', 0, '2026-09-02T00:00:00Z')").run(id);
      }
      db.prepare("UPDATE libraryObjects SET indexedAt = '2026-09-02T00:00:00Z'").run();
      // The position of a night is looked up in its files once, after the import.
      db.prepare('UPDATE librarySessions SET coordsResolved = 1').run();
    })();

    // Every row handed back from a query that names a large table.
    interface Statement { source: string; all: (...args: unknown[]) => unknown[]; iterate: (...args: unknown[]) => Iterable<unknown> }
    const proto = Object.getPrototypeOf(db.prepare('SELECT 1')) as Statement;
    const { all, iterate } = proto;
    const large = new RegExp(`\\b(${[...LARGE_TABLES].join('|')})\\b`);
    let rows = 0;
    const touched = new Set<string>();
    const count = (args: unknown[], row: unknown): void => {
      rows++;
      for (const [id] of JSON.stringify([args, row]).matchAll(/NGC70\d\d/g)) touched.add(id);
    };
    proto.all = function (this: Statement, ...args) {
      const result = all.apply(this, args);
      if (large.test(this.source)) result.forEach(row => count(args, row));
      return result;
    };
    proto.iterate = function* (this: Statement, ...args) {
      for (const row of iterate.apply(this, args)) { if (large.test(this.source)) count(args, row); yield row; }
    };
    const changeOneFile = db.prepare("UPDATE libraryFiles SET bytes = ? WHERE id = (SELECT MIN(id) FROM libraryFiles WHERE objectId = 'NGC7001')");
    let size = 0;
    const heavy: string[] = [];
    let answered = 0;
    try {
      for (const name of ROUTERS) {
        const module = await import(`../../server/routes/${name}.ts`) as Record<string, unknown>;
        for (const router of Object.values(module)) {
          const stack = (router as { stack?: { route?: { path: unknown; methods: Record<string, boolean> } }[] } | null)?.stack;
          if (!stack) continue;
          const app = routeApp(router as Router);
          const paths = new Set(stack.flatMap(l => (l.route?.methods.get && typeof l.route.path === 'string' ? [l.route.path] : [])));
          for (const route of paths) {
            if (SKIP.test(route) || /:(?!(?:id|objectId)\b)/.test(route)) continue;
            const url = route.replace(/:(id|objectId)\b/, name === 'telescopes' ? telescope : objects[0]!);
            const open = (): Promise<number> => request(app).get(url).timeout(8000).then(r => r.status, () => 0);
            // Opened before, and since then one file of one object changed: what a route worked out for the other
            // objects has to be kept, not read again.
            await open();
            changeOneFile.run(++size);
            rows = 0;
            touched.clear();
            const status = await open();
            if (status === 200) answered++;
            if (touched.size > OBJECTS_ALLOWED && rows > FILES_EACH * OBJECTS_ALLOWED) heavy.push(`${name} ${route}`);
          }
        }
      }
    } finally {
      proto.all = all;
      proto.iterate = iterate;
      vi.unstubAllGlobals();
    }
    expect(answered).toBeGreaterThan(70);
    const known = new Set(baseline.routes.map(r => r.route));
    expect(heavy.filter(r => !known.has(r)), HELP).toEqual([]);
    expect(baseline.routes.map(r => r.route).filter(r => !heavy.includes(r)), 'Fixed: take it out of whole-library-reads.json.').toEqual([]);
  }, 120_000);
});
