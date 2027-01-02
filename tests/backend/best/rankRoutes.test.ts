import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import fs from 'fs';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const root = `${process.cwd()}/.test-tmp`;
  _fs.mkdirSync(root, { recursive: true });
  const dir = _fs.mkdtempSync(`${root}/nebulis-rank-routes-`);
  process.env.DATA_DIR = dir;
  return dir;
});

// Answers are read as loosely as a client would; each assertion names the field it needs.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { apiEnvelope } from '../../../server/middleware/apiEnvelope';
import { plannerRouter } from '../../../server/routes/planner';
import { exploreRouter } from '../../../server/routes/explore';
import { createSite, setActiveSite } from '../../../server/lib/observingSites';
import { createProfile } from '../../../server/lib/telescopes';
import { saveBestSettings } from '../../../server/lib/best/settings';
import { forgetRankings, samePatch } from '../../../server/lib/best/rank';
import { yearBestReady } from '../../../server/lib/best/yearBest';
import { getById } from '../../../server/lib/dsoCatalog';

let server: http.Server;
let base: string;
let user = 'default';
let siteId = '';
let scope = '';
const DATE = '2026-12-08';

beforeAll(async () => {
  siteId = createSite({ name: 'Mid north', latitude: 45, longitude: -93, timezone: 'America/Chicago', bortleClass: 4 }).id;
  setActiveSite(siteId);
  scope = createProfile({ name: 'S50', kind: 'seestar-s50' } as never).id;
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => { req.userId = user; next(); });
  app.use('/planner', plannerRouter);
  app.use('/explore', exploreRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await yearBestReady();
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  user = 'default';
  delete process.env.NEBULIS_BEST_RULE;
  forgetRankings();
});

const get = async (url: string) => (await (await fetch(`${base}${url}`)).json()) as { ok: boolean; data: any };
const tonight = async (query = '') => (await get(`/planner/tonight?date=${DATE}${query}`)).data;
const ids = (rows: { id: string }[], n = 10) => rows.slice(0, n).map(r => r.id);
const inOrder = (data: any) => [...data.targets].filter(t => t.best).sort((a, b) => a.best.rank - b.best.rank);

describe('one object asked about', () => {
  it('answers as the lists do, and null for one the night gives nothing', async () => {
    const [first] = (await get(`/explore/best-tonight?date=${DATE}&limit=1`)).data.results;
    const one = await get(`/explore/best/${first.id}?date=${DATE}`);
    expect(one.data.best).toEqual(first.best);
    expect((await get(`/explore/best/NOTANOBJECT?date=${DATE}`)).data.best).toBeNull();
  });
});

describe('one ranking behind the lists', () => {
  it('ranks 1, 2, 3 with no gap, and older score fields follow it', async () => {
    const data = await tonight();
    const list = inOrder(data);
    expect(list.length).toBeGreaterThan(100);
    expect(list.map(t => t.best.rank)).toEqual(list.map((_, i) => i + 1));
    for (const t of list.slice(0, 50)) {
      expect(t.tonightRank).toBe(t.best.score / 100);
      expect(t.bestTonightScore).toBe(t.best.score / 100);
      expect(t.best).not.toHaveProperty('raw');
    }
    expect(data.bestTelescope).toEqual({ id: scope, name: 'S50' });
  });

  it('leaves the answer as it was with the switch off', async () => {
    process.env.NEBULIS_BEST_RULE = '0';
    const data = await tonight();
    expect(data.bestTelescope).toBeUndefined();
    expect(data.targets.some((t: any) => t.best)).toBe(false);
    expect(data.targets[0].tonightRank).toBeGreaterThan(0);
  });

  it('gives the Planner and both Explore rails the same order, one row per patch of sky', async () => {
    const planner = inOrder(await tonight(`&telescopeId=${scope}`));
    const best = (await get(`/explore/best-tonight?date=${DATE}&limit=12&telescopeId=${scope}`)).data.results;
    const rig = (await get(`/explore/rig-tonight?date=${DATE}&limit=12&telescopeId=${scope}`)).data.results;
    expect(best).toHaveLength(12);
    expect(ids(rig, 12)).toEqual(ids(best, 12));
    // The rails are the Planner's order with repeats of a patch left out.
    const places = best.map((r: any) => planner.findIndex(t => t.id === r.id));
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(places[0]).toBe(0);
    for (let i = 0; i < best.length; i++) {
      for (let k = 0; k < i; k++) expect(samePatch(getById(best[i].id)!, getById(best[k].id)!)).toBe(false);
    }
    expect(best[0].tonightScore).toBe(best[0].best.score / 100);
    const browse = (await get(`/explore/browse?date=${DATE}&sort=tonight&limit=5&telescopeId=${scope}`)).data.results;
    expect(ids(browse, 5)).toEqual(ids(planner, 5));
  });

  it('gives two accounts their own order, asked in turn', async () => {
    saveBestSettings('other', { quality: 'showpiece', lean: 'new', objects: 'surprise' });
    const rail = async () => ids((await get(`/explore/best-tonight?date=${DATE}&limit=30`)).data.results, 30);
    const [mine, myRig, myList] = [await rail(), ids((await get(`/explore/rig-tonight?date=${DATE}&limit=30&telescopeId=${scope}`)).data.results, 30), ids(inOrder(await tonight()), 30)];
    user = 'other';
    expect(await rail()).not.toEqual(mine);
    expect(ids((await get(`/explore/rig-tonight?date=${DATE}&limit=30&telescopeId=${scope}`)).data.results, 30)).not.toEqual(myRig);
    expect(ids(inOrder(await tonight()), 30)).not.toEqual(myList);
  });

  it('offers nothing where it does not get dark', async () => {
    const data = (await get('/planner/tonight?date=2026-06-21&lat=62&lon=-93')).data;
    expect(data).toMatchObject({ noDark: true, targets: [] });
  });

  it('ranks the next good nights by good hours', async () => {
    await yearBestReady();
    const { nights } = (await get('/explore/next-good-nights/M45?days=30')).data;
    expect(nights.length).toBeGreaterThan(5);
    for (const n of nights) expect(n.score).toBeGreaterThanOrEqual(0);
    // The hours it is up, which the object page sets against the clear hours.
    for (const n of nights) expect((Date.parse(n.visibleEnd) - Date.parse(n.visibleStart)) / 3_600_000).toBeCloseTo(n.visibleHours, 0);
    expect(nights.filter((n: any) => n.isBest)).toHaveLength(3);
  });
});

describe('Plan My Night', () => {
  const plan = async (extra: object = {}, targets?: object[]) => {
    const list = targets ?? inOrder(await tonight()).slice(0, 200).map(t => ({
      id: t.id, name: t.name, type: t.type, ra: t.ra, dec: t.dec, magnitude: t.magnitude, majorAxisArcmin: t.majorAxisArcmin,
      constellation: t.constellation, commonNames: t.commonNames, isAlreadyImaged: false,
    }));
    const res = await fetch(`${base}/planner/plan`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targets: list, observerLat: 45, observerLon: -93, windowStart: '2026-12-09T00:00:00.000Z', windowEnd: '2026-12-09T12:00:00.000Z',
        maxObjects: 8, minAlt: 20, moonIllumination: 0, visibleSkyMap: null, telescopeId: scope, ...extra,
      }),
    });
    return (await res.json()) as { data: any[]; meta: any };
  };
  const minutes = (b: { start: string; end: string }) => (Date.parse(b.end) - Date.parse(b.start)) / 60_000;

  it('plans blocks as long as they need, inside the dark, without overlap', async () => {
    const { data, meta } = await plan();
    expect(meta.notWorthIt).toBe(false);
    expect(data.length).toBeGreaterThan(0);
    data.forEach((b, i) => {
      expect(minutes(b)).toBeGreaterThanOrEqual(45);
      expect(b).toHaveProperty('moonVerdict');
      expect(b.meanAlt).toBeGreaterThan(20);
      if (i > 0) expect(Date.parse(b.start)).toBeGreaterThanOrEqual(Date.parse(data[i - 1].end));
    });
    expect(Math.max(...data.map(minutes))).toBeGreaterThan(90);
  });

  it('still answers the apps that send a slot length, and holds blocks to it', async () => {
    const { data } = await plan({ slotMinutes: 60 });
    expect(data.length).toBeGreaterThan(1);
    for (const b of data) expect(minutes(b)).toBeLessThanOrEqual(60);
  });

  it('leaves out a goal that is met and plans one that is not', async () => {
    const m45 = getById('M45')!;
    const target = (id: string, remainingSec: number) => ({
      id, name: id, type: m45.type, ra: m45.ra, dec: m45.dec, commonNames: [], isAlreadyImaged: true,
      goals: [{ filter: null, goalSec: 36000, remainingSec }],
    });
    const { data, meta } = await plan({ favorGoals: true }, [target('met', 0), target('M45', 7200)]);
    expect(meta.goals.complete.map((c: any) => c.id)).toEqual(['met']);
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({ filter: null, filterRemainingSec: 7200 });
    expect(minutes(data[0])).toBeLessThanOrEqual(150);
  });
});
