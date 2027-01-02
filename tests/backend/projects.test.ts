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
import { planStacks } from '../../server/lib/stacking/stackPlan';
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

/** The telescope's own stack of `frames` sub-frames of ten seconds, without the sub-frames. */
function addStack(objectId: string, night: string, frames: number): void {
  const day = night.replace(/-/g, '');
  const fileName = `Stacked_${frames}_${objectId}_10.0s_IRCUT_${day}-233000.jpg`;
  fs.writeFileSync(path.join(LIBRARY_DIR, objectId, fileName), 'x');
  recordLibraryFile({ objectId, folderName: objectId, fileName, role: 'stacked', captureDate: night, captureTime: '233000' });
  stmts.addSession.run(objectId, night);
}

/** A finished picture filed under `date`, made from `runDates` when it combines nights. */
function addPicture(objectId: string, date: string | null, runDates: string[] = []): string {
  const source = path.join(TEST_DATA_DIR, `upload-${Math.random().toString(36).slice(2)}.jpg`);
  fs.writeFileSync(source, 'jpeg');
  const runId = runDates.length > 0 ? createProcessingRun(objectId, runDates, '', '', '').id : null;
  return addProcessedImage(objectId, date, source, 'finished.jpg', 'image/jpeg', '', '', runId).id;
}

/** A FITS stack filed under `date`, dated `uploadedAt`. */
function addFitsStack(objectId: string, date: string, uploadedAt: string): string {
  const source = path.join(TEST_DATA_DIR, `stack-${Math.random().toString(36).slice(2)}.fit`);
  fs.writeFileSync(source, fits(10));
  const { id } = addProcessedImage(objectId, date, source, 'stack.fit', 'application/fits', '', '');
  db.prepare('UPDATE sessionProcessedImages SET uploadedAt = ?, createdAt = ? WHERE id = ?').run(uploadedAt, uploadedAt, id);
  return id;
}
const OLD = '2000-01-01T00:00:00.000Z';
const NEW = '2099-01-01T00:00:00.000Z';

const create = async (body: Record<string, unknown>) => (await call('POST', '/', body)).body.data;
const read = async (id: string) => (await call('GET', `/${id}`)).body.data;

describe('a project of a capture that cannot be stacked', () => {
  it.each(['Star Trails', 'Milky Way', 'Meteors'])('never calls %s ready to stack', async type => {
    seedObject('WIDE');
    db.prepare('UPDATE libraryObjects SET objectType = ? WHERE objectId = ?').run(type, 'WIDE');
    addNight('WIDE', '2026-10-01');
    const project = await create({ objectId: 'WIDE' });
    expect(project).toMatchObject({ stackable: false, status: 'collecting', unstackedNights: 0 });
    expect(await planStacks('WIDE', ['2026-10-01'])).toEqual({ stacks: [], unmeasured: 0 });
  });

  it('says a deep-sky object can be stacked', async () => {
    seedObject('M31');
    addNight('M31', '2026-10-01');
    expect(await create({ objectId: 'M31' })).toMatchObject({ stackable: true, status: 'ready', unstackedNights: 1 });
  });
});

describe('the nights of a project', () => {
  beforeEach(() => {
    seedObject('M31');
    addNight('M31', '2026-10-01');
    addNight('M31', '2026-10-02');
  });

  it('takes every night by default, with the hours the object page counts', async () => {
    const project = await create({ objectId: 'M31' });
    expect(project).toMatchObject({ name: 'M31', nights: ['2026-10-02', '2026-10-01'], frames: 4, exposureSec: 14400, subFrames: 4, subFrameSec: 14400, includeNewNights: true });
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

  // The 256 px grid thumbnail, stretched across a card, was a blur.
  it('uses the preview of a FITS stack, not its grid thumbnail', async () => {
    seedObject('M31');
    addNight('M31', '2026-10-01');
    const project = await create({ objectId: 'M31' });
    const source = path.join(TEST_DATA_DIR, 'stack.fit');
    fs.writeFileSync(source, fits(10));
    addProcessedImage('M31', '2026-10-01', source, 'stack.fit', 'application/fits', '', '');
    expect((await read(project.id)).pictureUrl).toContain('size=preview');
  });

  it('shows a JPG ahead of a newer FITS stack, unless the stack is chosen', async () => {
    seedObject('M31');
    addNight('M31', '2026-10-01');
    const project = await create({ objectId: 'M31' });
    addPicture('M31', '2026-10-01');
    const source = path.join(TEST_DATA_DIR, 'newer.fit');
    fs.writeFileSync(source, fits(10));
    const stack = addProcessedImage('M31', '2026-10-01', source, 'newer.fit', 'application/fits', '', '');
    db.prepare('UPDATE sessionProcessedImages SET uploadedAt = ? WHERE id = ?').run('2099-01-01T00:00:00.000Z', stack.id);
    expect((await read(project.id)).pictureUrl).toContain('/file/thumbnail');
    expect((await call('PATCH', `/${project.id}`, { finalImageId: stack.id })).body.data.pictureUrl).toContain('fits-thumbnail');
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

  it('needs sub-frames when its nights have only the stack, and says how long was shot', async () => {
    addStack('M31', '2026-10-01', 100);
    expect(await create({ objectId: 'M31' })).toMatchObject({ status: 'needsSubs', frames: 100, exposureSec: 1000, subFrames: 0, subFrameSec: 0 });
  });

  it('offers no night that was only logged', async () => {
    db.prepare('INSERT INTO librarySessions (objectId, date) VALUES (?, ?)').run('M31', '2026-10-01');
    expect(await create({ objectId: 'M31' })).toMatchObject({ status: 'planning', objectNights: [] });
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

  it('shows a picture filed under no night, so it can be the final one, without counting a night as stacked', async () => {
    addNight('M31', '2026-10-01');
    const project = await create({ objectId: 'M31' });
    const loose = addPicture('M31', null);
    const read1 = await read(project.id);
    expect(read1.pictures.map((p: { id: string }) => p.id)).toEqual([loose]);
    expect(read1).toMatchObject({ status: 'ready', unstackedNights: 1 });
    const chosen = (await call('PATCH', `/${project.id}`, { finalImageId: loose })).body.data;
    expect(chosen.finalImageId).toBe(loose);
    // A picture of another night stays out.
    addNight('M31', '2026-10-05');
    const other = await create({ objectId: 'M31', nights: ['2026-10-05'] });
    addPicture('M31', '2026-10-01');
    expect((await read(other.id)).pictures.map((p: { id: string }) => p.id)).toEqual([loose]);
  });

  it('is picture ready once an edit is the final picture, until a newer stack or its deletion', async () => {
    addNight('M31', '2026-10-01');
    const project = await create({ objectId: 'M31' });
    addFitsStack('M31', '2026-10-01', OLD);
    const edit = addPicture('M31', '2026-10-01');
    expect(await read(project.id)).toMatchObject({ status: 'stacked', finalIsCurrent: false });
    await call('PATCH', `/${project.id}`, { finalImageId: edit });
    expect(await read(project.id)).toMatchObject({ status: 'pictureReady', finalIsCurrent: true });
    expect((await call('GET', '/')).body.data.projects[0].status).toBe('pictureReady');
    const newer = addFitsStack('M31', '2026-10-01', NEW);
    expect(await read(project.id)).toMatchObject({ status: 'stacked', finalIsCurrent: false });
    deleteProcessedImage(newer);
    deleteProcessedImage(edit);
    expect(await read(project.id)).toMatchObject({ status: 'stacked', finalIsCurrent: false });
  });

  it('dates a picture by when it was added, not by its last save', async () => {
    addNight('M31', '2026-10-01');
    const project = await create({ objectId: 'M31' });
    const edit = addPicture('M31', '2026-10-01');
    db.prepare('UPDATE sessionProcessedImages SET createdAt = ?, uploadedAt = ? WHERE id = ?').run(OLD, OLD, edit);
    await call('PATCH', `/${project.id}`, { finalImageId: edit });
    const stack = addFitsStack('M31', '2026-10-01', '2020-01-01T00:00:00.000Z');
    // Cropping the old edit and saving over it moves its `uploadedAt` past the stack.
    db.prepare('UPDATE sessionProcessedImages SET uploadedAt = ? WHERE id = ?').run(NEW, edit);
    expect(await read(project.id)).toMatchObject({ status: 'stacked', finalIsCurrent: false });
    // Restoring the stack in place does not make it newer than a later edit either.
    db.prepare('UPDATE sessionProcessedImages SET createdAt = ? WHERE id = ?').run('2030-01-01T00:00:00.000Z', edit);
    db.prepare('UPDATE sessionProcessedImages SET uploadedAt = ? WHERE id = ?').run(NEW, stack);
    expect(await read(project.id)).toMatchObject({ status: 'pictureReady', finalIsCurrent: true });
  });

  it('is not picture ready when the final picture is a raw stack', async () => {
    addNight('M31', '2026-10-01');
    const project = await create({ objectId: 'M31' });
    const stack = addFitsStack('M31', '2026-10-01', OLD);
    expect((await call('PATCH', `/${project.id}`, { finalImageId: stack })).body.data)
      .toMatchObject({ status: 'stacked', finalIsCurrent: false });
  });

  it('goes back to the earlier step for a new night or time left on a goal', async () => {
    addNight('M31', '2026-10-01');
    const project = await create({ objectId: 'M31' });
    await call('PATCH', `/${project.id}`, { finalImageId: addPicture('M31', '2026-10-01') });
    addNight('M31', '2026-10-02');
    expect((await read(project.id)).status).toBe('ready');
    setIntegrationGoals('M31', [{ filter: 'IRCUT', goalSec: 10 * 3600 }]);
    expect(await read(project.id)).toMatchObject({ status: 'collecting', finalIsCurrent: true });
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
    expect(await loose()).toEqual({ total: 0, objects: [], noSubsTotal: 0, noSubs: [] });
  });

  it('lists an object with only stacks apart, and not one that was only logged', async () => {
    seedObject('M33');
    addStack('M33', '2026-10-01', 60);
    seedObject('M34');
    stmts.addSession.run('M34', '2026-10-01');
    expect(await loose()).toEqual({
      total: 0,
      objects: [],
      noSubsTotal: 1,
      noSubs: [{ objectId: 'M33', objectName: 'M33', nights: ['2026-10-01'], frames: 60, exposureSec: 600 }],
    });
    await create({ objectId: 'M33' });
    expect((await loose()).noSubs).toEqual([]);
  });

  it('shows only the nights with sub-frames of an object that has both', async () => {
    seedObject('M33');
    addNight('M33', '2026-10-01');
    addStack('M33', '2026-10-02', 60);
    expect(await loose()).toMatchObject({ total: 1, objects: [{ nights: ['2026-10-01'], subFrames: 2, subFrameSec: 7200 }], noSubs: [] });
  });

  it('does not list an object for its goal alone', async () => {
    seedObject('IC1396');
    setIntegrationGoals('IC1396', [{ filter: 'Ha', goalSec: 3600 }]);
    expect(await loose()).toMatchObject({ total: 0, objects: [], noSubs: [] });
  });

  it('returns as many rows as asked for, with the total', async () => {
    for (const id of ['M1', 'M2', 'M3']) { seedObject(id); addNight(id, '2026-10-01', 1); }
    const data = (await call('GET', '/unassigned?limit=2')).body.data;
    expect(data.total).toBe(3);
    expect(data.objects).toHaveLength(2);
  });
});

describe('the object\'s processing status', () => {
  const add = (id: string) => stmts.upsertObject.run(id, id, 0, new Date().toISOString(), 0, null, null, null, null, null, null, null, null, null, null);
  const status = (id: string) => stmts.getObject.get(id)?.processingStatus;
  const make = async (objectId: string) => (await call('POST', '/', { objectId })).body.data.id as string;

  it('is "processing" while a project is open, and goes back when the last one is deleted', async () => {
    add('M31');
    const [a, b] = [await make('M31'), await make('M31')];
    expect(status('M31')).toBe('processing');
    await call('DELETE', `/${a}`);
    expect(status('M31')).toBe('processing');
    await call('DELETE', `/${b}`);
    expect(status('M31')).toBe('unprocessed');
  });

  it('leaves an object that is already processed alone', async () => {
    add('M42');
    stmts.setProcessingStatus.run('processed', 'M42');
    const id = await make('M42');
    expect(status('M42')).toBe('processed');
    await call('DELETE', `/${id}`);
    expect(status('M42')).toBe('processed');
  });

  it('is "processed" once there is a picture, and "processing" again without it', async () => {
    add('M33');
    await make('M33');
    const file = path.join(TEST_DATA_DIR, 'staged.jpg');
    fs.writeFileSync(file, 'jpeg bytes');
    fs.mkdirSync(path.join(LIBRARY_DIR, 'M33'), { recursive: true });
    const picture = addProcessedImage('M33', null, file, 'a.jpg', 'image/jpeg', '', '');
    expect(status('M33')).toBe('processed');
    deleteProcessedImage(picture.id);
    expect(status('M33')).toBe('processing');
  });
});
