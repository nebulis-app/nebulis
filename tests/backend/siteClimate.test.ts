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
  weekOfYear,
  setClimateFetcherForTests,
  CLIMATE_WEEKS,
  type ClimateYear,
  type ClimateWeek,
} from '../../server/lib/siteClimate';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { forecastRouter } from '../../server/routes/forecast';

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

const HOUR = 3_600_000;
const SITE = { lat: 45.5, lon: 1.5, minAlt: 30 };

/** One year of hourly values from 00:00 UTC on 1 January to 00:00 UTC on 2 January after. */
function year(y: number, cloud: (t: number) => number | null, humidity = 80): ClimateYear {
  const startMs = Date.UTC(y, 0, 1);
  const length = Math.round((Date.UTC(y + 1, 0, 2) - startMs) / HOUR);
  return {
    year: y,
    startMs,
    cloud: Array.from({ length }, (_, i) => cloud(startMs + i * HOUR)),
    humidity: Array.from({ length }, () => humidity),
  };
}

describe('weekOfYear', () => {
  it('counts weeks from 1 January and folds the last days into week 51', () => {
    expect(weekOfYear('2025-01-01')).toBe(0);
    expect(weekOfYear('2025-01-07')).toBe(0);
    expect(weekOfYear('2025-01-08')).toBe(1);
    expect(weekOfYear('2025-12-31')).toBe(CLIMATE_WEEKS - 1);
    expect(weekOfYear('2024-12-31')).toBe(CLIMATE_WEEKS - 1); // leap year: day 366
  });
});

describe('climateYearsFor', () => {
  it('is the last ten complete years', () => {
    expect(climateYearsFor(new Date('2026-12-17T12:00:00Z'))).toEqual([2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025]);
  });
});

describe('computeSiteClimate', () => {
  it('reads a clear year as clear every week and a cloudy one as never', () => {
    const r = computeSiteClimate([year(2024, () => 5), year(2025, () => 95)], SITE, [2024, 2025]);
    expect(r.weeks).toHaveLength(CLIMATE_WEEKS);
    for (const w of r.weeks) {
      expect(w.byYear).toEqual([1, 0]);
      // Week 51 of a leap year has one more night, so only the other weeks are exactly even.
      if (w.week < CLIMATE_WEEKS - 1) expect(w.clearProbability).toBe(0.5);
      expect(w.nights).toBeGreaterThanOrEqual(13);
      expect(w.humidityMean).toBe(80);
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
    expect(jan.byYear).toEqual([31, 0]);
    expect(jan.clearNightsMean).toBe(15.5);
    expect(jan).toMatchObject({ clearNightsMin: 0, minYear: 2025, clearNightsMax: 31, maxYear: 2024 });
    // February of a leap year is scaled to the 28 days the card shows, so 29 clear nights read as every night.
    expect(r.months[1].byYear).toEqual([28, 0]);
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
    expect(holes.months[2]).toMatchObject({ clearNightsMean: null, clearNightsMin: null, minYear: null, byYear: [null, null] });
    expect(holes.months[3].byYear).toEqual([null, 30]);
    expect(holes.months[3].clearNightsMean).toBe(30);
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
    expect(holes.weeks[0].byYear).toEqual([null, null]);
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
    expect(south.object).toEqual({ hoursPerYear: 0, bestStartWeek: null, bestEndWeek: null, bestHours: 0, peakWeek: null });
  });

  it('puts a winter object\'s best weeks in winter', () => {
    // M42 from 45° N: high in the dark from November to January (late in the night first, then early).
    const r = computeSiteClimate([year(2025, () => 5)], SITE, [2025], undefined, { ra: 5.59, dec: -5.39 });
    const { bestStartWeek, bestEndWeek, peakWeek } = r.object!;
    expect(peakWeek).not.toBeNull();
    expect([44, 45, 46, 47, 48, 49, 50, 51, 0, 1, 2, 3, 4, 5, 6]).toContain(peakWeek);
    // Summer weeks are out.
    const inWindow = (w: number) => (bestStartWeek! <= bestEndWeek! ? w >= bestStartWeek! && w <= bestEndWeek! : w >= bestStartWeek! || w <= bestEndWeek!);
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

  it('asks the archive in UTC and files each hour at its place in the year', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      timezone: 'GMT',
      hourly: { time: ['2025-01-01T00:00', '2025-01-01T01:00', '2025-03-01T21:00', '2026-01-01T23:00'], cloud_cover: [10, 20.4, 55, 77], relative_humidity_2m: [90, 91, 60, null] },
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const y = await fetchClimateYear(45.5, 1.5, 2025);
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.origin + url.pathname).toBe('https://archive-api.open-meteo.com/v1/archive');
    expect(url.searchParams.get('timezone')).toBe('GMT');
    expect(url.searchParams.get('start_date')).toBe('2025-01-01');
    expect(url.searchParams.get('end_date')).toBe('2026-01-01');
    expect(y.cloud).toHaveLength(366 * 24);
    expect(y.cloud.slice(0, 3)).toEqual([10, 20, null]);
    const march = (Date.UTC(2025, 2, 1, 21) - Date.UTC(2025, 0, 1)) / HOUR;
    expect(y.cloud[march]).toBe(55);
    expect(y.humidity[march]).toBe(60);
    expect(y.cloud[366 * 24 - 1]).toBe(77);
    expect(y.humidity[366 * 24 - 1]).toBeNull();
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
    await ensureClimateYears(10, 20, new Date(NOW.getTime() + 31 * 60_000));
    expect(calls).toBe(4);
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

  it('starts the fetch on the first call and answers with what it has', async () => {
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    setClimateFetcherForTests(async (_lat, _lon, y) => { await gate; return year(y, () => 5); });
    const first = await get('/forecast/climate?lat=45.5&lon=1.5');
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ yearsWithData: 0, loading: { done: 0, total: 10 }, source: 'open-meteo-archive', object: null });
    release();
    await ensureClimateYears(45.5, 1.5);
    const done = await get('/forecast/climate?lat=45.5&lon=1.5&maxCloudCover=40&minClearHours=2&ra=5.59&dec=-5.39&minAlt=25');
    const data = done.body.data as { yearsWithData: number; loading: unknown; thresholds: unknown; minAlt: number; weeks: { clearProbability: number }[]; object: { hoursPerYear: number } };
    expect(data.yearsWithData).toBe(10);
    expect(data.loading).toBeNull();
    expect(data.thresholds).toEqual({ maxCloudCover: 40, minClearHours: 2 });
    expect(data.minAlt).toBe(25);
    expect(data.weeks).toHaveLength(52);
    expect(data.weeks[0].clearProbability).toBe(1);
    expect(data.object.hoursPerYear).toBeGreaterThan(0);
  });

  it('checks the coordinates and the object', async () => {
    setClimateFetcherForTests(async (_lat, _lon, y) => year(y, () => 5));
    expect((await get('/forecast/climate?lat=95&lon=1.5')).status).toBe(400);
    expect((await get('/forecast/climate?lat=45&lon=1.5&ra=25&dec=0')).status).toBe(400);
    expect((await get('/forecast/climate?lat=45&lon=1.5&ra=5')).status).toBe(400);
  });
});
