import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

/**
 * The site's sky over the nights: the sky background frame analysis measured on each sub,
 * night by night, per setup, against the setup's darkest moonless night.
 */

vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const root = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-sky-trend-'));
  _fs.mkdirSync(_path.join(root, 'data'), { recursive: true });
  _fs.mkdirSync(_path.join(root, 'library'), { recursive: true });
  process.env.DATA_DIR = _path.join(root, 'data');
  process.env.LIBRARY_DIR = _path.join(root, 'library');
});

import { SkyTrendResponseSchema } from '../../server/lib/skyTrendSchemas';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { libraryRouter } from '../../server/routes/library';
import db from '../../server/lib/db';
import { FRAME_METRICS_VERSION, measureSyntheticGrid } from '../../server/lib/frameAnalysis/measure';
import { bumpFrameAnalysisCache } from '../../server/lib/frameAnalysis/cache';
import { createSite, setActiveSite, updateSite, listSites, getDefaultSite } from '../../server/lib/observingSites';
import { judgeSkyFrame, skyTrendOf, type SkyFrame } from '../../server/lib/frameAnalysis/skyTrend';

// The neutral test site in central France.
const SITE = { latitude: 45.5, longitude: 1.5 };
const trendOf = (frames: SkyFrame[]) => skyTrendOf(frames.map(f => judgeSkyFrame(f, SITE)));

/** A frame of the night `night` taken at `utc`, with this sky. */
function frame(night: string, utc: string, value: number, over: Partial<SkyFrame> = {}): SkyFrame {
  return {
    night,
    at: Date.parse(utc),
    camera: 'ZWO ASI585MC Air',
    focal: 605,
    filter: 'H',
    gain: 200,
    binning: 2,
    sky: { aduPerSecond: value * 100, electronsPerSecond: value * 4, electronsPerSecondPerArcsec2: value, darkLevel: 1000, darkBundle: 'b' },
    ra: null,
    dec: null,
    ...over,
  };
}
const night = (date: string, utc: string, value: number, n = 4, over: Partial<SkyFrame> = {}) =>
  Array.from({ length: n }, (_, i) => frame(date, utc.replace(/:00Z$/, `:${String(i * 5).padStart(2, '0')}Z`), value, over));

// 12 October 2026: a two-day-old Moon, set long before the frames. 26 September 2026: full Moon, up all night.
const MOONLESS = ['2026-10-12', '2026-10-12T22:30:00Z'] as const;
const FULL_MOON = ['2026-09-26', '2026-09-26T22:30:00Z'] as const;

describe('skyTrendOf', () => {
  it('tells moonless nights from Moon-lit ones and measures each against the darkest moonless night', () => {
    const t = trendOf([
      ...night(MOONLESS[0], MOONLESS[1], 0.016),
      ...night('2026-10-14', '2026-10-14T22:30:00Z', 0.0201),
      ...night(FULL_MOON[0], FULL_MOON[1], 0.12),
    ]);
    expect(t.setups).toHaveLength(1);
    const s = t.setups[0];
    expect(s.unit).toBe('e/s/arcsec2');
    expect(s.gain).toBeNull();
    expect(s.darkest).toEqual({ night: '2026-10-12', value: 0.016 });
    expect(s.nights.map(n => [n.night, n.moonless, n.magnitudesBrighter])).toEqual([
      ['2026-09-26', false, 2.19],
      ['2026-10-12', true, 0],
      ['2026-10-14', true, 0.25],
    ]);
    const full = s.nights[0];
    expect(full.moonUp).toBe(1);
    expect(full.moonIllumination).toBeGreaterThan(0.95);
    expect(full.moonlessFrames).toBe(0);
    expect(t.nights).toBe(3);
    expect(t.frames).toBe(12);
  });

  it('keeps a setup apart per camera, telescope and filter; gains merge in electrons, not in ADU', () => {
    const adu = (gain: number) => ({ gain, sky: { aduPerSecond: 3, electronsPerSecond: null, electronsPerSecondPerArcsec2: null, darkLevel: 1, darkBundle: 'b' } });
    const t = trendOf([
      ...night(MOONLESS[0], MOONLESS[1], 0.016, 4, { gain: 100 }),
      ...night(MOONLESS[0], MOONLESS[1], 0.017, 4, { gain: 200 }),
      ...night(MOONLESS[0], MOONLESS[1], 0.01, 4, { filter: 'SII' }),
      ...night(MOONLESS[0], MOONLESS[1], 0.02, 4, { focal: 1000 }),
      ...night(MOONLESS[0], MOONLESS[1], 0, 4, adu(100)),
      ...night(MOONLESS[0], MOONLESS[1], 0, 4, adu(200)),
    ]);
    expect(t.setups.map(s => [s.filter, s.focal, s.unit, s.gain, s.nights[0].frames]).sort()).toEqual([
      ['H', 1000, 'e/s/arcsec2', null, 4],
      ['H', 605, 'adu/s', 100, 4],
      ['H', 605, 'adu/s', 200, 4],
      ['H', 605, 'e/s/arcsec2', null, 8],
      ['SII', 605, 'e/s/arcsec2', null, 4],
    ]);
  });

  it('counts a low target, twilight or a frame without a time as not moonless', () => {
    const low = trendOf(night(MOONLESS[0], MOONLESS[1], 0.016, 4, { ra: 0, dec: -60 })).setups[0].nights[0];
    expect(low.moonless).toBe(false);
    expect(low.targetAltitude).toBeLessThan(30);
    const dusk = trendOf(night('2026-10-12', '2026-10-12T17:30:00Z', 0.03)).setups[0].nights[0];
    expect(dusk.moonless).toBe(false);
    const untimed = trendOf(night(MOONLESS[0], MOONLESS[1], 0.016, 4, { at: null })).setups[0];
    expect(untimed.nights[0].moonless).toBe(false);
    expect(untimed.darkest).toBeNull();
    expect(untimed.nights[0].magnitudesBrighter).toBeNull();
  });

  it('gives a trend only for moonless nights spread over about a year', () => {
    // A day after each new Moon of 2026, near local midnight: moonless all year round.
    const dates = ['2026-01-19', '2026-02-18', '2026-03-20', '2026-04-18', '2026-05-17', '2026-06-16', '2026-07-15',
      '2026-08-13', '2026-09-12', '2026-10-11', '2026-11-10', '2026-12-10', '2027-01-08'];
    // The sky brightens by 0.3 mag over the year.
    const frames = dates.flatMap((d, i) => night(d, `${d}T23:50:00Z`, 0.016 * 10 ** (0.4 * 0.3 * i / (dates.length - 1))));
    const s = trendOf(frames).setups[0];
    expect(s.nights.every(n => n.moonless)).toBe(true);
    expect(s.trend?.nights).toBe(13);
    expect(s.trend?.magnitudesPerYear).toBeGreaterThan(0.28);
    expect(s.trend?.magnitudesPerYear).toBeLessThan(0.36);
    // The first six months alone are too short: the season would pass for a trend.
    expect(trendOf(frames.filter(f => f.night < '2026-07-01')).setups[0].trend).toBeNull();
  });

  it('has nothing to say without frames', () => {
    expect(trendOf([])).toEqual({ setups: [], frames: 0, nights: 0 });
  });
});

describe('GET /sky-background', () => {
  let server: http.Server;
  let base: string;

  beforeAll(async () => {
    const synthetic = () => {
      const w = 64, h = 48;
      return measureSyntheticGrid(new Float32Array(w * h).fill(1000), w, h);
    };
    const insertFile = db.prepare(`INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, captureDate, captureTime, bytes, importedAt)
      VALUES ('M42', ?, ?, ?, 'sub', ?, ?, 1, '2026-12-01T00:00:00Z')`);
    const insertMetrics = db.prepare('INSERT INTO frameMetrics (relPath, size, mtimeMs, version, metricsJson, measuredAt) VALUES (?, 1, 1, ?, ?, ?)');
    for (const [date, time, value] of [['2026-10-12', '003000', 0.016], ['2026-10-13', '003000', 0.02]] as const) {
      for (let i = 0; i < 4; i++) {
        const name = `Light_M 42_180.0s_Bin2_H_gain200_${date.replace(/-/g, '')}-${time.slice(0, 4)}${String(i * 10).padStart(2, '0')}.fit`;
        const rel = `M42/${name}`;
        // The capture date and time on the site's clock: past midnight, so the night is the evening before.
        insertFile.run(rel, name, name, date, `${time.slice(0, 4)}${String(i * 10).padStart(2, '0')}`);
        const metrics = { ...synthetic(), rig: { camera: 'ZWO ASI585MC Air', focal: 605, scale: 2 },
          sensor: { exposureSec: 180, electronsPerAdu: 1, gain: 200, offset: 15, temperatureC: -8, aduStep: 4, binning: 2 },
          sky: { aduPerSecond: 1, electronsPerSecond: 0.1, electronsPerSecondPerArcsec2: value, darkLevel: 1000, darkBundle: 'b' } };
        insertMetrics.run(rel, FRAME_METRICS_VERSION, JSON.stringify(metrics), new Date().toISOString());
      }
    }
    // The same evening 500 km away, a kilometer away, and a night the user tagged with another site.
    const insertNight = db.prepare('INSERT OR REPLACE INTO librarySessions (objectId, date, siteId, lat, lon, coordsResolved) VALUES (?, ?, ?, ?, ?, 1)');
    const insertObject = db.prepare("INSERT OR IGNORE INTO libraryObjects (objectId, folderName, lastImport) VALUES (?, ?, '2026-12-01T00:00:00Z')");
    for (const id of ['M42', 'M31', 'M33', 'M45', 'Moon']) insertObject.run(id, id);
    const shot = (objectId: string, value: number) => {
      const name = `Light_${objectId}_180.0s_Bin2_H_gain200_20261015-003000.fit`;
      insertFile.run(`${objectId}/${name}`, name, name, '2026-10-15', '003000');
      db.prepare('UPDATE libraryFiles SET objectId = ? WHERE relPath = ?').run(objectId, `${objectId}/${name}`);
      insertMetrics.run(`${objectId}/${name}`, FRAME_METRICS_VERSION, JSON.stringify({ ...synthetic(), rig: { camera: 'ZWO ASI585MC Air', focal: 605, scale: 2 },
        sensor: { exposureSec: 180, electronsPerAdu: 1, gain: 200, offset: 15, temperatureC: -8, aduStep: 4, binning: 2 },
        sky: { aduPerSecond: 1, electronsPerSecond: 0.1, electronsPerSecondPerArcsec2: value, darkLevel: 1000, darkBundle: 'b' } }), new Date().toISOString());
    };
    shot('M31', 0.5); insertNight.run('M31', '2026-10-14', null, 50, 1.5);
    shot('M33', 0.03); insertNight.run('M33', '2026-10-14', null, 45.51, 1.5);
    // The default site gets its place first: the first located site fills the empty one made at first start.
    updateSite(getDefaultSite().id, { latitude: SITE.latitude, longitude: SITE.longitude, timezone: 'Europe/Paris' });
    const away = createSite({ name: 'Away', latitude: 40, longitude: 10, timezone: 'Europe/Rome' });
    shot('M45', 0.6); insertNight.run('M45', '2026-10-14', away.id, 45.5, 1.5);
    shot('Moon', 0.9);

    // A frame without a sky value is left out.
    insertFile.run('M42/Light_M 42_180.0s_Bin2_H_gain200_20261012-010000.fit', 'Light_M 42_180.0s_Bin2_H_gain200_20261012-010000.fit',
      'x', '2026-10-12', '010000');
    insertMetrics.run('M42/Light_M 42_180.0s_Bin2_H_gain200_20261012-010000.fit', FRAME_METRICS_VERSION, JSON.stringify(synthetic()), new Date().toISOString());
    bumpFrameAnalysisCache();

    const app = express();
    app.use(express.json());
    app.use(apiEnvelope);
    app.use((req, _res, next) => { req.id = 't'; req.userRole = 'admin'; next(); });
    app.use('/', libraryRouter);
    server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
  });

  it('says when there is no such site, and when a site has no position', async () => {
    expect((await fetch(`${base}/sky-background?siteId=gone`)).status).toBe(404);
    const nowhere = createSite({ name: 'Nowhere', latitude: null, longitude: null });
    const res = await fetch(`${base}/sky-background?siteId=${nowhere.id}`);
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('NO_SITE');
  });

  it('answers the sky by night for the site, without its position, and leaves out nights shot elsewhere', async () => {
    // Nights with no place of their own belong to the default site, so that is the one asked for.
    const site = updateSite(getDefaultSite().id, { latitude: SITE.latitude, longitude: SITE.longitude, timezone: 'Europe/Paris' })!;
    setActiveSite(site.id);
    const ask = async (id?: string) => (await fetch(`${base}/sky-background${id ? `?siteId=${encodeURIComponent(id)}` : ''}`)).json();
    const body = await ask();
    expect(SkyTrendResponseSchema.strict().safeParse(body.data).error).toBeUndefined();
    expect(body.data.setups).toHaveLength(1);
    const s = body.data.setups[0];
    expect(s.nights.map((n: { night: string; frames: number; magnitudesBrighter: number }) => [n.night, n.frames, n.magnitudesBrighter])).toEqual([
      ['2026-10-11', 4, 0],
      ['2026-10-12', 4, 0.24],
      ['2026-10-14', 1, 0.68], // M33 only: a kilometer away is the same sky; M31, M45 and the Moon are not in it.
    ]);
    const text = JSON.stringify(body);
    expect(text).not.toContain('45.5');
    expect(text).not.toContain('latitude');

    const away = await ask(listSites().find(x => x.name === 'Away')!.id);
    expect(away.data.setups[0].nights.map((n: { night: string }) => n.night)).toEqual(['2026-10-14']);

    // Moving a night to another site shows at once, although no file changed.
    db.prepare("UPDATE librarySessions SET lat = 50 WHERE objectId = 'M33'").run();
    expect((await ask()).data.setups[0].nights).toHaveLength(2);
  });
});
