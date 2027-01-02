import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const root = `${process.cwd()}/.test-tmp`;
  _fs.mkdirSync(root, { recursive: true });
  const dir = _fs.mkdtempSync(`${root}/nebulis-have-hours-`);
  process.env.DATA_DIR = dir;
  return dir;
});

import db from '../../../server/lib/db';
import { LIBRARY_DIR } from '../../../server/lib/paths';
import { stmts } from '../../../server/lib/library/objects';
import { recordLibraryFile } from '../../../server/lib/library/libraryFiles';
import { createSite } from '../../../server/lib/observingSites';
import { getById } from '../../../server/lib/dsoCatalog';
import { frameCovers, haveHoursIndex, refreshGoodHours } from '../../../server/lib/best/haveHours';
import { altAz, lstHours } from '../../../server/lib/astroCalc';

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

const M45 = getById('M45')!;
const NIGHT = '2026-12-08'; // new Moon the next day
let siteId = '';

const card = (k: string, v: string | number) => `${k.padEnd(8)}= ${typeof v === 'number' ? String(v).padStart(20) : `'${v}'`}`.padEnd(80);
const fits = (cards: Record<string, string | number>) => {
  const head = [`SIMPLE  = ${'T'.padStart(20)}`.padEnd(80), card('BITPIX', 16), card('NAXIS', 0), ...Object.entries(cards).map(([k, v]) => card(k, v)), 'END'.padEnd(80)].join('');
  return Buffer.from(head.padEnd(2880), 'ascii');
};

function add(name: string, o: { time: string | null; date?: string; exposure?: number | null; telescopeId?: string | null; night?: string; siteId?: string }): void {
  fs.mkdirSync(path.join(LIBRARY_DIR, 'M45'), { recursive: true });
  fs.writeFileSync(path.join(LIBRARY_DIR, 'M45', name), fits(o.exposure === null ? { OBJECT: 'M45' } : { EXPTIME: o.exposure ?? 360 }));
  recordLibraryFile({
    objectId: 'M45', folderName: 'M45', fileName: name, role: name.startsWith('Stacked') ? 'stacked' : 'sub',
    captureDate: o.date ?? NIGHT, captureTime: o.time, telescopeId: o.telescopeId === undefined ? 'a' : o.telescopeId,
  });
  stmts.addSessionStamped.run('M45', o.night ?? NIGHT, 'a');
  db.prepare('UPDATE librarySessions SET siteId = ? WHERE objectId = ? AND date = ?').run(o.siteId ?? siteId, 'M45', o.night ?? NIGHT);
}

const hours = async (telescopeId: string | null = 'a') => {
  await refreshGoodHours();
  return haveHoursIndex(telescopeId, null).of(M45);
};

/** Longitude at which M45 is `ha` hours past the meridian at the instant, seen from under it or not. */
const site = (name: string, latitude: number, longitude: number, timezone: string) =>
  createSite({ name, latitude, longitude, timezone, bortleClass: 4 }).id;
// 22:30 in UTC on that night: where M45 stands on the meridian.
const AT = new Date('2026-12-08T22:30:00Z');
const under = ((M45.ra - lstHours(AT, 0)) * 15 + 540) % 360 - 180;

beforeEach(() => {
  for (const t of ['libraryFiles', 'subFrameHeaderCache', 'librarySessions', 'libraryObjects', 'objectIntegrationTotals', 'observingSites']) db.prepare(`DELETE FROM ${t}`).run();
  fs.rmSync(path.join(LIBRARY_DIR, 'M45'), { recursive: true, force: true });
  stmts.upsertObject.run('M45', 'M45', 0, '2026-12-08T00:00:00Z', 0, null, 'M45', null, null, null, null, null, null, null, null);
  siteId = site('Under it', M45.dec, under, 'UTC');
});

const tenSubs = (o: Partial<Parameters<typeof add>[1]> = {}) => {
  for (let i = 0; i < 10; i++) add(`frame_${i}.fit`, { time: `22${String(i * 6).padStart(2, '0')}00`, ...o });
};

describe('hours already shot', () => {
  it('an hour of sub-frames overhead is one good hour', async () => {
    tenSubs();
    const h = await hours();
    expect(h.measured).toBeCloseTo(1, 1);
    expect(h.estimated).toBe(0);
  });

  it('the same hour at 30 degrees is a third of one', async () => {
    siteId = site('Far north', M45.dec + 60, under, 'UTC');
    expect(altAz(M45.ra, M45.dec, M45.dec + 60, under, AT).alt).toBeCloseTo(30, 0);
    tenSubs();
    expect((await hours()).measured).toBeCloseTo(0.33, 1);
  });

  it('a stack alone is an estimate, and its night ends when it was saved', async () => {
    add('Stacked_60_M45_60.0s_IRCUT_20261208-233000.fit', { time: '233000' });
    const h = await hours();
    expect(h.measured).toBe(0);
    expect(h.estimated).toBeCloseTo(0.98, 1);
  });

  it('a stack of the same night adds only what is beyond the sub-frames', async () => {
    tenSubs();
    add('Stacked_120_M45_60.0s_IRCUT_20261208-233000.fit', { time: '233000' });
    const h = await hours();
    expect(h.measured).toBeCloseTo(1, 1);
    expect(h.estimated).toBeGreaterThan(0.8);
    expect(h.estimated).toBeLessThan(1.05);
  });

  it('a sub-frame with no time counts at the night\'s average, one with no exposure not at all', async () => {
    tenSubs({ time: null });
    const h = await hours();
    expect(h.measured).toBeGreaterThan(0.3);
    expect(h.measured).toBeLessThan(0.95);
    db.prepare('DELETE FROM libraryFiles').run();
    tenSubs({ exposure: null });
    expect((await hours()).measured).toBe(0);
  });

  it('uses the clock of the place the night was shot from', async () => {
    // The same moments, written on Tokyo's clock at the same spot: 07:00 the next morning, filed under the night before.
    siteId = site('Same spot, other clock', M45.dec, under, 'Asia/Tokyo');
    tenSubs({ date: '2026-12-09', time: '073000', night: '2026-12-09' });
    expect((await hours()).measured).toBeCloseTo(1, 1);
  });

  it('keeps telescopes apart, and counts files that name none for any', async () => {
    tenSubs();
    add('other.fit', { time: '220000', telescopeId: 'b' });
    add('nobody.fit', { time: '220000', telescopeId: null });
    expect((await hours('a')).measured).toBeCloseTo(1.1, 1);
    expect((await hours('b')).measured).toBeCloseTo(0.2, 1);
  });

  it('works nothing out twice, and says when it has not counted yet', async () => {
    tenSubs();
    expect(haveHoursIndex('a', null).complete).toBe(false);
    expect(await refreshGoodHours()).toEqual({ objects: 1, changed: 1 });
    expect(await refreshGoodHours()).toEqual({ objects: 1, changed: 0 });
    expect(haveHoursIndex('a', null).complete).toBe(true);
  });

  it('an unplugged linked drive takes no hours away', async () => {
    db.prepare("INSERT INTO librarySources (id, label, rootPath, createdAt) VALUES ('drive', 'Drive', '/no-such-drive', 'x')").run();
    tenSubs();
    const before = await hours();
    db.prepare("UPDATE libraryFiles SET sourceId = 'drive', relPath = '@src/drive/' || fileName, missingSince = '2026-12-10T00:00:00Z'").run();
    expect(await hours()).toEqual(before);
  });
});

describe('frames that show a neighbor', () => {
  const [rosette, cluster] = [getById('NGC2237')!, getById('NGC2244')!];
  it('count when the field holds most of it', () => {
    expect(frameCovers(cluster, rosette, { widthDeg: 2.45, heightDeg: 1.38 })).toBe(true);
    expect(frameCovers(cluster, rosette, { widthDeg: 0.6, heightDeg: 0.4 })).toBe(false);
    expect(frameCovers(cluster, rosette, null)).toBe(false);
  });
});
