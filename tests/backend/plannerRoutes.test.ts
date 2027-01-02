import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

// Redirect DATA_DIR before any server module loads (mirrors routeDecoding.test.ts).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-plannerroutes-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { plannerRouter } from '../../server/routes/planner';
import { setForecastCacheEntry, _clearForecastCache } from '../../server/lib/forecastCache';

// POST /planner/plan is called by both the web client (TS/JSON, which always
// sends an explicit `null` for an absent optional field) and the iOS client
// (Swift's JSONEncoder, which omits a nil optional property from the JSON
// entirely instead of sending null). A request body that only satisfies one
// of those two encodings is exactly the bug this file guards against: it
// shipped once already (magnitude/majorAxisArcmin/constellation were
// `.nullable()` without `.optional()`), and broke "Plan My Night" for any
// iOS target missing one of those fields.

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use('/planner', plannerRouter);

  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

function planRequestBody(target: Record<string, unknown>) {
  return {
    targets: [target],
    observerLat: 40,
    observerLon: -74,
    windowStart: '2026-01-18T02:00:00.000Z',
    windowEnd: '2026-01-18T04:00:00.000Z',
    slotMinutes: 60,
    maxObjects: 1,
    minAlt: 10,
    moonIllumination: 0,
    visibleSkyMap: null,
  };
}

const baseTarget = {
  id: 'ngc0001',
  name: 'Test Object',
  type: 'Galaxy',
  ra: 12,
  dec: 65,
  commonNames: [],
  isAlreadyImaged: false,
};

describe('POST /planner/plan — target schema tolerates both encodings of "absent"', () => {
  it('accepts a target with magnitude/majorAxisArcmin/constellation keys entirely missing (Swift JSONEncoder omits nil optionals)', async () => {
    const res = await fetch(`${baseUrl}/planner/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(planRequestBody(baseTarget)),
    });
    expect(res.status).toBe(200);
  });

  it('accepts a target with those keys explicitly null (web always sends the key)', async () => {
    const res = await fetch(`${baseUrl}/planner/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        planRequestBody({ ...baseTarget, magnitude: null, majorAxisArcmin: null, constellation: null }),
      ),
    });
    expect(res.status).toBe(200);
  });

  it('accepts a target with those keys present and populated', async () => {
    const res = await fetch(`${baseUrl}/planner/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        planRequestBody({ ...baseTarget, magnitude: 8.5, majorAxisArcmin: 12, constellation: 'Andromeda' }),
      ),
    });
    expect(res.status).toBe(200);
  });
});

describe('POST /planner/plan — visibleSkyMap tolerates an unconfigured site', () => {
  it('accepts an empty array (iOS sends [] rather than null when a site has no mask configured)', async () => {
    const res = await fetch(`${baseUrl}/planner/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...planRequestBody(baseTarget), visibleSkyMap: [] }),
    });
    expect(res.status).toBe(200);
  });

  it('accepts a fully-configured 288-cell map', async () => {
    const res = await fetch(`${baseUrl}/planner/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...planRequestBody(baseTarget), visibleSkyMap: Array(288).fill(true) }),
    });
    expect(res.status).toBe(200);
  });
});

describe('POST /planner/verdict — same schema tolerances as /plan', () => {
  const verdictItem = { id: '1', ra: 12, dec: 65, start: '2026-01-18T02:00:00.000Z', end: '2026-01-18T03:00:00.000Z' };

  it('accepts an empty visibleSkyMap array', async () => {
    const res = await fetch(`${baseUrl}/planner/verdict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [verdictItem], observerLat: 40, observerLon: -74, moonIllumination: 0, visibleSkyMap: [] }),
    });
    expect(res.status).toBe(200);
  });
});

describe('POST /planner/plan — useForecast', () => {
  function seedForecast(cloudByHour: Record<string, number>) {
    _clearForecastCache();
    const hourly = Object.entries(cloudByHour).map(([time, cloudCover]) => ({
      time, cloudCover, cloudCoverLow: 0, cloudCoverMid: 0, cloudCoverHigh: 0,
      seeing: 3, transparency: 3, humidity: 50, temperature: 10, dewPoint: 0,
      wind: 5, visibility: null, precipProb: 0, jetStream: null, cape: null,
    }));
    setForecastCacheEntry({
      data: { hourly, sources: { weather: 'open-meteo', seeing: '7timer' } },
      fetchedAt: Date.now(), lat: 40, lon: -74,
    });
  }

  async function plan(body: Record<string, unknown>) {
    const res = await fetch(`${baseUrl}/planner/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...planRequestBody(baseTarget), targets: [baseTarget, { ...baseTarget, id: 'ngc0002', ra: 13 }], maxObjects: 2, ...body }),
    });
    expect(res.status).toBe(200);
    return res.json();
  }

  it('skips cloudy slots and reports them in meta.weather', async () => {
    seedForecast({ '2026-01-18T02:00:00Z': 95, '2026-01-18T03:00:00Z': 5 });
    const body = await plan({ useForecast: true });
    expect(body.data).toHaveLength(1);
    expect(body.data[0].start).toBe('2026-01-18T03:00:00.000Z');
    expect(body.data[0].sky.cloudCover).toBe(5);
    expect(body.meta.weather).toMatchObject({
      requested: true, used: true, maxCloudCover: 60,
      skippedSlots: [{ start: '2026-01-18T02:00:00.000Z', end: '2026-01-18T03:00:00.000Z', cloudCover: 95 }],
    });
  });

  it('honors maxCloudCover and leaves the plan unchanged when useForecast is off', async () => {
    seedForecast({ '2026-01-18T02:00:00Z': 95, '2026-01-18T03:00:00Z': 5 });
    expect((await plan({ useForecast: true, maxCloudCover: 100 })).data).toHaveLength(2);
    const off = await plan({});
    expect(off.data).toHaveLength(2);
    expect(off.data[0].sky).toBeNull();
    expect(off.meta.weather).toMatchObject({ requested: false, used: false, skippedSlots: [] });
  });
});

describe('POST /planner/verdict — filter band', () => {
  // ~33.7° from a 60%-lit Moon at this instant (see moonProximity.test.ts).
  const item = { id: '1', ra: 0, dec: 20, start: '2025-06-21T13:00:00.000Z', end: '2025-06-21T13:00:00.000Z' };
  const verdict = async (band?: 'broadband' | 'narrowband' | null) => {
    const res = await fetch(`${baseUrl}/planner/verdict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ ...item, ...(band !== undefined ? { band } : {}) }], observerLat: 40.7128, observerLon: -74.006, moonIllumination: 60, timeZone: 'UTC' }),
    });
    expect(res.status).toBe(200);
    return (await res.json()).data[0].moon;
  };

  const judged100 = async () => {
    const res = await fetch(`${baseUrl}/planner/verdict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [item], observerLat: 40.7128, observerLon: -74.006, moonIllumination: 100, timeZone: 'UTC' }),
    });
    return (await res.json()).data[0].moon;
  };

  it('checks an unset block as broadband and says narrowband would be fine', async () => {
    expect(await verdict()).toMatchObject({ verdict: 'caution', band: 'broadband', narrowbandVerdict: 'ok' });
    expect(await verdict(null)).toMatchObject({ verdict: 'caution', band: 'broadband' });
    // About 34 degrees from the Moon: red under a full one, where Plan My Night keeps 35.
    expect((await judged100()).verdict).toBe('warning');
  });

  it('judges a block with no filter by the one its object is usually shot through, when that can be shot', async () => {
    const judged = async (extra: Record<string, unknown>, body: Record<string, unknown> = { narrowbandCapable: true }) => {
      const res = await fetch(`${baseUrl}/planner/verdict`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ ...item, band: null, ...extra }], observerLat: 40.7128, observerLon: -74.006, moonIllumination: 60, timeZone: 'UTC', ...body }),
      });
      expect(res.status).toBe(200);
      return (await res.json()).data[0].moon;
    };
    expect(await judged({ objectId: 'NGC7380' })).toMatchObject({ verdict: 'ok', band: 'narrowband' });
    expect(await judged({ objectId: 'M31' })).toMatchObject({ verdict: 'caution', band: 'broadband' });
    expect(await judged({ objectId: 'NGC7380', band: 'broadband' })).toMatchObject({ verdict: 'caution', band: 'broadband' });
    expect(await judged({ objectId: 'NGC7380' }, { narrowbandCapable: false })).toMatchObject({ band: 'broadband' });
    // No Gear and no telescope that shoots narrowband: nothing is assumed.
    expect(await judged({ objectId: 'NGC7380' }, {})).toMatchObject({ band: 'broadband' });
  });

  it('checks a narrowband block against the narrowband tolerance', async () => {
    expect(await verdict('narrowband')).toMatchObject({ verdict: 'ok', band: 'narrowband', threshold: 30 });
  });
});

describe('POST /planner/plan — favorGoals', () => {
  const h = (hours: number) => hours * 3600;
  const done = { ...baseTarget, id: 'ngc0002', goals: [{ filter: 'L', goalSec: h(5), remainingSec: 0 }] };
  const project = { ...baseTarget, id: 'ngc0003', ra: 13, goals: [{ filter: 'D2', goalSec: h(20), remainingSec: h(12) }, { filter: null, goalSec: h(2), remainingSec: h(1) }] };

  async function plan(body: Record<string, unknown>) {
    const res = await fetch(`${baseUrl}/planner/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...planRequestBody(baseTarget), targets: [done, project], maxObjects: 2, ...body }),
    });
    expect(res.status).toBe(200);
    return res.json();
  }

  it('drops finished objects, picks the filter, and reports both', async () => {
    const body = await plan({ favorGoals: true });
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({ target: { id: 'ngc0003' }, filter: 'D2', filterRemainingSec: h(12), filterBand: 'narrowband' });
    expect(body.meta.goals).toEqual({ requested: true, complete: [{ id: 'ngc0002', name: baseTarget.name }] });
  });

  it('ignores goals when the switch is off', async () => {
    const body = await plan({});
    expect(body.data).toHaveLength(2);
    expect(body.data.every((b: Record<string, unknown>) => !('filter' in b))).toBe(true);
    expect(body.meta.goals).toEqual({ requested: false, complete: [] });
  });
});

describe('POST /planner/plan — preferences (Settings → Planner, sent by the web only)', () => {
  const h = (hours: number) => hours * 3600;
  const post = (body: Record<string, unknown>) => fetch(`${baseUrl}/planner/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...planRequestBody(baseTarget), ...body }),
  });

  it('accepts them, and a request without them as before', async () => {
    expect((await post({ preferences: { goalWeight: 'strong', moonTolerance: 'strict', avoidMeridian: true } })).status).toBe(200);
    expect((await post({ preferences: {} })).status).toBe(200);
  });

  it('refuses a value it does not know', async () => {
    expect((await post({ preferences: { moonTolerance: 'ignore' } })).status).toBe(422);
  });

  it('applies them: a filter whose stack is clean counts as done only when goals are judged by signal-to-noise', async () => {
    const clean = { ...baseTarget, goals: [{ filter: 'Ha', goalSec: h(10), remainingSec: h(6), snrHoursLeft: 0 }] };
    const byTime = await (await post({ targets: [clean], favorGoals: true })).json();
    const bySnr = await (await post({ targets: [clean], favorGoals: true, preferences: { goalsBy: 'snr' } })).json();
    expect(byTime.data).toHaveLength(1);
    expect(bySnr.data).toHaveLength(0);
    expect(bySnr.meta.goals.complete.map((t: { id: string }) => t.id)).toEqual([baseTarget.id]);
  });
});

describe('GET /planner/curve/:objectId', () => {
  // A telescope run names its target as the user picked it, so the Control page asks by common name.
  it('resolves a common name as well as a catalog id', async () => {
    const byName = await fetch(`${baseUrl}/planner/curve/${encodeURIComponent('Horsehead Nebula')}?lat=40&lon=-74`);
    const byId = await fetch(`${baseUrl}/planner/curve/IC434?lat=40&lon=-74`);
    expect(byName.status).toBe(200);
    expect(byId.status).toBe(200);
    const [a, b] = [await byName.json(), await byId.json()];
    expect(a.data.entry.id).toBe('IC434');
    expect(a.data.curve.length).toBe(b.data.curve.length);
  });

  // The curve spans sunset to sunrise; astronomical dark sits inside it, so a client can leave twilight out of "up tonight".
  it('sends astronomical dark inside the sunset-to-sunrise window', async () => {
    const res = await fetch(`${baseUrl}/planner/curve/IC434?lat=40&lon=-74`);
    const { data } = await res.json();
    const [nightStart, nightEnd, darkStart, darkEnd] = [data.nightStart, data.nightEnd, data.darkStart, data.darkEnd].map(Date.parse);
    expect(darkStart).toBeGreaterThan(nightStart);
    expect(darkEnd).toBeLessThan(nightEnd);
  });

  it('still answers 404 for something that is neither', async () => {
    const res = await fetch(`${baseUrl}/planner/curve/${encodeURIComponent('Not An Object')}?lat=40&lon=-74`);
    expect(res.status).toBe(404);
  });
});

describe('POST /planner/plan — the telescope that will shoot', () => {
  const SCOPE = 'plan-scope';

  async function plan(body: Record<string, unknown>) {
    const res = await fetch(`${baseUrl}/planner/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...planRequestBody(baseTarget), ...body }),
    });
    return { status: res.status, body: await res.json() };
  }

  it("decides narrowband from the telescope's own filters and says which telescope it planned for", async () => {
    const { default: db } = await import('../../server/lib/db');
    db.prepare(`INSERT OR IGNORE INTO telescopeProfiles (id, name, createdAt) VALUES (?, ?, '2026-01-01')`).run(SCOPE, SCOPE);
    const { setRig } = await import('../../server/lib/telescopeRig');
    setRig(SCOPE, { sensorType: 'mono', filters: ['L', 'R', 'G', 'B'] });
    let res = await plan({ telescopeId: SCOPE });
    expect(res.status).toBe(200);
    expect(res.body.meta).toMatchObject({ narrowbandCapable: false, telescopeId: SCOPE });
    setRig(SCOPE, { sensorType: 'mono', filters: ['L', 'Ha', 'OIII'] });
    res = await plan({ telescopeId: SCOPE });
    expect(res.body.meta).toMatchObject({ narrowbandCapable: true, telescopeId: SCOPE });
  });

  it('plans as before for an unknown telescope, and accepts a frame fit on each target', async () => {
    const res = await plan({ telescopeId: 'no-such-scope', targets: [{ ...baseTarget, frameFit: 'tiny' }] });
    expect(res.status).toBe(200);
    expect(res.body.meta.telescopeId).toBeNull();
  });

  it('refuses a frame fit it does not know', async () => {
    const res = await plan({ targets: [{ ...baseTarget, frameFit: 'huge' }] });
    expect(res.status).toBe(422);
  });
});
