// The Dec 26 catalog review: exact designation and multi-word search (Q1, Q15), values copied from the catalog into
// the library and wishlist that outlived a catalog fix (P1, Q8, Q9), and the ranking of nights by Moon (P7).
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-catalogreview-test-'));
  _process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { catalogRouter } from '../../server/routes/catalog';
import db from '../../server/lib/db';
import { search, searchScored, getSearchable } from '../../server/lib/dsoCatalog';
import { searchCatalog } from '../../server/data/catalog';
import { getCatalogEntry } from '../../server/lib/catalogLookup';
import { saveOverride, deleteOverride } from '../../server/lib/catalogOverrides';
import { refreshLibraryCatalogColumns } from '../../server/lib/library/objects';
import { add, getAll, getById } from '../../server/lib/wishlist';
import { rankNights } from '../../server/lib/explore/nights';
import { recordFor } from '../../server/data/dsoCatalogData';

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use('/', catalogRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

/** A library row as an old import left it: every copied column stale. */
function staleRow(objectId: string): void {
  db.prepare(
    `INSERT INTO libraryObjects (objectId, folderName, lastImport, catalogId, objectName, objectType, constellation,
       description, magnitude, ra, dec, distanceLy, sizeArcmin, wikiUrl)
     VALUES (?, ?, '2026-01-01', ?, 'Old Name', 'Dark Nebula', 'Old', 'kept text', 3.3, '1', '2', 77, '999.0''', 'x')`,
  ).run(objectId, objectId, objectId.replace(/_mosaic$/i, ''));
}
const row = (objectId: string) =>
  db.prepare<[string], Record<string, unknown>>('SELECT * FROM libraryObjects WHERE objectId = ?').get(objectId)!;

describe('search', () => {
  it.each([['NGC6803', 'NGC6803'], ['NGC 6803', 'NGC6803'], ['NGC2', 'NGC2'], ['NGC 2', 'NGC2'], ['NGC61A', 'NGC61A']])(
    'finds the lookup-only record for "%s" first', (query, id) => {
      expect(search(query)[0]?.id).toBe(id);
      expect(searchCatalog(query)[0]?.id).toBe(id);
    },
  );

  it('keeps lookup-only records out of the searched list', () => {
    expect(getSearchable().some(e => e.id === 'NGC6803')).toBe(false);
  });

  it('keeps the other matches after the exact one, and ranks a listed object first too', () => {
    expect(search('NGC 2').length).toBeGreaterThan(1);
    expect(searchScored('M31')[0]?.entry.id).toBe('M31');
  });

  it.each(['Sh2-155 Cave', 'Cave Sh2 155'])('matches "%s" across id and name', query => {
    expect(search(query)[0]?.name).toBe('Cave Nebula');
    expect(searchCatalog(query)[0]?.name).toBe('Cave Nebula');
  });

  it('needs every word to match', () => {
    expect(search('Sh2-155 Andromeda')).toEqual([]);
  });
});

describe('angular size', () => {
  it.each(['IC342', 'IC430', 'NGC3074', 'NGC6803'])('is in the catalog entry of %s', id => {
    const record = recordFor(id)!;
    expect(record.sizeArcmin).toBeGreaterThan(0);
    expect(getCatalogEntry(id)).toMatchObject({ majorAxisArcmin: record.sizeArcmin, minorAxisArcmin: record.minorArcmin });
  });
});

describe('the library after a catalog change', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM libraryObjects').run();
    db.prepare('UPDATE libraryMeta SET catalogHash = NULL').run();
  });

  it('refreshes the copied columns, keeps user edits and unknown objects, and runs once', () => {
    for (const id of ['IC434', 'M34', 'IC1805_mosaic', 'MyTarget']) staleRow(id);
    saveOverride('M34', { name: 'My Cluster' }, null);
    saveOverride('IC1805_mosaic', { name: 'My Mosaic' }, null);
    try {
      expect(refreshLibraryCatalogColumns()).toBe(3);

      const horsehead = getCatalogEntry('IC434')!;
      expect(row('IC434')).toMatchObject({
        objectName: horsehead.name, objectType: horsehead.type, constellation: horsehead.constellation,
        magnitude: horsehead.magnitude ?? null, distanceLy: horsehead.distanceLy,
      });
      expect(row('IC434').sizeArcmin).toContain(`${recordFor('IC434')!.sizeArcmin!.toFixed(1)}'`);
      expect(row('M34')).toMatchObject({ objectName: 'My Cluster', objectType: getCatalogEntry('M34')!.type });
      expect(row('IC1805_mosaic')).toMatchObject({ objectName: 'My Mosaic', catalogId: 'IC1805' });
      expect(row('MyTarget')).toMatchObject({ objectName: 'Old Name', objectType: 'Dark Nebula', magnitude: 3.3 });

      db.prepare("UPDATE libraryObjects SET objectType = 'Untouched' WHERE objectId = 'IC434'").run();
      expect(refreshLibraryCatalogColumns()).toBe(0);
      expect(row('IC434').objectType).toBe('Untouched');
    } finally {
      deleteOverride('M34');
      deleteOverride('IC1805_mosaic');
    }
  });

  it('drops a magnitude the catalog took away, and keeps another value the catalog does not have', () => {
    const id = 'NGC6803';
    expect(getCatalogEntry(id)!.distanceLy).toBeUndefined();
    staleRow('IC1848');
    staleRow(id);
    refreshLibraryCatalogColumns();
    // 6.5 was the magnitude of the small cluster, not of the nebula.
    expect(getCatalogEntry('IC1848')!.magnitude).toBeUndefined();
    expect(row('IC1848').magnitude).toBeNull();
    expect(row(id).distanceLy).toBe(77);
  });

  it('is not needed for /info to answer with the current catalog', async () => {
    staleRow('IC434');
    const res = await fetch(`${baseUrl}/IC434/info`);
    const { data } = await res.json() as { data: Record<string, unknown> };
    const entry = getCatalogEntry('IC434')!;
    expect(data).toMatchObject({ name: entry.name, type: entry.type, magnitude: entry.magnitude ?? null });
    expect(data.size).toContain(`${recordFor('IC434')!.sizeArcmin!.toFixed(1)}'`);
  });
});

describe('the wishlist', () => {
  const snapshot = {
    name: 'Old Name', type: 'Cluster', constellation: 'Old', magnitude: 7.3, majorAxisArcmin: 999,
    priority: 'high' as const, notes: 'mine',
  };

  it('answers with the current catalog values, and the snapshot for an unknown id', () => {
    db.prepare('DELETE FROM wishlist').run();
    const known = add({ ...snapshot, objectId: 'IC348' });
    add({ ...snapshot, objectId: 'MyTarget' });
    const record = recordFor('IC348')!;
    expect(getById(known.id)).toMatchObject({
      name: record.name, type: record.type, constellation: record.constellation,
      magnitude: record.magnitude, majorAxisArcmin: record.sizeArcmin, notes: 'mine',
    });
    expect(getAll().find(i => i.objectId === 'MyTarget')).toMatchObject(snapshot);
  });
});

describe('rankNights', () => {
  const site = { lat: 50, lon: 0, minAlt: 20, timezone: 'Europe/London' };
  const window = (date: string) => ({ start: new Date(`${date}T19:00:00Z`), end: new Date(`${date}T23:00:00Z`) });
  // December 2026: new Moon on the 9th, first quarter on the 17th.
  const dates = Array.from({ length: 14 }, (_, i) => `2026-12-${String(i + 6).padStart(2, '0')}`);

  it.each(['M81', 'M97'])('ranks a moonless or thin-Moon night of %s over a half Moon', id => {
    const entry = getSearchable().find(e => e.id === id)!;
    const nights = rankNights(entry, site, dates, window);
    const dark = nights.filter(n => n.minMoonSeparation === null || n.moonIllumination < 15);
    const half = nights.filter(n => n.minMoonSeparation !== null && n.moonIllumination >= 45 && n.moonIllumination <= 67);
    expect(dark.length).toBeGreaterThan(0);
    expect(half.length).toBeGreaterThan(0);
    expect(Math.min(...dark.map(n => n.score))).toBeGreaterThan(Math.max(...half.map(n => n.score)));
    for (const best of nights.filter(n => n.isBest)) expect(dark.map(n => n.date)).toContain(best.date);
  });
});
