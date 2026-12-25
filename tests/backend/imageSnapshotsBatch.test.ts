import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import fs from 'fs';
import http from 'http';
import path from 'path';
import type { AddressInfo } from 'net';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-image-batch-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

// No GraXpert, whatever this computer has installed, so Auto uses the built-in steps and the batch stays quick.
vi.mock('../../server/lib/imageEdit/tools', async importOriginal => {
  const real = await importOriginal<typeof import('../../server/lib/imageEdit/tools')>();
  return { ...real, toolStatus: async (tool: Parameters<typeof real.toolStatus>[0]) => ({ ...(await real.toolStatus(tool)), found: false, path: null }) };
});

import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { stmts } from '../../server/lib/library/objects';
import { resetLibraryData } from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { imageEditsRouter } from '../../server/routes/imageEdits';
import { addProcessedImage, getAllProcessedImagesForObject } from '../../server/lib/library/processed';
import { createProcessingRun } from '../../server/lib/library/processingRuns';
import { autoRecipe } from '../../server/lib/imageEdit/service';
import { batchRecipe } from '../../server/lib/imageEdit/batch';
import { recordLibraryFiles } from '../../server/lib/library/libraryFiles';
import { rekeyLibraryObject } from '../../server/lib/library/libraryRekey';
import { sweepEdits, versionsDir } from '../../server/lib/imageEdit/versions';

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => { req.id = 't'; req.userId = 'u'; req.userRole = 'admin' as typeof req.userRole; next(); });
  app.use('/', imageEditsRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});
beforeEach(() => { resetLibraryData(); fs.rmSync(LIBRARY_DIR, { recursive: true, force: true }); });

const send = (url: string, body?: unknown, method = 'POST') =>
  fetch(`${baseUrl}${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

function fitsFile(width: number, height: number, value: (x: number, y: number, p: number) => number): Buffer {
  const card = (k: string, v: string) => `${k.padEnd(8)}= ${v.padStart(20)}`.padEnd(80);
  const header = [card('SIMPLE', 'T'), card('BITPIX', '-32'), card('NAXIS', '3'), card('NAXIS1', String(width)), card('NAXIS2', String(height)), card('NAXIS3', '3'), 'END'.padEnd(80)].join('');
  const data = Buffer.alloc(Math.ceil((width * height * 3 * 4) / 2880) * 2880);
  for (let p = 0; p < 3; p++) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.writeFloatBE(value(x, y, p), ((p * height + y) * width + x) * 4);
  return Buffer.concat([Buffer.from(header.padEnd(2880), 'ascii'), data]);
}
// A faint sky with one bright star: what a linear stack looks like.
const sky = (x: number, y: number, p: number) => (x === 10 && y === 10 ? 60_000 : 600 + p * 300 + ((x * 7 + y * 13) % 50) * 4);

function seed(names: string[], value: (x: number, y: number, p: number) => number = sky): string[] {
  stmts.upsertObject.run('M42', 'M42', 0, new Date().toISOString(), 0, null, null, null, null, null, null, null, null, null, null);
  fs.mkdirSync(path.join(LIBRARY_DIR, 'M42'), { recursive: true });
  return names.map((name, i) => {
    const temp = path.join(TEST_DATA_DIR, `upload${i}.tmp`);
    fs.writeFileSync(temp, fitsFile(60, 40, value));
    const run = createProcessingRun('M42', ['2026-12-07'], '', '', 'Nebulis');
    return addProcessedImage('M42', '2026-12-07', temp, name, 'application/fits', '', '', run.id).id;
  });
}

describe('snapshots', () => {
  it('keeps a named recipe, lists it newest first, and deletes it', async () => {
    const [id] = seed(['a.fit']);
    const recipe = { ...autoRecipe(true, true, false), adjust: { brightness: 0.1, contrast: 0, saturation: 1, localContrast: 0.5, veil: 0 } };
    const one = (await (await send(`/${id}/snapshots`, { name: 'Soft', recipe })).json()).data;
    await send(`/${id}/snapshots`, { name: 'Punchy', recipe });
    const list = (await (await fetch(`${baseUrl}/${id}/snapshots`)).json()).data;
    expect(list.map((s: { name: string }) => s.name)).toEqual(['Punchy', 'Soft']);
    expect(list[1].recipe.adjust.localContrast).toBe(0.5);
    expect((await send(`/${id}/snapshots/${one.id}`, undefined, 'DELETE')).status).toBe(200);
    expect((await send(`/${id}/snapshots/${one.id}`, undefined, 'DELETE')).status).toBe(404);
    expect((await (await fetch(`${baseUrl}/${id}/snapshots`)).json()).data).toHaveLength(1);
  });

  it('refuses an empty name and a picture that does not exist', async () => {
    const [id] = seed(['a.fit']);
    const recipe = autoRecipe(true, true, false);
    expect((await send(`/${id}/snapshots`, { name: '  ', recipe })).status).toBe(422);
    expect((await send('/nope/snapshots', { name: 'x', recipe })).status).toBe(404);
  });
});

describe('batch', () => {
  const finished = async (jobId: string) => {
    for (let i = 0; i < 200; i++) {
      const job = (await (await fetch(`${baseUrl}/batch/${jobId}`)).json()).data;
      if (job.finished) return job;
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error('batch did not finish');
  };

  it('processes every FITS picture of the object with Auto and files each', async () => {
    seed(['a.fit', 'b.fit']);
    const before = getAllProcessedImagesForObject('M42').length;
    const job = (await (await send('/batch', { objectId: 'M42', use: 'auto', format: 'jpeg' })).json()).data;
    expect(job.items).toHaveLength(2);
    const done = await finished(job.id);
    expect(done.items.map((i: { state: string }) => i.state)).toEqual(['done', 'done']);
    expect(getAllProcessedImagesForObject('M42')).toHaveLength(before + 2);
  });

  it('applies a snapshot, and only to the pictures asked for', async () => {
    const [a] = seed(['a.fit', 'b.fit']);
    const snap = (await (await send(`/${a}/snapshots`, { name: 'Mine', recipe: autoRecipe(true, true, false) })).json()).data;
    const job = (await (await send('/batch', { objectId: 'M42', imageIds: [a], use: { snapshotId: snap.id }, format: 'jpeg' })).json()).data;
    expect(job.items).toHaveLength(1);
    expect((await finished(job.id)).items[0].state).toBe('done');
  });

  it('says so when there is nothing to process or the snapshot is gone', async () => {
    seed(['a.fit']);
    expect((await send('/batch', { objectId: 'M31', use: 'auto', format: 'jpeg' })).status).toBe(404);
    expect((await send('/batch', { objectId: 'M42', use: { snapshotId: 'gone' }, format: 'jpeg' })).status).toBe(404);
    expect((await fetch(`${baseUrl}/batch/unknown`)).status).toBe(404);
  });

  it('leaves each picture\'s saved recipe as it was', async () => {
    const [a] = seed(['a.fit']);
    const mine = { ...autoRecipe(true, true, false), adjust: { brightness: 0.4, contrast: 0, saturation: 1, localContrast: 0, veil: 0 } };
    await send(`/${a}`, { recipe: mine }, 'PUT');
    const job = (await (await send('/batch', { objectId: 'M42', use: 'auto', format: 'jpeg' })).json()).data;
    await finished(job.id);
    expect((await (await fetch(`${baseUrl}/${a}`)).json()).data.recipe.adjust.brightness).toBe(0.4);
  });

  it('gives an already stretched picture none of a snapshot\'s linear steps', async () => {
    const [linear] = seed(['a.fit']);
    const [stretched] = seed(['b.fit'], x => x / 60);
    const snap = (await (await send(`/${linear}/snapshots`, { name: 'Mine', recipe: { ...autoRecipe(true, true, false), stars: { reduce: 0.5 } } })).json()).data;
    const recipe = await batchRecipe(stretched, { snapshotId: snap.id });
    expect([recipe.background, recipe.color, recipe.stars, recipe.denoise, recipe.stretch]).toEqual([null, null, null, null, null]);
    expect((await batchRecipe(linear, { snapshotId: snap.id })).stars).toEqual({ reduce: 0.5, method: 'native', putBack: null });
  });
});

describe('opening a picture', () => {
  it('opens plain, with local contrast only in Auto', async () => {
    const [a] = seed(['a.fit']);
    const edit = (await (await fetch(`${baseUrl}/${a}`)).json()).data;
    expect(edit.recipe.adjust.localContrast).toBe(0);
    expect(edit.autoRecipe.adjust.localContrast).toBe(0.3);
  });
});


describe('a stack that is still among its night\'s files', () => {
  const NAME = 'Stacked_20_M42_20.0s_20261207-221500.fit';
  function seedStack(): string {
    seed([]);
    const file = path.join(LIBRARY_DIR, 'M42', NAME);
    fs.writeFileSync(file, fitsFile(60, 40, sky));
    recordLibraryFiles([
      { objectId: 'M42', folderName: 'M42', fileName: NAME, role: 'stacked', captureDate: '2026-12-07' },
      { objectId: 'M42', folderName: 'M42', fileName: 'Light_1.fit', role: 'sub', captureDate: '2026-12-07' },
      { objectId: 'M42', folderName: 'M42', fileName: 'Stacked.jpg', role: 'stacked', captureDate: '2026-12-07' },
    ]);
    return file;
  }
  const idFor = async (p: string) => (await (await send('/from-file', { path: p })).json()).data.imageId as string;

  it('opens, saves the result as a processed picture of the night, and is left where it was', async () => {
    const file = seedStack();
    const before = fs.readFileSync(file);
    const id = await idFor(`M42/${NAME}`);
    expect(await idFor(`M42/${NAME}`)).toBe(id);

    const edit = (await (await fetch(`${baseUrl}/${id}`)).json()).data;
    expect(edit).toMatchObject({ objectId: 'M42', name: NAME });
    expect(getAllProcessedImagesForObject('M42')).toHaveLength(0);

    expect((await send(`/${id}/export`, { recipe: edit.autoRecipe, format: 'jpeg', replace: false })).status).toBeLessThan(300);
    const made = getAllProcessedImagesForObject('M42');
    expect(made).toHaveLength(1);
    expect(made[0].date).toBe('2026-12-07');
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  }, 30_000);

  it('refuses a sub-frame, a JPEG and a path it does not know', async () => {
    seedStack();
    expect((await send('/from-file', { path: 'M42/Light_1.fit' })).status).toBe(422);
    expect((await send('/from-file', { path: 'M42/Stacked.jpg' })).status).toBe(422);
    expect((await send('/from-file', { path: '../../etc/passwd.fit' })).status).toBe(404);
  });

  it('keeps its working files, and its id after the object is renamed', async () => {
    seedStack();
    const id = await idFor(`M42/${NAME}`);
    fs.mkdirSync(versionsDir(id), { recursive: true });
    fs.mkdirSync(versionsDir('gone'), { recursive: true });
    sweepEdits();
    expect(fs.existsSync(versionsDir(id))).toBe(true);
    expect(fs.existsSync(versionsDir('gone'))).toBe(false);

    rekeyLibraryObject('M42', 'M43');
    expect((await (await fetch(`${baseUrl}/${id}`)).json()).data).toMatchObject({ objectId: 'M43', name: NAME });
  });
});
