import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-planneroutlook-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { plannerRouter } from '../../server/routes/planner';
import { createSite, setActiveSite } from '../../server/lib/observingSites';
import { add as addToWishlist } from '../../server/lib/wishlist';
import { bestStretch, clearOutlookCache, computeOutlook, nightDates, type OutlookSite } from '../../server/lib/plannerOutlook';
import { DEFAULT_WINDOW_PREFS } from '../../server/lib/imagingWindow';

// A site at 45° N in France, astronomical night, 30° floor.
const site: OutlookSite = { lat: 45, lon: 5, timeZone: 'Europe/Paris', minAlt: 30, windowPrefs: DEFAULT_WINDOW_PREFS };
const m42 = { id: 'M42', name: 'Orion Nebula', type: 'Emission Nebula', ra: 5.588, dec: -5.39, sources: ['wishlist' as const] };
const m31 = { id: 'M31', name: 'Andromeda Galaxy', type: 'Galaxy', ra: 0.712, dec: 41.27, sources: ['goal' as const] };

describe('the outlook: nights and usable hours', () => {
  it('lists every night of the range, inclusive, across a month end', () => {
    expect(nightDates('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  });

  it('follows the seasons: Orion is a winter target and gone in summer, nights are longest in December', async () => {
    clearOutlookCache();
    const out = await computeOutlook(site, '2026-01-01', '2026-12-31', [m42]);
    expect(out.nights).toHaveLength(365);
    const at = (d: string) => out.nights.findIndex(n => n.date === d);
    const hours = out.targets[0].hours;
    expect(hours[at('2026-01-20')]).toBeGreaterThan(2);
    expect(hours[at('2026-07-15')]).toBe(0);
    expect(out.nights[at('2026-12-21')].darkHours).toBeGreaterThan(out.nights[at('2026-06-21')].darkHours + 5);
    const best = out.targets[0].best!;
    expect(best.from < best.to).toBe(true);
    // Its best stretch is in the dark half of the year (October to March), never around the summer.
    for (const d of [best.from, best.to]) expect(['01', '02', '03', '10', '11', '12']).toContain(d.slice(5, 7));
  });

  it('takes the Moon off a galaxy: a full Moon night gives fewer usable hours than a new Moon a fortnight away', async () => {
    clearOutlookCache();
    // 2026-10-26 is a full Moon, 2026-11-09 a new Moon.
    const out = await computeOutlook(site, '2026-10-24', '2026-11-11', [m31]);
    const night = (d: string) => out.nights.findIndex(n => n.date === d);
    expect(out.nights[night('2026-10-25')].moonIllumination).toBeGreaterThan(90);
    expect(out.nights[night('2026-11-09')].moonIllumination).toBeLessThan(5);
    const hours = out.targets[0].hours;
    expect(hours[night('2026-11-09')]).toBeGreaterThan(hours[night('2026-10-25')] + 1);
  });

  it('sorts by the night the window opens, then by name, and a target never usable last', async () => {
    clearOutlookCache();
    const never = { id: 'X', name: 'Far south', type: 'Galaxy', ra: 6, dec: -80, sources: ['wishlist' as const] };
    const out = await computeOutlook(site, '2026-11-01', '2026-11-30', [m42, never, m31]);
    expect(out.targets.map(t => t.id)).toEqual(['M31', 'M42', 'X']);
    expect(out.targets[2]).toMatchObject({ opens: null, closes: null, best: null });
  });

  it('works out a year for thirty targets in a few seconds, then answers from what it keeps', async () => {
    clearOutlookCache();
    const many = Array.from({ length: 30 }, (_, i) => ({ ...m31, id: `T${i}`, ra: (i * 0.8) % 24, dec: -10 + i * 2 }));
    let t = Date.now();
    await computeOutlook(site, '2027-01-01', '2027-12-31', many);
    expect(Date.now() - t).toBeLessThan(15_000);
    t = Date.now();
    await computeOutlook(site, '2027-03-01', '2027-03-31', many);
    expect(Date.now() - t).toBeLessThan(300);
  }, 30_000);

  it('the best stretch is the longest run near the best night', () => {
    const dates = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    expect(bestStretch(dates, [0, 4, 0, 3.5, 3.2, 3.1, 1])).toEqual({ from: 'd', to: 'f' });
    expect(bestStretch(dates, [0, 0.5, 0, 0, 0, 0, 0])).toBeNull();
  });
});

describe('GET /planner/outlook', () => {
  let server: http.Server;
  let baseUrl: string;
  beforeAll(async () => {
    const s = createSite({ name: 'Back garden', latitude: 45, longitude: 5, timezone: 'Europe/Paris', minAlt: 30 });
    setActiveSite(s.id);
    addToWishlist({ objectId: 'M42', name: 'Orion Nebula', type: 'Emission Nebula', constellation: null, magnitude: 4, majorAxisArcmin: 85, priority: 'high', notes: '' });
    const app = express();
    app.use(apiEnvelope);
    app.use('/planner', plannerRouter);
    server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  });
  const get = async (q: string) => {
    const res = await fetch(`${baseUrl}/planner/outlook?${q}`);
    return { status: res.status, body: await res.json() };
  };

  it('answers the wishlist target night by night, and never says where the site is', async () => {
    const { status, body } = await get('from=2026-12-01&to=2026-12-31');
    expect(status).toBe(200);
    expect(body.data.nights).toHaveLength(31);
    expect(body.data.targets).toHaveLength(1);
    expect(body.data.targets[0]).toMatchObject({ id: 'M42', sources: ['wishlist'] });
    expect(body.data.targets[0].hours).toHaveLength(31);
    const text = JSON.stringify(body.data);
    for (const leak of ['Back garden', 'latitude', 'longitude', 'observerLat', 'siteName', '"lat"', '"lon"']) expect(text).not.toContain(leak);
  });

  it('refuses a reversed range, a range over 400 nights, and a date that does not exist', async () => {
    expect((await get('from=2026-12-31&to=2026-12-01')).status).toBe(422);
    expect((await get('from=2026-01-01&to=2027-03-01')).status).toBe(422);
    expect((await get('from=2026-02-30&to=2026-03-10')).status).toBe(422);
    expect((await get('from=2026-01-01')).status).toBe(422);
  });
});
