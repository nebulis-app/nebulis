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
  hoursOf,
  setPastForecastFetcherForTests,
  verify,
  VERIFICATION_MODELS,
  type JudgedFrame,
  type PastForecasts,
  type VerificationModelId,
} from '../../server/lib/forecastVerification';
import { createSite } from '../../server/lib/observingSites';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { forecastRouter } from '../../server/routes/forecast';

/** Forecast against reality (jjmartres/nebulis#104). */

const at = (iso: string) => Date.parse(iso);
const frame = (night: string, iso: string, clouds = false): JudgedFrame => ({ night, at: at(iso), clouds });

/** Every model forecasting the same cloud cover per hour, unless `by` says otherwise. */
function forecasts(hours: string[], by: Partial<Record<VerificationModelId, (hour: string) => number | null>> = {}, all: (hour: string) => number | null = () => 10): PastForecasts {
  return new Map(VERIFICATION_MODELS.map(m => [m.id, new Map(hours.map(h => [h, (by[m.id] ?? all)(h)]))]));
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
  /** Ten nights, three hours each: the first hour cloudy on the frames, the other two clear. */
  const nights = new Map(Array.from({ length: 10 }, (_, i) => {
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
    expect(v.hours).toBe(30);
    expect(v.cloudyHours).toBe(10);
    const by = Object.fromEntries(v.models.map(m => [m.model, m]));
    expect(by.ecmwf_ifs025).toMatchObject({ hits: 10, correctClear: 20, misses: 0, falseAlarms: 0, skill: 1, accuracy: 1, meanCloudWhenCloudy: 90, meanCloudWhenClear: 5 });
    // Always clear: right on two hours in three, and no skill at all.
    expect(by.gfs_seamless).toMatchObject({ hits: 0, misses: 10, correctClear: 20, accuracy: 0.667, skill: 0.5 });
    expect(by.icon_seamless).toMatchObject({ hits: 0, misses: 10, falseAlarms: 20, skill: 0 });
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
    db.prepare('DELETE FROM forecastVerificationCloud').run();
    db.prepare('DELETE FROM forecastVerificationDays').run();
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
    const row = db.prepare("SELECT cloud FROM forecastVerificationCloud WHERE model = 'ecmwf_ifs025' AND hour = '2026-09-08T21:00Z'").get() as { cloud: number };
    expect(row.cloud).toBe(55);
  });

  it('waits before trying again after a failure', async () => {
    let calls = 0;
    setPastForecastFetcherForTests(async () => { calls++; throw new Error('down'); });
    await ensurePastForecasts(46, 2, ['2026-09-01']);
    expect(ensurePastForecasts(46, 2, ['2026-09-01'])).toBeNull();
    expect(calls).toBe(1);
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

  it('checks the cloud limit and asks for a site with coordinates', async () => {
    expect((await get('/forecast/verification?maxCloudCover=120')).status).toBe(400);
    expect((await get('/forecast/verification')).status).toBe(409);
  });

  it('answers the scores for the site, without its position', async () => {
    const site = createSite({ name: 'Garden', latitude: 45.25, longitude: 1.75, timezone: 'Europe/Paris' });
    const res = await get(`/forecast/verification?siteId=${site.id}&maxCloudCover=40`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ maxCloudCover: 40, nights: [], hours: 0, best: null, source: 'open-meteo-previous-runs' });
    expect((res.body.data!.models as unknown[]).length).toBe(VERIFICATION_MODELS.length);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('45.25');
    expect(text).not.toContain('1.75');
  });
});
