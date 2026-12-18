import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import fs from 'fs';
import http from 'http';
import path from 'path';
import type { AddressInfo } from 'net';
import express from 'express';

// Isolated DATA_DIR before any server module loads (paths.ts reads it at import).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-projects-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { projectsRouter } from '../../server/routes/projects';
import { recordLibraryFile } from '../../server/lib/library/libraryFiles';
import { setIntegrationGoals } from '../../server/lib/library/integration';
import { rekeyLibraryObject } from '../../server/lib/library/libraryRekey';
import { stmts } from '../../server/lib/library/objects';
import { addProcessedImage, deleteProcessedImage } from '../../server/lib/library/processed';
import { createProcessingRun } from '../../server/lib/library/processingRuns';
import { resetLibraryData } from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import db from '../../server/lib/db';

let server: http.Server;
let baseUrl: string;
let role = 'admin';

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => {
    req.id = 'test-request';
    req.userId = 'test-user';
    req.userRole = role as typeof req.userRole;
    next();
  });
  app.use('/', projectsRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  role = 'admin';
  resetLibraryData();
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
});

async function call(method: string, url: string, body?: unknown) {
  const res = await fetch(`${baseUrl}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

function fits(exposureSec: number): Buffer {
  const card = (k: string, v: string) => `${k.padEnd(8)}= ${v.padStart(20)}`.padEnd(80);
  const header = [card('SIMPLE', 'T'), card('BITPIX', '16'), card('NAXIS', '0'), card('EXPTIME', String(exposureSec)), card('FILTER', "'IRCUT'"), 'END'.padEnd(80)].join('');
  return Buffer.concat([Buffer.from(header.padEnd(2880), 'ascii'), Buffer.alloc(2880)]);
}

function seedObject(objectId: string): void {
  stmts.upsertObject.run(objectId, objectId, 0, new Date().toISOString(), 0, null, null, null, null, null, null, null, null, null, null);
  fs.mkdirSync(path.join(LIBRARY_DIR, objectId), { recursive: true });
}

/** `count` sub-frames of an hour each on one night. */
function addNight(objectId: string, night: string, count = 2): void {
  for (let i = 0; i < count; i++) {
    const fileName = `Light_${objectId}_3600.0s_IRCUT_${night.replace(/-/g, '')}-22${String(i).padStart(2, '0')}00.fit`;
    fs.writeFileSync(path.join(LIBRARY_DIR, objectId, fileName), fits(3600));
    recordLibraryFile({
      objectId, folderName: objectId, fileName, role: 'sub', captureDate: night, captureTime: `22${String(i).padStart(2, '0')}00`, sessionDateOverride: night,
    });
  }
  stmts.addSession.run(objectId, night);
}

/** A finished picture filed under `date`, made from `runDates` when it combines nights. */
function addPicture(objectId: string, date: string | null, runDates: string[] = []): string {
  const source = path.join(TEST_DATA_DIR, `upload-${Math.random().toString(36).slice(2)}.jpg`);
  fs.writeFileSync(source, 'jpeg');
  const runId = runDates.length > 0 ? createProcessingRun(objectId, runDates, '', '', '').id : null;
  return addProcessedImage(objectId, date, source, 'finished.jpg', 'image/jpeg', '', '', runId).id;
}

const create = async (body: Record<string, unknown>) => (await call('POST', '/', body)).body.data;
const read = async (id: string) => (await call('GET', `/${id}`)).body.data;

describe('the nights of a project', () => {
  beforeEach(() => {
    seedObject('M31');
    addNight('M31', '2026-10-01');
    addNight('M31', '2026-10-02');
  });

  it('takes every night by default, with the hours the object page counts', async () => {
    const project = await create({ objectId: 'M31' });
    expect(project).toMatchObject({ name: 'M31', nights: ['2026-10-02', '2026-10-01'], subFrames: 4, exposureSec: 14400, includeNewNights: true });
  });

  it('adds a night imported later only while the switch is on', async () => {
    const on = await create({ objectId: 'M31' });
    const off = await create({ objectId: 'M31', includeNewNights: false });
    addNight('M31', '2026-10-05');
    expect((await read(on.id)).nights).toContain('2026-10-05');
    expect((await read(off.id)).nights).not.toContain('2026-10-05');
  });

  it('keeps a night left out, and takes only the chosen ones', async () => {
    const project = await create({ objectId: 'M31', nights: ['2026-10-02'] });
    expect(project.nights).toEqual(['2026-10-02']);
    addNight('M31', '2026-10-05');
    expect((await read(project.id)).nights).toEqual(['2026-10-05', '2026-10-02']);
  });

  it('changes no night when the switch is flipped, either way', async () => {
    const project = await create({ objectId: 'M31' });
    addNight('M31', '2026-10-05');
    const before = (await read(project.id)).nights;
    const off = (await call('PATCH', `/${project.id}`, { includeNewNights: false })).body.data;
    expect(off.nights).toEqual(before);
    addNight('M31', '2026-10-07');
    const on = (await call('PATCH', `/${project.id}`, { includeNewNights: true })).body.data;
    expect(on.nights).toEqual(before);
  });

  it('adds and leaves out nights, and refuses a night the object has not', async () => {
    const project = await create({ objectId: 'M31' });
    const after = (await call('PUT', `/${project.id}/nights`, { dates: ['2026-10-01'], included: false })).body.data;
    expect(after.nights).toEqual(['2026-10-02']);
    expect((await call('PUT', `/${project.id}/nights`, { dates: ['2030-01-01'], included: true })).status).toBe(422);
    expect((await call('PUT', `/${project.id}/nights`, { dates: ['yesterday'], included: true })).status).toBe(422);
  });
});

describe('the picture on a project card', () => {
  it('uses the preview of a JPG, which has no thumbnail of its own', async () => {
    seedObject('M31');
    addNight('M31', '2026-10-01');
    const project = await create({ objectId: 'M31' });
    expect(project.pictureUrl).toBeNull();

    const imageId = addPicture('M31', '2026-10-01');

    const after = await read(project.id);
    expect(after.pictureUrl).toBeTruthy();
    expect((await call('PATCH', `/${project.id}`, { finalImageId: imageId })).body.data.pictureUrl).toBe(after.pictureUrl);
  });
});

describe('status', () => {
  beforeEach(() => seedObject('M31'));

  it('is planning without nights', async () => {
    expect((await create({ objectId: 'M31' })).status).toBe('planning');
  });

  it('is collecting until the goal is met, then ready to stack', async () => {
    addNight('M31', '2026-10-01');
    setIntegrationGoals('M31', [{ filter: 'IRCUT', goalSec: 4 * 3600 }]);
    const project = await create({ objectId: 'M31' });
    expect(project.status).toBe('collecting');
    expect(project.goal).toEqual({ goalSec: 14400, doneSec: 7200, leftSec: 7200 });
    addNight('M31', '2026-10-02');
    expect((await read(project.id)).status).toBe('ready');
  });

  it('needs sub-frames when its nights have none here and no picture', async () => {
    db.prepare('INSERT INTO librarySessions (objectId, date) VALUES (?, ?)').run('M31', '2026-10-01');
    expect((await create({ objectId: 'M31' })).status).toBe('needsSubs');
  });

  it('counts an uploaded picture of its nights, and forgets it when deleted', async () => {
    addNight('M31', '2026-10-01');
    addNight('M31', '2026-10-02');
    const project = await create({ objectId: 'M31' });
    const picture = addPicture('M31', '2026-10-02', ['2026-10-01', '2026-10-02']);
    const stacked = await read(project.id);
    expect(stacked).toMatchObject({ status: 'stacked', unstackedNights: 0 });
    expect(stacked.pictures.map((p: { id: string }) => p.id)).toEqual([picture]);
    deleteProcessedImage(picture);
    expect((await read(project.id)).status).toBe('ready');
  });

  it('is finished when marked, and can be reopened', async () => {
    const project = await create({ objectId: 'M31' });
    expect((await call('PATCH', `/${project.id}`, { finished: true })).body.data.status).toBe('finished');
    expect((await call('PATCH', `/${project.id}`, { finished: false })).body.data.status).toBe('planning');
  });

  it('keeps a chosen final picture from any night', async () => {
    addNight('M31', '2026-10-01');
    const project = await create({ objectId: 'M31', nights: [] });
    const picture = addPicture('M31', '2026-10-01');
    const chosen = (await call('PATCH', `/${project.id}`, { finalImageId: picture })).body.data;
    expect(chosen.finalImageId).toBe(picture);
    expect(chosen.pictures).toHaveLength(1);
    expect((await call('PATCH', `/${project.id}`, { finalImageId: 'proc_nope' })).status).toBe(422);
  });
});

describe('safety', () => {
  beforeEach(() => {
    seedObject('M31');
    addNight('M31', '2026-10-01');
  });

  it('deletes the project and nothing of the object', async () => {
    setIntegrationGoals('M31', [{ filter: 'IRCUT', goalSec: 3600 }]);
    const picture = addPicture('M31', '2026-10-01');
    const project = await create({ objectId: 'M31' });
    const files = fs.readdirSync(path.join(LIBRARY_DIR, 'M31')).sort();
    expect((await call('DELETE', `/${project.id}`)).status).toBe(200);
    expect(fs.readdirSync(path.join(LIBRARY_DIR, 'M31')).sort()).toEqual(files);
    expect(db.prepare('SELECT COUNT(*) AS n FROM sessionProcessedImages WHERE id = ?').get(picture)).toEqual({ n: 1 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM objectIntegrationGoals WHERE objectId = 'M31'").get()).toEqual({ n: 1 });
    expect((await call('GET', `/${project.id}`)).status).toBe(404);
  });

  it('lets a viewer read but not change', async () => {
    const project = await create({ objectId: 'M31' });
    role = 'viewer';
    expect((await call('GET', '/')).status).toBe(200);
    expect((await call('POST', '/', { objectId: 'M31' })).status).toBe(403);
    expect((await call('PATCH', `/${project.id}`, { name: 'x' })).status).toBe(403);
    expect((await call('PUT', `/${project.id}/nights`, { dates: ['2026-10-01'], included: false })).status).toBe(403);
    expect((await call('DELETE', `/${project.id}`)).status).toBe(403);
  });

  it('refuses an unknown object and the Moon', async () => {
    seedObject('Lunar');
    expect((await call('POST', '/', { objectId: 'nope' })).status).toBe(422);
    expect((await call('POST', '/', { objectId: 'Lunar' })).status).toBe(422);
  });

  it('follows a renamed object', async () => {
    const project = await create({ objectId: 'M31' });
    db.pragma('foreign_keys = OFF');
    db.transaction(() => rekeyLibraryObject('M31', 'NGC224'))();
    db.pragma('foreign_keys = ON');
    expect(await read(project.id)).toMatchObject({ objectId: 'NGC224', nights: ['2026-10-01'] });
  });

  it('is cleared with the library', async () => {
    await create({ objectId: 'M31' });
    resetLibraryData();
    expect(db.prepare('SELECT COUNT(*) AS n FROM projects').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM projectNights').get()).toEqual({ n: 0 });
  });
});

describe('not in a project', () => {
  const loose = async () => (await call('GET', '/unassigned')).body.data;

  it('lists nights no project holds, and not those of a finished project', async () => {
    seedObject('M33');
    addNight('M33', '2026-10-01');
    addNight('M33', '2026-10-02');
    expect((await loose()).objects).toMatchObject([{ objectId: 'M33', nights: ['2026-10-02', '2026-10-01'], subFrames: 4, projects: [] }]);
    const project = await create({ objectId: 'M33', nights: ['2026-10-01'] });
    expect((await loose()).objects).toMatchObject([{ nights: ['2026-10-02'], projects: [{ id: project.id }] }]);
    await call('PUT', `/${project.id}/nights`, { dates: ['2026-10-02'], included: true });
    await call('PATCH', `/${project.id}`, { finished: true });
    expect(await loose()).toEqual({ total: 0, objects: [] });
  });

  it('lists a goal with no nights until it has a project, and not a met goal', async () => {
    seedObject('IC1396');
    setIntegrationGoals('IC1396', [{ filter: 'Ha', goalSec: 3600 }]);
    expect((await loose()).objects).toMatchObject([{ objectId: 'IC1396', nights: [], goals: [{ filter: 'Ha', goalSec: 3600, doneSec: 0 }] }]);
    await create({ objectId: 'IC1396' });
    expect((await loose()).objects).toEqual([]);
  });

  it('returns as many rows as asked for, with the total', async () => {
    for (const id of ['M1', 'M2', 'M3']) { seedObject(id); addNight(id, '2026-10-01', 1); }
    const data = (await call('GET', '/unassigned?limit=2')).body.data;
    expect(data.total).toBe(3);
    expect(data.objects).toHaveLength(2);
  });
});
