import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import db from '../../server/lib/db';
import { altAz } from '../../server/lib/astroCalc';
import { EPHEMERIS_DAYS } from '../../server/lib/horizons';
import { listPlanets, planetDiameterArcsec, planetEphemeris, planetsForNight } from '../../server/lib/planetPlanner';

const PARIS = { latitude: 48.85, longitude: 2.35 };

describe('planet ephemeris', () => {
  // Jupiter's opposition of 2026-01-10: up all night, highest around local midnight.
  const from = new Date('2026-01-09T12:00:00Z');

  it('gives hourly rows from the hour before, over the days asked, in the shape of a Horizons answer', () => {
    const rows = planetEphemeris('jupiter', PARIS, from, 2);
    expect(rows[0].t).toBe('2026-01-09T11:00:00.000Z');
    expect(rows).toHaveLength(2 * 24 + 2);
    for (let i = 1; i < rows.length; i++) expect(new Date(rows[i].t).getTime() - new Date(rows[i - 1].t).getTime()).toBe(3_600_000);
    expect(Object.keys(rows[0]).sort()).toEqual(['alt', 'az', 'dec', 'mag', 'ra', 't']);
    expect(rows[0].mag).toBeLessThan(-2);
  });

  it("agrees with the planner's own sky math: the elevation from its J2000 RA/Dec, within a degree", () => {
    // The row's elevation is apparent (to date, refraction); the planner's is J2000 without refraction, as for comets.
    for (const r of planetEphemeris('jupiter', PARIS, from, 1).filter(row => row.alt > 20)) {
      expect(Math.abs(altAz(r.ra, r.dec, PARIS.latitude, PARIS.longitude, new Date(r.t)).alt - r.alt)).toBeLessThan(1);
    }
  });

  it('puts Jupiter at opposition high in the south around midnight', () => {
    const rows = planetEphemeris('jupiter', PARIS, from, 1);
    const best = rows.reduce((a, b) => (b.alt > a.alt ? b : a));
    // Dec about +22.5°: a transit near 90 - 48.85 + 22.5.
    expect(best.alt).toBeGreaterThan(60);
    expect(best.alt).toBeLessThan(66);
    const hourUtc = new Date(best.t).getUTCHours();
    expect([22, 23, 0, 1]).toContain(hourUtc);
    expect(best.az).toBeGreaterThan(160);
    expect(best.az).toBeLessThan(200);
  });

  it('works out the apparent size from the distance', () => {
    // About 46.6″ at opposition, about 33″ at conjunction.
    expect(planetDiameterArcsec('jupiter', new Date('2026-01-10T00:00:00Z'))).toBeGreaterThan(45);
    expect(planetDiameterArcsec('jupiter', new Date('2026-01-10T00:00:00Z'))).toBeLessThan(48);
    expect(planetDiameterArcsec('jupiter', new Date('2026-07-29T00:00:00Z'))).toBeLessThan(35);
    expect(planetDiameterArcsec('neptune', new Date('2026-01-10T00:00:00Z'))).toBeLessThan(2.5);
  });
});

describe('the planets of a night', () => {
  const anchor = new Date('2026-01-09T12:00:00Z');
  /** Dark windows, 18:00 to 05:00 UTC, as the route builds them. */
  const windows = Array.from({ length: EPHEMERIS_DAYS - 1 }, (_, n) => ({
    start: new Date(Date.UTC(2026, 0, 9 + n, 18)),
    end: new Date(Date.UTC(2026, 0, 10 + n, 5)),
  }));
  const tonightTimeline = { start: new Date('2026-01-09T16:30:00Z'), end: new Date('2026-01-10T07:30:00Z') };
  const run = (minAlt: number) => planetsForNight({
    site: PARIS, anchor, windows, tonightTimeline, minAlt, wishlistIds: new Set(['Jupiter']), now: new Date('2026-01-09T21:00:00Z'),
  });

  it('lists the seven planets, Mercury outward', () => {
    expect(run(30).map(e => e.body.designation)).toEqual(['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune']);
  });

  it("makes Jupiter tonight's target at its best hour, with the night's rows for blocks at other times", () => {
    const jupiter = run(30).find(e => e.body.id === 'jupiter')!;
    expect(jupiter.target).toMatchObject({ id: 'Jupiter', type: 'Planet', typeCode: 'Planet', isInWishlist: true });
    expect(jupiter.target!.maxAlt).toBeGreaterThan(60);
    expect(jupiter.target!.maxAltTime).toBe(jupiter.nights[0].bestTime);
    expect(jupiter.target!.majorAxisArcmin).toBeCloseTo(jupiter.diameterArcsec / 60, 2);
    expect(jupiter.nights).toHaveLength(EPHEMERIS_DAYS - 1);
    expect(jupiter.nights.every(n => n.observable && n.moonVerdict === null)).toBe(true);
    expect(new Date(jupiter.tonight[0].t).getTime()).toBeGreaterThanOrEqual(tonightTimeline.start.getTime() - 3_600_000);
    expect(new Date(jupiter.tonight.at(-1)!.t).getTime()).toBeLessThanOrEqual(tonightTimeline.end.getTime() + 3_600_000);
  });

  it('gives no target to a planet under the floor all night, but still its nights', () => {
    // Mercury is at superior conjunction on 2026-01-21: nowhere near a dark sky.
    const mercury = run(30).find(e => e.body.id === 'mercury')!;
    expect(mercury.target).toBeNull();
    expect(mercury.nights.some(n => n.observable)).toBe(false);
    expect(mercury.diameterArcsec).toBeGreaterThan(0);
  });

  it('links a planet already in the library', () => {
    db.prepare("DELETE FROM libraryObjects WHERE objectId = 'Saturn'").run();
    db.prepare("INSERT INTO libraryObjects (objectId, folderName, lastImport, objectType) VALUES ('Saturn', 'Saturn', ?, 'Planet')").run(new Date().toISOString());
    try {
      expect(listPlanets().find(p => p.id === 'saturn')?.libraryObjectId).toBe('Saturn');
      expect(listPlanets().find(p => p.id === 'uranus')?.libraryObjectId).toBeNull();
    } finally {
      db.prepare("DELETE FROM libraryObjects WHERE objectId = 'Saturn'").run();
    }
  });
});

describe('GET /planner/planets', () => {
  let server: http.Server;
  let base: string;

  beforeAll(async () => {
    const { apiEnvelope } = await import('../../server/middleware/apiEnvelope');
    const { plannerRouter } = await import('../../server/routes/planner');
    const app = express();
    app.use(express.json());
    app.use(apiEnvelope);
    app.use((req, _res, next) => { req.userRole = 'admin'; next(); });
    app.use('/planner', plannerRouter);
    server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  beforeEach(() => {
    db.prepare("DELETE FROM libraryObjects WHERE objectId = 'Saturn'").run();
  });

  const get = async (query: string) => (await fetch(`${base}/planner/planets?${query}`)).json();

  it('answers for a place and a night, with every planet and its nights', async () => {
    const body = await get('lat=48.85&lon=2.35&date=2026-01-09&minAlt=30');
    expect(body.ok).toBe(true);
    expect(body.data.locationSet).toBe(true);
    expect(body.data.bodies).toHaveLength(7);
    const jupiter = body.data.bodies.find((b: { body: { id: string } }) => b.body.id === 'jupiter');
    expect(jupiter.status).toBe('ok');
    expect(jupiter.target.type).toBe('Planet');
    expect(jupiter.nights).toHaveLength(EPHEMERIS_DAYS - 1);
    expect(jupiter.tonight.length).toBeGreaterThan(10);
  });

  it('rejects a bad date', async () => {
    const body = await get('lat=48.85&lon=2.35&date=2026-13-40');
    expect(body.ok).toBe(false);
  });
});
