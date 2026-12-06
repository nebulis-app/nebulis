import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-skydome-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

// The route reads the real catalog; the library, the wishlist and the telescope log are the user's, so they are
// stood in for here.
const fixtures = vi.hoisted(() => ({
  library: [] as Array<Record<string, unknown>>,
  wishlist: [] as Array<{ objectId: string; name: string; type: string }>,
}));
vi.mock('../../server/lib/localLibrary.js', () => ({ getLocalObjects: () => fixtures.library }));
vi.mock('../../server/lib/wishlist.js', () => ({ getAll: () => fixtures.wishlist }));
vi.mock('../../server/lib/seestar/scopeImagedTargets.js', () => ({ loadScopeImagedIds: () => new Set<string>() }));

import fs from 'fs';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { catalogRouter } from '../../server/routes/catalog';
import { buildSkyDome, clearSkyDomeCache, SKY_DOME_DEFAULT_MAGNITUDE, type SkyDomePayload } from '../../server/lib/skyDome';
import type { DsoEntry } from '../../server/lib/dsoCatalog';

const entry = (id: string, magnitude: number | null, extra: Partial<DsoEntry> = {}): DsoEntry => ({
  id, ngcName: id, name: `${id} name`, type: 'Galaxy', typeCode: 'G', constellation: 'Andromeda',
  ra: 1, dec: 40, magnitude, majorAxisArcmin: 5, commonNames: [], messier: null, ...extra,
});

describe('buildSkyDome', () => {
  const catalog = [
    entry('M31', 3.4),
    entry('NGC891', 9.9),
    entry('NGC7331', 9.5),
    entry('NGC9999', 14.2),           // too faint for the catalog layer
    entry('UGC1234', 15.1),           // too faint, but on the wishlist
    entry('IC1396', null, { majorAxisArcmin: 170, type: 'Emission Nebula', typeCode: 'HII' }),
    entry('IC9998', null, { majorAxisArcmin: 2 }),
  ];

  const build = (over: Partial<Parameters<typeof buildSkyDome>[0]> = {}) => buildSkyDome({
    catalog,
    library: [],
    wishlist: [],
    scopeImaged: new Set(),
    magnitudeLimit: SKY_DOME_DEFAULT_MAGNITUDE,
    ...over,
  });
  const byId = (p: SkyDomePayload) => new Map(p.objects.map(o => [o.id, o]));

  it('keeps the catalog to the magnitude limit, and big nebulae that carry no magnitude', () => {
    const ids = build().objects.map(o => o.id).sort();
    expect(ids).toEqual(['IC1396', 'M31', 'NGC7331', 'NGC891']);
    expect(build({ magnitudeLimit: 5 }).objects.map(o => o.id).sort()).toEqual(['IC1396', 'M31']);
  });

  it('always includes imaged and wishlisted objects, whatever their magnitude', () => {
    const p = build({
      library: [{ id: 'NGC9999', catalogId: 'NGC9999', name: 'Faint one', type: 'Galaxy', hasThumbnail: true }],
      wishlist: [{ objectId: 'UGC1234', name: 'Fainter', type: 'Galaxy' }],
    });
    const got = byId(p);
    expect(got.get('NGC9999')?.status).toBe('imaged');
    expect(got.get('UGC1234')?.status).toBe('wishlist');
    expect(p.counts).toEqual({ imaged: 1, wishlist: 1, catalog: 4 });
  });

  it('matches the library by designation, folds variants into one point and links the primary with its thumbnail', () => {
    const p = build({
      library: [
        { id: 'M31_Mosaic', catalogId: 'M31', name: 'Andromeda', type: 'Galaxy' },
        { id: 'M31', catalogId: 'M31', name: 'Andromeda', type: 'Galaxy' },
        // Captured under an alias: NGC224 is M31.
        { id: 'NGC224', catalogId: 'NGC224', name: 'Andromeda', type: 'Galaxy' },
      ],
    });
    const m31 = p.objects.filter(o => o.id === 'M31');
    expect(m31).toHaveLength(1);
    expect(m31[0]).toMatchObject({ status: 'imaged', libraryObjectId: 'M31', thumbnailUrl: '/api/library/objects/M31/thumbnail?w=96&h=96' });
  });

  it('says imaged rather than wishlist for an object that is both', () => {
    const p = build({
      library: [{ id: 'NGC891', catalogId: 'NGC891', name: 'Silver Sliver', type: 'Galaxy' }],
      wishlist: [{ objectId: 'NGC891', name: 'Silver Sliver', type: 'Galaxy' }, { objectId: 'NGC7331', name: 'Deer Lick', type: 'Galaxy' }],
    });
    expect(byId(p).get('NGC891')?.status).toBe('imaged');
    expect(byId(p).get('NGC7331')?.status).toBe('wishlist');
    expect(byId(p).get('NGC7331')?.thumbnailUrl).toBeNull();
  });

  it('counts what the telescope imaged before it was synced', () => {
    expect(byId(build({ scopeImaged: new Set(['NGC7331']) })).get('NGC7331')?.status).toBe('imaged');
  });

  it('places a library object the catalog does not list from its own coordinates, and skips what moves', () => {
    const p = build({
      library: [
        { id: 'MyField', catalogId: 'MyField', name: 'My field', type: 'Other', ra: '05h 35m 17.3s', dec: '-05° 23′ 28″' },
        { id: 'NoCoords', catalogId: 'NoCoords', name: 'Nowhere', type: 'Other' },
        { id: 'C2023A3', catalogId: 'C2023A3', name: 'Tsuchinshan-ATLAS', type: 'Comet', ra: '1.0', dec: '1.0' },
        { id: 'Jupiter', catalogId: 'jupiter', name: 'Jupiter', type: 'Planet', ra: '1.0', dec: '1.0' },
      ],
    });
    const mine = byId(p).get('MyField');
    expect(mine?.status).toBe('imaged');
    expect(mine?.ra).toBeCloseTo(5 + 35 / 60 + 17.3 / 3600, 6);
    expect(mine?.dec).toBeCloseTo(-(5 + 23 / 60 + 28 / 3600), 6);
    expect(byId(p).has('NoCoords')).toBe(false);
    expect(byId(p).has('C2023A3')).toBe(false);
    expect(byId(p).has('jupiter')).toBe(false);
  });

  it('finds a wishlisted object outside the planner catalog through the lookup', () => {
    const p = build({
      wishlist: [{ objectId: 'B33', name: 'Horsehead', type: 'Dark Nebula' }],
      lookup: id => (id === 'B33' ? entry('B33', null, { ra: 5.68, dec: -2.46 }) : undefined),
    });
    expect(byId(p).get('B33')).toMatchObject({ status: 'wishlist', ra: 5.68, dec: -2.46 });
  });
});

describe('GET /catalog/skydome', () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.use(apiEnvelope);
    app.use('/catalog', catalogRouter);
    server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  });

  beforeEach(() => {
    fixtures.library = [];
    fixtures.wishlist = [];
    clearSkyDomeCache();
  });

  async function get(query = ''): Promise<{ status: number; headers: Headers; body: { data: SkyDomePayload } }> {
    const res = await fetch(`${baseUrl}/catalog/skydome${query}`);
    return { status: res.status, headers: res.headers, body: await res.json() };
  }

  it('serves the real catalog to 11.5 by default, with statuses, and does not let the browser keep it', async () => {
    fixtures.library = [{ id: 'M42', catalogId: 'M42', name: 'Orion Nebula', type: 'Emission Nebula', hasThumbnail: true }];
    fixtures.wishlist = [{ objectId: 'NGC7000', name: 'North America Nebula', type: 'Emission Nebula' }];
    const { status, headers, body } = await get();
    expect(status).toBe(200);
    expect(headers.get('cache-control')).toBe('private, no-cache');
    const p = body.data;
    expect(p.magnitudeLimit).toBe(11.5);
    expect(p.objects.length).toBeGreaterThan(1000);
    expect(p.objects.every(o => o.status !== 'catalog' || o.magnitude == null || o.magnitude <= 11.5)).toBe(true);
    const m42 = p.objects.find(o => o.id === 'M42');
    expect(m42).toMatchObject({ status: 'imaged', libraryObjectId: 'M42' });
    expect(m42?.thumbnailUrl).toContain('/api/library/objects/M42/thumbnail');
    expect(p.objects.find(o => o.id === 'NGC7000')?.status).toBe('wishlist');
    expect(p.counts.imaged).toBe(1);
    expect(p.counts.wishlist).toBe(1);
    expect(p.counts.catalog).toBe(p.objects.length - 2);
  });

  it('honors a brighter limit and rejects one out of range', async () => {
    const all = (await get()).body.data;
    const bright = (await get('?magLimit=6')).body.data;
    expect(bright.magnitudeLimit).toBe(6);
    expect(bright.objects.length).toBeLessThan(all.objects.length / 2);
    expect(bright.objects.every(o => o.magnitude == null || o.magnitude <= 6)).toBe(true);
    expect((await get('?magLimit=40')).status).toBe(400);
    expect((await get('?magLimit=abc')).status).toBe(400);
  });

  it('reads an empty limit as the default and rounds a limit to half a magnitude', async () => {
    expect((await get('?magLimit=')).body.data.magnitudeLimit).toBe(11.5);
    expect((await get('?magLimit=9.3')).body.data.magnitudeLimit).toBe(9.5);
  });
});
