import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  process.env.DATA_DIR = _fs.mkdtempSync(_path.join(_root, 'nebulis-verification-test-'));
});

import db from '../../server/lib/db';
import {
  dayRuns,
  ensurePastForecasts,
  getForecastVerification,
  hoursOf,
  setPastForecastFetcherForTests,
  verify,
  VERIFICATION_MODELS,
  type JudgedFrame,
  type PastForecasts,
  type VerificationModelId,
} from '../../server/lib/forecastVerification';
import { ForecastVerificationResponseSchema } from '../../server/lib/forecastVerificationSchemas';
import { FRAME_METRICS_VERSION, measureSyntheticGrid } from '../../server/lib/frameAnalysis/measure';
import { hasPosition, type LocatedSite } from '../../server/lib/frameAnalysis/siteFrames';
import { createSite } from '../../server/lib/observingSites';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { forecastRouter } from '../../server/routes/forecast';

/** Forecast against reality: the weather models scored on the user's own frames. */

const at = (iso: string) => Date.parse(iso);
const frame = (night: string, iso: string, clouds = false): JudgedFrame => ({ night, at: at(iso), clouds });

/** Every model forecasting the same cloud cover per hour, unless `by` says otherwise. */
function forecasts(hours: string[], by: Partial<Record<VerificationModelId, (hour: string) => number | null>> = {}, all: (hour: string) => number | null = () => 10): PastForecasts {
  return new Map(VERIFICATION_MODELS.map(m => [m, new Map(hours.map(h => [h, (by[m] ?? all)(h)]))]));
}

describe('hoursOf', () => {
  it('counts frames per UTC hour, drops hours with too few, and keeps each night in time order', () => {
    const nights = hoursOf([
      frame('2026-09-05', '2026-09-05T22:10:00Z'),
      frame('2026-09-05', '2026-09-05T21:50:00Z', true),
      frame('2026-09-05', '2026-09-05T21:20:00Z', true),
      frame('2026-09-05', '2026-09-05T22:40:00Z', true),
      frame('2026-09-05', '2026-09-05T23:05:00Z'),
    ]);
    expect(nights.get('2026-09-05')).toEqual([
      { hour: '2026-09-05T21:00Z', frames: 2, cloudyFrames: 2 },
      { hour: '2026-09-05T22:00Z', frames: 2, cloudyFrames: 1 },
    ]);
  });
});

describe('verify', () => {
  /** Twenty-five nights, three hours each: the first hour cloudy on the frames, the other two clear. */
  const nights = new Map(Array.from({ length: 25 }, (_, i) => {
    const day = `2026-09-${String(i + 1).padStart(2, '0')}`;
    return [day, [21, 22, 23].map((h, k) => ({ hour: `${day}T${h}:00Z`, frames: 10, cloudyFrames: k === 0 ? 8 : 0 }))];
  }));
  const hours = [...nights.values()].flat().map(h => h.hour);
  const cloudyHour = (h: string) => h.endsWith('T21:00Z');

  it('scores each model: a perfect one, one that always says clear, and one that is always wrong', () => {
    const v = verify(nights, forecasts(hours, {
      ecmwf_ifs025: h => (cloudyHour(h) ? 90 : 5),
      gfs_seamless: () => 0,
      icon_seamless: h => (cloudyHour(h) ? 0 : 80),
      best_match: h => (cloudyHour(h) ? 0 : 80),
    }), 30);
    expect(v.hours).toBe(75);
    expect(v.cloudyHours).toBe(25);
    const by = Object.fromEntries(v.models.map(m => [m.model, m]));
    expect(by.ecmwf_ifs025).toMatchObject({ hits: 25, correctClear: 50, misses: 0, falseAlarms: 0, skill: 1, accuracy: 1, meanCloudWhenCloudy: 90, meanCloudWhenClear: 5 });
    // Always clear: right on two hours in three, and no skill at all.
    expect(by.gfs_seamless).toMatchObject({ hits: 0, misses: 25, correctClear: 50, accuracy: 0.667, skill: 0.5 });
    expect(by.icon_seamless).toMatchObject({ hits: 0, misses: 25, falseAlarms: 50, skill: 0 });
    expect(v.best).toBe('ecmwf_ifs025');
  });

  it('says which model Best match is, and never ranks it', () => {
    const v = verify(nights, forecasts(hours, {
      best_match: h => (cloudyHour(h) ? 90 : 5),
      icon_seamless: h => (cloudyHour(h) ? 90 : 5),
    }), 30);
    const blend = v.models.find(m => m.model === 'best_match')!;
    expect(blend.sameAs).toBe('icon_seamless');
    expect(blend.skill).toBe(1);
    expect(v.best).toBe('icon_seamless');
  });

  it('scores the average Nebulis shows, from the same stored forecasts', () => {
    // 90, 90, 90, 0, 0, 0 on the cloudy hour: 45%, over the limit. 5 on the clear ones.
    const sees = (h: string) => (cloudyHour(h) ? 90 : 5), blind = (h: string) => (cloudyHour(h) ? 0 : 5);
    const v = verify(nights, forecasts(hours, {
      ecmwf_ifs025: sees, icon_seamless: sees, gfs_seamless: sees, meteofrance_seamless: blind, ukmo_seamless: blind, gem_seamless: blind, best_match: blind,
    }), 30);
    expect(v.models[0]).toMatchObject({ model: 'nebulis', hits: 25, correctClear: 50, skill: 1 });
    expect(v.nights[0].hours[0].forecasts.nebulis).toBe(45);
  });

  it('names no winner until one is clearly ahead', () => {
    const list = (cloudyCount: number, clearCount: number) => new Map(Array.from({ length: 20 }, (_, n) => {
      const day = `2026-09-${String(n + 1).padStart(2, '0')}`;
      const per = (cloudyCount + clearCount) / 20;
      return [day, Array.from({ length: per }, (_, k) => {
        const i = n * per + k;
        return { hour: `${day}T${String(k).padStart(2, '0')}:00Z`, frames: 10, cloudyFrames: i < cloudyCount ? 8 : 0 };
      })];
    }));
    const run = (cloudyCount: number, clearCount: number, caught: number, runnerUp: number) => {
      const set = list(cloudyCount, clearCount);
      const order = [...set.values()].flat().map(h => h.hour);
      const catching = (n: number) => (h: string) => (order.indexOf(h) < n ? 90 : 0);
      // A model that is absent cannot be a runner-up, nor feed the average.
      const by = Object.fromEntries(VERIFICATION_MODELS.map(m => [m, () => null]));
      return verify(set, forecasts(order, { ...by, ecmwf_ifs025: catching(caught), gfs_seamless: catching(runnerUp) }), 30);
    };
    expect(run(80, 100, 60, 30).best).toBe('ecmwf_ifs025');
    expect(run(40, 100, 22, 20).best).toBeNull();
    expect(run(40, 100, 22, 20).models.find(m => m.model === 'ecmwf_ifs025')!.skill).not.toBeNull();
    // 3 of 5 cloudy hours is nothing to go by.
    expect(run(5, 95, 3, 0).models.every(m => m.skill === null)).toBe(true);
  });

  it('gives no verdict before there are enough nights, or cloudy hours', () => {
    const few = new Map([...nights].slice(0, 3));
    expect(verify(few, forecasts(hours), 30).models.every(m => m.skill === null)).toBe(true);
    const clearOnly = new Map([...nights].map(([n, list]) => [n, list.map(h => ({ ...h, cloudyFrames: 0 }))]));
    const v = verify(clearOnly, forecasts(hours), 30);
    expect(v.models.every(m => m.skill === null)).toBe(true);
    expect(v.best).toBeNull();
  });

  it('leaves out the hours a model has no forecast for', () => {
    const v = verify(nights, forecasts(hours, { ukmo_seamless: () => null }), 30);
    const ukmo = v.models.find(m => m.model === 'ukmo_seamless')!;
    expect(ukmo).toMatchObject({ hours: 0, nights: 0, skill: null, accuracy: null });
    expect(v.nights[0].hours[0].forecasts.ukmo_seamless).toBeNull();
  });
});

describe('past forecasts', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM forecastPastClouds').run();
  });
  afterAll(() => setPastForecastFetcherForTests(null));

  it('asks for runs of consecutive days, at most a month long', () => {
    expect(dayRuns(['2026-09-03', '2026-09-01', '2026-09-02', '2026-09-10'])).toEqual([['2026-09-01', '2026-09-03'], ['2026-09-10', '2026-09-10']]);
    const january = Array.from({ length: 40 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));
    expect(dayRuns(january)).toEqual([['2026-01-01', '2026-01-31'], ['2026-02-01', '2026-02-09']]);
  });

  it('fetches each missing day once and keeps it', async () => {
    const asked: string[] = [];
    setPastForecastFetcherForTests(async (_lat, _lon, start, end) => {
      asked.push(`${start}..${end}`);
      return forecasts([`${start}T21:00Z`], {}, () => 55);
    });
    await ensurePastForecasts(45, 2, ['2026-09-01', '2026-09-02', '2026-09-08']);
    expect(asked).toEqual(['2026-09-08..2026-09-08', '2026-09-01..2026-09-02']);
    expect(ensurePastForecasts(45, 2, ['2026-09-01', '2026-09-08'])).toBeNull();
    const row = db.prepare("SELECT cloudsJson FROM forecastPastClouds WHERE day = '2026-09-08'").get() as { cloudsJson: string };
    const kept = JSON.parse(row.cloudsJson) as Record<string, (number | null)[]>;
    expect(kept.ecmwf_ifs025).toHaveLength(24);
    expect(kept.ecmwf_ifs025[21]).toBe(55);
    expect(kept.ecmwf_ifs025[20]).toBeNull();
  });

  it('waits before trying again after a failure', async () => {
    let calls = 0;
    setPastForecastFetcherForTests(async () => { calls++; throw new Error('down'); });
    await ensurePastForecasts(46, 2, ['2026-09-01']);
    expect(ensurePastForecasts(46, 2, ['2026-09-01'])).toBeNull();
    expect(calls).toBe(1);
  });

  it('asks for one site at a time', async () => {
    let running = 0;
    let most = 0;
    setPastForecastFetcherForTests(async (_lat, _lon, start) => {
      most = Math.max(most, ++running);
      await new Promise(resolve => setTimeout(resolve, 5));
      running--;
      return forecasts([`${start}T21:00Z`]);
    });
    await Promise.all([ensurePastForecasts(41, 2, ['2026-09-01']), ensurePastForecasts(42, 2, ['2026-09-01'])]);
    expect(most).toBe(1);
  });

  it('forgets the past forecasts of a place that is no longer a site', async () => {
    db.prepare("INSERT INTO forecastPastClouds (siteKey, day, cloudsJson) VALUES ('10.00|10.00', '2026-09-01', '{}')").run();
    setPastForecastFetcherForTests(async () => forecasts([]));
    await ensurePastForecasts(47, 2, ['2026-09-01']);
    expect(db.prepare('SELECT DISTINCT siteKey FROM forecastPastClouds').all()).toEqual([{ siteKey: '47.00|2.00' }]);
  });
});

describe('GET /forecast/verification', () => {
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
    await new Promise<void>(resolve => server.close(() => resolve()));
  });

  const get = (path: string) => new Promise<{ status: number; body: { data?: Record<string, unknown> } }>((resolve, reject) => {
    http.get(`${baseUrl}${path}`, res => {
      let raw = '';
      res.on('data', c => { raw += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(raw) }));
    }).on('error', reject);
  });

  /** Twenty-one nights at the garden, two hours each: twelve frames, the last six with a tenth of the stars. */
  const NIGHTS = Array.from({ length: 21 }, (_, i) => `2026-09-${String(i + 1).padStart(2, '0')}`);
  const NOW = new Date('2026-10-01T12:00:00Z');
  let garden: LocatedSite;

  beforeAll(() => {
    const located = createSite({ name: 'Garden', latitude: 45.25, longitude: 1.75, timezone: 'Europe/Paris' });
    if (!hasPosition(located)) throw new Error('the site has a position');
    garden = located;
    const flat = measureSyntheticGrid(new Float32Array(64 * 48).fill(1000), 64, 48);
    const file = db.prepare(`INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, captureDate, captureTime, bytes, importedAt)
      VALUES (?, ?, ?, ?, 'sub', ?, ?, 1, '2026-12-01T00:00:00Z')`);
    const measured = db.prepare('INSERT INTO frameMetrics (relPath, size, mtimeMs, version, metricsJson, measuredAt) VALUES (?, 1, 1, ?, ?, ?)');
    const shoot = (objectId: string, night: string, hour: number, minute: number, stars: number) => {
      const time = `${hour}${String(minute).padStart(2, '0')}00`;
      const name = `Light_${objectId}_10.0s_IRCUT_${night.replace(/-/g, '')}-${time}.fit`;
      file.run(objectId, `${objectId}/${name}`, name, name, night, time);
      measured.run(`${objectId}/${name}`, FRAME_METRICS_VERSION, JSON.stringify({ ...flat, starCount: stars, fwhm: 3, elongation: 1.1, signal: stars * 100, peakSNR: 30 }), 'x');
    };
    for (const id of ['M31', 'M33']) db.prepare("INSERT OR IGNORE INTO libraryObjects (objectId, folderName, lastImport) VALUES (?, ?, 'x')").run(id, id);
    const place = db.prepare('INSERT OR REPLACE INTO librarySessions (objectId, date, siteId, lat, lon, coordsResolved) VALUES (?, ?, ?, ?, ?, 1)');
    for (const night of NIGHTS) {
      for (let i = 0; i < 6; i++) {
        shoot('M31', night, 21, i * 5, 500);
        shoot('M31', night, 22, i * 5, 500);
        shoot('M31', night, 23, i * 5, 40);
      }
      place.run('M31', night, garden.id, null, null);
    }
    // Another night, 500 km away.
    for (let i = 0; i < 6; i++) shoot('M33', '2026-09-25', 21, i * 5, 500);
    place.run('M33', '2026-09-25', null, 50, 1.75);
  });

  it('refuses a cloud limit out of range or empty, a bad night, and an unknown site', async () => {
    for (const q of ['maxCloudCover=120', 'maxCloudCover=', 'maxCloudCover=-1', 'night=tonight']) {
      expect((await get(`/forecast/verification?${q}`)).status, q).toBe(400);
    }
    expect((await get('/forecast/verification?siteId=gone')).status).toBe(404);
    const nowhere = createSite({ name: 'Nowhere', latitude: null, longitude: null });
    expect((await get(`/forecast/verification?siteId=${nowhere.id}`)).status).toBe(409);
  });

  it('scores the models on the frames shot at the site, in the site\'s hours', async () => {
    const asked: string[] = [];
    setPastForecastFetcherForTests(async (_lat, _lon, start, end) => {
      asked.push(`${start}..${end}`);
      // 23:00 in Paris is 21:00 UTC in September.
      const hours = NIGHTS.flatMap(n => [19, 20, 21].map(h => `${n}T${h}:00Z`));
      return forecasts(hours, { ecmwf_ifs025: h => (h.endsWith('T21:00Z') ? 90 : 5), best_match: () => 60 });
    });
    const first = await getForecastVerification(garden, { maxCloudCover: 30 }, NOW);
    expect(first).toMatchObject({ nights: 21, hours: 63, cloudyHours: 21, best: null, loading: { done: 0, total: 21 }, fetchFailed: false });
    await ensurePastForecasts(garden.latitude, garden.longitude, NIGHTS);
    expect(asked).toEqual(['2026-09-01..2026-09-21']);
    const done = await getForecastVerification(garden, { maxCloudCover: 30, night: '2026-09-05' }, NOW);
    expect(done).toMatchObject({ best: 'ecmwf_ifs025', loading: null });
    expect(done.models.find(m => m.model === 'ecmwf_ifs025')).toMatchObject({ hits: 21, correctClear: 42, skill: 1 });
    expect(done.night?.hours.map(h => [h.hour, h.frames, h.cloudy])).toEqual([
      ['2026-09-05T19:00Z', 6, false], ['2026-09-05T20:00Z', 6, false], ['2026-09-05T21:00Z', 6, true],
    ]);
    expect(ForecastVerificationResponseSchema.parse(done)).toEqual(done);
  });

  it('answers the same over HTTP, without the site\'s position', async () => {
    const res = await get(`/forecast/verification?siteId=${garden.id}&maxCloudCover=40`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ maxCloudCover: 40, nights: 21, night: null, source: 'open-meteo-previous-runs' });
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('45.25');
    expect(text).not.toContain('1.75');
  });

  it('says so when the past forecasts could not be fetched, and does not count nights the archive cannot have yet', async () => {
    setPastForecastFetcherForTests(async () => { throw new Error('down'); });
    db.prepare('DELETE FROM forecastPastClouds').run();
    await getForecastVerification(garden, { maxCloudCover: 30 }, NOW);
    await vi.waitFor(async () => {
      expect(await getForecastVerification(garden, { maxCloudCover: 30 }, NOW)).toMatchObject({ fetchFailed: true, loading: null });
    });
    setPastForecastFetcherForTests(async () => forecasts([]));
    // On 5 September only the days up to the 3rd are archived.
    const early = await getForecastVerification(garden, { maxCloudCover: 30 }, new Date('2026-09-05T12:00:00Z'));
    expect(early.loading?.total).toBe(3);
  });
});
