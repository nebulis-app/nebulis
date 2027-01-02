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
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-season-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

// The nights of each object come from the night record, which is tested on its own; here they are given.
const breakdowns = vi.hoisted(() => new Map<string, { filter: string | null; nights: { date: string; frames: number; exposureSec: number }[] }[]>());
const unreadable = vi.hoisted(() => new Map<string, number>());
/** Nights on record without a picture. */
const unpictured = vi.hoisted(() => new Map<string, { night: string; state: 'logged' | 'noPicture'; shotSec: number }[]>());
vi.mock('../../server/lib/library/nightRecord', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../server/lib/library/nightRecord')>()),
  readObjectNights: async (objectId: string) => {
    const part = (filter: string | null, shotFrames: number, shotSec: number) => ({ telescopeId: null, filter, shotFrames, shotSec });
    const byNight = new Map<string, ReturnType<typeof part>[]>();
    for (const f of breakdowns.get(objectId) ?? []) for (const n of f.nights) {
      byNight.set(n.date, [...byNight.get(n.date) ?? [], part(f.filter, n.frames, n.exposureSec)]);
    }
    return {
      nights: [
        ...[...byNight].map(([night, parts]) => ({ night, state: 'pictured', parts })),
        ...(unpictured.get(objectId) ?? []).map(n => ({ night: n.night, state: n.state, parts: n.shotSec > 0 ? [part(null, 60, n.shotSec)] : [] })),
      ],
      unreadable: unreadable.get(objectId) ?? 0,
    };
  },
}));
const site = vi.hoisted(() => ({ latitude: 45 as number | null, longitude: 5 as number | null, timezone: 'Europe/Paris' }));
vi.mock('../../server/lib/observingSites', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../server/lib/observingSites')>()),
  getActiveSite: () => ({ id: 's', name: 'Test', ...site }),
}));
const drive = vi.hoisted(() => ({ available: true }));
vi.mock('../../server/lib/libraryPath', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../server/lib/libraryPath')>()),
  isLibraryAvailable: async () => drive.available,
}));
vi.mock('../../server/lib/telescopes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../server/lib/telescopes')>()),
  getAllProfiles: () => [{ id: 'scope-a', name: 'Refractor' }, { id: 'scope-b', name: 'Seestar' }],
}));
const archive = vi.hoisted(() => ({
  calls: [] as { startDate?: string; endDate?: string }[],
  cloud: new Map<string, number>(),
  empty: false,
  refuse: false,
  fail: false,
  /** Hours the mock answers with no value, as the archive does for what it does not have yet. */
  missing: (() => false) as (time: string, variable: string) => boolean,
  /** Held open until the test releases it. */
  gate: null as Promise<void> | null,
}));
vi.mock('../../server/lib/openMeteo', () => ({
  openMeteoHourly: async (_lat: number, _lon: number, opts: { startDate?: string; endDate?: string; vars: string[] }) => {
    archive.calls.push({ startDate: opts.startDate, endDate: opts.endDate });
    if (archive.gate) await archive.gate;
    if (archive.fail) throw new Error('offline');
    if (archive.refuse) return null;
    if (archive.empty) return { time: [], series: {}, timezone: 'GMT' };
    const time: string[] = [];
    const series: Record<string, (number | null)[]> = Object.fromEntries(opts.vars.map(v => [v, []]));
    for (let d = new Date(`${opts.startDate}T00:00:00Z`); d <= new Date(`${opts.endDate}T23:00:00Z`); d = new Date(d.getTime() + 3600_000)) {
      const local = d.toISOString().slice(0, 16);
      time.push(local);
      // A night's cloud is set on the evening's date and holds until the next noon.
      const hour = d.getUTCHours();
      const night = hour >= 12 ? local.slice(0, 10) : new Date(d.getTime() - 86_400_000).toISOString().slice(0, 10);
      for (const v of opts.vars) {
        series[v].push(archive.missing(local, v) ? null : v.startsWith('cloud') ? archive.cloud.get(night) ?? 50 : v === 'relative_humidity_2m' ? 60 : 5);
      }
    }
    return { time, series, timezone: 'GMT' };
  },
}));

import fs from 'fs';
import db from '../../server/lib/db';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { seasonRouter } from '../../server/routes/season';
import { monthsBetween, resolveRange, skyOf, invalidateSeasonMemo, backfillSeasonWeather, buildSeason, resetArchiveAttempts } from '../../server/lib/season';
import { forecastSiteKey } from '../../server/lib/forecastCache';
import { listNightConditions } from '../../server/lib/nightConditions';
import path from 'path';
import { addProcessedImage, replaceProcessedImageFile } from '../../server/lib/library/processed';

let server: http.Server;
let baseUrl: string;

function addObject(objectId: string, name: string) {
  db.prepare(`INSERT INTO libraryObjects (objectId, folderName, lastImport, objectName, catalogId, objectType) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(objectId, objectId, '2026-01-01T00:00:00Z', name, objectId, 'Galaxy');
}
function addSession(objectId: string, date: string, telescopeId: string | null) {
  db.prepare('INSERT INTO librarySessions (objectId, date, telescopeId) VALUES (?, ?, ?)').run(objectId, date, telescopeId);
}

beforeAll(async () => {
  addObject('M31', 'Andromeda Galaxy');
  addObject('M42', 'Orion Nebula');
  addObject('NGC891', 'NGC 891');
  // M31: imaged in 2025 already, so not new in 2026.
  breakdowns.set('M31', [
    { filter: null, nights: [{ date: '2025-09-10', frames: 10, exposureSec: 3600 }, { date: '2026-08-20', frames: 20, exposureSec: 7200 }] },
    { filter: 'Ha', nights: [{ date: '2026-08-21', frames: 10, exposureSec: 3600 }] },
  ]);
  breakdowns.set('M42', [{ filter: 'Ha', nights: [{ date: '2026-01-05', frames: 30, exposureSec: 5400 }, { date: '2026-08-21', frames: 5, exposureSec: 1800 }] }]);
  // Out of range only: not part of the 2026 season.
  breakdowns.set('NGC891', [{ filter: null, nights: [{ date: '2025-11-07', frames: 96, exposureSec: 17280 }] }]);
  addSession('M31', '2025-09-10', 'scope-a');
  addSession('M31', '2026-08-20', 'scope-a');
  addSession('M31', '2026-08-21', 'scope-a');
  addSession('M42', '2026-01-05', 'scope-b');
  addSession('M42', '2026-08-21', null);
  db.prepare(`INSERT INTO sessionProcessedImages (id, objectId, date, filename, originalName, title, uploadedAt) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run('img-1', 'M42', '2026-01-05', 'a.jpg', 'orion.jpg', '', '2026-02-01T10:00:00.000Z');
  db.prepare(`INSERT INTO sessionProcessedImages (id, objectId, date, filename, originalName, title, uploadedAt) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run('img-old', 'NGC891', '2025-11-07', 'b.jpg', 'ngc891.jpg', 'Edge-on', '2025-12-01T10:00:00.000Z');

  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use('/season', seasonRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

describe('the season range', () => {
  it('takes two dates in order, up to ten years apart', () => {
    expect(resolveRange('2026-01-01', '2026-12-31')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(() => resolveRange('2026-12-31', '2026-01-01')).toThrow();
    expect(() => resolveRange('2026-1-1', '2026-12-31')).toThrow();
    expect(() => resolveRange(undefined, '2026-12-31')).toThrow();
    expect(() => resolveRange('2000-01-01', '2026-12-31')).toThrow();
    expect(() => resolveRange('2026-02-31', '2026-12-31')).toThrow();
    expect(() => resolveRange('2026-01-01', '2026-04-31')).toThrow();
  });

  it('lists every month, empty ones included, across a new year', () => {
    expect(monthsBetween('2025-11-20', '2026-02-03')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
  });

  it('calls a night clear, partly cloudy or cloudy by its average cloud', () => {
    expect(skyOf(0)).toBe('clear');
    expect(skyOf(30)).toBe('clear');
    expect(skyOf(50)).toBe('mixed');
    expect(skyOf(70)).toBe('cloudy');
  });
});

describe('the season weather', () => {
  it('fills in the nights it has no record of from the archive, once, and counts clear nights against imaged ones', async () => {
    archive.calls.length = 0;
    archive.cloud.set('2026-08-20', 5);
    archive.cloud.set('2026-08-21', 90);
    archive.cloud.set('2026-08-22', 10);
    const result = await backfillSeasonWeather('2026-08-19', '2026-08-23', '2026-12-04');
    expect(result).toEqual({ recorded: 5, status: 'ok' });
    expect(archive.calls).toEqual([{ startDate: '2026-08-19', endDate: '2026-08-24' }]);
    expect(listNightConditions(forecastSiteKey(45, 5), '2026-08-19', '2026-08-23').every(n => n.source === 'archive')).toBe(true);

    // Every night is now on record: no second request.
    expect((await backfillSeasonWeather('2026-08-19', '2026-08-23', '2026-12-04')).recorded).toBe(0);
    expect(archive.calls).toHaveLength(1);

    invalidateSeasonMemo();
    const s = await buildSeason('2026-08-19', '2026-08-23', '2026-12-04');
    expect(s.weather).toEqual({
      known: 5, nights: 5,
      clearImaged: 1, clearMissed: 1, mixedImaged: 0, mixedMissed: 2, cloudyImaged: 1, cloudy: 0, imagedUnknown: 0,
    });
    // The clear night with imaging comes first.
    expect(s.bestNights[0].night).toBe('2026-08-20');
    expect(s.bestNights[0].avgCloud).toBeLessThanOrEqual(30);
  });

  it('does not ask the archive again for nights it had nothing for, until a while has passed', async () => {
    archive.calls.length = 0;
    resetArchiveAttempts();
    archive.empty = true;
    expect((await backfillSeasonWeather('2026-11-01', '2026-11-03', '2026-12-04')).recorded).toBe(0);
    expect((await backfillSeasonWeather('2026-11-01', '2026-11-03', '2026-12-04')).recorded).toBe(0);
    expect(archive.calls).toHaveLength(1);
    // A restart (or six hours) and the archive is asked again.
    archive.empty = false;
    resetArchiveAttempts();
    expect((await backfillSeasonWeather('2026-11-01', '2026-11-03', '2026-12-04')).recorded).toBe(3);
    expect(archive.calls).toHaveLength(2);
  });

  it('leaves the last few nights to the forecast snapshots, as the archive lags', async () => {
    archive.calls.length = 0;
    expect((await backfillSeasonWeather('2026-12-01', '2026-12-31', '2026-12-04')).recorded).toBe(0);
    expect(archive.calls).toHaveLength(0);
  });
});

describe('GET /season', () => {
  it('adds up the hours by month, telescope and filter, and only within the range', async () => {
    invalidateSeasonMemo();
    const res = await fetch(`${baseUrl}/season?from=2026-01-01&to=2026-12-31`);
    expect(res.status).toBe(200);
    const s = (await res.json()).data;
    expect(s.totals).toMatchObject({ exposureSec: 18000, frames: 65, nights: 3, objects: 2, newObjects: 1, finishedObjects: 1, images: 1 });
    expect(s.months).toHaveLength(12);
    expect(s.months.find((m: { month: string }) => m.month === '2026-08')).toEqual({ month: '2026-08', exposureSec: 12600, nights: 2 });
    expect(s.months.find((m: { month: string }) => m.month === '2026-03')).toEqual({ month: '2026-03', exposureSec: 0, nights: 0 });
    expect(s.byTelescope).toEqual([
      { telescopeId: 'scope-a', name: 'Refractor', exposureSec: 10800, nights: 2 },
      { telescopeId: 'scope-b', name: 'Seestar', exposureSec: 5400, nights: 1 },
      { telescopeId: null, name: null, exposureSec: 1800, nights: 1 },
    ]);
    expect(s.byFilter).toEqual([
      { filter: 'Ha', exposureSec: 10800, frames: 45 },
      { filter: null, exposureSec: 7200, frames: 20 },
    ]);
    const m31 = s.objects.find((o: { objectId: string }) => o.objectId === 'M31');
    expect(m31).toMatchObject({ isNew: false, finished: false, nights: 2, firstNight: '2026-08-20', exposureSec: 10800 });
    expect(s.objects.find((o: { objectId: string }) => o.objectId === 'M42')).toMatchObject({ isNew: true, finished: true });
    expect(s.objects.map((o: { objectId: string }) => o.objectId)).not.toContain('NGC891');
    expect(s.images.map((i: { id: string }) => i.id)).toEqual(['img-1']);
    expect(s.images[0]).toMatchObject({ objectName: 'Orion Nebula', title: 'orion.jpg' });
    // A grid-sized copy, never the original, which can be hundreds of megabytes.
    expect(s.images[0].url).toContain('/api/v1/library/file/thumbnail?path=M42%2Fprocessed%2Fa.jpg');
  });

  it('says nothing about where the site is', async () => {
    invalidateSeasonMemo();
    const body = await (await fetch(`${baseUrl}/season?from=2026-01-01&to=2026-12-31`)).text();
    expect(body).not.toMatch(/latitude|longitude|"lat"|"lon"|siteKey|45\.00\|5\.00/);
  });

  it('refuses a range it cannot read', async () => {
    const res = await fetch(`${baseUrl}/season?from=2026-12-31&to=2026-01-01`);
    expect(res.status).toBe(400);
  });
});

describe('when the weather cannot be had', () => {
  const ask = (from: string, to: string) => backfillSeasonWeather(from, to, '2026-12-04');

  it('says so, and asks again after a few minutes rather than six hours', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      resetArchiveAttempts();
      archive.calls.length = 0;
      for (const [mode, from] of [['refuse', '2024-03-01'], ['fail', '2024-04-01']] as const) {
        archive[mode] = true;
        expect(await ask(from, from)).toEqual({ recorded: 0, status: 'unavailable' });
        archive[mode] = false;
        // Inside the pause the answer is still "unavailable", and nothing is requested.
        const calls = archive.calls.length;
        expect(await ask(from, from)).toEqual({ recorded: 0, status: 'unavailable' });
        expect(archive.calls).toHaveLength(calls);
        vi.setSystemTime(Date.now() + 6 * 60_000);
        expect(await ask(from, from)).toEqual({ recorded: 1, status: 'ok' });
      }
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
      vi.useRealTimers();
    }
  });

  it('makes a second request for the same nights wait for the first, and keeps no weatherless answer', async () => {
    resetArchiveAttempts();
    invalidateSeasonMemo();
    archive.calls.length = 0;
    let release = () => {};
    archive.gate = new Promise<void>(resolve => { release = resolve; });
    const load = async () => {
      await backfillSeasonWeather('2024-05-01', '2024-05-02', '2026-12-04');
      return buildSeason('2024-05-01', '2024-05-02', '2026-12-04');
    };
    const first = load();
    const second = load();
    release();
    expect((await first).weather.known).toBe(2);
    expect((await second).weather.known).toBe(2);
    expect(archive.calls).toHaveLength(1);
    archive.gate = null;
  });

  it('keeps no night the archive only half covered, and reads no missing value as zero', async () => {
    resetArchiveAttempts();
    // Humidity is missing from 22:00 UTC on: most of that night's dark hours.
    archive.missing = (time, v) => v === 'relative_humidity_2m' && time >= '2024-06-01T22:00' && time < '2024-06-02T12:00';
    expect((await backfillSeasonWeather('2024-06-01', '2024-06-02', '2026-12-04')).recorded).toBe(1);
    expect(listNightConditions(forecastSiteKey(45, 5), '2024-06-01', '2024-06-02').map(n => n.night)).toEqual(['2024-06-02']);
    archive.missing = () => false;
  });

  it('asks a year at a time over a long range', async () => {
    resetArchiveAttempts();
    archive.calls.length = 0;
    expect((await backfillSeasonWeather('2021-01-01', '2022-03-01', '2026-12-04')).recorded).toBe(425);
    expect(archive.calls).toEqual([
      { startDate: '2021-01-01', endDate: '2022-01-02' },
      { startDate: '2022-01-02', endDate: '2022-03-02' },
    ]);
  });

  it('reports a server with no observing site', async () => {
    site.latitude = null;
    try {
      expect(await backfillSeasonWeather('2024-07-01', '2024-07-02', '2026-12-04')).toEqual({ recorded: 0, status: 'no-site' });
    } finally {
      site.latitude = 45;
    }
  });

  it.each([
    ['Los Angeles', 34, -118, 'America/Los_Angeles'],
    ['Auckland', -36.8, 174.7, 'Pacific/Auckland'],
  ])('covers the whole night at %s', async (_name, latitude, longitude, timezone) => {
    Object.assign(site, { latitude, longitude, timezone });
    try {
      resetArchiveAttempts();
      expect((await backfillSeasonWeather('2024-08-10', '2024-08-10', '2026-12-04')).recorded).toBe(1);
      const [row] = listNightConditions(forecastSiteKey(latitude, longitude), '2024-08-10', '2024-08-10');
      const hours = row.hours.map(h => Date.parse(h.time));
      // Dusk to dawn is at least nine hours at either place on this date, whatever UTC date it falls on.
      expect(Math.max(...hours) - Math.min(...hours)).toBeGreaterThanOrEqual(9 * 3600_000);
    } finally {
      Object.assign(site, { latitude: 45, longitude: 5, timezone: 'Europe/Paris' });
    }
  });
});

describe('the pictures of a season', () => {
  const source = (name: string) => {
    const file = path.join(TEST_DATA_DIR, name);
    fs.writeFileSync(file, name);
    return file;
  };
  const season = (from: string, to: string) => {
    invalidateSeasonMemo();
    return buildSeason(from, to, '2026-12-04');
  };
  const insert = (id: string, objectId: string, name: string, createdAt: string, source = 'user') =>
    db.prepare(`INSERT INTO sessionProcessedImages (id, objectId, date, filename, originalName, uploadedAt, createdAt, source)
                VALUES (?, ?, NULL, ?, ?, ?, ?, ?)`).run(id, objectId, name, name, createdAt, createdAt, source);

  it('stays in the year it was added when it is edited later', async () => {
    const added = addProcessedImage('M31', null, source('edit.jpg'), 'edit.jpg', 'image/jpeg', '', '');
    db.prepare('UPDATE sessionProcessedImages SET createdAt = ?, uploadedAt = ? WHERE id = ?')
      .run('2023-06-15T12:00:00.000Z', '2023-06-15T12:00:00.000Z', added.id);
    replaceProcessedImageFile('M31', added.id, source('edited.jpg'), 'edited.jpg', 'image/jpeg');

    expect((await season('2023-01-01', '2023-12-31')).images.map(i => i.id)).toEqual([added.id]);
    expect((await season('2026-01-01', '2026-12-31')).images.map(i => i.id)).not.toContain(added.id);
  });

  it('goes by the observing night at the site, not by UTC noon', async () => {
    // Paris in January is UTC+1: the night rolls over at 07:00, 06:00 UTC.
    insert('before', 'M31', 'before.jpg', '2022-01-01T05:59:00.000Z');
    insert('after', 'M31', 'after.jpg', '2022-01-01T06:00:00.000Z');
    expect((await season('2021-12-01', '2021-12-31')).images.map(i => i.id)).toEqual(['before']);
    expect((await season('2022-01-01', '2022-01-31')).images.map(i => i.id)).toEqual(['after']);
  });

  it('leaves out a Dwarf re-stack and offers no picture for a format that cannot be shown', async () => {
    insert('restack', 'M31', 'stacked.jpg', '2020-03-10T12:00:00.000Z', 'dwarf-restack');
    insert('xisf', 'M31', 'master.xisf', '2020-03-10T12:00:00.000Z');
    insert('fits', 'M31', 'master.fits', '2020-03-11T12:00:00.000Z');
    insert('jpg', 'M31', 'final.jpg', '2020-03-12T12:00:00.000Z');
    const images = (await season('2020-03-01', '2020-03-31')).images;
    expect(images.map(i => i.id)).toEqual(['xisf', 'fits', 'jpg']);
    expect(images[0].url).toBeNull();
    expect(images[1].url).toContain('/library/fits-thumbnail?');
    expect(images[2].url).toContain('/library/file/thumbnail?path=M31%2Fprocessed%2Ffinal.jpg');
  });

  it('says how many finished objects were not imaged in the range', async () => {
    const s = await season('2020-03-01', '2020-03-31');
    expect(s.totals).toMatchObject({ nights: 0, finishedObjects: 1, finishedNotImaged: 1, images: 3 });
  });
});

describe('nights without a picture', () => {
  it('count as nights out and make an object known, and add no hours', async () => {
    invalidateSeasonMemo();
    const before = await buildSeason('2026-01-01', '2026-12-31', '2026-12-04');
    expect(before.totals.nightsWithoutTime).toBe(0);
    unpictured.set('M42', [
      { night: '2025-12-20', state: 'logged', shotSec: 0 },
      { night: '2026-02-02', state: 'noPicture', shotSec: 600 },
      { night: '2026-08-20', state: 'logged', shotSec: 0 },
    ]);
    unpictured.set('NGC891', [{ night: '2026-03-03', state: 'logged', shotSec: 0 }]);
    try {
      invalidateSeasonMemo();
      const s = await buildSeason('2026-01-01', '2026-12-31', '2026-12-04');
      expect(s.totals).toMatchObject({ exposureSec: before.totals.exposureSec, frames: before.totals.frames, nights: before.totals.nights + 2, nightsWithoutTime: 2 });
      // A night with no hours is not among the best, however good its sky was.
      expect(s.bestNights.map(n => n.night)).toEqual(before.bestNights.map(n => n.night));
      expect(s.objects.find(o => o.objectId === 'NGC891')).toMatchObject({ nights: 1, exposureSec: 0, isNew: false });
      // Logged in 2025, so 2026 was not its first time.
      expect(s.objects.find(o => o.objectId === 'M42')).toMatchObject({ nights: 4, isNew: false });
    } finally {
      unpictured.clear();
      invalidateSeasonMemo();
    }
  });
});

describe('what GET /season warns about', () => {
  it('counts the sub-frames it could not read', async () => {
    unreadable.set('M42', 4);
    invalidateSeasonMemo();
    expect((await buildSeason('2026-01-01', '2026-12-31', '2026-12-04')).unreadableFrames).toBe(4);
    unreadable.clear();
  });

  it('answers 503 rather than an empty season when the library drive is away', async () => {
    drive.available = false;
    try {
      const res = await fetch(`${baseUrl}/season?from=2026-01-01&to=2026-12-31`);
      expect(res.status).toBe(503);
      expect((await res.json()).error.code).toBe('LIBRARY_UNAVAILABLE');
    } finally {
      drive.available = true;
    }
  });

  it('lets other work run while it goes through the library', async () => {
    invalidateSeasonMemo();
    let ran = false;
    setImmediate(() => { ran = true; });
    await buildSeason('2026-01-01', '2026-12-31', '2026-12-04');
    expect(ran).toBe(true);
  });
});

describe('looking back', () => {
  it('compares with the year before, and leads with the user\'s favorite picture', async () => {
    invalidateSeasonMemo();
    const url = `${baseUrl}/season?from=2026-01-01&to=2026-12-31`;
    const plain = (await (await fetch(url)).json()).data;
    expect(plain.previous).toMatchObject({ year: 2025, exposureSec: 20880, nights: 2, objects: 2 });
    expect(plain.highlights[0]).toMatchObject({ kind: 'mostTime', objectId: 'M31', favorite: false });

    const older = plain.images.find((i: { id: string }) => i.id === 'img-1');
    db.prepare("INSERT INTO imageFavorites (imagePath, userId) VALUES (?, '')").run(older.path);
    const loved = (await (await fetch(url)).json()).data;
    expect(loved.highlights).toContainEqual(expect.objectContaining({ objectId: 'M42', favorite: true }));
  });
});

describe('the pictures of the objects', () => {
  const objectsOf = async (from: string, to: string) => {
    invalidateSeasonMemo();
    const { objects } = (await (await fetch(`${baseUrl}/season?from=${from}&to=${to}`)).json()).data;
    return new Map<string, { thumbnailUrl: string; previewUrl: string; isReference: boolean }>(objects.map((o: { objectId: string }) => [o.objectId, o]));
  };

  it('are the user\'s own first, also one made after the period', async () => {
    // NGC 891 was imaged in November and its picture made in December.
    const ngc891 = (await objectsOf('2025-11-01', '2025-11-30')).get('NGC891');
    expect(ngc891).toMatchObject({ isReference: false });
    expect(decodeURIComponent(ngc891!.thumbnailUrl)).toContain('NGC891/processed/b.jpg');
  });

  it('are the library thumbnail, marked as a reference, when the user has none', async () => {
    // Pictures the tests above gave it.
    db.prepare("DELETE FROM sessionProcessedImages WHERE objectId = 'M31'").run();
    expect((await objectsOf('2026-01-01', '2026-12-31')).get('M31')).toMatchObject({ isReference: true, thumbnailUrl: expect.stringContaining('/objects/M31/thumbnail') });
  });
});
