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
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-board-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { projectsRouter } from '../../server/routes/projects';
import { boardRouter } from '../../server/routes/board';
import { advanceObjectProjects, autoStageOf, stageOf, type ProjectFacts } from '../../server/lib/board';
import { setProcessedImagePublication } from '../../server/lib/library/processed';
import { recordLibraryFile } from '../../server/lib/library/libraryFiles';
import { setIntegrationGoals } from '../../server/lib/library/integration';
import { stmts } from '../../server/lib/library/objects';
import { addProcessedImage } from '../../server/lib/library/processed';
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
  app.use('/projects', projectsRouter);
  app.use('/board', boardRouter);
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

const create = async (body: Record<string, unknown>) => (await call('POST', '/projects', body)).body.data;
const board = async () => (await call('GET', '/board')).body.data;
const card = async (id: string) => (await board()).projects.find((p: { id: string }) => p.id === id);
const move = (id: string, body: unknown) => call('PUT', `/board/projects/${id}`, body);

const facts = (over: Partial<ProjectFacts> = {}): ProjectFacts => ({ status: 'collecting', finishedAt: null, pictureAt: null, publishedAt: null, ...over });

describe('the column the board picks', () => {
  it('follows the project: collecting, ready, review, publish, published', () => {
    expect(autoStageOf(facts({ status: 'planning' }))).toBe('collecting');
    expect(autoStageOf(facts({ status: 'collecting' }))).toBe('collecting');
    expect(autoStageOf(facts({ status: 'ready' }))).toBe('ready');
    expect(autoStageOf(facts({ status: 'needsSubs' }))).toBe('ready');
    expect(autoStageOf(facts({ status: 'stacked', pictureAt: '2027-01-02T10:00:00.000Z' }))).toBe('review');
    expect(autoStageOf(facts({ status: 'finished', finishedAt: '2027-01-03T10:00:00.000Z' }))).toBe('publish');
    // A picture online ends the flow, finished or not.
    expect(autoStageOf(facts({ status: 'stacked', publishedAt: '2027-01-04T10:00:00.000Z' }))).toBe('published');
  });

  it('keeps a hand-picked column until something later happens after the move', () => {
    const moved = { stage: 'processing' as const, movedAt: '2027-01-02T12:00:00.000Z' };
    // Still ready by itself: the hand move holds.
    expect(stageOf(facts({ status: 'ready' }), moved)).toBe('processing');
    // A picture added before the move does not take it back.
    expect(stageOf(facts({ status: 'stacked', pictureAt: '2027-01-02T11:00:00.000Z' }), moved)).toBe('processing');
    // One added after does.
    expect(stageOf(facts({ status: 'stacked', pictureAt: '2027-01-02T13:00:00.000Z' }), moved)).toBe('review');
    // Moved back by hand (reprocess): a publication from before stays behind.
    const back = { stage: 'ready' as const, movedAt: '2027-01-05T09:00:00.000Z' };
    expect(stageOf(facts({ status: 'stacked', publishedAt: '2027-01-04T10:00:00.000Z' }), back)).toBe('ready');
    expect(stageOf(facts({ status: 'stacked', publishedAt: '2027-01-06T10:00:00.000Z' }), back)).toBe('published');
  });

  it('keeps Paused whatever happens', () => {
    const paused = { stage: 'paused' as const, movedAt: '2027-01-01T00:00:00.000Z' };
    expect(stageOf(facts({ status: 'finished', finishedAt: '2027-02-01T00:00:00.000Z', publishedAt: '2027-02-02T00:00:00.000Z' }), paused)).toBe('paused');
  });
});

describe('GET /board', () => {
  beforeEach(() => {
    for (const id of ['M31', 'M42', 'M45', 'M101', 'NGC7000']) seedObject(id);
    for (const id of ['M31', 'M42', 'M45', 'M101']) addNight(id, '2026-10-01');
    addNight('NGC7000', '2026-10-03');
  });

  it('puts each project in its column and lists the data in no project', async () => {
    setIntegrationGoals('M31', [{ filter: 'IRCUT', goalSec: 20 * 3600 }]);
    const collecting = await create({ objectId: 'M31' });
    const ready = await create({ objectId: 'M42' });
    addPicture('M45', '2026-10-01');
    const review = await create({ objectId: 'M45' });
    const picture = addPicture('M101', '2026-10-01');
    const published = await create({ objectId: 'M101' });
    setProcessedImagePublication(picture, { redditUrl: 'https://www.reddit.com/r/astrophotography/comments/1abc2d/m101/' }, new Date('2026-10-02T10:00:00.000Z'));
    addNight('M101', '2026-10-05');

    const b = await board();
    expect(b.stages).toEqual(['new', 'collecting', 'ready', 'processing', 'review', 'publish', 'published', 'paused']);
    const stageOfId = (id: string) => b.projects.find((p: { id: string }) => p.id === id)?.stage;
    expect(stageOfId(collecting.id)).toBe('collecting');
    expect(stageOfId(ready.id)).toBe('ready');
    expect(stageOfId(review.id)).toBe('review');
    const pub = b.projects.find((p: { id: string }) => p.id === published.id);
    expect(pub).toMatchObject({ stage: 'published', autoStage: 'published', movedAt: null, nightsSincePublished: 1 });
    expect(pub.publication.redditUrl).toContain('/comments/1abc2d/');
    expect(b.loose.objects.map((o: { objectId: string }) => o.objectId)).toEqual(['NGC7000']);

    await call('PATCH', `/projects/${review.id}`, { finished: true });
    expect((await card(review.id)).stage).toBe('publish');
  });

  it('finishes a project it finds published, from the day the picture went online', async () => {
    const picture = addPicture('M101', '2026-10-01');
    const project = await create({ objectId: 'M101' });
    setProcessedImagePublication(picture, { redditUrl: 'https://www.reddit.com/r/astrophotography/comments/1abc2d/m101/' }, new Date('2026-10-02T10:00:00.000Z'));
    expect(await card(project.id)).toMatchObject({ stage: 'published', status: 'finished', finishedAt: '2026-10-02T10:00:00.000Z' });
    expect((await call('GET', `/projects/${project.id}`)).body.data.finishedAt).toBe('2026-10-02T10:00:00.000Z');
  });

  it('finds the publication of a picture filed under no night', async () => {
    const picture = addPicture('M42', null);
    setProcessedImagePublication(picture, { astrobinUrl: 'https://www.astrobin.com/abc123/' }, new Date('2026-10-02T10:00:00.000Z'));
    const project = await create({ objectId: 'M42' });
    expect(await card(project.id)).toMatchObject({ stage: 'published', autoStage: 'published' });
    expect((await card(project.id)).publication.astrobinUrl).toContain('abc123');
  });
});

describe('PUT /board/projects/:id', () => {
  let id: string;
  beforeEach(async () => {
    seedObject('M42');
    addNight('M42', '2026-10-01');
    id = (await create({ objectId: 'M42' })).id;
  });

  it('takes a column, null to give it back, and refuses the field missing or wrong', async () => {
    const moved = await move(id, { stage: 'processing' });
    expect(moved.status).toBe(200);
    expect(moved.body.data).toMatchObject({ stage: 'processing', autoStage: 'ready' });
    expect(moved.body.data.movedAt).toEqual(expect.any(String));
    expect((await card(id)).stage).toBe('processing');

    const back = await move(id, { stage: null });
    expect(back.status).toBe(200);
    expect(back.body.data).toMatchObject({ stage: 'ready', movedAt: null });

    expect((await card(id)).finishedAt).toBeNull();
    const published = await move(id, { stage: 'published' });
    expect(published.body.data).toMatchObject({ stage: 'published', status: 'finished' });
    expect(published.body.data.finishedAt).toEqual(expect.any(String));
    expect((await call('GET', `/projects/${id}`)).body.data.status).toBe('finished');

    expect((await move(id, {})).status).toBe(422);
    expect((await move(id, { stage: 'new' })).status).toBe(422);
    expect((await move(id, { stage: 'done' })).status).toBe(422);
    expect((await move(id, { stage: 3 })).status).toBe(422);
    expect((await move('nope', { stage: 'paused' })).status).toBe(404);
  });

  it('is for the admin only, and goes with the project', async () => {
    role = 'viewer';
    expect((await move(id, { stage: 'paused' })).status).toBe(403);
    role = 'admin';
    await move(id, { stage: 'paused' });
    await call('DELETE', `/projects/${id}`);
    expect(db.prepare('SELECT COUNT(*) AS n FROM projectBoardStages').get()).toEqual({ n: 0 });
  });
});

describe('the board is the project\'s state', () => {
  let id: string;
  beforeEach(async () => {
    seedObject('M42');
    addNight('M42', '2026-10-01');
    id = (await create({ objectId: 'M42' })).id;
  });

  it('finishes the project in To publish and Published, and opens it again in an earlier column', async () => {
    expect((await move(id, { stage: 'publish' })).body.data).toMatchObject({ stage: 'publish', status: 'finished' });
    const back = (await move(id, { stage: 'processing' })).body.data;
    expect(back).toMatchObject({ stage: 'processing', finishedAt: null });
    expect(back.status).not.toBe('finished');
    // Paused keeps the project as it was.
    await move(id, { stage: 'published' });
    expect((await move(id, { stage: 'paused' })).body.data).toMatchObject({ stage: 'paused', status: 'finished' });
  });

  it('follows the project finished or reopened from its page', async () => {
    await call('PATCH', `/projects/${id}`, { finished: true });
    expect(await card(id)).toMatchObject({ stage: 'publish', status: 'finished' });
    // Nothing online: the board places it again from the project itself.
    await call('PATCH', `/projects/${id}`, { finished: false });
    expect(await card(id)).toMatchObject({ stage: 'ready', finishedAt: null });
  });

  it('reopened from its page, a published project stays open', async () => {
    const picture = addPicture('M42', '2026-10-01');
    setProcessedImagePublication(picture, { astrobinUrl: 'https://www.astrobin.com/xyz789/' }, new Date('2026-10-02T10:00:00.000Z'));
    expect(await card(id)).toMatchObject({ stage: 'published', status: 'finished' });
    await call('PATCH', `/projects/${id}`, { finished: false });
    expect(await card(id)).toMatchObject({ stage: 'review', finishedAt: null });
  });

  it('moves the object\'s projects forward for work on it, never back and never a paused one', async () => {
    const paused = (await create({ objectId: 'M42', name: 'Held' })).id;
    await move(paused, { stage: 'paused' });
    expect(await advanceObjectProjects('M42', 'processing')).toEqual([id]);
    expect((await card(id)).stage).toBe('processing');
    expect((await card(paused)).stage).toBe('paused');
    expect(await advanceObjectProjects('M42', 'processing')).toEqual([]);
    expect(await advanceObjectProjects('M42', 'review')).toEqual([id]);
    expect(await advanceObjectProjects('M42', 'processing')).toEqual([]);
    expect((await card(id)).stage).toBe('review');
    expect(await advanceObjectProjects('M31', 'review')).toEqual([]);
  });
});
