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
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-rig-tonight-test-'));
  _process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { exploreRouter } from '../../server/routes/explore';
import { getPlannerCatalog } from '../../server/lib/dsoCatalog';
import { altAz } from '../../server/lib/astroCalc';
import { getTonightIndex, type ExploreSiteContext } from '../../server/lib/explore/visibility';
import { meridianTransit, rankRigTonight, type RigProfile, type RigTonightInput } from '../../server/lib/explore/rigTonight';
import { fovFromOptics } from '../../server/lib/explore/fit';
import { createProfile } from '../../server/lib/telescopes';
import { addOpticalConfig } from '../../server/lib/telescopeOpticalConfigs';
import { setRig } from '../../server/lib/telescopeRig';

// A mid-northern site, and an autumn night's dark window.
const SITE: ExploreSiteContext = { siteKey: 'test', lat: 45, lon: 5, minAlt: 25 };
const START = new Date('2026-10-15T18:30:00Z');
const END = new Date('2026-10-16T04:30:00Z');
const tonight = getTonightIndex(SITE, START, END);

const S50 = { widthDeg: 1.28, heightDeg: 0.73 };
const WIDE = fovFromOptics(250, 23.5, 15.7); // a 250 mm refractor on an APS-C sensor
const LONG = fovFromOptics(2000, 23.5, 15.7); // a 2 m focal length

function rig(over: Partial<RigProfile> = {}): RigProfile {
  return { fov: S50, narrowbandCapable: false, flipPauseMinutes: null, filters: [], ...over };
}

function input(over: Partial<RigTonightInput> = {}): RigTonightInput {
  return {
    entries: getPlannerCatalog(),
    site: SITE,
    tonight,
    moonIllumination: 10,
    rig: rig(),
    goalsLeft: new Map(),
    nightsWithRig: new Map(),
    limit: 12,
    ...over,
  };
}

describe('rankRigTonight', () => {
  it('only suggests what one frame of this rig holds well', () => {
    const picks = rankRigTonight(input());
    expect(picks.length).toBeGreaterThan(0);
    for (const p of picks) expect(['fits', 'tight']).toContain(p.reason.fit?.tag);
  });

  it('changes with the optical configuration', () => {
    const wide = rankRigTonight(input({ rig: rig({ fov: WIDE }) })).map(p => p.entry.id);
    const long = rankRigTonight(input({ rig: rig({ fov: LONG }) })).map(p => p.entry.id);
    expect(wide).not.toEqual(long);
    // Andromeda fills a wide field, and needs a mosaic at 2 m.
    expect(wide).toContain('M31');
    expect(long).not.toContain('M31');
  });

  it('keeps targets that stay up long enough, and nothing the Moon would wreck', () => {
    for (const p of rankRigTonight(input({ moonIllumination: 95 }))) {
      expect(p.reason.usableHours).toBeGreaterThanOrEqual(2);
      expect(p.reason.moonVerdict).not.toBe('warning');
    }
  });

  it('shoots emission targets through narrowband only on a rig that can', () => {
    const wide = { fov: WIDE, filters: ['L-eXtreme', 'UV/IR'] };
    const nb = rankRigTonight(input({ moonIllumination: 90, rig: rig({ ...wide, narrowbandCapable: true }) }));
    const bb = rankRigTonight(input({ moonIllumination: 90, rig: rig({ ...wide, narrowbandCapable: false }) }));
    const narrow = nb.filter(p => p.reason.band === 'narrowband');
    expect(narrow.length).toBeGreaterThan(0);
    expect(narrow[0].reason.filters).toEqual(['L-eXtreme']);
    expect(bb.every(p => p.reason.band === 'broadband')).toBe(true);
  });

  it('puts objects in progress first when they fit, with the goal they serve', () => {
    const base = rankRigTonight(input({ rig: rig({ fov: WIDE }) }));
    const last = base[base.length - 1].entry.id;
    const picks = rankRigTonight(input({
      rig: rig({ fov: WIDE }),
      goalsLeft: new Map([[last, [{ filter: 'R', remainingSec: 7200 }, { filter: 'G', remainingSec: 3600 }]]]),
    }));
    expect(picks[0].entry.id).toBe(last);
    expect(picks[0].reason.inProgress).toBe(true);
    expect(picks[0].reason.goal).toEqual({ filter: 'R', remainingSec: 7200 });
  });

  it('does not serve a narrowband goal on a rig that cannot shoot it', () => {
    const base = rankRigTonight(input({ rig: rig({ fov: WIDE }) }));
    const id = base[base.length - 1].entry.id;
    const picks = rankRigTonight(input({
      rig: rig({ fov: WIDE, narrowbandCapable: false }),
      goalsLeft: new Map([[id, [{ filter: 'Ha', remainingSec: 7200 }]]]),
    }));
    const pick = picks.find(p => p.entry.id === id);
    expect(pick?.reason.inProgress ?? false).toBe(false);
    expect(pick?.reason.goal ?? null).toBeNull();
  });

  it('leaves out an object with goals left whose field does not hold it', () => {
    const picks = rankRigTonight(input({
      rig: rig({ fov: LONG }),
      goalsLeft: new Map([['M31', [{ filter: null, remainingSec: 7200 }]]]),
    }));
    expect(picks.map(p => p.entry.id)).not.toContain('M31');
  });

  it('takes the flip pause off for a rig that flips', () => {
    const still = rankRigTonight(input({ rig: rig({ fov: WIDE }) }));
    const flips = rankRigTonight(input({ rig: rig({ fov: WIDE, flipPauseMinutes: 30 }) }));
    const flipped = flips.find(p => p.reason.flip);
    expect(flipped).toBeDefined();
    expect(flipped!.reason.flip!.pauseMinutes).toBe(30);
    const same = still.find(p => p.entry.id === flipped!.entry.id);
    if (same) expect(same.reason.usableHours - flipped!.reason.usableHours).toBeCloseTo(0.5, 1);
    expect(still.every(p => p.reason.flip === null)).toBe(true);
  });

  it('offers a mosaic only to someone whose framing preference is mosaics', () => {
    const tags = (framing: 'normal' | 'mosaics') =>
      rankRigTonight(input({ limit: 500, rig: rig({ fov: LONG }), preferences: { framing } })).map(p => p.reason.fit?.tag);
    expect(tags('normal')).not.toContain('mosaic');
    expect(tags('mosaics')).toContain('mosaic');
  });
});

describe('meridianTransit', () => {
  it('finds the moment an object crosses the meridian, due south from the north', () => {
    const at = meridianTransit(22.0, SITE.lon, START, END);
    expect(at).not.toBeNull();
    expect(altAz(22.0, 30, SITE.lat, SITE.lon, at!).az).toBeCloseTo(180, 0);
  });

  it('is null when the crossing is outside the window', () => {
    // An object six hours past the meridian at the start, over a two-hour window.
    const at = meridianTransit(22.0, SITE.lon, START, END)!;
    const after = new Date(at.getTime() + 60_000);
    expect(meridianTransit(22.0, SITE.lon, after, new Date(after.getTime() + 2 * 3_600_000))).toBeNull();
  });
});

describe('GET /rig-tonight', () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use(apiEnvelope);
    app.use((req, _res, next) => { req.id = 'test'; req.userId = 'u'; req.userRole = 'admin'; next(); });
    app.use('/', exploreRouter);
    server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  });

  async function get(path: string) {
    const r = await fetch(`${baseUrl}${path}`);
    const body = await r.json() as { data: {
      telescope: { id: string; configId: string | null; fov: { widthDeg: number } | null; flipPauseMinutes: number | null; password?: string };
      configs: { id: string; name: string }[];
      results: { id: string; fit: { tag: string } | null; rig: { fit: { tag: string } | null } }[];
    } };
    return { status: r.status, data: body.data };
  }

  it('asks for a telescope, and says when it does not know it', async () => {
    expect((await get('/rig-tonight?lat=45&lon=5')).status).toBe(422);
    expect((await get('/rig-tonight?lat=45&lon=5&telescopeId=nope')).status).toBe(404);
  });

  it('follows the optical configuration asked for, and never returns the profile\'s credentials', async () => {
    const scope = createProfile({ name: 'Refractor', kind: 'asiair', password: 'secret' });
    const native = addOpticalConfig(scope.id, { name: 'Native', focalLengthMm: 2000, sensorWidthMm: 23.5, sensorHeightMm: 15.7 });
    const reduced = addOpticalConfig(scope.id, { name: 'Reducer', focalLengthMm: 250, sensorWidthMm: 23.5, sensorHeightMm: 15.7 });
    setRig(scope.id, { filters: ['L-eXtreme'], mount: 'equatorial', flipPauseMinutes: 15 });

    const a = await get(`/rig-tonight?lat=45&lon=5&date=2026-10-15&telescopeId=${scope.id}&configId=${native.id}`);
    const b = await get(`/rig-tonight?lat=45&lon=5&date=2026-10-15&telescopeId=${scope.id}&configId=${reduced.id}`);
    expect(a.status).toBe(200);
    expect(a.data.telescope.configId).toBe(native.id);
    expect(b.data.telescope.configId).toBe(reduced.id);
    expect(a.data.configs.map(c => c.name)).toEqual(['Native', 'Reducer']);
    expect(a.data.telescope.flipPauseMinutes).toBe(15);
    expect(a.data.telescope.password).toBeUndefined();
    expect(JSON.stringify(a.data)).not.toContain('secret');
    expect(a.data.results.map(r => r.id)).not.toEqual(b.data.results.map(r => r.id));
    for (const r of b.data.results) expect(r.fit?.tag).toBe(r.rig.fit?.tag);
  });
});
