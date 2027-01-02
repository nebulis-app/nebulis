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
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-climate-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import db from '../../server/lib/db';
import {
  computeSiteClimate,
  summarizeObject,
  fetchClimateYear,
  ensureClimateYears,
  climateYearsFor,
  setClimateFetcherForTests,
  CLIMATE_WEEKS,
  type ClimateYear,
  type ClimateWeek,
} from '../../server/lib/siteClimate';
import { SiteClimateResponseSchema } from '../../server/lib/siteClimateSchemas';
import { hasPosition } from '../../server/lib/frameAnalysis/siteFrames';
import { createSite, updateSite, setActiveSite } from '../../server/lib/observingSites';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { forecastRouter } from '../../server/routes/forecast';

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

const HOUR = 3_600_000;
const SITE = { lat: 45.5, lon: 1.5, minAlt: 30 };

/** One year of hourly values from 00:00 UTC on 1 January to 00:00 UTC on 2 January after. */
function year(y: number, cloud: (t: number) => number | null): ClimateYear {
  const startMs = Date.UTC(y, 0, 1);
  const length = Math.round((Date.UTC(y + 1, 0, 2) - startMs) / HOUR);
  return {
    year: y,
    startMs,
    cloud: Array.from({ length }, (_, i) => cloud(startMs + i * HOUR)),
  };
}

describe('climateYearsFor', () => {
  it('is the last ten complete years', () => {
    expect(climateYearsFor(new Date('2026-12-17T12:00:00Z'))).toEqual([2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025]);
  });

  it('waits for the archive, which runs days behind, before counting the year that just ended', () => {
    expect(climateYearsFor(new Date('2027-01-03T12:00:00Z')).at(-1)).toBe(2025);
    expect(climateYearsFor(new Date('2027-01-12T12:00:00Z')).at(-1)).toBe(2026);
  });
});

describe('computeSiteClimate', () => {
  it('reads a clear year as clear every week and a cloudy one as never', () => {
    const r = computeSiteClimate([year(2024, () => 5), year(2025, () => 95)], SITE, [2024, 2025]);
    expect(r.weeks).toHaveLength(CLIMATE_WEEKS);
    for (const w of r.weeks) {
      // Week 51 of a leap year has one more night, so only the other weeks are exactly even.
      if (w.week < CLIMATE_WEEKS - 1) expect(w.clearProbability).toBe(0.5);
      expect(w.nights).toBeGreaterThanOrEqual(13);
    }
    // Half the nights of a mean year.
    expect(r.clearNightsPerYear).toBeGreaterThanOrEqual(182);
    expect(r.clearNightsPerYear).toBeLessThanOrEqual(184);
    expect(r.object).toBeNull();
  });

  it('counts clear nights per calendar month, with the worst and the best year', () => {
    const r = computeSiteClimate([year(2024, () => 5), year(2025, () => 95)], SITE, [2024, 2025]);
    expect(r.months).toHaveLength(12);
    expect(r.months.map(m => m.month)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const jan = r.months[0];
    expect(jan.clearNightsMean).toBe(15.5);
    expect(jan).toMatchObject({ clearNightsMin: 0, minYear: 2025, clearNightsMax: 31, maxYear: 2024 });
    // February of a leap year is scaled to the 28 days the card shows, so 29 clear nights read as every night.
    expect(r.months[1].clearNightsMax).toBe(28);
    // Clear only on July nights (an hour belongs to the evening it follows): one month stands out, the others are none.
    const july = computeSiteClimate([year(2025, t => (new Date(t - 12 * HOUR).getUTCMonth() === 6 ? 5 : 95))], SITE, [2025]);
    expect(july.months[6].clearNightsMean).toBe(31);
    expect(july.months.filter(m => m.month !== 7).every(m => m.clearNightsMean === 0)).toBe(true);
  });

  it('gives each day of the year the share of clear nights from three days before to three days after', () => {
    const july = computeSiteClimate([year(2025, t => (new Date(t - 12 * HOUR).getUTCMonth() === 6 ? 5 : 95))], SITE, [2025]);
    expect(july.days).toHaveLength(365);
    expect(july.days[0].day).toBe('01-01');
    expect(july.days[364].day).toBe('12-31');
    const at = (day: string) => july.days.find(d => d.day === day)!;
    expect(at('07-15')).toMatchObject({ nights: 7, clearProbability: 1 });
    expect(at('06-15').clearProbability).toBe(0);
    // 1 July pools 28-30 June (cloudy) and 1-4 July (clear).
    expect(at('07-01').clearProbability).toBe(0.57);
    // The window wraps past the year's end: 1 January pools 29-31 December too.
    expect(at('01-01').nights).toBe(7);
  });

  it('counts 29 February with the 28th', () => {
    const leap = computeSiteClimate([year(2024, () => 5)], SITE, [2024]);
    expect(leap.days.find(d => d.day === '02-28')!.nights).toBe(8);
    expect(leap.days.find(d => d.day === '03-10')!.nights).toBe(7);
  });

  it('leaves a month without enough data out of its year', () => {
    const holes = computeSiteClimate([year(2025, t => (new Date(t).getUTCMonth() === 2 ? null : 5))], SITE, [2024, 2025]);
    expect(holes.months[2]).toMatchObject({ clearNightsMean: null, clearNightsMin: null, minYear: null });
    expect(holes.months[3]).toMatchObject({ minYear: 2025, maxYear: 2025 });
    expect(holes.months[3].clearNightsMean).toBe(30);
    // Every night that could be judged was clear: the missing weeks are not cloudy ones.
    expect(holes.clearNightsPerYear).toBe(365);
  });

  it('uses the thresholds: cloud at or under the limit is clear, and a night needs the hours', () => {
    const at30 = computeSiteClimate([year(2025, () => 30)], SITE, [2025]);
    expect(at30.weeks[0].clearProbability).toBe(1);
    const at31 = computeSiteClimate([year(2025, () => 31)], SITE, [2025]);
    expect(at31.weeks[0].clearProbability).toBe(0);
    const looser = computeSiteClimate([year(2025, () => 31)], SITE, [2025], { maxCloudCover: 40, minClearHours: 3 });
    expect(looser.weeks[0].clearProbability).toBe(1);
    // Clear only from 22:00 to midnight UTC: two clear hours, not the three a clear night needs, but one is enough when asked.
    const twoHours = (t: number) => { const h = new Date(t).getUTCHours(); return h === 22 || h === 23 ? 0 : 100; };
    expect(computeSiteClimate([year(2025, twoHours)], SITE, [2025]).weeks[0].clearProbability).toBe(0);
    expect(computeSiteClimate([year(2025, twoHours)], SITE, [2025], { maxCloudCover: 30, minClearHours: 1 }).weeks[0].clearProbability).toBe(1);
    expect(computeSiteClimate([year(2025, twoHours)], SITE, [2025]).weeks[0].clearHoursMean).toBe(2);
  });

  it('leaves out nights the archive mostly misses, and says a year has no data rather than none clear', () => {
    const holes = computeSiteClimate([year(2025, t => (new Date(t).getUTCHours() % 2 === 0 ? null : 5))], SITE, [2024, 2025]);
    expect(holes.weeks[0].nights).toBe(0);
    expect(holes.weeks[0].clearProbability).toBeNull();
    expect(holes.clearNightsPerYear).toBeNull();
  });

  it('measures the imaging window with the site\'s own settings', () => {
    const astro = computeSiteClimate([year(2025, () => 5)], SITE, [2025]);
    const nautical = computeSiteClimate([year(2025, () => 5)], { ...SITE, window: { darkness: 'nautical', startOffsetMin: 0, endOffsetMin: 0 } }, [2025]);
    expect(nautical.weeks[0].darkHoursMean!).toBeGreaterThan(astro.weeks[0].darkHoursMean!);
    // A December night at 45° N is over 12 hours of astronomical darkness, a June one about five.
    expect(astro.weeks[50].darkHoursMean!).toBeGreaterThan(11);
    expect(astro.weeks[24].darkHoursMean!).toBeLessThan(7);
  });

  it('counts an object\'s clear hours above the minimum altitude, and none for one that never rises', () => {
    const data = [year(2025, () => 5)];
    // Polaris-like: always about 45° up from 45° N.
    const polar = computeSiteClimate(data, SITE, [2025], undefined, { ra: 2.5, dec: 89 });
    for (const w of polar.weeks) expect(w.objectHoursMean).toBe(w.clearHoursMean);
    expect(polar.object!.hoursPerYear).toBeGreaterThan(2500);
    const south = computeSiteClimate(data, SITE, [2025], undefined, { ra: 6, dec: -70 });
    expect(south.weeks.every(w => w.objectHoursMean === 0)).toBe(true);
    expect(south.object).toEqual({ hoursPerYear: 0, bestStartWeek: null, bestEndWeek: null, bestHours: 0 });
  });

  it('puts a winter object\'s best weeks in winter', () => {
    // M42 from 45° N: high in the dark from November to January (late in the night first, then early).
    const r = computeSiteClimate([year(2025, () => 5)], SITE, [2025], undefined, { ra: 5.59, dec: -5.39 });
    const { bestStartWeek, bestEndWeek } = r.object!;
    // Summer weeks are out.
    const inWindow = (w: number) => (bestStartWeek! <= bestEndWeek! ? w >= bestStartWeek! && w <= bestEndWeek! : w >= bestStartWeek! || w <= bestEndWeek!);
    expect(inWindow(0)).toBe(true);
    expect(inWindow(26)).toBe(false);
    expect(r.weeks[26].objectHoursMean).toBe(0);
  });
});

describe('summarizeObject', () => {
  const weeks = (hours: number[]) => hours.map((h, week) => ({ week, objectHoursMean: h } as ClimateWeek));

  it('wraps the best period past the end of the year', () => {
    const h = Array(52).fill(0);
    for (const i of [50, 51, 0, 1, 2]) h[i] = 4;
    const s = summarizeObject(weeks(h));
    expect(s.bestStartWeek).toBe(50);
    expect(s.bestEndWeek).toBe(2);
    expect(s.hoursPerYear).toBe(5 * 4 * 7);
    expect(s.bestHours).toBe(5 * 4 * 7);
  });

  it('does not split a good stretch on one cloudy week', () => {
    const h = Array(52).fill(0);
    for (let i = 10; i <= 20; i++) h[i] = 5;
    h[15] = 1;
    const s = summarizeObject(weeks(h));
    expect(s.bestStartWeek! <= 11).toBe(true);
    expect(s.bestEndWeek! >= 19).toBe(true);
  });
});

describe('fetchClimateYear', () => {
  beforeEach(() => vi.unstubAllGlobals());

  const answer = (hours: number) => {
    const time = Array.from({ length: hours }, (_, i) => new Date(Date.UTC(2025, 0, 1) + i * HOUR).toISOString().slice(0, 16));
    return new Response(JSON.stringify({ timezone: 'GMT', hourly: { time, cloud_cover: time.map((_, i) => (i === 5 ? null : i % 100 + 0.4)) } }), { status: 200 });
  };

  it('asks the archive in UTC and files each hour at its place in the year', async () => {
    const fetchMock = vi.fn().mockResolvedValue(answer(366 * 24));
    vi.stubGlobal('fetch', fetchMock);
    const y = await fetchClimateYear(45.5, 1.5, 2025);
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.origin + url.pathname).toBe('https://archive-api.open-meteo.com/v1/archive');
    expect(url.searchParams.get('timezone')).toBe('GMT');
    expect(url.searchParams.get('models')).toBe('era5');
    expect(url.searchParams.get('start_date')).toBe('2025-01-01');
    expect(url.searchParams.get('end_date')).toBe('2026-01-01');
    expect(y.cloud).toHaveLength(366 * 24);
    expect(y.cloud.slice(3, 8)).toEqual([3, 4, null, 6, 7]);
    const march = (Date.UTC(2025, 2, 1, 21) - Date.UTC(2025, 0, 1)) / HOUR;
    expect(y.cloud[march]).toBe(march % 100);
    vi.unstubAllGlobals();
  });

  it('refuses a year the archive cut short, so it is never kept as whole', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer(300 * 24)));
    await expect(fetchClimateYear(45.5, 1.5, 2025)).rejects.toThrow('only 7199 of 8784 hours');
    vi.unstubAllGlobals();
  });

  it('fails when the archive has nothing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('busy', { status: 503 })));
    await expect(fetchClimateYear(45.5, 1.5, 2025)).rejects.toThrow('No archive data');
    vi.unstubAllGlobals();
  });
});

describe('ensureClimateYears', () => {
  const NOW = new Date('2026-12-17T12:00:00Z');
  beforeEach(() => db.prepare('DELETE FROM siteClimateYears').run());
  afterAll(() => setClimateFetcherForTests(null));

  it('fetches the missing years newest first, once, and stores them', async () => {
    const asked: number[] = [];
    setClimateFetcherForTests(async (_lat, _lon, y) => { asked.push(y); return year(y, () => 5); });
    const job = ensureClimateYears(10, 20, NOW);
    expect(ensureClimateYears(10, 20, NOW)).toBe(job); // a second call joins the first
    await job;
    expect(asked).toEqual([2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017, 2016]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM siteClimateYears').get()).toEqual({ n: 10 });
    expect(ensureClimateYears(10, 20, NOW)).toBeNull();
  });

  it('keeps what it got when a year fails, and waits before trying again', async () => {
    let calls = 0;
    setClimateFetcherForTests(async (_lat, _lon, y) => {
      calls++;
      if (y === 2023) throw new Error('archive down');
      return year(y, () => 5);
    });
    await ensureClimateYears(10, 20, NOW);
    expect(db.prepare('SELECT year FROM siteClimateYears ORDER BY year').all()).toEqual([{ year: 2024 }, { year: 2025 }]);
    expect(ensureClimateYears(10, 20, NOW)).toBeNull();
    expect(calls).toBe(3);
    // Half an hour later it tries again, from the year that failed.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31 * 60_000);
    await ensureClimateYears(10, 20, NOW);
    vi.restoreAllMocks();
    expect(calls).toBe(4);
  });

  it('asks for one site at a time, and forgets places that are no longer a site', async () => {
    db.prepare("INSERT INTO siteClimateYears (siteKey, year, cloudJson) VALUES ('1.00|1.00', 2025, '[]')").run();
    const asked: number[] = [];
    let running = 0;
    let most = 0;
    setClimateFetcherForTests(async (lat, _lon, y) => {
      most = Math.max(most, ++running);
      await new Promise(resolve => setTimeout(resolve, 1));
      running--;
      asked.push(lat);
      return year(y, () => 5);
    });
    await Promise.all([ensureClimateYears(10, 20, NOW), ensureClimateYears(11, 20, NOW)]);
    expect(most).toBe(1);
    expect(asked.lastIndexOf(10)).toBeLessThan(asked.indexOf(11));
    expect(db.prepare("SELECT COUNT(*) AS n FROM siteClimateYears WHERE siteKey = '1.00|1.00'").get()).toEqual({ n: 0 });
  });
});

describe('GET /forecast/climate', () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.use(apiEnvelope);
    app.use('/forecast', forecastRouter);
    server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    setClimateFetcherForTests(null);
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  beforeEach(() => db.prepare('DELETE FROM siteClimateYears').run());

  const get = (path: string) => new Promise<{ status: number; body: { data?: Record<string, unknown>; error?: unknown } }>((resolve, reject) => {
    http.get(`${baseUrl}${path}`, res => {
      let raw = '';
      res.on('data', c => { raw += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(raw) }));
    }).on('error', reject);
  });

  const located = (name: string, latitude: number | null) => createSite({ name, latitude, longitude: latitude === null ? null : 1.5, timezone: 'Europe/Paris' });

  it('starts the fetch on the first call and answers with what it has', async () => {
    const site = located('Garden', 45.5);
    if (!hasPosition(site)) throw new Error('the site has a position');
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    setClimateFetcherForTests(async (_lat, _lon, y) => { await gate; return year(y, () => 5); });
    const first = await get(`/forecast/climate?siteId=${site.id}`);
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ yearsWithData: 0, loading: { done: 0, total: 10 }, clearNightsPerYear: null, object: null });
    release();
    await ensureClimateYears(site.latitude, site.longitude);
    const done = await get(`/forecast/climate?siteId=${site.id}&maxCloudCover=40&ra=5.59&dec=-5.39`);
    const data = SiteClimateResponseSchema.parse(done.body.data);
    expect(data).toMatchObject({ yearsWithData: 10, loading: null, thresholds: { maxCloudCover: 40, minClearHours: 3 }, minAlt: site.minAlt, clearNightsPerYear: 365 });
    expect(data.weeks).toHaveLength(52);
    expect(data.object!.hoursPerYear).toBeGreaterThan(0);
    expect(JSON.stringify(done.body)).not.toContain('45.5');
    // Another minimum altitude is another answer, not the kept one.
    updateSite(site.id, { minAlt: site.minAlt + 15 });
    const higher = SiteClimateResponseSchema.parse((await get(`/forecast/climate?siteId=${site.id}&maxCloudCover=40&ra=5.59&dec=-5.39`)).body.data);
    expect(higher.object!.hoursPerYear).toBeLessThan(data.object!.hoursPerYear);
  });

  it('shows how many years it has after a failure', async () => {
    const site = located('Hill', 46);
    setClimateFetcherForTests(async (_lat, _lon, y) => { if (y % 2 === 0) throw new Error('down'); return year(y, () => 5); });
    await ensureClimateYears(46, 1.5);
    const res = await get(`/forecast/climate?siteId=${site.id}`);
    expect(res.body.data).toMatchObject({ loading: null });
    expect(res.body.data!.yearsWithData).toBeLessThan(10);
  });

  it('takes a saved site only, and checks the query', async () => {
    const asked = vi.fn(async (_lat: number, _lon: number, y: number) => year(y, () => 5));
    setClimateFetcherForTests(asked);
    // A position in the query is not a place to fetch: the active site answers, and it has none.
    setActiveSite(located('No place', null).id);
    expect((await get('/forecast/climate?lat=45&lon=1.5')).status).toBe(409);
    expect((await get('/forecast/climate?siteId=gone')).status).toBe(404);
    expect((await get(`/forecast/climate?siteId=${located('Nowhere', null).id}`)).status).toBe(409);
    expect(asked).not.toHaveBeenCalled();
    const { id } = located('Field', 47);
    for (const q of ['ra=25&dec=0', 'ra=5', 'dec=5', 'maxCloudCover=', 'maxCloudCover=101']) {
      expect((await get(`/forecast/climate?siteId=${id}&${q}`)).status, q).toBe(400);
    }
  });
});
