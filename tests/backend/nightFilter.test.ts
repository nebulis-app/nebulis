import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  process.env.DATA_DIR = _fs.mkdtempSync(_path.join(_root, 'nebulis-night-filter-test-'));
});

import { getIntegrationBreakdownAsync } from '../../server/lib/library/integration';
import { NightFilterBodySchema, cleanNightFilter, getNightFilter, nightFilterOverrides, setNightFilters } from '../../server/lib/library/nightFilter';
import { recordLibraryFile } from '../../server/lib/library/libraryFiles';
import { stmts } from '../../server/lib/library/objects';
import { LIBRARY_DIR } from '../../server/lib/paths';
import db from '../../server/lib/db';

const OBJECT_ID = 'NGC7000';

function card(key: string, value: string | number): string {
  const v = typeof value === 'number' ? String(value).padStart(20) : `'${value}'`;
  return `${key.padEnd(8)}= ${v}`.padEnd(80);
}

function fits(cards: [string, string | number][]): Buffer {
  let header = [`SIMPLE  = ${'T'.padStart(20)}`.padEnd(80), card('BITPIX', 16), card('NAXIS', 0), ...cards.map(([k, v]) => card(k, v)), 'END'.padEnd(80)].join('');
  header += ' '.repeat((2880 - (header.length % 2880)) % 2880);
  return Buffer.concat([Buffer.from(header, 'ascii'), Buffer.alloc(2880)]);
}

function addSub(fileName: string, night: string, cards: [string, string | number][]): void {
  const dir = path.join(LIBRARY_DIR, OBJECT_ID);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, fileName), fits(cards));
  recordLibraryFile({ objectId: OBJECT_ID, folderName: OBJECT_ID, fileName, role: 'sub', captureDate: night, captureTime: '230000', sessionDateOverride: night });
}

const night = (date: string) => db.prepare('INSERT OR IGNORE INTO librarySessions (objectId, date) VALUES (?, ?)').run(OBJECT_ID, date);

beforeEach(() => {
  for (const t of ['libraryFiles', 'libraryObjects', 'librarySessions', 'captureInfo', 'filterAliases', 'subFrameHeaderCache', 'objectIntegrationTotals']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  stmts.upsertObject.run(OBJECT_ID, OBJECT_ID, 0, new Date().toISOString(), 0, null, null, null, null, null, null, null, null, null, null);
});

describe('the request body', () => {
  it('accepts the filter missing, null and set', () => {
    expect(NightFilterBodySchema.safeParse({ dates: ['2026-12-01'] }).success).toBe(true);
    expect(NightFilterBodySchema.safeParse({ dates: ['2026-12-01'], filter: null }).success).toBe(true);
    expect(NightFilterBodySchema.safeParse({ dates: ['2026-12-01', '2026-12-02'], filter: 'L-eNhance' }).success).toBe(true);
  });

  it('wants at least one night and a filter name of reasonable length', () => {
    expect(NightFilterBodySchema.safeParse({ dates: [], filter: 'L-eNhance' }).success).toBe(false);
    expect(NightFilterBodySchema.safeParse({ dates: ['2026-12-01'], filter: 'x'.repeat(65) }).success).toBe(false);
  });
});

describe('storing a night\'s filter', () => {
  it('sets and clears several nights at once, leaving out dates the object has no night for', () => {
    night('2026-12-01'); night('2026-12-02');
    expect(setNightFilters(OBJECT_ID, ['2026-12-01', '2026-12-02', '2026-12-09'], '  L-eNhance ')).toEqual(['2026-12-01', '2026-12-02']);
    expect(getNightFilter(OBJECT_ID, '2026-12-01')).toBe('L-eNhance');
    expect(getNightFilter(OBJECT_ID, '2026-12-09')).toBeUndefined();
    expect(setNightFilters(OBJECT_ID, ['2026-12-02'], null)).toEqual(['2026-12-02']);
    expect([...nightFilterOverrides(OBJECT_ID)]).toEqual([['2026-12-01', 'L-eNhance']]);
  });

  it('cleans the name, and an empty one is no choice', () => {
    expect(cleanNightFilter('  L   Synergy ')).toBe('L Synergy');
    expect(cleanNightFilter('   ')).toBeNull();
    expect(cleanNightFilter(null)).toBeNull();
  });
});

describe('the integration per filter', () => {
  it('files a night under the filter set for it, where its frames name none', async () => {
    night('2026-12-01'); night('2026-12-02');
    for (let i = 0; i < 3; i++) addSub(`Light_NGC7000_300.0s_Bin1_gain100_20261201-23000${i}_-10.0C_000${i}.fit`, '2026-12-01', [['EXPTIME', 300]]);
    for (let i = 0; i < 2; i++) addSub(`Light_NGC7000_300.0s_Bin1_gain100_20261202-23000${i}_-10.0C_000${i}.fit`, '2026-12-02', [['EXPTIME', 300]]);
    const before = await getIntegrationBreakdownAsync(OBJECT_ID);
    expect(before.filters.map(f => f.filter)).toEqual([null]);

    setNightFilters(OBJECT_ID, ['2026-12-01'], 'L-eNhance');
    const after = await getIntegrationBreakdownAsync(OBJECT_ID);
    const byFilter = Object.fromEntries(after.filters.map(f => [f.filter ?? '', f.exposureSec]));
    expect(byFilter).toEqual({ 'L-eNhance': 900, '': 600 });
  });

  it('wins over the filter the frames name, for every light of the night', async () => {
    night('2026-12-01');
    addSub('Light_NGC7000_300.0s_Bin1_gain100_20261201-230000_-10.0C_0000.fit', '2026-12-01', [['EXPTIME', 300], ['FILTER', 'LP']]);
    setNightFilters(OBJECT_ID, ['2026-12-01'], 'L-Synergy');
    expect((await getIntegrationBreakdownAsync(OBJECT_ID)).filters.map(f => f.filter)).toEqual(['L-Synergy']);
  });
});

describe('the stacking plan', () => {
  it('groups the night\'s lights under the filter set for it, so the copies get it as FILTER', async () => {
    const { buildStackingPlan } = await import('../../server/lib/library/stackingExport');
    night('2026-12-01');
    for (let i = 0; i < 2; i++) addSub(`Light_NGC7000_300.0s_Bin1_gain100_20261201-23000${i}_-10.0C_000${i}.fit`, '2026-12-01', [['EXPTIME', 300], ['IMAGETYP', 'Light Frame']]);
    expect((await buildStackingPlan(OBJECT_ID, ['2026-12-01'])).plan.groups.map(g => g.filter)).toEqual([null]);
    setNightFilters(OBJECT_ID, ['2026-12-01'], 'L-eNhance');
    expect((await buildStackingPlan(OBJECT_ID, ['2026-12-01'])).plan.groups.map(g => g.filter)).toEqual(['L-eNhance']);
  });
});
