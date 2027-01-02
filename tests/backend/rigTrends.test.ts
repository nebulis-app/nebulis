import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';

/** A rig's trends across nights and its maintenance log. */
const TEST_DIRS = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const root = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-rig-trends-'));
  const data = _path.join(root, 'data');
  _fs.mkdirSync(data, { recursive: true });
  process.env.DATA_DIR = data;
  process.env.LIBRARY_DIR = _path.join(root, 'library');
  return { root };
});

import db from '../../server/lib/db';
import { createProfile, deleteProfile } from '../../server/lib/telescopes';
import { addOpticalConfig } from '../../server/lib/telescopeOpticalConfigs';
import { FRAME_METRICS_VERSION } from '../../server/lib/frameAnalysis/measure';
import { bumpFrameAnalysisCache } from '../../server/lib/frameAnalysis/service';
import { fitFocus, nightGuiding, rigTrends, temperatureFromDewPoint } from '../../server/lib/rigTrends';
import { addMaintenance, deleteMaintenance, listMaintenance, updateMaintenance } from '../../server/lib/telescopeMaintenance';
import { MaintenanceBodySchema, MaintenancePatchSchema } from '../../server/lib/telescopeMaintenanceSchemas';
import { addEvents, addSample, startSession, type LogSample } from '../../server/lib/seestar/scopeLogStore';

function metrics(focal: number, fwhm: number, elongation = 1.1) {
  return {
    width: 1920, height: 1080, starCount: 300, fwhm, elongation, orientation: null, background: 1000, noise: 10,
    gradient: 0.02, peakSNR: 40, signal: 9000, streak: null, saturatedFraction: 0, target: null, spots: [],
    rig: { camera: 'ZWO ASI585MC', focal, scale: 1.5 }, ra: null, dec: null,
  };
}

let n = 0;
function addFrames(telescopeId: string, night: string, count: number, focal: number, fwhm: number): void {
  const day = night.replace(/-/g, '');
  for (let i = 0; i < count; i++) {
    const name = `Light_M 42_60.0s_H_${day}-22${String(n++).padStart(4, '0')}.fit`;
    const rel = `M42/${name}`;
    db.prepare(`INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, captureDate, captureTime, bytes, importedAt, mtimeMs, telescopeId)
      VALUES ('M42', ?, ?, ?, 'sub', ?, '22:00:00', 10, ?, 0, ?)`).run(rel, name, name, night, new Date().toISOString(), telescopeId);
    db.prepare('INSERT INTO frameMetrics (relPath, size, mtimeMs, version, metricsJson, measuredAt) VALUES (?, 10, 0, ?, ?, ?)')
      .run(rel, FRAME_METRICS_VERSION, JSON.stringify(metrics(focal, fwhm)), new Date().toISOString());
  }
}

let scope = '';
let native = '';
let reduced = '';

beforeAll(() => {
  db.prepare("INSERT OR IGNORE INTO libraryObjects (objectId, folderName, fileCount, lastImport) VALUES ('M42', 'M42', 0, ?)").run(new Date().toISOString());
  scope = createProfile({ name: 'Askar 91F', kind: 'asiair', model: 'ASIAIR' }).id;
  createProfile({ name: 'Spare', kind: 'other', model: 'Other' });
  native = addOpticalConfig(scope, { name: 'Native', focalLengthMm: 553, sensorWidthMm: 11.2, sensorHeightMm: 6.3, pixelSizeUm: 2.9 }).id;
  reduced = addOpticalConfig(scope, { name: 'Reduced', focalLengthMm: 415, sensorWidthMm: 11.2, sensorHeightMm: 6.3, pixelSizeUm: 2.9 }).id;
  addFrames(scope, '2026-11-01', 8, 553, 2);
  addFrames(scope, '2026-11-01', 4, 415, 2.4);
  addFrames(scope, '2026-11-20', 8, 553, 3);
  db.prepare('INSERT INTO librarySessions (objectId, date, telescopeId, humidity, temperature, dewPoint) VALUES (?, ?, ?, ?, ?, ?)')
    .run('M42', '2026-11-20', scope, 92, 4, 2.8);
  db.prepare(`INSERT INTO asiairGuideRuns (telescopeId, file, seq, night, startAt, frames, dropped, counted, rmsTotal)
    VALUES (?, 'g.txt', 0, '2026-11-20', '2026-11-20T21:00:00Z', 100, 3, 100, 0.8), (?, 'g.txt', 1, '2026-11-20', '2026-11-20T23:00:00Z', 300, 0, 300, 1.2)`)
    .run(scope, scope);
  const event = (seq: number, type: string, data: unknown) => db.prepare(`INSERT INTO asiairEvents (telescopeId, file, seq, night, at, type, message, dataJson)
    VALUES (?, 'a.txt', ?, '2026-11-20', ?, ?, '', ?)`).run(scope, seq, `2026-11-20T2${seq}:00:00Z`, type, JSON.stringify(data));
  event(0, 'guide_lost', {});
  event(1, 'guide_no_star', {});
  event(2, 'autofocus', { position: 5280, temperatureC: 1.1, curve: [{ position: 5200, size: 4.2 }, { position: 5280, size: 2.6 }] });
  bumpFrameAnalysisCache();
});

afterAll(() => fs.rmSync(TEST_DIRS.root, { recursive: true, force: true }));

describe('rig trends', () => {
  it('reads each night per optical train, with star size in arcseconds, its weather and its guiding', async () => {
    const trends = (await rigTrends(scope))!;
    expect(trends.configs.map(c => c.name)).toEqual(['Native', 'Reduced']);
    expect(trends.nights.map(t => [t.night, t.configId, t.frames?.count])).toEqual([
      ['2026-11-01', native, 8],
      ['2026-11-01', reduced, 4],
      ['2026-11-20', native, 8],
    ].sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1]))));
    const late = trends.nights.find(t => t.night === '2026-11-20')!;
    expect(late.frames?.fwhmArcsec).toBe(4.5);
    expect(late.frames?.elongation).toBe(1.1);
    expect(late.weather).toEqual({ humidity: 92, temperature: 4, dewPoint: 2.8 });
    // RMS over the guide frames of the steady runs: sqrt((100·0.64 + 300·1.44) / 400).
    expect(late.guiding).toEqual({ rmsArcsec: 1.11, frames: 400, dropped: 3, losses: 2 });
    expect(trends.nights.find(t => t.night === '2026-11-01')!.guiding).toBeNull();
    // The night's session names no train and has no focal length; with two configurations, none applies.
    expect(trends.focus.points).toEqual([{ source: 'asiair', night: '2026-11-20', configId: null, at: '2026-11-20T22:00:00Z', position: 5280, temperatureC: 1.1, bestSize: 2.6 }]);
    expect(trends.focus.fits).toEqual([]);
  });

  it('fits focus on temperature per optical train, since a reducer moves focus by thousands of steps', async () => {
    const nights = ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05'];
    nights.forEach((night, i) => {
      db.prepare('INSERT INTO librarySessions (objectId, date, telescopeId, fileFocalMm, focalResolved) VALUES (?, ?, ?, 415, 1)').run('M42', night, scope);
      db.prepare(`INSERT INTO asiairEvents (telescopeId, file, seq, night, at, type, message, dataJson) VALUES (?, 'f.txt', ?, ?, ?, 'autofocus', '', ?)`)
        .run(scope, i, night, `${night}T21:00:00Z`, JSON.stringify({ position: 5300 - 10 * (2 * i), temperatureC: 2 * i, curve: [] }));
    });
    // A minute later than the cached read above.
    const trends = (await rigTrends(scope, Date.now() + 61_000))!;
    expect(trends.focus.points.filter(p => p.configId === reduced)).toHaveLength(5);
    expect(trends.focus.fits).toEqual([{ configId: reduced, slope: -10, intercept: 5300, r2: 1, points: 5 }]);
  });

  it("keeps a restart's few wild guide frames out of the night's RMS, unless the night has nothing longer", () => {
    const run = (night: string, counted: number, rmsTotal: number | null) => ({ night, rmsTotal, frames: counted + 2, dropped: 2, counted });
    const nights = nightGuiding([run('a', 11, 9.3), run('a', 493, 1.39), run('a', 1238, 1.08), run('b', 40, 3), run('b', 20, 1), run('c', 5, null)]);
    expect(nights.get('a')).toEqual({ rmsArcsec: 1.18, frames: 1748, dropped: 6, losses: 0 });
    expect(nights.get('b')!.rmsArcsec).toBe(2.52);
    expect(nights.has('c')).toBe(false);
  });

  it('gives back the forecast air temperature from its dew point and humidity', () => {
    // 5 °C at 80 %: the dew point Open-Meteo gives is 1.7 °C.
    const b = 17.625, c = 243.04;
    const g = Math.log(0.8) + (b * 5) / (c + 5);
    expect(temperatureFromDewPoint((c * g) / (b - g), 80)).toBe(5);
    expect(temperatureFromDewPoint(null, 80)).toBeNull();
    expect(temperatureFromDewPoint(2, 0)).toBeNull();
  });

  it("reads a Seestar's autofocus runs from the nights logged on its Control page", async () => {
    const seestar = createProfile({ name: 'S50', kind: 'seestar-s50', model: 'Seestar S50' }).id;
    const empty: LogSample = {
      at: '', batteryPercent: null, charging: null, cpuTempC: null, batteryTempC: null, signalDbm: null, freeMb: null, armClosed: null,
      tracking: null, raHours: null, decDeg: null, altDeg: null, azDeg: null, tiltDeg: null, focuserPos: null, filterPos: null, working: null,
      framesTaken: null, framesStacked: null, heaterOn: null, cloudPercent: null, humidityPercent: null, dewPointC: null, windKmh: null,
    };
    const b = 17.625, c = 243.04;
    const dewPoint = (t: number, rh: number) => { const g = Math.log(rh / 100) + (b * t) / (c + t); return (c * g) / (b - g); };
    [0, 2, 4, 6, 8].forEach((temp, i) => {
      const night = `2026-10-1${i}`;
      const session = startSession({ telescopeId: seestar, night, reason: 'manual', target: 'M 42', at: new Date(`${night}T20:00:00Z`) });
      addEvents(session, [{ at: `${night}T21:00:00.000Z`, event: 'AutoFocus', state: 'complete', detail: null }]);
      addSample(session, { ...empty, at: `${night}T20:59:30.000Z`, focuserPos: 1000 });
      addSample(session, { ...empty, at: `${night}T21:00:30.000Z`, focuserPos: 1700 - 5 * temp, humidityPercent: 80, dewPointC: dewPoint(temp, 80) });
    });
    // A failed autofocus gives no point.
    const other = startSession({ telescopeId: seestar, night: '2026-10-20', reason: 'manual', target: null, at: new Date('2026-10-20T20:00:00Z') });
    addEvents(other, [{ at: '2026-10-20T21:00:00.000Z', event: 'AutoFocus', state: 'fail', detail: 'no star is detected' }]);
    addSample(other, { ...empty, at: '2026-10-20T21:00:30.000Z', focuserPos: 1500, humidityPercent: 80, dewPointC: 1 });

    const trends = (await rigTrends(seestar))!;
    expect(trends.focus.points.map(p => [p.source, p.position, p.temperatureC])).toEqual([
      ['seestar', 1700, 0], ['seestar', 1690, 2], ['seestar', 1680, 4], ['seestar', 1670, 6], ['seestar', 1660, 8],
    ]);
    expect(trends.focus.fits).toEqual([{ configId: null, slope: -5, intercept: 1700, r2: 1, points: 5 }]);
  });

  it("reads more frames than one page holds, leaves out other telescopes', and follows a new frame", async () => {
    const other = createProfile({ name: 'Big', kind: 'other', model: 'Other' }).id;
    addFrames(other, '2026-11-10', 1100, 400, 2);
    const count = async (minutes: number) => (await rigTrends(other, Date.now() + minutes * 61_000))!.nights.map(t => [t.night, t.frames?.count]);
    expect(await count(0)).toEqual([['2026-11-10', 1100]]);
    addFrames(other, '2026-11-10', 1, 400, 2);
    expect(await count(2)).toEqual([['2026-11-10', 1101]]);
  });

  it('leaves out the wide captures, which are not graded', async () => {
    const wide = createProfile({ name: 'Wide', kind: 'other', model: 'Other' }).id;
    db.prepare("INSERT INTO libraryObjects (objectId, folderName, objectType, fileCount, lastImport) VALUES ('Trails', 'Trails', 'Star Trails', 0, ?)").run(new Date().toISOString());
    addFrames(wide, '2026-11-12', 4, 400, 2);
    db.prepare("UPDATE libraryFiles SET objectId = 'Trails' WHERE telescopeId = ?").run(wide);
    bumpFrameAnalysisCache();
    expect((await rigTrends(wide))!.nights.filter(t => t.frames)).toEqual([]);
  });

  it('is null for a telescope that does not exist', async () => {
    expect(await rigTrends('nope')).toBeNull();
  });

  it('fits focus position on temperature', () => {
    const pts = [0, 2, 4, 6, 8].map(t => ({ position: 5000 - 12 * t, temperatureC: t }));
    expect(fitFocus(pts, 'native')).toEqual({ configId: 'native', slope: -12, intercept: 5000, r2: 1, points: 5 });
    // Too few points, or too narrow a range of temperature, to say anything.
    expect(fitFocus(pts.slice(0, 4))).toBeNull();
    expect(fitFocus(pts.map(p => ({ ...p, temperatureC: 3 + p.temperatureC / 10 })))).toBeNull();
  });
});

describe('maintenance log', () => {
  it('keeps dated entries, newest first, shows them on the trends, and drops them with the telescope', async () => {
    const first = addMaintenance(scope, MaintenanceBodySchema.parse({ date: '2026-11-05', kind: 'cleaning', note: ' Front lens ' }));
    const second = addMaintenance(scope, MaintenanceBodySchema.parse({ date: '2026-11-18', kind: 'collimation', night: '2026-11-17' }));
    expect(first.note).toBe('Front lens');
    expect(listMaintenance(scope).map(e => e.id)).toEqual([second.id, first.id]);
    expect((await rigTrends(scope))!.maintenance.map(e => e.kind)).toEqual(['collimation', 'cleaning']);

    expect(updateMaintenance(first.id, { kind: 'filter' })).toMatchObject({ kind: 'filter', note: 'Front lens', date: '2026-11-05' });
    expect(updateMaintenance('nope', { kind: 'filter' })).toBeNull();
    expect(deleteMaintenance(first.id)).toBe(true);
    expect(deleteMaintenance(first.id)).toBe(false);

    expect(MaintenanceBodySchema.safeParse({ date: '5 Nov', kind: 'cleaning' }).success).toBe(false);
    // An edit without a note leaves the note alone.
    expect(MaintenancePatchSchema.parse({ date: '2026-11-06' })).toEqual({ date: '2026-11-06' });
    expect(MaintenanceBodySchema.safeParse({ date: '2026-11-05', kind: 'polishing' }).success).toBe(false);

    expect(deleteProfile(scope)).toBe(true);
    expect(listMaintenance(scope)).toEqual([]);
  });
});
