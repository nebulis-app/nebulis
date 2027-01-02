/**
 * Forecast, Planner list, Plan My Night and sky events at ten places on the four turning points of a year, through the
 * real routes. Only the weather services and the clock are faked. The rules live in tests/helpers/worldCheck.ts;
 * `npm run report:world` runs the same ones on live weather.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  WORLD_SITES, askEvents, askForecast, askPlan, askTonight, checkEvents, checkForecast, checkPlan, checkTonight,
  moonWarnings, startWorldApp, type WorldSite,
} from '../helpers/worldCheck';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-worldwide-test-'));
  _process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import tzlookup from 'tz-lookup';
import { _clearForecastCache } from '../../server/lib/forecastCache';
import { BLEND_MODELS } from '../../server/lib/cloudBlend';

// In date order, and tests run in the order written: the Planner's cache expires by the clock, so a test that turned the
// clock back would be answered with a later date's list.
const DATES = ['2027-03-20', '2027-06-21', '2027-09-23', '2027-12-21'];
const realFetch = globalThis.fetch;
let cloud = 0;

const DAY = 86_400_000;
const hourStamps = (from: number, hours: number) => Array.from({ length: hours }, (_, i) => new Date(from + i * 3_600_000));

/** Yesterday through four days on, as Open-Meteo and 7Timer would answer for this place, all at one cloud cover. */
function fakeWeather(url: URL): unknown {
  const midnight = Math.floor(Date.now() / DAY) * DAY - DAY;
  const times = hourStamps(midnight - DAY / 2, 7 * 24);
  const flat = (v: number) => times.map(() => v);
  const gmt = times.map(t => t.toISOString().slice(0, 16));

  if (url.hostname === 'www.7timer.info') {
    const init = new Date(midnight + DAY).toISOString().slice(0, 13).replace(/[-T]/g, '');
    return { init, dataseries: Array.from({ length: 24 }, (_, i) => ({ timepoint: 3 * (i + 1), seeing: 3, transparency: 3, cloudcover: 1 })) };
  }
  if (url.hostname === 'air-quality-api.open-meteo.com') return { hourly: { time: gmt, aerosol_optical_depth: flat(0.1) } };
  if (url.searchParams.has('models')) {
    const hourly: Record<string, unknown> = { time: gmt };
    for (const model of BLEND_MODELS) {
      for (const name of ['cloud_cover', 'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high']) hourly[`${name}_${model}`] = flat(cloud);
    }
    return { hourly };
  }
  // `timezone=auto`: times are the place's own wall clock.
  const timezone = tzlookup(Number(url.searchParams.get('latitude')), Number(url.searchParams.get('longitude')));
  const wall = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const local = times.map(t => wall.format(t).replace(' ', 'T'));
  const names = ['cloud_cover', 'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high'];
  return {
    timezone,
    hourly: {
      time: local,
      ...Object.fromEntries(names.map(n => [n, flat(cloud)])),
      relative_humidity_2m: flat(50), temperature_2m: flat(10), dew_point_2m: flat(0), wind_speed_10m: flat(5),
      visibility: flat(30_000), precipitation_probability: flat(0), wind_speed_500hPa: flat(40), cape: flat(0),
      wind_speed_250hPa: flat(60), wind_gusts_10m: flat(10),
    },
  };
}

let app: Awaited<ReturnType<typeof startWorldApp>>;

beforeAll(async () => {
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname === '127.0.0.1') return realFetch(input, init);
    return new Response(JSON.stringify(fakeWeather(url)), { headers: { 'Content-Type': 'application/json' } });
  });
  app = await startWorldApp();
});

afterAll(async () => {
  await app.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => { _clearForecastCache(); cloud = 0; });

/** Local early afternoon on `date`, so "tonight" is that evening wherever the site is. */
function clockAt(site: WorldSite, date: string) {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(Date.parse(`${date}T14:00:00Z`) - (site.lon / 15) * 3_600_000) });
}

describe.each(DATES)('on %s', (date) => {
  it.each(WORLD_SITES)('$name: forecast, list and plan hold together', async (site) => {
    clockAt(site, date);
    const forecast = await askForecast(app.baseUrl, site);
    const tonight = await askTonight(app.baseUrl, site);
    const plan = tonight.nightStart ? await askPlan(app.baseUrl, site, tonight, true) : { blocks: [], skippedSlots: [], notWorthIt: false, stepsAside: [] };
    expect(forecast.tonight.date).toBe(date);
    expect({ forecast: checkForecast(forecast), list: checkTonight(site, tonight), plan: await checkPlan(tonight, plan), redMoon: moonWarnings(plan) })
      .toEqual({ forecast: [], list: [], plan: [], redMoon: [] });
  });
});

describe('cloud changes the answer', () => {
  it.each(WORLD_SITES)('$name: an overcast night scores lower and gets no blocks', async (site) => {
    clockAt(site, '2027-12-21'); // dark at every site, including both polar ones
    const clear = await askForecast(app.baseUrl, site);
    cloud = 100;
    _clearForecastCache();
    const overcast = await askForecast(app.baseUrl, site);
    const tonight = await askTonight(app.baseUrl, site);
    const plan = await askPlan(app.baseUrl, site, tonight, true);
    const score = (f: typeof clear) => f.nightRatings.find(r => r.date === '2027-12-21')?.score;
    expect(score(overcast)).toBeLessThan(score(clear)!);
    expect(plan.blocks).toEqual([]);
  });
});

describe('a year of sky events', () => {
  it.each(WORLD_SITES)('$name: every verdict agrees with the sky there', async (site) => {
    clockAt(site, '2027-01-01');
    const events = await askEvents(app.baseUrl, site, '2027-01-01', '2027-12-31');
    expect(events.length).toBeGreaterThan(50);
    expect(events.some(e => e.local.verdict === 'good')).toBe(true);
    expect(await checkEvents(site, tzlookup(site.lat, site.lon), events)).toEqual([]);
  });
});
